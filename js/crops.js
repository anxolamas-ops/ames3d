import * as THREE from 'three';
import { patch, rng } from './util.js';
import { createMaterialNightLight } from './building-night-light.mjs';

// Millo en 3D (só calidade alta): tarxetas verticais ao longo dos sucos nos recintos de millo do SIGPAC.
// A altura segue o calendario (uMaize.x) e amarelea ao madurar (uMaize.y); de lonxe fica só a textura do terreo.
export function buildCrops(world, land, obstacles) {
  const { W, H } = world;
  const img = land.image, NX = img.width, NZ = img.height, sx = W / NX, sz = H / NZ;
  const cv = document.createElement('canvas');
  cv.width = NX; cv.height = NZ;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const L = g.getImageData(0, 0, NX, NZ).data;
  // máscara de obstáculos (edificios, troncos e copas) no mesmo reticulado
  g.clearRect(0, 0, NX, NZ);
  g.fillStyle = g.strokeStyle = '#fff'; g.lineWidth = 3;
  const tx = x => (x + W / 2) / sx, tz = z => (z + H / 2) / sz;
  for (const p of obstacles.polys) {
    g.beginPath();
    p.forEach(([x, z], i) => (i ? g.lineTo(tx(x), tz(z)) : g.moveTo(tx(x), tz(z))));
    g.closePath(); g.fill(); g.stroke();
  }
  for (const [x, z, r] of obstacles.circles) { g.beginPath(); g.arc(tx(x), tz(z), r / sx, 0, 7); g.fill(); }
  const M = g.getImageData(0, 0, NX, NZ).data;

  const ROW = 0.75, SEG = 1.6, CH = 64;
  const chunks = new Map();
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const o = (j * NX + i) * 4;
    if (L[o + 3] < 128 || L[o] !== 2 || M[o] > 0) continue;
    const an = L[o + 2] / 255 * Math.PI, ca = Math.cos(an), sa = Math.sin(an);
    const x0 = i * sx - W / 2, z0 = j * sz - H / 2, cx = x0 + sx / 2, cz = z0 + sz / 2;
    // retícula da parcela: filas cada ROW (eixe rn), tramos cada SEG (eixe rd); só os centros dentro deste texel
    const acr = -sa * cx + ca * cz, alo = ca * cx + sa * cz;
    for (let k = Math.floor((acr - 1) / ROW); k <= Math.ceil((acr + 1) / ROW); k++)
      for (let m = Math.floor((alo - 1) / SEG); m <= Math.ceil((alo + 1) / SEG); m++) {
        const a = (k + 0.5) * ROW, b = (m + 0.5 * (k & 1)) * SEG;
        const px = ca * b - sa * a, pz = sa * b + ca * a;
        if (px < x0 || px >= x0 + sx || pz < z0 || pz >= z0 + sz) continue;
        const key = Math.floor(px / CH) + ',' + Math.floor(pz / CH);
        if (!chunks.has(key)) chunks.set(key, []);
        chunks.get(key).push(px, pz, an);
      }
  }

  // textura: varias plantas por tarxeta (talo, follas en arco, pendón e mazaroca)
  const tc = document.createElement('canvas');
  tc.width = 256; tc.height = 512;
  const t = tc.getContext('2d');
  const TR = rng(5);
  for (let p = 0; p < 9; p++) {
    const x = 14 + p * 28 + (TR() - 0.5) * 10, top = 30 + TR() * 50;
    t.strokeStyle = '#5f7f2a'; t.lineWidth = 4;
    t.beginPath(); t.moveTo(x, 512); t.lineTo(x + (TR() - 0.5) * 6, top); t.stroke();
    for (let l = 0; l < 9; l++) {
      const y = 500 - l * (440 - top) / 9 - TR() * 20, dir = (l + p) & 1 ? 1 : -1, len = 40 + TR() * 45;
      t.strokeStyle = `rgb(${70 + TR() * 40},${105 + TR() * 45},${35 + TR() * 20})`; t.lineWidth = 5 + TR() * 3;
      t.beginPath(); t.moveTo(x, y);
      t.quadraticCurveTo(x + dir * len * 0.6, y - 30 - TR() * 20, x + dir * len, y + 10 + TR() * 30); t.stroke();
    }
    t.strokeStyle = '#b8a060'; t.lineWidth = 2;
    for (let s = 0; s < 5; s++) { t.beginPath(); t.moveTo(x, top); t.lineTo(x + (s - 2) * 7, top - 18 - TR() * 12); t.stroke(); }
    t.fillStyle = '#9a9a55';
    t.beginPath(); t.ellipse(x + 5, 300 + TR() * 40, 5, 22, 0.2, 0, 7); t.fill();
  }
  const tex = new THREE.CanvasTexture(tc);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;

  const uM = { uMaize: world.uMaize };
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 });
  patch(mat, {
    uniforms: uM,
    vertHead: 'attribute float aH; uniform vec2 uMaize; varying float vY;',
    vertBody: `
      float hh = aH * uMaize.x;
      vec4 wq = modelMatrix * vec4(transformed, 1.0);
      float dcam = length(wq.xz - cameraPosition.xz);
      hh *= 1.0 - smoothstep(230.0, 300.0, dcam);
      float top = uv.y;
      transformed.y += top * hh;
      vY = top;`,
    fragHead: 'uniform vec2 uMaize; varying float vY;',
    frag: {
      color_fragment: `$
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.55, 1.2, 0.55), uMaize.y);
        diffuseColor.rgb *= 0.55 + 0.45 * vY;`,
      normal_fragment_begin: '$\nnormal = normalize(mix(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, 0.6));',
    },
  }, 'maize-static');

  const group = new THREE.Group();
  let cards = 0;
  const build = pts => {
    const n = pts.length / 3;
    const R = rng(77 + n);
    // tarxeta ao longo da fila + media tarxeta cruzada (para que non desapareza de fronte)
    const pos = new Float32Array(n * 8 * 3), uv = new Float32Array(n * 8 * 2), ah = new Float32Array(n * 8), nr = new Float32Array(n * 8 * 3);
    const idx = new Uint32Array(n * 12);
    for (let c = 0; c < n; c++) {
      const x = pts[c * 3], z = pts[c * 3 + 1], an = pts[c * 3 + 2] + (R() - 0.5) * 0.12;
      const y = world.heightAt(x, z) - 0.15, h = 2.3 + R() * 0.6, u0 = R() < 0.5 ? 0 : 1;
      const quads = [[Math.cos(an), Math.sin(an), SEG * 0.6], [-Math.sin(an), Math.cos(an), 0.35]];
      quads.forEach(([dx, dz, hw], qi) => {
        const v = (c * 8 + qi * 4);
        const P = [[x - dx * hw, z - dz * hw, 0], [x + dx * hw, z + dz * hw, 0], [x + dx * hw, z + dz * hw, 1], [x - dx * hw, z - dz * hw, 1]];
        const us = qi ? [0.35, 0.65] : [u0, 1 - u0];
        P.forEach(([px, pz, top], s) => {
          pos.set([px, y, pz], (v + s) * 3);
          uv.set([s === 0 || s === 3 ? us[0] : us[1], top], (v + s) * 2);
          nr.set([dz, 0, -dx], (v + s) * 3);
          ah[v + s] = h;
        });
        idx.set([v, v + 1, v + 2, v, v + 2, v + 3], c * 12 + qi * 6);
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aH', new THREE.BufferAttribute(ah, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    geo.boundingSphere.radius += 3; geo.boundingSphere.center.y += 1.3;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  };
  // anacos: centro e puntos; a malla constrúe se ao achegarse e líbrase ao afastarse
  const CL = [...chunks.entries()].map(([k, pts]) => {
    const [i, j] = k.split(',').map(Number);
    cards += pts.length / 3;
    return { cx: (i + 0.5) * CH, cz: (j + 0.5) * CH, pts: new Float32Array(pts), mesh: null };
  });
  console.log('millo 3D:', cards, 'tarxetas en', CL.length, 'anacos');
  const DV = 330, DB = DV + 40, DD = DV + 150;

  return {
    group, cards,
    nightLight: createMaterialNightLight([mat]),
    update(camPos) {
      const on = world.uMaize.value.x > 0.02;
      const t0 = performance.now();
      for (const C of CL) {
        const d = Math.hypot(C.cx - camPos.x, C.cz - camPos.z);
        if (C.mesh && (d > DD || !on)) { group.remove(C.mesh); C.mesh.geometry.dispose(); C.mesh = null; }
        if (!C.mesh && on && d < DB && performance.now() - t0 < 3) { C.mesh = build(C.pts); group.add(C.mesh); }
        if (C.mesh) C.mesh.visible = d < DV;
      }
    },
  };
}
