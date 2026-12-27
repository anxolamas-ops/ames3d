import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { installAerialPerspective } from './aerial-perspective.mjs';
import { lunarState } from './lunar-state.mjs';
import { createNightSky } from './night-sky.mjs';

// ---------- Astronomía (fórmulas de SunCalc, V. Agafonkin, BSD) ----------
const rad = Math.PI / 180, dayMs = 86400000, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397;
const toDays = d => d.valueOf() / dayMs - 0.5 + J1970 - J2000;
const ra_ = (l, b) => Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l));
const dec_ = (l, b) => Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
const azimuth = (H, phi, d) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(d) * Math.cos(phi));
const altitude = (H, phi, d) => Math.asin(Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(H));
const sidereal = (d, lw) => rad * (280.16 + 360.9856235 * d) - lw;
function sunCoords(d) {
  const M = rad * (357.5291 + 0.98560028 * d);
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + rad * 102.9372 + Math.PI;
  return { dec: dec_(L, 0), ra: ra_(L, 0) };
}
function body(date, lat, lon) {
  const lw = rad * -lon, phi = rad * lat, d = toDays(date);
  const c = sunCoords(d), H = sidereal(d, lw) - c.ra;
  return { az: azimuth(H, phi, c.dec), alt: altitude(H, phi, c.dec) };
}
// acimut desde o sur cara ao oeste -> dirección no marco local (x leste, z sur)
const dir = (az, alt) => new THREE.Vector3(-Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt));

// Hora local de Europa/Madrid -> Date UTC (CET/CEST coa regra da UE)
function lastSunday(y, m) { const d = new Date(Date.UTC(y, m + 1, 0)); return d.getUTCDate() - d.getUTCDay(); }
export function isDST(utcMs) {
  const y = new Date(utcMs).getUTCFullYear();
  const a = Date.UTC(y, 2, lastSunday(y, 2), 1), b = Date.UTC(y, 9, lastSunday(y, 9), 1);
  return utcMs >= a && utcMs < b;
}
export function localToUTC(y, m, d, hours) {
  let t = Date.UTC(y, m - 1, d) + (hours - 1) * 3600e3;
  if (isDST(t - 3600e3)) t -= 3600e3;
  return new Date(t);
}

const SKY_UNI = { turbidity: 7, rayleigh: 1.7, mieCoefficient: 0.006, mieDirectionalG: 0.82 };

export class SkySystem {
  constructor(renderer, scene, world, quality) {
    installAerialPerspective(THREE);
    this.renderer = renderer; this.scene = scene; this.world = world;
    this.lat = world.LATC; this.lon = world.LONC;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.sky = new Sky();
    this.sky.scale.setScalar(3400);
    // debuxado ao final dos opacos (z = w -> profundidade 1): só se sombrea o ceo visible
    this.sky.renderOrder = 1000;
    const skyOutput = 'gl_FragColor = vec4( retColor, 1.0 );';
    const skyFragment = this.sky.material.fragmentShader;
    if (!skyFragment.includes(skyOutput)) throw new Error('Shader Sky sen saída retColor esperada');
    this.sky.material.fragmentShader = `uniform float uNightFactor;\n${skyFragment.replace(skyOutput, 'gl_FragColor = vec4( retColor * uNightFactor, 1.0 );')}`;
    this.sky.material.uniforms.uNightFactor = { value: 1 };
    this.group.add(this.sky);
    for (const [k, v] of Object.entries(SKY_UNI)) this.sky.material.uniforms[k].value = v;

    // Capa de nubes planas a 700 m sobre a cámara (fbm barato, só nos píxeles de ceo);
    // esvaese cara ao horizonte e funde coa bruma
    this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(Math.PI / 2).translate(0, 700, 0),
      new THREE.ShaderMaterial({
        uniforms: { uSun: { value: new THREE.Vector3() }, uOff: { value: new THREE.Vector2() }, uLit: { value: new THREE.Color() }, uSh: { value: new THREE.Color() }, uCov: { value: 0.47 } },
        vertexShader: /* glsl */`varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
          uniform vec3 uSun, uLit, uSh; uniform vec2 uOff; uniform float uCov; varying vec3 vP;
          float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
          void main() {
            float r = length(vP.xz), fade = 1.0 - smoothstep(1100.0, 2900.0, r);
            if (fade <= 0.0) discard;
            vec2 p = (vP.xz + uOff) / 480.0;
            float n = 0.5 * vn(p) + 0.25 * vn(p * 2.03 + 3.1) + 0.125 * vn(p * 4.1 + 7.7) + 0.0625 * vn(p * 8.3 + 1.3);
            float d = smoothstep(uCov, uCov + 0.2, n / 0.9375);
            float a = d * fade * 0.95;
            if (a < 0.004) discard;
            vec3 vd = normalize(vP);
            float fw = pow(max(dot(vd, uSun), 0.0), 6.0);
            float th = smoothstep(0.45, 0.75, n / 0.9375);
            vec3 c = mix(uLit, uSh, th * 0.7) + uLit * fw * (1.0 - th) * 0.6;
            gl_FragColor = vec4(c, a);
          }`,
        transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      }));
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = 1001;
    this.clouds.visible = false;
    this.group.add(this.clouds);
    this.cloudT0 = performance.now();

