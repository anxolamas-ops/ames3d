import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

// Paso final único: AO (mestura) + AgX + sRGB + FXAA opcional. Evita 3 pasos a pantalla completa
// (copia+mestura do GTAO e o FXAA separado), que en GPU integrada son sobre todo ancho de banda.
const FINAL_FS = /* glsl */`
  precision highp float;
  uniform sampler2D tDiffuse, tAO;
  uniform float aoI, sharp;
  uniform vec2 rcp;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  varying vec2 vUv;
  vec3 tm(vec2 uv) {
    vec3 c = texture2D(tDiffuse, uv).rgb;
    #ifdef USE_AO
    c *= mix(vec3(1.0), texture2D(tAO, uv).rgb, aoI);
    #endif
    #if defined( AGX_TONE_MAPPING )
    c = AgXToneMapping(c);
    #elif defined( ACES_FILMIC_TONE_MAPPING )
    c = ACESFilmicToneMapping(c);
    #elif defined( LINEAR_TONE_MAPPING )
    c = LinearToneMapping(c);
    #endif
    return c;
  }
  float lu(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
  void main() {
    vec3 c = tm(vUv);
    #ifdef USE_FXAA
    float lM = lu(c);
    float lNW = lu(tm(vUv + vec2(-1.0, -1.0) * rcp)), lNE = lu(tm(vUv + vec2(1.0, -1.0) * rcp));
    float lSW = lu(tm(vUv + vec2(-1.0, 1.0) * rcp)), lSE = lu(tm(vUv + vec2(1.0, 1.0) * rcp));
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin > max(0.0312, 0.125 * lMax)) {
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
      float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
      dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0) * rcp;
      vec3 A = 0.5 * (tm(vUv - dir / 6.0) + tm(vUv + dir / 6.0));
      vec3 B = 0.5 * A + 0.25 * (tm(vUv - dir * 0.5) + tm(vUv + dir * 0.5));
      float lB = lu(B);
      c = (lB < lMin || lB > lMax) ? A : B;
    }
    #endif
    // nitidez adaptativa ao contraste (tipo AMD CAS): compensa o escalado a resolución nativa e o FXAA
    vec3 sN = tm(vUv + vec2(0.0, -rcp.y)), sS = tm(vUv + vec2(0.0, rcp.y));
    vec3 sE = tm(vUv + vec2(rcp.x, 0.0)), sW = tm(vUv + vec2(-rcp.x, 0.0));
    vec3 mn = min(c, min(min(sN, sS), min(sE, sW))), mx = max(c, max(max(sN, sS), max(sE, sW)));
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
    vec3 wg = -amp * sharp;
    c = max((c + wg * (sN + sS + sE + sW)) / (1.0 + 4.0 * wg), 0.0);
    gl_FragColor = vec4(c, 1.0);
    #ifdef SRGB_TRANSFER
    gl_FragColor = sRGBTransferOETF(gl_FragColor);
    #endif
    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    gl_FragColor.rgb = clamp(gl_FragColor.rgb + dither / 255.0, 0.0, 1.0);
  }`;

// (os defines de tone mapping/sRGB xestiónaos OutputPass; AO/FXAA van fixos no código do shader)
class FinalPass extends OutputPass {
  constructor(gtao, fxaa) {
    super();
    this.gtao = gtao;
    Object.assign(this.uniforms, { tAO: { value: null }, aoI: { value: 0 }, sharp: { value: 0.1 }, rcp: { value: new THREE.Vector2() } });
    this.material.fragmentShader = (gtao ? '#define USE_AO\n' : '') + (fxaa ? '#define USE_FXAA\n' : '') + FINAL_FS;
  }
  render(renderer, writeBuffer, readBuffer, dt, mask) {
    if (this.gtao) { this.uniforms.tAO.value = this.gtao.pdRenderTarget.texture; this.uniforms.aoI.value = this.gtao.blendIntensity; }
    super.render(renderer, writeBuffer, readBuffer, dt, mask);
  }
}

