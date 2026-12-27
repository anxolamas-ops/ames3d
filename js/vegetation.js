import * as THREE from 'three';
import { patch, rng, GLSL_HASH } from './util.js';
import { createMaterialNightLight } from './building-night-light.mjs';
import { splitEdgeVegetation } from './edge-vegetation.mjs';
import { macroTint } from './macro-tint.mjs';
import { appendAerialCrown } from './aerial-canopy.mjs';
import { LOD_TRANSITION_WIDTH, lodVisibility } from './vegetation-lod.mjs';

// Árbores (frondosas, piñeiros, eucaliptos), arbustos e herba próxima á cámara.
// As copas son grupos de tarxetas con atlas de follas xerados en canvas a partir
// das texturas ambientCG (cor + opacidade).

function rgbaCanvas(tex) {
  const img = tex.c.image, op = tex.o.image, w = img.width, h = img.height;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(op, 0, 0, w, h);
  const a = g.getImageData(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  const c = g.getImageData(0, 0, w, h);
  for (let i = 0; i < c.data.length; i += 4) c.data[i + 3] = a.data[i];
  g.putImageData(c, 0, 0);
  return cv;
}

function makeAtlas(kind, broad, sprig) {
  const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d'), R = rng(kind === 'broad' ? 11 : kind === 'euc' ? 22 : 33);
  const cell = broad.width / 3;
  // ramiñas
  g.strokeStyle = kind === 'euc' ? 'rgba(150,130,110,0.9)' : 'rgba(70,50,35,0.9)';
  for (let i = 0; i < 7; i++) {
    const a = R() * Math.PI * 2;
    g.lineWidth = 3 + R() * 3;
    g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(S / 2 + Math.cos(a) * S * 0.42, S / 2 + Math.sin(a) * S * 0.42); g.stroke();
  }
  if (kind === 'pine') {
    const rows = sprig.height / 3;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + R() * 0.3, len = S * (0.3 + R() * 0.2);
      g.save(); g.translate(S / 2 + (R() - 0.5) * 60, S / 2 + (R() - 0.5) * 60); g.rotate(a);
      g.filter = `brightness(${0.65 + R() * 0.5})`;
      g.drawImage(sprig, 0, Math.floor(R() * 3) * rows, sprig.width, rows, 0, -len * 0.18, len, len * 0.36);
      g.restore();
    }
  } else {
    const N = kind === 'broad' ? 110 : 90;
    for (let i = 0; i < N; i++) {
      const rr = Math.sqrt(R()) * S * 0.4, a = R() * Math.PI * 2;
      const px = S / 2 + Math.cos(a) * rr, py = S / 2 + Math.sin(a) * rr;
      const k = Math.floor(R() * 9), sx = (k % 3) * cell, sy = Math.floor(k / 3) * cell;
      g.save(); g.translate(px, py);
      if (kind === 'broad') {
        const sz = 46 + R() * 34; g.rotate(R() * Math.PI * 2);
        g.filter = `brightness(${0.6 + R() * 0.55}) saturate(${0.8 + R() * 0.3})`;
        g.drawImage(broad, sx, sy, cell, cell, -sz / 2, -sz / 2, sz, sz);
      } else {
        const sz = 70 + R() * 30; g.rotate(Math.PI + (R() - 0.5) * 1.4);
        g.filter = `brightness(${0.7 + R() * 0.45}) hue-rotate(${18 + R() * 12}deg) saturate(0.55)`;
        g.drawImage(broad, sx, sy, cell, cell, -sz * 0.14, 0, sz * 0.28, sz);
      }
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Atlas do sotobosque (3 celas): fento, toxo (co pouco de flor de fin de verán) e silva con amoras
function makeUnderAtlas() {
  const S = 256, cv = document.createElement('canvas'); cv.width = S * 3; cv.height = S;
  const g = cv.getContext('2d'), R = rng(404);
  const rgb = (r, gg, b) => `rgb(${r | 0},${gg | 0},${b | 0})`;
  // fento: frondes arqueadas con pínulas
  for (let f = 0; f < 8; f++) {
    const a = -Math.PI / 2 + (R() - 0.5) * 1.9, L = S * (0.62 + R() * 0.3), bend = (R() - 0.5) * 0.9 + Math.sign(Math.cos(a)) * 0.5;
    const dry = R() < 0.18;
    const P = t => { const an = a + bend * t * t; return [S / 2 + Math.cos(an) * L * t, S - 4 + Math.sin(an) * L * t + t * t * L * 0.25]; };
    g.strokeStyle = dry ? rgb(120, 100, 45) : rgb(60, 95, 35); g.lineWidth = 2.5;
    g.beginPath(); for (let t = 0; t <= 1; t += 0.05) { const [x, y] = P(t); t ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
    for (let t = 0.15; t < 0.98; t += 0.04) {
      const [x0, y0] = P(t), [x1, y1] = P(t + 0.01), dx = x1 - x0, dy = y1 - y0, dl = Math.hypot(dx, dy) || 1;
      const len = Math.sin(Math.PI * (t - 0.1) / 0.9) * 26 + 3;
      const k = 0.8 + R() * 0.35;
      g.strokeStyle = dry ? rgb(150 * k, 120 * k, 50 * k) : rgb(75 * k, 128 * k, 40 * k); g.lineWidth = 4;
      for (const s of [-1, 1]) {
        g.beginPath(); g.moveTo(x0, y0);
        g.lineTo(x0 + (-dy / dl * s + dx / dl * 0.5) * len, y0 + (dx / dl * s + dy / dl * 0.5) * len); g.stroke();
      }
    }
  }
  // toxo: masa de espiñas escuras en cúpula e algunhas flores amarelas
  g.save(); g.translate(S, 0);
  for (let i = 0; i < 1100; i++) {
    const a = R() * Math.PI, rr = Math.sqrt(R());
    const x = S / 2 + Math.cos(a) * rr * S * 0.46, y = S - 2 - Math.sin(a) * rr * S * 0.8;
    const d = R() * Math.PI * 2, l = 6 + R() * 10, k = 0.7 + R() * 0.5;
    g.strokeStyle = rgb(38 * k, 70 * k, 26 * k); g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(d) * l, y + Math.sin(d) * l); g.stroke();
  }
  for (let i = 0; i < 28; i++) {
    const a = R() * Math.PI, rr = 0.5 + 0.5 * Math.sqrt(R());
    g.fillStyle = rgb(225 + R() * 25, 180 + R() * 30, 25);
    g.beginPath(); g.arc(S / 2 + Math.cos(a) * rr * S * 0.44, S - 6 - Math.sin(a) * rr * S * 0.76, 2.5 + R() * 1.5, 0, 7); g.fill();
  }
  g.restore();
  // silva: varas arqueadas, follas de tres folíolos e amoras
  g.save(); g.translate(S * 2, 0);
  const canes = [];
  for (let c = 0; c < 7; c++) {
    const x0 = S / 2 + (R() - 0.5) * 60, x1 = S / 2 + (R() - 0.5) * 230, top = S * (0.12 + R() * 0.3);
    canes.push([x0, x1, top]);
    g.strokeStyle = rgb(95 + R() * 30, 60, 50); g.lineWidth = 3;
    g.beginPath(); g.moveTo(x0, S); g.quadraticCurveTo((x0 + x1) / 2, top - 40, x1, S * (0.55 + R() * 0.4)); g.stroke();
  }
  for (let i = 0; i < 95; i++) {
    const [x0, x1, top] = canes[i % canes.length], t = R(), mt = 1 - t;
    const ym = top - 40, y1 = S * 0.7;
    const x = mt * mt * x0 + 2 * mt * t * (x0 + x1) / 2 + t * t * x1 + (R() - 0.5) * 22;
    const y = mt * mt * S + 2 * mt * t * ym + t * t * y1 + (R() - 0.5) * 22;
    const k = 0.7 + R() * 0.5, rot = R() * 6.28;
    g.fillStyle = rgb(48 * k, 84 * k, 32 * k);
    for (let l = 0; l < 3; l++) {
      const an = rot + l * 2.1;
      g.beginPath(); g.ellipse(x + Math.cos(an) * 8, y + Math.sin(an) * 8, 10, 6, an, 0, 7); g.fill();
    }
  }
  for (let i = 0; i < 22; i++) {
    g.fillStyle = R() < 0.55 ? rgb(35, 12, 30) : rgb(140, 25, 30);
    g.beginPath(); g.arc(S / 2 + (R() - 0.5) * 200, S * (0.35 + R() * 0.5), 3 + R() * 1.5, 0, 7); g.fill();
  }
  g.restore();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Altura do DEM (mesma triangulación ca o terreo) en wp; require tDem e uDemI
const DEM_HY = /* glsl */`
      vec2 f = wp / uDemI.x + uDemI.yz; vec2 fi = floor(f), fr = f - fi; ivec2 ii = ivec2(fi);
      float h00 = texelFetch(tDem, ii, 0).r, h10 = texelFetch(tDem, ii + ivec2(1, 0), 0).r;
      float h01 = texelFetch(tDem, ii + ivec2(0, 1), 0).r, h11 = texelFetch(tDem, ii + ivec2(1, 1), 0).r;
      float hy = (fr.x + fr.y <= 1.0) ? h00 + (h10 - h00) * fr.x + (h01 - h00) * fr.y : h11 + (h01 - h11) * (1.0 - fr.x) + (h10 - h11) * (1.0 - fr.y);`;

// Atlas de impostores: cada fila é unha árbore modelo (especie x variante) vista desde NA azimutes
const NA = 8, NV = 2, CW = 128, CHT = 256;

export function buildVegetation(world, T, quality, renderer) {
  const broadCv = rgbaCanvas(T.LeafSet024), sprigCv = rgbaCanvas(T.LeafSet019);
  const atlas = { 0: makeAtlas('broad', broadCv, sprigCv), 1: makeAtlas('pine', broadCv, sprigCv), 2: makeAtlas('euc', broadCv, sprigCv) };
  const hAt = world.heightAt;
  const uniforms = { uSeason: world.uSeason };
  const DFAR = quality.high ? 280 : 180, DBUILD = DFAR + 60, DDROP = DFAR + 220;
  const lodUniforms = { uLodCamera: { value: new THREE.Vector3() }, uLodMode: { value: -1 } };
  const lodVertHead = 'uniform vec3 uLodCamera; uniform float uLodMode; varying float vNearWeight;';
  const lodWeight = `float lodDistance = length(vec3(lodCenter.x - uLodCamera.x, uLodCamera.y, lodCenter.y - uLodCamera.z));
      vNearWeight = uLodMode < -0.5 ? 1.0 - smoothstep(${DFAR - 20}.0, ${DFAR + 20}.0, lodDistance) : (uLodMode < 0.5 ? 1.0 : 0.0);`;
  const lodFragHead = `varying float vNearWeight;
    float lodHash() { return fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))); }`;
  const nearDiscard = '$\nif (lodHash() >= vNearWeight) discard;';

  const leafMat = sp => {
    const m = new THREE.MeshStandardMaterial({ map: atlas[sp], alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true, roughness: 0.8 });
    patch(m, {
      uniforms: { ...uniforms, ...lodUniforms },
      vertHead: 'attribute vec2 aW; varying vec2 vW;' + lodVertHead,
      vertBody: 'vW = aW; vec2 lodCenter = modelMatrix[3].xz;' + lodWeight,
      fragHead: 'varying vec2 vW; uniform vec4 uSeason;' + GLSL_HASH + lodFragHead,
      frag: {
        alphatest_fragment: nearDiscard,
        color_fragment: `$
          float rnd = fract(vW.y * 7.31);
          if (vW.y < 0.999) {
            vec3 autc = mix(vec3(0.62, 0.36, 0.08), vec3(0.48, 0.2, 0.06), rnd);
            float aut = uSeason.z * smoothstep(0.1, 0.7, rnd + uSeason.z * 0.4);
            diffuseColor.rgb = mix(diffuseColor.rgb, autc * (0.4 + dot(diffuseColor.rgb, vec3(0.8))), aut);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.1, 1.08, 0.8), uSeason.x * 0.4);
            if (h21(floor(gl_FragCoord.xy * 0.0) + vec2(rnd * 91.0, 3.0)) < uSeason.w * 0.8) discard;
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.05, 0.98, 0.8), uSeason.y * 0.25);`,
        normal_fragment_begin: '$\nnormal = normalize(vNormal);',
      },
    }, `leaf${sp}`);
    const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: atlas[sp], alphaTest: 0.5, side: THREE.DoubleSide });
    patch(d, { uniforms, vertHead: 'attribute vec2 aW;', vertBody: '' }, `leafd${sp}`);
    return [m, d];
  };
  const LM = [0, 1, 2].map(sp => leafMat(sp));
  const trunkMat = new THREE.MeshStandardMaterial({ map: T.Bark014.c, normalMap: T.Bark014.n, vertexColors: true, roughness: 0.95 });
  patch(trunkMat, {
    uniforms: lodUniforms,
    vertHead: lodVertHead,
    vertBody: 'vec2 lodCenter = modelMatrix[3].xz;' + lodWeight,
    fragHead: lodFragHead,
    frag: { alphatest_fragment: nearDiscard },
  }, 'treeTrunkLod');

  // --- Construtores por anaco ---------------------------------------------------
  const CH = world.CHUNK;
  const chunks = new Map();
  const getC = (x, z) => {
    const i = Math.floor(x / CH), j = Math.floor(z / CH), k = i + ',' + j;
    if (!chunks.has(k)) chunks.set(k, { i, j, trees: [], bushes: [], far: [], near: null, cx: (i + 0.5) * CH, cz: (j + 0.5) * CH });
    return chunks.get(k);
  };
  const newAcc = () => ({ near: [[], [], []].map(() => ({ p: [], n: [], uv: [], c: [], w: [] })), trunk: { p: [], n: [], uv: [], c: [] } });
  const geo = A => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(A.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(A.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(A.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(A.c, 3));
    if (A.w) g.setAttribute('aW', new THREE.Float32BufferAttribute(A.w, 2));
    return g;
  };
  const quad = (A, c, e1, e2, nrm, col, w, uv0 = [0, 0, 1, 1]) => {
    const v = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [c[0] + e1[0] * a + e2[0] * b, c[1] + e1[1] * a + e2[1] * b, c[2] + e1[2] * a + e2[2] * b]);
    const uvs = [[uv0[0], uv0[1]], [uv0[2], uv0[1]], [uv0[2], uv0[3]], [uv0[0], uv0[3]]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      A.p.push(...v[i]); A.n.push(...nrm(v[i])); A.uv.push(...uvs[i]); A.c.push(...col);
      A.w.push(w(v[i]), w.sp);
    }
  };
  const R = rng(777);
  const prism = (A, x0, y0, z0, x1, y1, z1, r0, r1, col, sides = 5) => {
    const d = [x1 - x0, y1 - y0, z1 - z0], L = Math.hypot(...d);
    const ax = d.map(v => v / L);
    let t = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = [ax[1] * t[2] - ax[2] * t[1], ax[2] * t[0] - ax[0] * t[2], ax[0] * t[1] - ax[1] * t[0]];
    const ul = Math.hypot(...u); u.forEach((v, i) => u[i] = v / ul);
    const w = [ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0]];
    const ring = (k, r, o) => { const a = k / sides * Math.PI * 2, cc = Math.cos(a), ss = Math.sin(a); const nn = [u[0] * cc + w[0] * ss, u[1] * cc + w[1] * ss, u[2] * cc + w[2] * ss]; return [[o[0] + nn[0] * r, o[1] + nn[1] * r, o[2] + nn[2] * r], nn]; };
    for (let k = 0; k < sides; k++) {
      const [a0, n0] = ring(k, r0, [x0, y0, z0]), [a1, n1] = ring(k + 1, r0, [x0, y0, z0]);
      const [b0] = ring(k, r1, [x1, y1, z1]), [b1] = ring(k + 1, r1, [x1, y1, z1]);
      const us = [k / sides * 2, (k + 1) / sides * 2];
      for (const [p, nn, uu, vv] of [[a0, n0, us[0], 0], [a1, n1, us[1], 0], [b1, n1, us[1], L / 1.5], [a0, n0, us[0], 0], [b1, n1, us[1], L / 1.5], [b0, n0, us[0], L / 1.5]]) {
        A.p.push(...p); A.n.push(...nn); A.uv.push(uu, vv); A.c.push(...col);
      }
    }
  };

  const edgeSplit = splitEdgeVegetation(world.edgeVeg || new Float32Array(0));
  const cat = (a, b) => { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  const TR = cat(world.trees, edgeSplit.trees);
  const SP = [
    { top: 0.45, cc: 0.62, rx: 0.9, ry: 0.4, cards: 14, size: 1.0, trunk: [0.36, 0.3, 0.26] },
    { top: 0.72, cc: 0.8, rx: 0.85, ry: 0.2, cards: 12, size: 0.95, trunk: [0.42, 0.27, 0.18] },
    { top: 0.8, cc: 0.68, rx: 0.85, ry: 0.28, cards: 22, size: 1.05, trunk: [1.15, 1.12, 1.05] },
  ];
  // cor LiDAR (sRGB 0-255) -> tinte suave sobre o atlas
  const tint = (r, g, b, x = 0, z = 0) => {
    const mt = macroTint(x, z);
    const l = [r, g, b].map((v, q) => Math.pow(Math.max(v, 1) / 255, 2.2) * mt[q]);
    const lum = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
    const k = Math.min(1.25, Math.max(0.65, lum / 0.07));
    return l.map(v => (0.65 + 0.35 * v / lum) * k);
  };
  // árbore de tarxetas (copa + tronco + pólas) no acumulador C
  // copa efectiva [raio, semialtura]: o LiDAR subestima o raio dos eucaliptos nas plantacións densas
  // (mediana 1,6 m en árbores de 26 m); dáselles unha copa proporcional á altura
  const crown = (h, r, sp) => sp === 2 ? [Math.max(r, h * 0.11), h * 0.22 + 0.5] : [r, Math.min(h * SP[sp].ry, r * 1.2) + 0.5];
  // (tk: grosor relativo do tronco; nos modelos dos impostores, máis fino porque o mipmap engórdao)
  const addTree = (C, x, z, y0, h, r0, sp, col, full, R, tk = 1) => {
    const S = SP[sp], [r, ry] = crown(h, r0, sp);
    const cy = y0 + h * S.cc, rx = r * S.rx;
    const tr = 0.1 + h * (sp === 2 ? 0.005 : 0.012), tt = tr * tk;
    prism(C.trunk, x, y0 - 0.3, z, x + (R() - 0.5) * 0.4, y0 + h * S.top + ry * 0.4, z + (R() - 0.5) * 0.4, tt, tt * 0.45, S.trunk);
    if (sp !== 1) for (let k = 0; k < 3; k++) {
      const a = R() * 6.283, yb = y0 + h * S.top * (0.8 + R() * 0.2);
      prism(C.trunk, x, yb, z, x + Math.cos(a) * rx * 0.6, cy + (R() - 0.2) * ry * 0.5, z + Math.sin(a) * rx * 0.6, tt * 0.45, tt * 0.15, S.trunk, 4);
    }
    const rnd = R();
    const w = v => Math.pow(Math.max(0, (v[1] - y0) / h), 1.5) * (sp === 2 ? 0.55 : 0.35);
    w.sp = sp + rnd * 0.9;
    const nrm = v => { const d = [(v[0] - x) / rx, (v[1] - cy) / ry * 0.7 + 0.35, (v[2] - z) / rx]; const l = Math.hypot(...d) || 1; return d.map(q => q / l); };
    const nCards = full ? S.cards : Math.ceil(S.cards * 0.6);
    const sz = Math.max(1.4, r * S.size) * (full ? 1 : 1.25);
    for (let k = 0; k < nCards; k++) {
      let px, py, pz, q;
      do { px = R() * 2 - 1; py = R() * 2 - 1; pz = R() * 2 - 1; q = px * px + py * py + pz * pz; } while (q > 1);
      const c = [x + px * rx * 0.75, cy + py * ry * 0.75, z + pz * rx * 0.75];
      const th = R() * 6.283, phi = (R() - 0.5) * 1.6;
      const e1 = [Math.cos(th) * sz / 2, 0, -Math.sin(th) * sz / 2];
      const e2 = [Math.sin(th) * Math.sin(phi) * sz / 2, Math.cos(phi) * sz / 2, Math.cos(th) * Math.sin(phi) * sz / 2];
      const ao = 0.55 + 0.45 * Math.sqrt(q);
      quad(C.near[sp], c, e1, e2, nrm, col.map(v => v * ao), w);
    }
    return tr;
  };

  // árbores modelo (tamaño mediano de cada especie) -> atlas de impostores
  const med = [[], [], []];
  for (let i = 0; i < TR.length; i += 8) med[TR[i + 4] | 0].push([Math.max(3, TR[i + 2]), Math.max(1.2, TR[i + 3])]);
  const tmpl = med.map(a => {
    if (!a.length) return [10, 3];
    const hs = a.map(v => v[0]).sort((p, q) => p - q), rs = a.map(v => v[1]).sort((p, q) => p - q);
    return [hs[hs.length >> 1], rs[rs.length >> 1]];
  });
  const frames = [];
  const bakeScene = new THREE.Scene();
  bakeScene.add(new THREE.AmbientLight(0xffffff, Math.PI));
  for (let sp = 0; sp < 3; sp++) for (let v = 0; v < NV; v++) {
    const A = newAcc(), [h0, r0] = tmpl[sp];
    addTree(A, 0, 0, 0, h0, r0, sp, [1, 1, 1], true, rng(101 + sp * 17 + v * 5), 0.6);
    let Rm = 0, y1 = 0, yb = 0;
    for (const P of [A.near[sp].p, A.trunk.p]) for (let j = 0; j < P.length; j += 3) {
      Rm = Math.max(Rm, Math.hypot(P[j], P[j + 2])); y1 = Math.max(y1, P[j + 1]); yb = Math.min(yb, P[j + 1]);
    }
    const f = { h0, r0, Rm: Rm * 1.04, y0: yb - 0.05, y1: y1 * 1.03, meshes: [] };
    // copa do modelo: centro e semialtura (a mesma fórmula que addTree)
    [f.re, f.ry] = crown(h0, r0, sp); f.cy = h0 * SP[sp].cc;
    f.vb = Math.min(0.9, Math.max(0.05, (f.cy - f.ry - f.y0) / (f.y1 - f.y0)));
    const add = (acc, m) => { if (acc.p.length) { const o = new THREE.Mesh(geo(acc), m); f.meshes.push(o); } };
    add(A.near[sp], LM[sp][0]); add(A.trunk, trunkMat);
    frames.push(f);
  }
  const ROWS = frames.length;
  const impRT = new THREE.WebGLRenderTarget(CW * NA, CHT * ROWS, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.SRGBColorSpace,
  });
  {
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear, prevCol = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
    renderer.setRenderTarget(impRT);
    // fondo transparente negro: a cor dos mipmaps queda premultiplicada polo alfa e desfaise no shader
    renderer.setClearColor(0x000000, 0); renderer.clear();
    renderer.autoClear = false;
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);
    frames.forEach((f, row) => {
      bakeScene.add(...f.meshes);
      Object.assign(cam, { left: -f.Rm, right: f.Rm, top: f.y1, bottom: f.y0 }); cam.updateProjectionMatrix();
      for (let k = 0; k < NA; k++) {
        const a = k / NA * Math.PI * 2;
        cam.position.set(Math.sin(a) * 150, 0, Math.cos(a) * 150); cam.lookAt(0, 0, 0);
        impRT.viewport.set(k * CW, row * CHT, CW, CHT); impRT.scissor.copy(impRT.viewport); impRT.scissorTest = true;
        renderer.setRenderTarget(impRT);
        renderer.render(bakeScene, cam);
      }
      bakeScene.remove(...f.meshes);
      for (const m of f.meshes) m.geometry.dispose();
    });
    impRT.viewport.set(0, 0, CW * NA, CHT * ROWS); impRT.scissorTest = false;
    renderer.setRenderTarget(prevRT); renderer.autoClear = prevAuto; renderer.setClearColor(prevCol, prevA);
  }
  impRT.texture.anisotropy = 4;
  // impostor: quad vertical virado á cámara; escolle a vista do atlas segundo o azimut
  const impMat = new THREE.MeshStandardMaterial({ map: impRT.texture, alphaTest: 0.5, roughness: 0.85 });
  patch(impMat, {
    uniforms: { uVb: { value: frames.map(f => f.vb) }, ...lodUniforms },
    vertHead: `attribute vec3 aP, aC; attribute vec4 aD; attribute vec2 aR; attribute float aNearReady; uniform float uVb[${ROWS}]; varying vec3 vTint; varying vec2 vQ; varying float vCrown, vFade, vSeed;` + lodVertHead,
    vertBody: `
      vec2 lodCenter = (floor(aP.xz / ${CH.toFixed(8)}) + 0.5) * ${CH.toFixed(8)};
      ${lodWeight}
      if (aNearReady < 0.5) vNearWeight = 0.0;
      vec2 tc = normalize(cameraPosition.xz - aP.xz + 1e-4);
      float elevation = atan(cameraPosition.y - aP.y, length(cameraPosition.xz - aP.xz));
      float topFade = smoothstep(radians(25.0), radians(45.0), elevation);
      vCrown = aR.x < 0.0 ? 1.0 : 0.0;
      vFade = vCrown > 0.5 ? topFade : 1.0 - topFade;
      vSeed = aR.y; vTint = aC;
      if (vCrown > 0.5) {
        vQ = vec2(position.x + 0.5, position.y);
        transformed = aP + vec3(position.x * aD.x, aD.y, (0.5 - position.y) * aD.x);
        vMapUv = vQ;
      } else {
        vec3 rgt = vec3(tc.y, 0.0, -tc.x);
        bool lo = position.y < 0.25, mi = position.y < 0.75;
        float ty = lo ? 0.0 : (mi ? uVb[int(aR.x + 0.5)] : 1.0);
        transformed = aP + rgt * (position.x * abs(aD.x)) + vec3(0.0, lo ? aD.y : (mi ? aD.z : aD.w), 0.0);
        float fl = sign(aD.x);
        float ang = (atan(tc.x, tc.y) - aR.y) * fl;
        float k = mod(floor(ang / 6.2831853 * ${NA}.0 + 0.5), ${NA}.0);
        float u = position.x + 0.5;
        if (fl < 0.0) u = 1.0 - u;
        vMapUv = vec2((k + u) / ${NA}.0, (aR.x + ty) / ${ROWS}.0);
        vQ = vec2(position.x + 0.5, ty);
      }`,
    fragHead: 'varying vec3 vTint; varying vec2 vQ; varying float vCrown, vFade, vSeed;' + lodFragHead,
    frag: {
      alphatest_fragment: '$\nif (lodHash() < vNearWeight) discard;',
      // mip algo máis fino: troncos e pólas non engordan ao lonxe
      map_fragment: `
        if (vCrown > 0.5) {
          vec2 p = (vQ - 0.5) * 2.0;
          float a = atan(p.y, p.x);
          float edge = 0.88 + 0.07 * sin(5.0 * a + vSeed) + 0.04 * cos(9.0 * a - vSeed);
          diffuseColor.a *= 1.0 - smoothstep(edge - 0.09, edge + 0.02, length(p));
          diffuseColor.rgb *= vec3(0.12, 0.22, 0.07) * (0.92 + 0.08 * sin(vSeed));
        } else {
          diffuseColor *= texture2D(map, vMapUv, -0.5);
        }`,
      color_fragment: '$\nif (vCrown > 0.5) diffuseColor.rgb *= vTint; else diffuseColor.rgb = diffuseColor.rgb / max(diffuseColor.a, 0.02) * vTint;',
      // compensa a perda de cobertura do alfa nos mipmaps (as copas non se esfarelan ao lonxe)
      alphamap_fragment: `$
        if (vCrown < 0.5) { vec2 dx = dFdx(vMapUv * vec2(${CW * NA}.0, ${CHT * ROWS}.0)), dy = dFdy(vMapUv * vec2(${CW * NA}.0, ${CHT * ROWS}.0));
          float mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))) - 0.5);
          diffuseColor.a *= 1.0 + 0.12 * mip; }
        float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy) + vec2(37.0, 71.0), vec2(0.06711056, 0.00583715))));
        if (vFade <= dither) discard;`,
      // normal aproximada: sobre todo cara arriba (as follas próximas iluminan por todos os lados,
      // non só pola cara que mira á cámara), aberta aos lados
      normal_fragment_begin: `$
        { vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          vec3 rgV = normalize(cross(upV, vec3(0.0, 0.0, 1.0)));
          normal = vCrown > 0.5 ? upV : normalize(vec3(0.0, 0.0, 0.4) + rgV * (vQ.x - 0.5) * 0.9 + upV * (0.7 + (vQ.y - 0.6) * 0.4)); }`,
    },
  }, 'treeImp');
  const impQuad = new THREE.PlaneGeometry(1, 1, 1, 2).translate(0, 0.5, 0);

  const trunksList = [];
  for (let i = 0; i < TR.length; i += 8) {
    const x = TR[i], z = TR[i + 1], h = Math.max(3, TR[i + 2]), r = Math.max(1.2, TR[i + 3]), sp = TR[i + 4] | 0;
    const col = tint(TR[i + 5], TR[i + 6], TR[i + 7], x, z);
    const y0 = hAt(x, z), C = getC(x, z);
    C.trees.push(i);
    trunksList.push([x, z, 0.2 + h * (sp === 2 ? 0.005 : 0.012)]);  // raio do tronco (como addTree) + 0,1
    // lonxe: un impostor (fila = especie + variante; orientación e espello aleatorios).
    // En vertical son dúas partes: o tronco escala coa altura e a copa co seu tamaño
    const row = sp * NV + Math.floor(R() * NV), f = frames[row], S = SP[sp];
    const cy = h * S.cc, [re, ry] = crown(h, r, sp), sr = ry / f.ry;
    C.far.push(x, y0, z, 2 * f.Rm * (re / f.re) * (R() < 0.5 ? -1 : 1), f.y0, Math.max(0.3, cy - ry), cy + (f.y1 - f.cy) * sr, row, R() * Math.PI * 2, ...col);
    appendAerialCrown(C.far, re * S.rx, cy + ry * 0.65);
  }
  // arbustos
  const BU = cat(world.bushes, edgeSplit.bushes);
  for (let i = 0; i < BU.length; i += 6) getC(BU[i], BU[i + 1]).bushes.push(i);

  // Xeometría próxima (tarxetas e troncos) dun anaco: cónstrúe se só cando a cámara se achega
  const buildNear = C => {
    const A = newAcc(), Rn = rng(1000 + (C.i + 512) * 1024 + (C.j + 512));
    for (const i of C.trees) {
      const x = TR[i], z = TR[i + 1], h = Math.max(3, TR[i + 2]), r = Math.max(1.2, TR[i + 3]), sp = TR[i + 4] | 0;
      addTree(A, x, z, hAt(x, z), h, r, sp, tint(TR[i + 5], TR[i + 6], TR[i + 7], x, z), quality.high, Rn);
    }
    for (const i of C.bushes) {
      const x = BU[i], z = BU[i + 1], h = Math.max(0.6, Math.min(3.5, BU[i + 2]));
      const col = tint(BU[i + 3], BU[i + 4], BU[i + 5], x, z);
      const y0 = hAt(x, z), wd = h * 0.8 + 0.5, rnd = Rn();
      const w = v => Math.max(0, (v[1] - y0) / h) * 0.12; w.sp = rnd * 0.9;
      const nrm = v => { const d = [v[0] - x, (v[1] - y0 - h * 0.3) + 0.5, v[2] - z]; const l = Math.hypot(...d) || 1; return d.map(q => q / l); };
      const nc = quality.high ? 3 : 2;
      for (let k = 0; k < nc; k++) {
        const th = k * Math.PI / nc + rnd * 3;
        quad(A.near[0], [x, y0 + h * 0.48, z], [Math.cos(th) * wd / 2, 0, -Math.sin(th) * wd / 2], [0, h * 0.55, 0], nrm, col, w);
      }
    }
    const near = new THREE.Group();
    near.position.set(C.cx, 0, C.cz);
    for (let sp = 0; sp < 3; sp++) {
      if (A.near[sp].p.length) {
        const m = new THREE.Mesh(geo(A.near[sp]).translate(-C.cx, 0, -C.cz), LM[sp][0]);
        m.customDepthMaterial = LM[sp][1]; m.castShadow = false; m.receiveShadow = true; near.add(m);
      }
    }
    if (A.trunk.p.length) {
      const m = new THREE.Mesh(geo(A.trunk).translate(-C.cx, 0, -C.cz), trunkMat); m.castShadow = false; m.receiveShadow = true; near.add(m);
    }
    return near;
  };

  const group = new THREE.Group();
  const CL = [...chunks.values()];
  for (const C of CL) {
    if (C.far.length) {
      const F = C.far, n = F.length / 12, g = new THREE.InstancedBufferGeometry();
      g.index = impQuad.index;
      for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, impQuad.attributes[k]);
      const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(F), 12);
      g.setAttribute('aP', new THREE.InterleavedBufferAttribute(ib, 3, 0));
      g.setAttribute('aD', new THREE.InterleavedBufferAttribute(ib, 4, 3));
      g.setAttribute('aR', new THREE.InterleavedBufferAttribute(ib, 2, 7));
      g.setAttribute('aC', new THREE.InterleavedBufferAttribute(ib, 3, 9));
      C.nearReady = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      g.setAttribute('aNearReady', C.nearReady);
      g.instanceCount = n;
      let y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < n; i++) { y0 = Math.min(y0, F[i * 12 + 1]); y1 = Math.max(y1, F[i * 12 + 1] + F[i * 12 + 6]); }
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(C.cx, (y0 + y1) / 2, C.cz), Math.hypot(CH * 0.72 + 15, (y1 - y0) / 2));
      C.farMesh = new THREE.Mesh(g, impMat);
      group.add(C.farMesh);
    }
    C.far = null;
  }
  // near: tarxetas cando o anaco est\u00e1 a menos de DFAR (se xa est\u00e1 constru\u00eddo); se non, impostores
  const setNear = (C, distance) => {
    const visible = lodVisibility(distance, DFAR, !!C.near, forced);
    if (C.near) C.near.visible = visible.near;
    if (C.farMesh) C.farMesh.visible = visible.far;
  };
  const setReady = (C, ready) => {
    if (C.nearReady) {
      C.nearReady.array.fill(ready ? 1 : 0);
      C.nearReady.needsUpdate = true;
    }
  };
  const dropNear = C => {
    setReady(C, false);
    group.remove(C.near);
    for (const m of C.near.children) m.geometry.dispose();
    C.near = null;
  };
  const ensureNear = C => {
    if (!C.near) {
      C.near = buildNear(C); group.add(C.near);
      C.near.updateWorldMatrix(true, true);
      setReady(C, true);
    }
    return C.near;
  };
  let forced = -1;  // probas: 0 = s\u00fó tarxetas, 1 = s\u00fó impostores
  function stream(camPos, budget) {
    const t0 = performance.now();
    const want = [];
    for (const C of CL) {
      const d = Math.hypot(C.cx - camPos.x, camPos.y, C.cz - camPos.z);
      if (C.near && d > DDROP) dropNear(C);
      if (!C.near && d < DBUILD) want.push([d, C]);
      setNear(C, d);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [d, C] of want) {
      ensureNear(C); setNear(C, d);
      if (performance.now() - t0 > budget) break;
    }
  }

  // --- Herba instanciada arredor da cámara -----------------------------------------
  const blade = new THREE.BufferGeometry();
  {
    const p = [], n = [];
    for (let b = 0; b < 3; b++) {
      const a = b * 2.1, c = Math.cos(a), s = Math.sin(a), ox = (b - 1) * 0.07, oz = ((b * 7) % 3 - 1) * 0.06;
      const pts = [[-0.035, 0], [0.035, 0], [-0.022, 0.22], [0.022, 0.22], [0, 0.42 + b * 0.05]];
      const V = pts.map(([x, y]) => [ox + x * c, y, oz + x * s]);
      for (const i of [0, 1, 3, 0, 3, 2, 2, 3, 4]) { p.push(...V[i]); n.push(0, 1, 0); }
    }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    blade.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  }
  const NG = quality.high ? 60000 : 16000, GS = quality.high ? 56 : 36;
  const ig = new THREE.InstancedBufferGeometry();
  ig.index = null;
  ig.setAttribute('position', blade.attributes.position);
  ig.setAttribute('normal', blade.attributes.normal);
  const off = new Float32Array(NG * 3);
  for (let i = 0; i < NG; i++) { off[i * 3] = R() * GS; off[i * 3 + 1] = R() * GS; off[i * 3 + 2] = R(); }
  ig.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 3));
  ig.instanceCount = NG;
  const gU = { uC: { value: new THREE.Vector2() }, uS: { value: GS }, tDem: { value: world.demTex }, tCover: { value: null }, tLand: { value: null }, tNear: { value: null }, uCrop: world.uCrop,
    uDemI: { value: new THREE.Vector4(world.GS, world.I0, world.J0, 0) }, uWorld: { value: new THREE.Vector2(world.W, world.H) }, ...uniforms };
  const grassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide });
  patch(grassMat, {
    uniforms: gU,
    vertHead: 'attribute vec3 aOff; uniform vec2 uC, uWorld; uniform float uS; uniform sampler2D tDem, tCover, tLand, tNear; uniform vec4 uDemI, uCrop; varying float vG, vR; varying vec3 vMac;',
    vertBody: `
      vec2 o = aOff.xy;
      vec2 wp = o + uS * floor((uC - o) / uS + 0.5);
      vec2 f = wp / uDemI.x + uDemI.yz; vec2 fi = floor(f), fr = f - fi; ivec2 ii = ivec2(fi);
      float h00 = texelFetch(tDem, ii, 0).r, h10 = texelFetch(tDem, ii + ivec2(1, 0), 0).r;
      float h01 = texelFetch(tDem, ii + ivec2(0, 1), 0).r, h11 = texelFetch(tDem, ii + ivec2(1, 1), 0).r;
      float hy = (fr.x + fr.y <= 1.0) ? h00 + (h10 - h00) * fr.x + (h01 - h00) * fr.y : h11 + (h01 - h11) * (1.0 - fr.x) + (h10 - h11) * (1.0 - fr.y);
      vec4 cov = textureLod(tCover, (wp + 0.5 * uWorld) / uWorld, 0.0);
      float dens = smoothstep(0.3, 0.65, cov.r + cov.g * 0.4) * (1.0 - smoothstep(0.15, 0.35, cov.a));
      // usos SIGPAC: sen herba na terra labrada nin no restrollo; menos no mato
      float lc = floor(textureLod(tLand, (wp + 0.5 * uWorld) / uWorld, 0.0).r * 255.0 + 0.5);
      if (lc == 2.0 || lc == 4.0) dens *= (1.0 - uCrop.x) * (1.0 - uCrop.z);
      else if (lc == 5.0) dens *= 0.6;
      // preto das casas: herba segada (máis curta e rala), e menos no mato
      float hn = textureLod(tNear, (wp + 0.5 * uWorld) / uWorld, 0.0).g;
      float mown = smoothstep(0.08, 0.4, hn);
      dens *= 1.0 - 0.45 * mown * (lc == 5.0 ? 1.0 : 0.5);
      // variación cromática macro (~120 m)
      vec2 mq = wp / 120.0, mi = floor(mq), mf = mq - mi; mf = mf * mf * (3.0 - 2.0 * mf);
      float mh = mix(mix(fract(sin(dot(mi, vec2(12.9, 78.2))) * 43758.5), fract(sin(dot(mi + vec2(1.0, 0.0), vec2(12.9, 78.2))) * 43758.5), mf.x),
                     mix(fract(sin(dot(mi + vec2(0.0, 1.0), vec2(12.9, 78.2))) * 43758.5), fract(sin(dot(mi + vec2(1.0, 1.0), vec2(12.9, 78.2))) * 43758.5), mf.x), mf.y) - 0.5;
      vMac = vec3(1.0 + mh * 0.3, 1.0 + mh * 0.12, 1.0 - mh * 0.25) * mix(vec3(1.0), vec3(1.08, 1.1, 0.95), mown);
      float d = length(wp - uC);
      float s = dens * (1.0 - 0.5 * mown) * (1.0 - smoothstep(uS * 0.3, uS * 0.5, d)) * (0.6 + 0.8 * aOff.z);
      float ang = aOff.z * 6.283; float ca = cos(ang), sa = sin(ang);
      vec3 bp = vec3(ca * transformed.x - sa * transformed.z, transformed.y * s, sa * transformed.x + ca * transformed.z);
      float bend = transformed.y * transformed.y * 4.0 * s;
      bp.x += (aOff.z - 0.5) * 0.08 * bend;
      transformed = vec3(wp.x, hy - 0.02, wp.y) + bp;
      vG = transformed.y > -1e9 ? clamp(bp.y / 0.45, 0.0, 1.0) : 0.0; vR = aOff.z;`,
    fragHead: 'varying float vG, vR; varying vec3 vMac; uniform vec4 uSeason;',
    frag: {
      color_fragment: `$
        vec3 gc = mix(vec3(0.05, 0.09, 0.025), vec3(0.2, 0.28, 0.08), vG);
        gc *= 0.8 + 0.4 * vR;
        gc = mix(gc, gc * vec3(1.35, 1.1, 0.65), uSeason.y * 0.5 + uSeason.z * 0.3);
        diffuseColor.rgb = gc * vMac;`,
      normal_fragment_begin: '$\nnormal = normalize(vNormal);',
    },
  }, 'grass-static');
  const grass = new THREE.Mesh(ig, grassMat);
  grass.frustumCulled = false; grass.receiveShadow = true;
  group.add(grass);

  // Sotobosque próximo: fento no chan do bosque, toxo no mato, silvas nas bordas do bosque.
  // Mesma técnica ca a herba: retícula que se despraza coa cámara e filtra por cobertura/uso.
  const under = new THREE.BufferGeometry();
  {
    const p = [], u = [], n = [];
    for (let q = 0; q < 3; q++) {
      const a = q * Math.PI / 3, c = Math.cos(a) * 0.5, s = Math.sin(a) * 0.5;
      const V = [[-c, 0, -s, 0, 0], [c, 0, s, 1, 0], [c, 1, s, 1, 1], [-c, 1, -s, 0, 1]];
      for (const i of [0, 1, 2, 0, 2, 3]) { p.push(...V[i].slice(0, 3)); u.push(V[i][3], V[i][4]); n.push(0, 1, 0); }
    }
    under.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    under.setAttribute('aUv', new THREE.Float32BufferAttribute(u, 2));
    under.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  }
  const NU = quality.high ? 9000 : 2500, US = quality.high ? 140 : 90;
  const iu = new THREE.InstancedBufferGeometry();
  for (const k of ['position', 'aUv', 'normal']) iu.setAttribute(k, under.attributes[k]);
  const uoff = new Float32Array(NU * 3);
  for (let i = 0; i < NU; i++) { uoff[i * 3] = R() * US; uoff[i * 3 + 1] = R() * US; uoff[i * 3 + 2] = R(); }
  iu.setAttribute('aOff', new THREE.InstancedBufferAttribute(uoff, 3));
  iu.instanceCount = NU;
  const uU = { ...gU, uS: { value: US }, tUnder: { value: makeUnderAtlas() } };
  const underMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
  patch(underMat, {
    uniforms: uU,
    vertHead: 'attribute vec3 aOff; attribute vec2 aUv; uniform vec2 uC, uWorld; uniform float uS; uniform sampler2D tDem, tCover, tLand, tNear; uniform vec4 uDemI; varying vec2 vU; varying float vR, vY;',
    vertBody: `
      vec2 o = aOff.xy;
      vec2 wp = o + uS * floor((uC - o) / uS + 0.5);
      ${DEM_HY}
      vec2 wu = (wp + 0.5 * uWorld) / uWorld, px = 3.0 / uWorld;
      vec4 cov = textureLod(tCover, wu, 0.0);
      vec4 c1 = textureLod(tCover, wu + vec2(px.x, 0.0), 0.0), c2 = textureLod(tCover, wu - vec2(px.x, 0.0), 0.0);
      vec4 c3 = textureLod(tCover, wu + vec2(0.0, px.y), 0.0), c4 = textureLod(tCover, wu - vec2(0.0, px.y), 0.0);
      float edge = smoothstep(0.25, 0.6, max(max(c1.g, c2.g), max(c3.g, c4.g)) - min(min(c1.g, c2.g), min(c3.g, c4.g)));
      float pav = max(cov.a, max(max(c1.a, c2.a), max(c3.a, c4.a)));
      float lc = floor(textureLod(tLand, wu, 0.0).r * 255.0 + 0.5);
      // fento só dentro do bosque continuo (non baixo unha árbore illada nun prado ou xardín)
      float gmin = min(cov.g, min(min(c1.g, c2.g), min(c3.g, c4.g)));
      float wF = smoothstep(0.45, 0.85, gmin) * 0.8;
      float wG = lc == 5.0 ? 0.6 : (lc == 7.0 ? 0.25 * (1.0 - cov.g) : 0.0);
      float wB = edge * (lc == 0.0 ? 0.35 : 0.8);
      if ((lc > 0.5 && lc < 4.5) || lc == 6.0) { wF = 0.0; wG = 0.0; wB *= lc == 1.0 ? 0.5 : 0.0; }
      float k = (1.0 - smoothstep(0.05, 0.25, pav)) * (1.0 - smoothstep(0.3, 0.6, cov.b));
      // xardíns e curros: nada de fento nin silva a menos de ~10 m das casas
      k *= 1.0 - smoothstep(0.08, 0.4, textureLod(tNear, wu, 0.0).g);
      wF *= k; wG *= k; wB *= k;
      float wt = wF + wG + wB, r = aOff.z, r2 = fract(r * 53.17);
      float typ = r2 * wt < wF ? 0.0 : (r2 * wt < wF + wG ? 1.0 : 2.0);
      float s = step(r, min(wt, 0.9)) * (1.0 - smoothstep(uS * 0.3, uS * 0.5, length(wp - uC)));
      float scaleSeed = fract(r * 17.3);
      float cardScale = 0.7 + 0.6 * scaleSeed;
      vec2 sz = (typ == 0.0 ? vec2(1.3, 1.1) : typ == 1.0 ? vec2(1.3, 1.25) : vec2(1.8, 1.0)) * cardScale * s;
      float ang = fract(r * 7.77) * 6.283, ca = cos(ang), sa = sin(ang);
      vec3 bp = vec3((ca * transformed.x - sa * transformed.z) * sz.x, transformed.y * sz.y, (sa * transformed.x + ca * transformed.z) * sz.x);
      transformed = vec3(wp.x, hy - 0.05, wp.y) + bp;
      vU = vec2((typ + aUv.x) / 3.0, aUv.y); vR = r2; vY = aUv.y;`,
    fragHead: 'uniform sampler2D tUnder; varying vec2 vU; varying float vR, vY;',
    frag: {
      color_fragment: `$
        vec4 tu = texture(tUnder, vU);
        if (tu.a < 0.5) discard;
        diffuseColor.rgb = tu.rgb * (0.5 + 0.5 * vY) * (0.85 + 0.3 * vR);`,
      normal_fragment_begin: '$\nnormal = normalize(vNormal);',
    },
  }, 'under-static');
  const understory = new THREE.Mesh(iu, underMat);
  understory.frustumCulled = false; understory.receiveShadow = true;
  group.add(understory);

  return {
    group, grass, understory, trunks: trunksList, impostors: impRT,
    nightLight: createMaterialNightLight([...LM.map(material => material[0]), trunkMat, impMat, grassMat, underMat]),
    setCover(tex, land) { gU.tCover.value = tex; gU.tLand.value = land; },
    setNear(tex) { gU.tNear.value = tex; },
    // Diagnóstico estable: le os valores reais dos uniforms do sotobosque (uU/gU) sen
    // depender da API interna do renderer nin do material compilado. `uU.uC` é a mesma
    // referencia que `gU.uC` (a retícula desprazada coa cámara).
    diagnostics: {
      understoryScale: () => uU.uS.value,
      gridCenter: () => ({ x: gU.uC.value.x, z: gU.uC.value.y }),
      lod: () => ({
        transitionWidth: LOD_TRANSITION_WIDTH,
        nearCount: CL.filter(C => C.near && C.near.visible).length,
        farCount: CL.filter(C => C.farMesh && C.farMesh.visible).length,
        transitionCount: CL.filter(C => C.near && C.near.visible && C.farMesh && C.farMesh.visible).length,
        unbuiltFallback: CL.filter(C => !C.near && C.farMesh && C.farMesh.visible).length,
      }),
    },
    update(camPos) { gU.uC.value.set(camPos.x, camPos.z); lodUniforms.uLodCamera.value.copy(camPos); stream(camPos, 4); },
    // probas de rendemento: -1 normal, 0 tarxetas, 1 impostores
    force(l) { forced = l; lodUniforms.uLodMode.value = l; },
    // grupos de tarxetas (constrúeos se falta) dos anacos a menos de r do punto (exportación)
    nearIn(x, z, r) { return CL.filter(C => Math.hypot(C.cx - x, C.cz - z) < r + CH).map(ensureNear); },
  };
}
