import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const loader = new THREE.TextureLoader();
let ktx2 = null, ktxManifest = {};

// Activa as texturas comprimidas KTX2 (ktx2/, xeradas con ktx2_prep.py). Sen soporte, quedan os JPG/PNG.
export async function initKTX2(renderer) {
  if (new URLSearchParams(location.search).has('noktx')) return;
  try {
    ktxManifest = await (await fetch('ktx2/manifest.json')).json();
    ktx2 = new KTX2Loader().setTranscoderPath('vendor/three/examples/jsm/libs/basis/').detectSupport(renderer);
  } catch (e) {
    console.warn('KTX2 non dispoñible', e);
    ktx2 = null;
  }
}

function finish(t, srgb, repeat) {
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// Carga unha textura de textures/ (ambientCG CC0) e devolve unha promesa
export function loadTex(name, { srgb = true, repeat = true, ext = 'jpg', dir = 'textures/', raw = false } = {}) {
  const key = dir + name, m = ktxManifest[key];
  const jpg = () => loader.loadAsync(`${dir}${name}.${ext}`).then(t => {
    t.userData.mimeType = 'image/jpeg';
    return finish(t, srgb, repeat);
  });
  if (!ktx2 || !m || raw) return jpg();
  return ktx2.loadAsync(`ktx2/${key}.ktx2`).then(t => {
    t.userData.mean = m.mean;
    return finish(t, srgb, repeat);
  }, e => {
    console.warn('KTX2 fallou, uso', ext, key, e);
    return jpg();
  });
}

// Cor media dunha textura (en espazo lineal), para modular sen cambiar o ton
export function meanColor(tex) {
  if (tex.userData.mean) {
    const [r, g, b] = tex.userData.mean;
    const col = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
    return new THREE.Vector3(col.r, col.g, col.b);
  }
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(tex.image, 0, 0, 8, 8);
  const d = g.getImageData(0, 0, 8, 8).data;
  const s = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k];
  const col = new THREE.Color().setRGB(s[0] / 64 / 255, s[1] / 64 / 255, s[2] / 64 / 255, THREE.SRGBColorSpace);
  return new THREE.Vector3(col.r, col.g, col.b);
}

export function srgb(hex) {
  const c = new THREE.Color();
  c.setStyle('#' + hex, THREE.SRGBColorSpace);
  return c;
}

// Pseudoaleatorio determinista
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// UV en metros segundo a orientación dominante da cara (para pedra, madeira...)
export function worldUV(g, scale = 1) {
  const p = g.attributes.position, n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / scale; uv[i * 2 + 1] = v / scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// Xeometría lista para fusionar: sen índice, só position/normal/uv, colocada no mundo
export function place(g, x, y, z, rotY = 0, uvScale = 1) {
  return placeM(g, new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z), uvScale);
}

// Igual ca place pero cunha matriz calquera; keepUV conserva as UV propias da xeometría
export function placeM(g, m, uvScale = 1, keepUV = false) {
  const out = (g.index ? g.toNonIndexed() : g.clone()).applyMatrix4(m);
  const keep = keepUV ? ['position', 'normal', 'uv'] : ['position', 'normal'];
  for (const k of Object.keys(out.attributes)) if (!keep.includes(k)) out.deleteAttribute(k);
  return keepUV ? out : worldUV(out, uvScale);
}

// Cilindro (ou prisma) entre dous puntos 3D
const _Y = new THREE.Vector3(0, 1, 0);
export function segment(a, b, r, sides = 6) {
  const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), len = d.length();
  const m = new THREE.Matrix4().compose(A.addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(_Y, d.normalize()), new THREE.Vector3(1, 1, 1));
  return placeM(new THREE.CylinderGeometry(r, r, len, sides, 1, true), m);
}

// Cuadrilátero plano a,b,c,d (orde antihoraria vista desde fóra)
export function quad(a, b, c, d) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  g.computeVertexNormals();
  return worldUV(g);
}

export function box(w, h, d) { return new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0); }

export function inPoly(x, z, p) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) ins = !ins;
  return ins;
}

// Inxecta código nun material estándar mantendo luces, sombras, néboa e IBL
export function patch(mat, { uniforms = {}, vertHead = '', vertBody = '', vert = {}, fragHead = '', frag = {} }, key) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', () => '#include <common>\n' + vertHead)
      .replace('#include <begin_vertex>', () => '#include <begin_vertex>\n' + vertBody);
    for (const [chunk, code] of Object.entries(vert))
      sh.vertexShader = sh.vertexShader.replace(`#include <${chunk}>`, () => code.replace('$', `#include <${chunk}>`));
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', () => '#include <common>\n' + fragHead);
    for (const [chunk, code] of Object.entries(frag))
      sh.fragmentShader = sh.fragmentShader.replace(`#include <${chunk}>`, () => code.replace('$', `#include <${chunk}>`));
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

export const GLSL_HASH = /* glsl */`
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}`;
