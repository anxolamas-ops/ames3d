import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, place, rng, patch } from './util.js';
import { buildPedrouzosLandmarkLabels } from './pedrouzos-landmarks.mjs';

// Hórreos, cruceiros, fontes, muros de pedra, sinais de lugar, farolas e etiquetas
export function buildProps(world, T, B, quality, excludedHorreos = new Set()) {
  const P = world.props, hAt = world.heightAt;
  const stone = [...B.stone], granite = [], rubble = [], dark = [...B.dark], wood = [...B.wood], metal = [...B.metal], slats = [], tiles = [...B.tiles], corn = [];
  const plaster = [...B.plaster], rail = [...B.rail], pool = [];
  const legacy = {stone: [], granite: [], wood: [], slats: [], tiles: [], corn: []};
  const legacyTargets = new Map([[stone, legacy.stone], [granite, legacy.granite], [wood, legacy.wood],
    [slats, legacy.slats], [tiles, legacy.tiles], [corn, legacy.corn]]);
  const colliders = []; // polígonos [[x,z],...]
  const R = rng(4242);
  const rect = (x, z, a, b, ang) => {
    const c = Math.cos(ang), s = Math.sin(ang);
    return [[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => [x + u * c - v * s, z + u * s + v * c]);
  };

  // --- Hórreos -------------------------------------------------------------
  for (const horreo of P.horreos || []) {
    const [x, z, a, b, ang, gh0, topH] = horreo;
    const excluded = excludedHorreos.has(JSON.stringify(horreo));
    const rot = -ang, gh = hAt(x, z);
    const c = Math.cos(ang), s = Math.sin(ang);
    const L = (u, y, v, g, list) => (excluded ? legacyTargets.get(list) : list)
      .push(place(g, x + u * c - v * s, gh + y, z + u * s + v * c, rot, 0.8));
    const npil = Math.max(2, Math.round((2 * a) / 1.8) + 1);
    const floorY = 1.3, bodyY = floorY + 0.2;
    const rise = b * 0.55;
    const hb = Math.max(1.3, Math.min(2.2, (topH || 4) - bodyY - rise));
    for (let i = 0; i < npil; i++) {
      const u = -a + 0.3 + i * (2 * a - 0.6) / (npil - 1);
      for (const v of [-(b - 0.22), b - 0.22]) {
        L(u, -0.6, v, box(0.34, floorY - 0.1 + 0.6, 0.34), granite);
        L(u, floorY - 0.1, v, new THREE.CylinderGeometry(0.34, 0.3, 0.1, 12), granite);
      }
    }
    L(0, floorY, 0, box(2 * a, 0.2, 2 * b), stone);
    // corpo: penais de granito nos extremos, laterais de táboas con fendas
    for (const u of [-a + 0.14, a - 0.14]) {
      L(u, bodyY, 0, box(0.28, hb, 2 * b - 0.1), granite);
      const tri = new THREE.Shape([new THREE.Vector2(-(b - 0.05), 0), new THREE.Vector2(b - 0.05, 0), new THREE.Vector2(0, rise)]);
      const g = new THREE.ExtrudeGeometry(tri, { depth: 0.28, bevelEnabled: false }).translate(0, 0, -0.14).rotateY(Math.PI / 2);
      L(u, bodyY + hb, 0, g, granite);
    }
    for (const v of [-(b - 0.08), b - 0.08]) {
      const g = new THREE.PlaneGeometry(2 * a - 0.56, hb).translate(0, hb / 2, 0);
      if (v < 0) g.rotateY(Math.PI);
      L(0, bodyY, v, g, slats);
    }
    L(0, bodyY, 0, box(2 * a - 0.7, hb * 0.85, 2 * b - 0.4), corn);
    for (const u of [-a + 0.9, a - 0.9]) L(u, bodyY, 0, box(0.1, hb, 2 * b - 0.12), wood);
    // tellado a dúas augas
    const yE = bodyY + hb - 0.02, yR = bodyY + hb + rise + 0.12, ov = 0.25;
    for (const sd of [-1, 1]) {
      const w = Math.hypot(b + ov, yR - yE), th = Math.atan2(yR - yE, b + ov);
      const g = new THREE.BoxGeometry(2 * a + 0.4, 0.05, w).translate(0, 0, sd * w / 2).rotateX(sd * th);
      L(0, yR, 0, g, tiles);
    }
    L(0, yR, 0, box(2 * a + 0.4, 0.12, 0.18), granite);
    // cruz nun extremo e pináculo no outro
    L(a - 0.14, yR, 0, box(0.09, 0.75, 0.09), granite);
    L(a - 0.14, yR + 0.5, 0, box(0.09, 0.09, 0.45), granite);
    L(-a + 0.14, yR, 0, new THREE.ConeGeometry(0.13, 0.65, 8).translate(0, 0.33, 0), granite);
    colliders.push(rect(x, z, a, b, ang));
  }

  // --- Cruceiros e fontes ------------------------------------------------------
  const nearestRoad = (x, z) => {
    let best = [x, z + 1], bd = 1e9;
    for (const r of P.roads) for (const q of r.p) { const d = (q[0] - x) ** 2 + (q[1] - z) ** 2; if (d < bd) { bd = d; best = q; } }
    return best;
  };
  for (const [x, z] of P.cruceiros || []) {
    const y = hAt(x, z), [rx, rz] = nearestRoad(x, z), rot = Math.atan2(rx - x, rz - z);
    [[2.2, 0], [1.6, 0.3], [1.0, 0.6]].forEach(([w, y0]) => stone.push(place(box(w, 0.3, w), x, y - 0.1 + y0, z, rot)));
    granite.push(place(box(0.55, 0.7, 0.55), x, y + 0.8, z, rot));
    granite.push(place(new THREE.CylinderGeometry(0.14, 0.18, 3.4, 8).translate(0, 1.7, 0), x, y + 1.5, z, rot));
    granite.push(place(box(0.5, 0.3, 0.32), x, y + 4.9, z, rot));
    granite.push(place(box(0.14, 1.1, 0.14), x, y + 5.2, z, rot));
    granite.push(place(box(0.85, 0.14, 0.14), x, y + 5.8, z, rot));
    colliders.push(rect(x, z, 1.1, 1.1, 0));
  }
  const waterGeo = [];
  for (const [x, z] of P.fontes || []) {
    const y = hAt(x, z), [rx, rz] = nearestRoad(x, z), rot = Math.atan2(rx - x, rz - z);
    const c = Math.cos(rot), s = Math.sin(rot);
    const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const put = (list, g, lx, yy, lz) => { const [px, pz] = at(lx, lz); list.push(place(g, px, y + yy, pz, rot)); };
    put(stone, box(2.0, 1.9, 0.45), 0, -0.2, -0.5);
    put(stone, box(2.2, 0.25, 0.55), 0, 1.7, -0.5);
    put(granite, box(1.8, 0.6, 0.12), 0, -0.2, 0.52);
    put(granite, box(0.12, 0.6, 1.0), -0.84, -0.2, 0.02);
    put(granite, box(0.12, 0.6, 1.0), 0.84, -0.2, 0.02);
    put(metal, new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6).rotateX(Math.PI / 2), 0, 1.0, -0.15);
    const [wx, wz] = at(0, 0.02);
    waterGeo.push(place(new THREE.PlaneGeometry(1.56, 0.9).rotateX(-Math.PI / 2), wx, y + 0.3, wz, rot));
    colliders.push([at(-1.1, -0.8), at(1.1, -0.8), at(1.1, 0.6), at(-1.1, 0.6)]);
  }

  // --- Muros de parcela ------------------------------------------------------------
  // tipo 0 perpiaño/cachotería, 1 bloque revocado + reixa, 2 bloque revocado, 3 cantaría de granito
  const WALL = [
    { list: rubble, lo: 0.6, hi: 1.6, th: 0.45, uv: 1.2, cap: null },
    { list: plaster, lo: 0.5, hi: 1.1, th: 0.25, uv: 1, cap: stone },
    { list: plaster, lo: 0.8, hi: 2.0, th: 0.25, uv: 1, cap: stone },
    { list: granite, lo: 0.8, hi: 1.8, th: 0.4, uv: 1, cap: granite },
  ];
  for (const [x0, z0, x1, z1, h, typ = 0] of P.walls || []) {
    const W = WALL[typ] || WALL[0];
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L / 1.5)), rot = -Math.atan2(z1 - z0, x1 - x0);
    const hh = Math.max(W.lo, Math.min(W.hi, h));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const y = Math.min(hAt(x - (x1 - x0) / n / 2, z - (z1 - z0) / n / 2), hAt(x + (x1 - x0) / n / 2, z + (z1 - z0) / n / 2)) - 0.25;
      const top = hAt(x, z) + hh;
      W.list.push(place(box(L / n + 0.04, top - y, W.th + (typ ? 0 : R() * 0.08)), x, y, z, rot, W.uv));
      if (W.cap) W.cap.push(place(box(L / n + 0.05, 0.06, W.th + 0.06), x, top, z, rot));
      if (typ === 1) {
        rail.push(place(new THREE.PlaneGeometry(L / n + 0.02, 0.85).translate(0, 0.425, 0), x, top + 0.06, z, rot, 0.5));
        metal.push(place(box(L / n + 0.03, 0.04, 0.05), x, top + 0.91, z, rot));
      }
    }
  }

  // --- Portais: piares e porta (modernos: bloque e reixa metálica; antigos: granito, telladíño e madeira) ---
  for (const [x, z, ang, wid, typ, h] of P.gates || []) {
    const y = hAt(x, z), rot = -ang, c = Math.cos(ang), s = Math.sin(ang);
    const at = u => [x + c * u, z + s * u];
    if (typ === 1) {
      for (const sd of [-1, 1]) {
        const [px, pz] = at(sd * (wid / 2 + 0.22));
        plaster.push(place(box(0.44, h + 0.3 + 0.25, 0.44), px, y - 0.25, pz, rot));
        stone.push(place(box(0.52, 0.07, 0.52), px, y + h + 0.3, pz, rot));
        colliders.push(rect(px, pz, 0.25, 0.25, ang));
      }
      rail.push(place(new THREE.PlaneGeometry(wid - 0.04, 1.35).translate(0, 0.675, 0), x, y + 0.1, z, rot, 0.5));
      for (const yy of [0.08, 1.43]) metal.push(place(box(wid - 0.04, 0.05, 0.05), x, y + yy, z, rot));
    } else {
      const hp = h + 0.6;
      for (const sd of [-1, 1]) {
        const [px, pz] = at(sd * (wid / 2 + 0.28));
        granite.push(place(box(0.56, hp + 0.25, 0.56), px, y - 0.25, pz, rot));
        colliders.push(rect(px, pz, 0.3, 0.3, ang));
      }
      granite.push(place(box(wid + 1.2, 0.3, 0.6), x, y + hp, z, rot));
      for (const sd of [-1, 1]) {
        const g = new THREE.BoxGeometry(wid + 1.5, 0.05, 0.62).translate(0, 0, sd * 0.28).rotateX(sd * 0.45);
        tiles.push(place(g, x, y + hp + 0.44, z, rot));
      }
      granite.push(place(box(wid + 1.5, 0.1, 0.14), x, y + hp + 0.5, z, rot));
      const gh = Math.min(1.9, hp - 0.1);
      slats.push(place(new THREE.PlaneGeometry(wid - 0.06, gh).translate(0, gh / 2, 0), x, y + 0.08, z, rot));
      for (const u of [-(wid / 2 - 0.08), -0.03, 0.03, wid / 2 - 0.08]) {
        const [px, pz] = at(u);
        wood.push(place(box(0.08, gh, 0.07), px, y + 0.08, pz, rot));
      }
      for (const yy of [0.3, gh - 0.1]) wood.push(place(box(wid - 0.06, 0.1, 0.07), x, y + 0.08 + yy, z, rot));
    }
  }

  // --- Piscinas (Catastro) -----------------------------------------------------------
  for (const poly of P.pools || []) {
    if (poly.length < 3) continue;
    const cx = poly.reduce((a, q) => a + q[0], 0) / poly.length, cz = poly.reduce((a, q) => a + q[1], 0) / poly.length;
    const yw = Math.max(hAt(cx, cz), ...poly.map(q => hAt(q[0], q[1]))) + 0.04;
    const shp = new THREE.Shape(poly.map(q => new THREE.Vector2(q[0], -q[1])));
    pool.push(place(new THREE.ShapeGeometry(shp).rotateX(-Math.PI / 2), 0, yw, 0));
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length], L = Math.hypot(bx - ax, bz - az);
      if (L < 0.1) continue;
      stone.push(place(box(L + 0.6, 0.35, 0.3), (ax + bx) / 2, yw - 0.25, (az + bz) / 2, -Math.atan2(bz - az, bx - ax)));
    }
  }

  // --- Farolas ------------------------------------------------------------------
  const lampPos = [];
  const heads = [];
  for (const [x, z, top, rx, rz, onPole] of P.lamps || []) {
    const y = hAt(x, z), dx = rx - x, dz = rz - z, d = Math.hypot(dx, dz) || 1;
    const ux = dx / d, uz = dz / d, rot = Math.atan2(ux, uz), H = top || 7;
    if (!onPole) {
      metal.push(place(new THREE.CylinderGeometry(0.06, 0.1, H, 8).translate(0, H / 2, 0), x, y - 0.2, z, rot));
      metal.push(place(new THREE.CylinderGeometry(0.16, 0.2, 0.5, 8).translate(0, 0.25, 0), x, y - 0.2, z, rot));
      colliders.push(rect(x, z, 0.25, 0.25, 0));
    }
    const armL = 1.5, hx = x + ux * armL, hz = z + uz * armL;
    metal.push(place(box(0.06, 0.06, armL).translate(0, 0, armL / 2), x, y + H - 0.25, z, rot));
    metal.push(place(box(0.3, 0.14, 0.6), hx, y + H - 0.3, hz, rot));
    heads.push(place(box(0.24, 0.02, 0.5), hx, y + H - 0.32, hz, rot));
    lampPos.push(new THREE.Vector3(hx, y + H - 0.5, hz));
  }

  // --- Postes e cables de baixa tensión (estimados, ver power_prep.py) ------------------
  const concrete = [];
  for (const [x, z, h, typ, rot] of P.poles || []) {
    const y = hAt(x, z) - 0.2, hh = h + 0.2;
    if (typ === 1) wood.push(place(new THREE.CylinderGeometry(0.1, 0.14, hh, 7).translate(0, hh / 2, 0), x, y, z, rot));
    else concrete.push(place(new THREE.CylinderGeometry(0.1, 0.18, hh, 4).rotateY(Math.PI / 4).translate(0, hh / 2, 0), x, y, z, rot));
    dark.push(place(box(0.12, 0.3, 0.22), x, y + hh - 0.55, z, rot));
    if (R() < 0.35) {
      metal.push(place(box(0.05, 0.05, 1.1), x, y + hh - 0.3, z, rot));
      for (const o of [-0.45, 0, 0.45]) dark.push(place(new THREE.CylinderGeometry(0.05, 0.07, 0.18, 6), x + Math.sin(rot) * o, y + hh - 0.25, z + Math.cos(rot) * o, rot));
    }
    colliders.push(rect(x, z, 0.2, 0.2, 0));
  }
  const wirePos = [];
  const catenary = (x1, y1, z1, x2, y2, z2, sag) => {
    const L = Math.hypot(x2 - x1, z2 - z1), n = Math.max(4, Math.ceil(L / 4));
    let px = x1, py = y1, pz = z1;
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = x1 + (x2 - x1) * t, z = z1 + (z2 - z1) * t, yy = y1 + (y2 - y1) * t - sag * 4 * t * (1 - t);
      wirePos.push(px, py, pz, x, yy, z);
      px = x; py = yy; pz = z;
    }
  };
  for (const [x1, z1, h1, x2, z2, h2, kind] of P.wires || []) {
    const L = Math.hypot(x2 - x1, z2 - z1), y1 = hAt(x1, z1) + h1, y2 = hAt(x2, z2) + h2;
    if (kind === 0) {
      catenary(x1, y1, z1, x2, y2, z2, 0.025 * L + 0.2);
      if (R() < 0.5) catenary(x1, y1 - 1.3, z1, x2, y2 - 1.3, z2, 0.02 * L + 0.15); // telefonía
    } else catenary(x1, y1, z1, x2, y2, z2, 0.035 * L + 0.1);
  }
  let wires = null;
  if (wirePos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(wirePos, 3));
    wires = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      transparent: true,
      uniforms: { uCol: { value: new THREE.Color(0x141414) } },
      vertexShader: `varying float vD;
        void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vD = distance(wp.xyz, cameraPosition);
          gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform vec3 uCol; varying float vD;
        void main() { gl_FragColor = vec4(uCol, 0.85 * (1.0 - smoothstep(60.0, 420.0, vD))); }`,
    }));
    wires.frustumCulled = false;
  }

  // --- Sinais de lugar ------------------------------------------------------
  const signGroup = new THREE.Group();
  const signTex = new Map();
  const textTex = (name, w = 1024, hgt = 256, sign = true) => {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = hgt;
    const g = cv.getContext('2d');
    if (sign) {
      g.fillStyle = '#f4f4ee'; g.fillRect(0, 0, w, hgt);
      g.strokeStyle = '#1b1b1b'; g.lineWidth = 16; g.strokeRect(22, 22, w - 44, hgt - 44);
      g.fillStyle = '#141414';
    } else {
      g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, w, hgt);
      g.fillStyle = '#fff'; g.shadowColor = 'rgba(0,0,0,0.9)'; g.shadowBlur = 18;
    }
    let fs = sign ? 130 : 110;
    g.font = `600 ${fs}px "DejaVu Sans", Arial, sans-serif`;
    while (g.measureText(name).width > w - 120 && fs > 40) { fs -= 6; g.font = `600 ${fs}px "DejaVu Sans", Arial, sans-serif`; }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(name, w / 2, hgt / 2 + 6);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  };
  for (const [x, z, ang, name] of P.signs || []) {
    const y = hAt(x, z);
    for (const sx of [-0.7, 0.7]) {
      const px = x + Math.cos(ang) * sx, pz = z - Math.sin(ang) * sx;
      metal.push(place(new THREE.CylinderGeometry(0.035, 0.035, 2.4, 6).translate(0, 1.2, 0), px, y - 0.2, pz, ang));
    }
    metal.push(place(box(1.8, 0.5, 0.04), x, y + 1.55, z, ang));
    if (!signTex.has(name)) signTex.set(name, new THREE.MeshStandardMaterial({ map: textTex(name), roughness: 0.5 }));
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.74, 0.44), signTex.get(name));
    face.position.set(x + Math.sin(ang) * 0.025, y + 1.8, z + Math.cos(ang) * 0.025);
    face.rotation.y = ang;
    signGroup.add(face);
    const back = face.clone(); back.material = new THREE.MeshStandardMaterial({ color: 0x8a8a88, roughness: 0.6 });
    back.position.set(x - Math.sin(ang) * 0.025, y + 1.8, z - Math.cos(ang) * 0.025); back.rotation.y = ang + Math.PI;
    signGroup.add(back);
  }

  // --- Materiais ------------------------------------------------------------
  const std = (tex, o = {}) => new THREE.MeshStandardMaterial({ map: tex?.c, normalMap: tex?.n, roughness: 0.9, ...o });
  const slatTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
    const g = cv.getContext('2d');
    g.clearRect(0, 0, 256, 256);
    for (let i = 0; i < 8; i++) {
      const l = 70 + Math.floor(R() * 30);
      g.fillStyle = `rgb(${l + 30},${l + 12},${l - 10})`;
      g.fillRect(i * 32 + 3, 0, 24, 256);
      g.fillStyle = 'rgba(40,25,10,0.25)';
      for (let k = 0; k < 6; k++) g.fillRect(i * 32 + 3 + R() * 22, 0, 1, 256);
    }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  })();
  // reixa: barrotes verticais (alphaMap, canle G); a alfa compénsase co nivel de mip para que non desaparezan de lonxe
  const railTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#fff';
    for (let i = 0; i < 4; i++) g.fillRect(i * 16 + 6, 0, 4, 64);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  })();
  const solarTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 110;
    const g = cv.getContext('2d');
    g.fillStyle = '#b8bcc0'; g.fillRect(0, 0, 64, 110);
    g.fillStyle = '#0c1830'; g.fillRect(2, 2, 60, 106);
    g.fillStyle = '#34445e';
    for (let i = 1; i < 6; i++) g.fillRect(2 + i * 10, 2, 1, 106);
    for (let i = 1; i < 10; i++) g.fillRect(2, 2 + i * 10.6, 60, 1);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  })();
  const mats = {
    stone: std(T.Bricks100, { color: 0xcfcac0 }),
    granite: std(T.Granite002A, { roughness: 0.8 }),
    rubble: std(T.Bricks089, { color: 0xd8d2c6 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2c2b29, metalness: 0.5, roughness: 0.55 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x5b3b22, roughness: 0.8 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x5d6063, metalness: 0.7, roughness: 0.45 }),
    slats: new THREE.MeshStandardMaterial({ map: slatTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85 }),
    tiles: std(T.RoofingTiles006, { roughness: 0.75 }),
    corn: new THREE.MeshStandardMaterial({ color: 0x7a5a1a, roughness: 1 }),
    water: new THREE.MeshStandardMaterial({ color: 0x1a2a2a, metalness: 0.2, roughness: 0.05 }),
    head: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffc98a, emissiveIntensity: 0 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x9d9b94, roughness: 0.92 }),
    plaster: std(T.Plaster001, { color: 0xeae6dd }),
    rail: patch(new THREE.MeshStandardMaterial({ color: 0x2b2d2d, alphaMap: railTex, alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.5 }), {
      frag: { alphatest_fragment: `{ vec2 ts = vAlphaMapUv * 64.0;
        float lod = max(0.0, 0.5 * log2(max(dot(dFdx(ts), dFdx(ts)), dot(dFdy(ts), dFdy(ts)))));
        diffuseColor.a *= 1.0 + lod * 0.55; }\n$` },
    }, 'rail'),
    solar: new THREE.MeshStandardMaterial({ map: solarTex, metalness: 0.3, roughness: 0.25 }),
    pool: new THREE.MeshStandardMaterial({ color: 0x2aa3b3, roughness: 0.06, emissive: 0x0b3c44, emissiveIntensity: 0.5 }),
  };
  const group = new THREE.Group();
  const photoBaseline = new THREE.Group();
  photoBaseline.name = 'unconfirmed-photo-granaries';
  const add = (list, mat, shadow = true, target = group) => {
    if (!list.length) return;
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.castShadow = false; m.receiveShadow = true; target.add(m);
    return m;
  };
  add(stone, mats.stone); add(granite, mats.granite); add(rubble, mats.rubble); add(dark, mats.dark); add(wood, mats.wood);
  add(metal, mats.metal); add(slats, mats.slats); add(tiles, mats.tiles); add(corn, mats.corn, false); add(waterGeo, mats.water, false);
  add(heads, mats.head, false);
  add(concrete, mats.concrete);
  add(plaster, mats.plaster); add(rail, mats.rail); add(B.solar, mats.solar); add(pool, mats.pool, false);
  for (const [key, list] of Object.entries(legacy)) add(list, mats[key], false, photoBaseline);
  if (wires) group.add(wires);
  group.add(signGroup);

  // Etiquetas 3D dos lugares (tecla L)
  const labels = new THREE.Group();
  for (const pl of P.places || []) {
    const [x, z] = pl.xz;
    const mat = new THREE.SpriteMaterial({ map: textTex(pl.n, 1024, 192, false), depthWrite: false, fog: false, transparent: true });
    const s = new THREE.Sprite(mat);
    s.position.set(x, hAt(x, z) + 22, z);
    s.scale.set(36, 6.75, 1);
    s.renderOrder = 10;
    labels.add(s);
  }
  labels.visible = false;

  const landmarkLabels = buildPedrouzosLandmarkLabels(THREE, world, name => textTex(name, 1536, 256, false));

  return { group, photoBaseline, labels, landmarkLabels: landmarkLabels.group, updateLandmarkLabels: landmarkLabels.update, colliders, lampPos, mats };
}