// Escena (HDR + profundidade) -> GTAO (só AO) -> bloom -> [AO + AgX + sRGB (+FXAA)] -> SMAA
// pr = resolución interna (pode ser menor cá do lenzo, que vai sempre a resolución nativa): o paso
// final escala e enfoca directamente á pantalla, en vez de deixar que o navegador estire un lenzo pequeno
export function createPost(renderer, scene, camera, quality, pr) {
  const w = innerWidth, h = innerHeight, native = renderer.getPixelRatio();
  const internalSize = (sw, sh, p) => [Math.max(1, Math.floor(sw * p)), Math.max(1, Math.floor(sh * p))];
  const [rw, rh] = internalSize(w, h, pr);
  const aoDayBlend = quality.igpu ? 0.72 : 0.85;
  const rt = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType });
  rt.depthTexture = new THREE.DepthTexture(rw, rh);
  rt.depthTexture.type = THREE.UnsignedIntType;
  const composer = new EffectComposer(renderer, rt);
  // Dimensións físicas enteiras: a escala adaptativa aplícase antes do compositor.
  composer.setPixelRatio(1);
  composer.setSize(rw, rh);
  composer.addPass(new RenderPass(scene, camera));

  let gtao = null;
  if (quality.high) {
    gtao = new GTAOPass(scene, camera, Math.ceil(rw / 2), Math.ceil(rh / 2));
    // AO a media resolución (1/4 dos píxeles): o AO é suave e o custo baixa moito a pantalla completa
    const gtaoSize = gtao.setSize.bind(gtao);
    gtao.setSize = (sw, sh) => gtaoSize(Math.ceil(sw / 2), Math.ceil(sh / 2));
    gtao.setGBuffer(rt.depthTexture);
    const ig = quality.igpu;
    gtao.updateGtaoMaterial({ radius: ig ? 1.3 : 1.6, distanceExponent: 1.5, thickness: 2.5, scale: 1.0, samples: ig ? 6 : 12, distanceFallOff: 1 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: ig ? 6 : 12 });
    gtao.blendIntensity = aoDayBlend;
    // só AO + denoise: a mestura faina o paso final (sen copia nin mestura a pantalla completa)
    const rp = gtao.renderPass.bind(gtao);
    gtao.renderPass = (r, m, ...rest) => { if (m !== gtao.copyMaterial && m !== gtao.blendMaterial) rp(r, m, ...rest); };
    gtao.needsSwap = false;
    composer.addPass(gtao);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.2, 0.5, 1.4);
  composer.addPass(bloom);
  // SMAA só en alta (en baixa a resolución adaptativa xa suaviza e o custo non compensa)
  // en GPU integrada, FXAA dentro do paso final en vez de SMAA (3 pasos, ~3x máis caro)
  const fin = new FinalPass(gtao, quality.high && quality.igpu);
  const setFxaa = (sw, sh, p) => {
    const [width, height] = internalSize(sw, sh, p);
    fin.uniforms.rcp.value.set(1 / width, 1 / height);
    // máis nitidez canto máis se estira (0.1 = só compensar o FXAA)
    fin.uniforms.sharp.value = THREE.MathUtils.clamp(0.1 + 0.25 * (native / p - 1), 0.1, 0.2);
  };
  setFxaa(w, h, pr);
  composer.addPass(fin);
  if (quality.high && !quality.igpu) composer.addPass(new SMAAPass(rw, rh));
  let curPR = pr, curW = w, curH = h;

  return {
    composer, bloom, gtao,
    render(dt) {
      // o EffectComposer alterna os búferes: o GTAO debe ler a profundidade do que recibe a escena
      if (gtao && gtao.depthTexture !== composer.readBuffer.depthTexture) gtao.setGBuffer(composer.readBuffer.depthTexture);
      composer.render(dt);
    },
    setSize(w, h) { curW = w; curH = h; composer.setSize(...internalSize(w, h, curPR)); setFxaa(w, h, curPR); },
    setPixelRatio(p) { curPR = p; composer.setSize(...internalSize(curW, curH, p)); setFxaa(curW, curH, p); },
    setNight(n) {
      bloom.strength = 0.18 + 0.55 * n;
      bloom.threshold = THREE.MathUtils.lerp(1.6, 0.9, n);
      // Na iGPU os pequenos emisivos xa teñen perfil propio: evitar a cadea de blur HDR.
      if (quality.igpu) bloom.enabled = false;
      else if (!quality.high) bloom.enabled = n > 0.05;
      if (gtao) gtao.blendIntensity = aoDayBlend * (1 - 0.5 * n);
    },
  };
}
