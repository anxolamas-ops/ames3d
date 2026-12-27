import * as THREE from 'three';
import { inPoly } from './util.js';
import { resolveNavigationBounds } from './navigation-bounds.mjs';

// Coche: modelo, física sinxela sobre o relevo, luces e cámara
export function buildCar(world, colliders, trunks, start, quality) {
  const hAt = world.heightAt;
  const bounds = resolveNavigationBounds(world, 3);
  const car = new THREE.Group();
  const body = new THREE.Group(); car.add(body);

  const paint = new THREE.MeshPhysicalMaterial({ color: 0x8c1016, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b0e12, metalness: 0.2, roughness: 0.04, clearcoat: 1 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.6 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xcfd2d6, metalness: 1, roughness: 0.18 });
  const headM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2dc, emissiveIntensity: 0 });
  const tailM = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1010, emissiveIntensity: 0 });

  const prof = (pts, depth, bevel) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))),
      { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 4 });
    return g.translate(0, 0, -depth / 2).rotateY(-Math.PI / 2);
  };
  const shell = prof([[-2.15, 0.36], [2.08, 0.36], [2.18, 0.52], [2.14, 0.8], [1.0, 0.93], [0.32, 1.36], [-1.2, 1.4], [-1.95, 1.02], [-2.18, 0.96], [-2.2, 0.55]], 1.64, 0.08);
  const m1 = new THREE.Mesh(shell, paint); m1.castShadow = false; body.add(m1);
  const gl = prof([[0.95, 0.95], [0.34, 1.33], [-1.17, 1.37], [-1.88, 1.02], [-1.8, 0.95]], 1.84, 0);
  body.add(new THREE.Mesh(gl, glass));
  const bump = (z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.16, 0.14), black); b.position.set(0, 0.42, z); body.add(b); };
  bump(2.2); bump(-2.24);
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.05), headM); hl.position.set(s * 0.6, 0.72, 2.2); hl.rotation.x = -0.25; body.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.05), tailM); tl.position.set(s * 0.62, 0.86, -2.27); body.add(tl);
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.1), paint); mir.position.set(s * 1.0, 1.02, 0.85); body.add(mir);
  }
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 0.04), chrome); grille.position.set(0, 0.6, 2.22); body.add(grille);

  const wheels = [];
  const tyreG = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 20).rotateZ(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(0.21, 0.21, 0.25, 12).rotateZ(Math.PI / 2);
  for (const [x, z] of [[-0.8, 1.35], [0.8, 1.35], [-0.8, -1.3], [0.8, -1.3]]) {
    const w = new THREE.Group();
    const t = new THREE.Mesh(tyreG, black); t.castShadow = false; w.add(t);
    const r = new THREE.Mesh(rimG, chrome); w.add(r);
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.05, 0.36), chrome); w.add(sp);
    w.position.set(x, 0.34, z); car.add(w); wheels.push(w);
  }

  // escena de día fixa: sen focos reais (cada luz encarece todos os sombreadores); só luces de freo emisivas

  // --- colisións: grella espacial -----------------------------------------------
  const CELL = 20, grid = new Map();
  const addG = (x0, z0, x1, z1, item) => {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = i + ',' + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(item);
      }
  };
  const allColliders = [...colliders, ...(world.north?.footprints || [])];
  for (const p of allColliders) {
    const xs = p.map(q => q[0]), zs = p.map(q => q[1]);
    addG(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), { p });
  }
  for (const [x, z, r] of trunks) addG(x - r, z - r, x + r, z + r, { c: [x, z, r] });
  const hit = (x, z) => {
    const L = grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)); if (!L) return false;
    for (const it of L) {
      if (it.c) { if ((x - it.c[0]) ** 2 + (z - it.c[1]) ** 2 < (it.c[2] + 0.3) ** 2) return true; }
      else if (inPoly(x, z, it.p)) return true;
    }
    return false;
  };
  const out = (x, z) => x < bounds.xmin || x > bounds.xmax || z < bounds.zmin || z > bounds.zmax;

  const st = { x: start[0], z: start[1], h: start[2] || 0, v: 0, steer: 0 };
  let brake = false;
  function update(dt, K) {
    const up = K.ArrowUp || K.KeyW, down = K.ArrowDown || K.KeyS, left = K.ArrowLeft || K.KeyA, right = K.ArrowRight || K.KeyD, hb = K.Space;
    const sh = Math.sin(st.h), ch = Math.cos(st.h);
    const slope = hAt(st.x + sh, st.z + ch) - hAt(st.x, st.z);
    if (up) st.v += (st.v < 0 ? 25 : 9) * dt;
    if (down) st.v -= (st.v > 0 ? 25 : 6) * dt;
    brake = (down && st.v > 0.2) || hb;
    st.v -= slope * 9.8 * dt;
    st.v *= 1 - (hb ? 2.5 : 0.35) * dt;
    st.v = Math.max(-10, Math.min(38, st.v));
    const target = (left ? 1 : 0) - (right ? 1 : 0);
    st.steer += (target - st.steer) * Math.min(1, dt * 6);
    st.h += st.steer * Math.min(1.6, Math.abs(st.v) * 0.12) * Math.sign(st.v) * dt * (hb ? 1.6 : 1);
    const nx = st.x + Math.sin(st.h) * st.v * dt, nz = st.z + Math.cos(st.h) * st.v * dt;
    const s2 = Math.sin(st.h), c2 = Math.cos(st.h);
    const corners = [[0.9, 2.1], [-0.9, 2.1], [0.9, -2.1], [-0.9, -2.1], [0, 2.2], [0, -2.2]].map(([a, b]) => [nx + a * c2 + b * s2, nz - a * s2 + b * c2]);
    if (corners.some(([x, z]) => hit(x, z) || out(x, z))) st.v *= -0.3;
    else { st.x = nx; st.z = nz; }

    // postura sobre o terreo
    const s = Math.sin(st.h), c = Math.cos(st.h);
    const f = hAt(st.x + s * 1.4, st.z + c * 1.4), b = hAt(st.x - s * 1.4, st.z - c * 1.4);
    const l = hAt(st.x + c * 0.9, st.z - s * 0.9), r = hAt(st.x - c * 0.9, st.z + s * 0.9);
    car.position.set(st.x, (f + b + l + r) / 4, st.z);
    car.rotation.set(0, 0, 0);
    car.rotateY(st.h);
    car.rotateX(-Math.atan2(f - b, 2.8));
    car.rotateZ(Math.atan2(l - r, 1.8));
    body.rotation.z = -st.steer * Math.min(1, Math.abs(st.v) / 20) * 0.04;
    body.rotation.x = (up && st.v > 0 && st.v < 20 ? -0.015 : 0) + (brake ? 0.02 : 0);
    const spin = st.v * dt / 0.34;
    wheels.forEach((w, i) => { w.children.forEach(m => m.rotation.x += spin); if (i < 2) w.rotation.y = st.steer * 0.45; });
    return st.v;
  }

  function setLights(on) {
    headM.emissiveIntensity = on ? 30 : 0;
    tailM.emissiveIntensity = (on ? 2.5 : 0) + (brake ? 10 : 0);
  }

  // cámara de seguimento: 0 perseguir, 1 lonxe, 2 capó, 3 aérea
  const MODES = [[8.5, 3.2], [15, 7], [0.3, 1.25], [45, 35]];
  let mode = 0;
  const camPos = new THREE.Vector3(), look = new THREE.Vector3();
  function camera(cam, dt, snap = false) {
    const [d, hh] = MODES[mode];
    const s = Math.sin(st.h), c = Math.cos(st.h), y = car.position.y;
    let tx, tz, ty;
    if (mode === 2) { tx = st.x + s * 0.3; tz = st.z + c * 0.3; ty = y + hh; }
    else { tx = st.x - s * d; tz = st.z - c * d; ty = y + hh; }
    ty = Math.max(ty, hAt(tx, tz) + 1.0);
    const k = snap || mode === 2 ? 1 : 1 - Math.exp(-dt * 5);
    camPos.lerp(new THREE.Vector3(tx, ty, tz), k);
    if (snap) camPos.set(tx, ty, tz);
    cam.position.copy(camPos);
    look.set(st.x + s * (mode === 2 ? 20 : 4), y + (mode === 2 ? 1.0 : 1.3), st.z + c * (mode === 2 ? 20 : 4));
    cam.lookAt(look);
  }

  return {
    group: car, state: st, update, setLights, camera,
    cycleCamera() { mode = (mode + 1) % MODES.length; },
    get mode() { return mode; },
    teleport(x, z, h) { st.x = x; st.z = z; st.h = h; st.v = 0; },
  };
}