    // Ceo separado para xerar a iluminación ambiental (IBL)
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(1000);
    for (const [k, v] of Object.entries(SKY_UNI)) this.envSky.material.uniforms[k].value = v;
    this.envScene.add(this.envSky);
    // atenuación do ceo para o IBL (o Sky de three é moi brillante fronte ao sol directo)
    this.envVeil = new THREE.Mesh(new THREE.SphereGeometry(400, 16, 8),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, side: THREE.BackSide, depthWrite: false, fog: false }));
    this.envScene.add(this.envVeil);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envDirty = true;

    // Luces: sol direccional con sombra que segue a cámara, e ceo hemisférico
    this.sunLight = new THREE.DirectionalLight(0xffffff, 3);
    this.sunLight.castShadow = true;
    const S = quality.high ? 4096 : 2048, E = quality.high ? 110 : 80;
    this.sunLight.shadow.mapSize.set(S, S);
    Object.assign(this.sunLight.shadow.camera, { left: -E, right: E, top: E, bottom: -E, near: 1, far: 900 });
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.shadowExtent = E;
    scene.add(this.sunLight, this.sunLight.target);
    this.hemi = new THREE.HemisphereLight(0xbfd6ff, 0x3a3f2a, 0.2);
    scene.add(this.hemi);

    this.fogDensityScale = 0.6875;
    scene.fog = new THREE.FogExp2(0xb8c8d8, 0.0011 * this.fogDensityScale);
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.dayF = 1;
    this.moon = null;
    this.lunarSky = createNightSky(THREE);
    this.group.add(this.lunarSky.group);
  }

  setTime(date) {
    const moon = lunarState(date, this.lat, this.lon);
    const s = body(date, this.lat, this.lon);
    this.moon = moon;
    this.moonObserver = null;
    this.sunDir.copy(dir(s.az, s.alt));
    this.dayF = THREE.MathUtils.smoothstep(this.sunDir.y, -0.1, 0.12);
    this.date = date;
    this.shFocus = null; this.shDir = null;
    this.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);
    this.envDirty = true;
  }

  update(camera, focus, dynamic = false) {
    const sd = this.sunDir, sh = sd.y, day = this.dayF;
    this.group.position.copy(camera.position);
    if (this.date && (!this.moonObserver ||
        camera.position.distanceTo(this.moonObserver) >= 25)) {
      const latitude = this.lat - camera.position.z / 110540;
      const longitude = this.lon + camera.position.x / (111320 * Math.cos(this.lat * rad));
      this.moon = lunarState(this.date, latitude, longitude, camera.position.y + (this.world.meta?.hmin ?? 0));
      this.moonObserver = camera.position.clone();
    }
    if (this.moon) this.lunarSky.update(this.moon, 1 - day);
    this.sky.material.uniforms.sunPosition.value.copy(sd);
    this.sky.material.uniforms.uNightFactor.value = THREE.MathUtils.lerp(0.025, 1, day);
    {
      // nubes: deriva co vento do oeste (~6 m/s) ancorada ao mundo
      const cu = this.clouds.material.uniforms, t = (performance.now() - this.cloudT0) / 1000;
      cu.uOff.value.set(camera.position.x + t * 6, camera.position.z + t * 2);
      cu.uSun.value.copy(sd);
      const warm = 1 - THREE.MathUtils.smoothstep(sh, 0.0, 0.3);
      const lit = 0.03 + 3.2 * day;
      cu.uLit.value.setRGB(lit, lit * (0.97 - 0.25 * warm), lit * (0.95 - 0.45 * warm));
      cu.uSh.value.setRGB(0.62, 0.65, 0.72).multiplyScalar(0.02 + 2.0 * day);
    }

    // Sol: cor cálida se está baixo
    const L = this.sunLight;
    {
      const warm = 1 - THREE.MathUtils.smoothstep(sh, 0.0, 0.35);
      L.color.setRGB(1, 0.93 - 0.35 * warm, 0.85 - 0.6 * warm);
      L.intensity = 3.2 * THREE.MathUtils.smoothstep(sh, -0.02, 0.12);
      const moonlight = (this.moon?.lightFactor ?? 0) * (1 - day);
      if (L.intensity < 0.02 && moonlight > 0) {
        L.color.setRGB(0.72, 0.80, 1.0);
        L.intensity = 0.045 * moonlight;
        L.userData.dir = new THREE.Vector3(this.moon.direction.x, this.moon.direction.y, this.moon.direction.z);
      } else L.userData.dir = sd;
      L.castShadow = day > 0.05;
    }
    // Só o terreo existente proxecta sombras: os seus LOD e este mapa local son unha
    // aproximación; os montes externos non están dispoñibles. A sombra de contacto
    // estática das pegadas das casas no terreo segue sendo independente deste mapa.
    // Sombra centrada no foco e axustada á rede de texels (sen escintileo).
    // O mapa de sombras (o paso máis caro) só se volve debuxar se o foco se afasta, o sol xira
    // ou se solicita actualización dinámica; mentres, a matriz de sombra vella segue sendo coherente.
    const E = this.shadowExtent, d = L.userData.dir;
    this.renderer.shadowMap.autoUpdate = false;
    const moved = this.shFocus ? Math.hypot(focus.x - this.shFocus.x, focus.z - this.shFocus.z) : Infinity;
    const turned = this.shDir ? this.shDir.angleTo(d) : Infinity;
    // coa actualización dinámica activa, cada dous fotogramas
    this.shN = (this.shN || 0) + 1;
    if (!(moved > E * 0.15 || turned > 0.0025 || (dynamic && this.shN % 2 === 0))) return this.updateRest(sh, day);
    this.shFocus = focus.clone(); this.shDir = d.clone();
    this.renderer.shadowMap.needsUpdate = true;
    const tx = 2 * E / L.shadow.mapSize.x;
    const f = focus.clone();
    const lightPos = f.clone().addScaledVector(d, 400);
    L.position.copy(lightPos); L.target.position.copy(f);
    L.updateMatrixWorld(); L.target.updateMatrixWorld();
    L.shadow.camera.updateMatrixWorld();
    const inv = new THREE.Matrix4().lookAt(lightPos, f, new THREE.Vector3(0, 1, 0));
    const lp = f.clone().applyMatrix4(inv.clone().invert());
    lp.x = Math.round(lp.x / tx) * tx; lp.y = Math.round(lp.y / tx) * tx;
    const snapped = lp.applyMatrix4(inv);
    L.target.position.copy(snapped);
    L.position.copy(snapped).addScaledVector(d, 400);
    this.updateRest(sh, day);
  }

  updateRest(sh, day) {
    const moonlight = (this.moon?.lightFactor ?? 0) * (1 - day);
    this.hemi.intensity = 0.012 + 0.338 * day + 0.022 * moonlight;
    this.hemi.color.setRGB(0.5 + 0.25 * day, 0.6 + 0.24 * day, 0.9 + 0.1 * day);

    // Néboa e exposición
    const dusk = THREE.MathUtils.smoothstep(sh, -0.12, 0.02) * (1 - THREE.MathUtils.smoothstep(sh, 0.05, 0.3));
    const fc = new THREE.Color(0.62, 0.72, 0.84).multiplyScalar(day)
      .lerp(new THREE.Color(0.75, 0.52, 0.42), dusk * 0.6)
      .add(new THREE.Color(0.012, 0.016, 0.03).multiplyScalar(1 - day));
    fc.add(new THREE.Color(0.006, 0.009, 0.015).multiplyScalar(moonlight));
    this.scene.fog.color.copy(fc);
    this.scene.fog.density = (0.0008 + 0.0005 * (1 - day)) * this.fogDensityScale;
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.95, 0.42, day);

    // Unha captura por cambio de hora, no frame que pode tratar fallos gráficos críticos.
    if (this.envDirty) {
      this.envDirty = false;
      this.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);
      const next = this.pmrem.fromScene(this.envScene, 0, 1, 3000);
      if (!next || !next.texture) {
        if (next && next !== this.envRT) next.dispose?.();
        throw new Error('PMREM sen textura válida');
      }
      const previous = this.envRT;
      this.scene.environment = next.texture;
      this.envRT = next;
      if (previous && previous !== next) previous.dispose();
    }
  }
}
