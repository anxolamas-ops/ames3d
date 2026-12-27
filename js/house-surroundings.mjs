// Contorno xenérico das vivendas: ambiente plausible, NON reconstrución dos elementos reais.
// As regras son deterministas (hash da referencia catastral) e as revisións fotográficas
// (world/house-overrides.json) forzan ou prohiben pezas concretas.
import { renderedRoadQuads } from './road-clearance.mjs';
import { pointInPolygon } from './site-corrections.mjs';
import { bottomAoFactor } from './ground-contact.mjs';

export const HOUSE_SURROUNDINGS_PROVENANCE = 'Contorno xenérico de ambiente (chanzos, parras, maceteiros, arbustos, sebes, leña, hortas, pedras) colocado por regras deterministas e revisión fotográfica catastral; non reproduce elementos reais nin posicións exactas.';

// Ámbitos activables; Vilar/Barouta engádense aquí sen tocar o resto.
export const SURROUNDING_ZONES = Object.freeze({
  pedrouzos: Object.freeze({ minX: -250, maxX: 50, minZ: -1050, maxZ: -850 }),
});

// Parcelas xa tratadas a man en pedrouzos-gardens/pedrouzos-trellis.
export const MANUAL_PEDROUZOS_REFS = Object.freeze(new Set([
  '8709113NH2580N', '8809405NH2580N', '8709112NH2580N', '8711812NH2581S',
  '8709110NH2580N', '8711810NH2581S', '8709111NH2580N', '8809404NH2580N']));

export function hash01(text, salt = '') {
  let h = 2166136261;
  const s = `${text}|${salt}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const inRing = (x, z, ring) => pointInPolygon([x, z], ring);
function segDist(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2)) : 0;
  return Math.hypot(px - a[0] - t * dx, pz - a[1] - t * dz);
}
function ringDist(px, pz, ring) {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) d = Math.min(d, segDist(px, pz, ring[i], ring[(i + 1) % ring.length]));
  return d;
}
const bboxOf = ring => ring.reduce((b, [x, z]) => [Math.min(b[0], x), Math.min(b[1], z), Math.max(b[2], x), Math.max(b[3], z)],
  [Infinity, Infinity, -Infinity, -Infinity]);
const polyArea = ring => Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

// Puntos de mostra dunha pegada rectangular rotada (esquinas, centro e metades dos lados).
export function footprintPoints(x, z, hw, hd, rot) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const pts = [];
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]])
    pts.push([x + (u * hw) * c - (v * hd) * s, z + (u * hw) * s + (v * hd) * c]);
  return pts;
}

export function planHouseSurroundings({ buildings, parcels, roads, overrides = {}, heightAt, zone, skipRefs = MANUAL_PEDROUZOS_REFS }) {
  const inZone = (x, z) => x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ;
  const MARGIN = 80;
  const near = (x, z) => x >= zone.minX - MARGIN && x <= zone.maxX + MARGIN && z >= zone.minZ - MARGIN && z <= zone.maxZ + MARGIN;

  const allB = buildings.filter(b => b.p.some(([x, z]) => near(x, z)));
  const bRings = allB.map(b => ({ ring: b.p, box: bboxOf(b.p) }));
  const roadQuads = [];
  for (const road of roads || []) {
    if (!road.p.some(([x, z]) => near(x, z))) continue;
    for (const quad of renderedRoadQuads(road)) roadQuads.push({ quad, box: bboxOf(quad) });
  }
  const parcelsByRef = new Map();
  for (const p of parcels) if (near(p.l?.[0] ?? 1e9, p.l?.[1] ?? 1e9) || p.p[0].some(([x, z]) => near(x, z))) {
    if (!parcelsByRef.has(p.r)) parcelsByRef.set(p.r, []);
    parcelsByRef.get(p.r).push(p.p[0]);
  }

  const houses = new Map();
  for (const b of allB) {
    if (!b.ref || skipRefs.has(b.ref)) continue;
    const cur = houses.get(b.ref);
    if (!cur || (b.main && !cur.main) || (!!b.main === !!cur.main && polyArea(b.p) > polyArea(cur.p))) houses.set(b.ref, b);
  }

  const pieces = [];
  const placed = []; // círculos {x,z,r} para evitar solapes entre pezas
  const stats = { houses: 0 };

  // Valida un obxecto: dentro da súa parcela, fóra de edificios (+marxe) e de estradas renderizadas.
  function valid(pts, parcelRing, r, margin = 0.3) {
    for (const [x, z] of pts) {
      if (!inRing(x, z, parcelRing)) return false;
      if (ringDist(x, z, parcelRing) < 0.15) return false;
      for (const { ring, box } of bRings) {
        if (x < box[0] - margin - 1 || x > box[2] + margin + 1 || z < box[1] - margin - 1 || z > box[3] + margin + 1) continue;
        if (inRing(x, z, ring) || ringDist(x, z, ring) < margin) return false;
      }
      for (const { quad, box } of roadQuads) {
        if (x < box[0] - margin || x > box[2] + margin || z < box[1] - margin || z > box[3] + margin) continue;
        if (inRing(x, z, quad) || ringDist(x, z, quad) < margin) return false;
      }
    }
    return true;
  }
  const free = (x, z, r) => placed.every(c => Math.hypot(c.x - x, c.z - z) >= c.r + r);

  function place(piece, parcelRing, ref, { hw, hd = hw, rot = 0, margin = 0.3, claim = true }) {
    const pts = footprintPoints(piece.x, piece.z, hw, hd, rot);
    const r = Math.hypot(hw, hd);
    if (!valid(pts, parcelRing, r, margin) || (claim && !free(piece.x, piece.z, r * 0.8))) return false;
    pieces.push({ ...piece, ref, rot, hw, hd, y: heightAt(piece.x, piece.z), fp: pts });
    if (claim) placed.push({ x: piece.x, z: piece.z, r: r * 0.8 });
    return true;
  }

  for (const [ref, house] of houses) {
    const [hx, hz] = house.p.reduce((a, p) => [a[0] + p[0] / house.p.length, a[1] + p[1] / house.p.length], [0, 0]);
    if (!inZone(hx, hz)) continue;
    const rings = parcelsByRef.get(ref);
    if (!rings) continue;
    const parcel = rings.find(r => inRing(hx, hz, r)) || rings.find(r => r.some(([x, z]) => inRing(x, z, house.p))) || rings[0];
    if (!parcel || polyArea(parcel) < 40) continue;
    stats.houses++;
    const ov = overrides[ref] || null;
    const h = salt => hash01(ref, salt);
    const forced = (key, ruleOn) => ov && key in ov ? (ov[key] === true || (ov[key] && ov[key] !== 'none' && ov[key] !== false)) : ruleOn;
    const n = house.p.length;
    const traditional = ov?.facade ? /granit|pedra|mixto/.test(ov.facade) : (house.y > 0 && house.y < 1970 && (house.st.m === 'G' || house.st.m === 'M'));
    const modern = house.y > 1980;
    const yard = polyArea(parcel) > 250;

    // Aresta de porta e normal exterior; sen porta, a aresta máis longa.
    let di = house.door >= 0 && house.door < n ? house.door : -1;
    if (di < 0) { let best = 0; for (let i = 0; i < n; i++) { const l = Math.hypot(...[0, 1].map(k => house.p[(i + 1) % n][k] - house.p[i][k])); if (l > best) { best = l; di = i; } } }
    const edgeInfo = i => {
      const A = house.p[i], C = house.p[(i + 1) % n];
      const dx = C[0] - A[0], dz = C[1] - A[1], L = Math.hypot(dx, dz) || 1;
      let nx = dz / L, nz = -dx / L;
      const mx = (A[0] + C[0]) / 2, mz = (A[1] + C[1]) / 2;
      if (inRing(mx + nx * 0.5, mz + nz * 0.5, house.p)) { nx = -nx; nz = -nz; }
      return { A, C, L, tx: dx / L, tz: dz / L, nx, nz, mx, mz, ang: Math.atan2(dz, dx) };
    };
    const door = edgeInfo(di);
    const out = (e, along, dist) => [e.mx + e.tx * along + e.nx * dist, e.mz + e.tz * along + e.nz * dist];

    // 1. Chanzos de pedra á porta
    const drop = heightAt(...out(door, 0, 0.3)) - heightAt(...out(door, 0, 2.2));
    const stairsOv = ov?.entryStairs;
    const wantSteps = house.door >= 0 && (stairsOv ? stairsOv !== 'none' : (drop > 0.35 || (traditional && h('steps') < 0.2)));
    if (wantSteps && door.L > 1.6) {
      const along = stairsOv === 'side' ? Math.min(door.L / 2 - 0.6, 0.9) : 0;
      const steps = 2 + (drop > 0.7 ? 1 : 0);
      for (const dist of [0.35, 0.7, 1.05].slice(0, steps)) {
        const [x, z] = out(door, along, dist);
        const k = dist < 0.5 ? 0 : dist < 0.9 ? 1 : 2;
        place({ type: 'step', x, z, h: 0.17 * (steps - k) }, parcel, ref, { hw: 0.7, hd: 0.17, rot: door.ang, margin: 0.05, claim: false });
      }
    }

    // 2. Maceteiros á porta
    if (house.door >= 0 && forced('potsFlowers', h('pots') < 0.3)) {
      for (const s of [-1, 1]) {
        const [x, z] = out(door, s * 0.95, 0.5);
        place({ type: 'pot', x, z, tone: h('pot' + s) }, parcel, ref, { hw: 0.22, margin: 0.05 });
      }
    }

    // 3. Parra / pérgola ao sur ou oeste
    if (forced('parra', traditional && yard && h('parra') < 0.4)) {
      const cands = [];
      for (let i = 0; i < n; i++) {
        const e = edgeInfo(i);
        if (e.L > 2.5 && (ov?.parra === true || e.nz > 0.35 || e.nx < -0.35)) cands.push(e);
      }
      cands.sort((a, b) => b.L - a.L);
      const sizes = ov?.parra === true ? [[1.4, 1.1], [1.05, 0.82], [0.8, 0.62]] : [[1.4, 1.1]];
      const offsets = ov?.parra === true ? [1.6, 2.4, 3.2] : [1.6];
      for (const e of cands) {
        let placedPergola = false;
        for (const offset of offsets) {
          const x = e.mx + e.nx * offset, z = e.mz + e.nz * offset;
          if (sizes.some(([hw, hd]) => place({ type: 'pergola', x, z }, parcel, ref, { hw, hd, rot: e.ang, margin: 0.2 }))) {
            placedPergola = true;
            break;
          }
        }
        if (placedPergola) break;
      }
    }

    // 4. Arbustos e hortensias na fachada
    const shrubOv = ov?.shrubs;
    const nShrubs = shrubOv === 'many' ? 6 : shrubOv === 'few' ? 3 : shrubOv === 'none' ? 0 : (h('shrubs') < 0.4 ? 2 : 0);
    for (let k = 0, tries = 0; k < nShrubs && tries < nShrubs * 12; tries++) {
      const e = edgeInfo(Math.floor(h('se' + tries) * n));
      if (e.L < 2) continue;
      const along = (h('sa' + tries) - 0.5) * (e.L - 1);
      if (e.mx === door.mx && e.mz === door.mz && Math.abs(along) < 1.2) continue;
      const r = 0.35 + h('sr' + tries) * 0.3;
      const [x, z] = out(e, along, r + 0.25);
      const hydrangea = h('sh' + tries) < 0.3;
      if (place({ type: hydrangea ? 'hydrangea' : 'shrub', x, z, r, tone: h('st' + tries) }, parcel, ref, { hw: r, margin: 0.05 })) k++;
    }

    // 5. Sebe (moderna ou forzada) pegada ao lindeiro máis próximo á porta
    if (forced('hedge', modern && h('hedge') < 0.5)) {
      const [fx, fz] = out(door, 0, 4);
      let bestEdge = null, bestD = Infinity;
      for (let i = 0; i < parcel.length; i++) {
        const a = parcel[i], b = parcel[(i + 1) % parcel.length];
        const d = segDist(fx, fz, a, b);
        if (d < bestD && Math.hypot(b[0] - a[0], b[1] - a[1]) > 3) { bestD = d; bestEdge = [a, b]; }
      }
      if (bestEdge) {
        const [a, b] = bestEdge, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
        // Sentido cara ao interior da parcela
        const inward = (s => inRing(a[0] + ux * L / 2 - uz * s * 0.8, a[1] + uz * L / 2 + ux * s * 0.8, parcel) ? s : -s)(1);
        for (let t = 0.8, count = 0; t < L - 0.8 && count < 18; t += 1.3) {
          const x = a[0] + ux * t - uz * inward * 0.75, z = a[1] + uz * t + ux * inward * 0.75;
          if (place({ type: 'hedge', x, z, tone: h('hg' + count) }, parcel, ref, { hw: 0.65, hd: 0.4, rot: Math.atan2(uz, ux), margin: 0.1, claim: false })) count++;
        }
      }
    }

    // 6. Leña apilada
    if (forced('firewood', traditional && h('wood') < 0.1)) {
      for (let i = 0; i < n; i++) {
        const e = edgeInfo((di + 1 + i) % n);
        if (e.L < 3) continue;
        if (place({ type: 'firewood', x: e.mx + e.nx * 0.55, z: e.mz + e.nz * 0.55 }, parcel, ref, { hw: 0.8, hd: 0.3, rot: e.ang, margin: 0.05 })) break;
      }
    }

    // 7. Pilares de pedra no portal do lindeiro
    if (ov?.gate === 'stone_pillars') {
      const [fx, fz] = out(door, 0, 3);
      let best = null, bd = Infinity;
      for (let i = 0; i < parcel.length; i++) {
        const a = parcel[i], b = parcel[(i + 1) % parcel.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 4) continue;
        const t = Math.max(0, Math.min(1, ((fx - a[0]) * (b[0] - a[0]) + (fz - a[1]) * (b[1] - a[1])) / (L * L)));
        const px = a[0] + (b[0] - a[0]) * t, pz = a[1] + (b[1] - a[1]) * t, d = Math.hypot(px - fx, pz - fz);
        if (d < bd) { bd = d; best = { px, pz, ux: (b[0] - a[0]) / L, uz: (b[1] - a[1]) / L }; }
      }
      if (best) for (const s of [-1, 1]) {
        const x = best.px + best.ux * s * 1.2, z = best.pz + best.uz * s * 1.2;
        // O pilar fica sobre o lindeiro, así que se dá marxe ao límite da parcela.
        const pts = footprintPoints(x, z, 0.25, 0.25, 0);
        if (pts.every(([px, pz]) => !bRings.some(({ ring, box }) => px > box[0] - 0.3 && px < box[2] + 0.3 && pz > box[1] - 0.3 && pz < box[3] + 0.3 && (inRing(px, pz, ring) || ringDist(px, pz, ring) < 0.3)) &&
          !roadQuads.some(({ quad, box }) => px > box[0] - 0.3 && px < box[2] + 0.3 && pz > box[1] - 0.3 && pz < box[3] + 0.3 && (inRing(px, pz, quad) || ringDist(px, pz, quad) < 0.3))))
          pieces.push({ type: 'pillar', ref, x, z, rot: 0, hw: 0.25, hd: 0.25, y: heightAt(x, z), fp: pts });
      }
    }

    // 8. Horta, 9. depósito, 10. pedras soltas, 11. pozo: na parte traseira do patio
    const spots = [];
    for (let k = 0; k < 14; k++) {
      const ang = h('ya' + k) * Math.PI * 2, d = 4 + h('yd' + k) * 8;
      spots.push([hx + Math.cos(ang) * d, hz + Math.sin(ang) * d, ang]);
    }
    const tryYard = (type, size, extra = {}) => {
      for (const [x, z, ang] of spots) if (place({ type, x, z, ...extra }, parcel, ref, { hw: size[0], hd: size[1], rot: ang * 0.3, margin: 0.4 })) return true;
      return false;
    };
    if (forced('huerta', false) && yard) tryYard('huerta', [2, 1.4]);
    if (!ov && yard && traditional && h('tank') < 0.12) tryYard('tank', [0.5, 0.5]);
    if (forced('pozo', false)) tryYard('well', [0.6, 0.6]);
    if (yard && !modern && h('stones') < 0.3) for (let s = 0; s < 3; s++) tryYard('stone', [0.25, 0.2], { seed: h('sx' + s) });
  }
  return { pieces, stats };
}

// ---- Xeometría: unha soa malla fusionada con cores por vértice (1 draw call) ----
const C = (hex) => hex;
const GREENS = [0x3f6638, 0x53783b, 0x6b8745, 0x35574a];
const HYDR = [0xb7c8f2, 0xd9a6cf, 0xf0dbe6, 0x8fa8e0];
const POTS = [0xa5593c, 0xb86c45, 0x7f4f3a];

export function buildHouseSurroundings(THREE, planResult, { zoneName = 'pedrouzos', bottomAo = true } = {}) {
  const { pieces } = planResult;
  const positions = [], colors = [];
  const tmp = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3(), eul = new THREE.Euler();
  const col = new THREE.Color();
  const prims = {
    box: new THREE.BoxGeometry(1, 1, 1).toNonIndexed(),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8).toNonIndexed(),
    sph: new THREE.IcosahedronGeometry(1, 1),
    stone: new THREE.DodecahedronGeometry(1, 0),
  };
  // Primitiva centrada en (px,py,pz) local e rotada polo xiro da peza (arredor de Y).
  const add = (kind, piece, [lx, ly, lz], [sx, sy, sz], hex, tone = 0) => {
    const c = Math.cos(piece.rot), s = Math.sin(piece.rot);
    pos.set(piece.x + lx * c - lz * s, piece.y + ly, piece.z + lx * s + lz * c);
    eul.set(0, -piece.rot, 0); quat.setFromEuler(eul);
    scl.set(sx, sy, sz);
    tmp.compose(pos, quat, scl);
    const g = prims[kind], p = g.attributes.position;
    col.setHex(hex); if (tone) col.offsetHSL(0, 0, tone);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(tmp);
      const k = bottomAo ? bottomAoFactor(v.y - piece.y) : 1;
      positions.push(v.x, v.y, v.z); colors.push(col.r * k, col.g * k, col.b * k);
    }
  };
  const counts = {};
  for (const p of pieces) {
    counts[p.type] = (counts[p.type] || 0) + 1;
    const t = p.tone ?? 0;
    switch (p.type) {
      case 'step': add('box', p, [0, p.h / 2 - 0.05, 0], [1.4, p.h + 0.05, 0.34], C(0x8d8a82)); break;
      case 'pot':
        add('cyl', p, [0, 0.16, 0], [0.34, 0.32, 0.34], POTS[Math.floor(t * 3) % 3]);
        add('sph', p, [0, 0.42, 0], [0.2, 0.16, 0.2], t > 0.5 ? 0xd94c5a : 0xe8d65a); break;
      case 'shrub': add('sph', p, [0, p.r * 0.75, 0], [p.r, p.r * 0.85, p.r], GREENS[Math.floor(t * 4) % 4]); break;
      case 'hydrangea':
        add('sph', p, [0, p.r * 0.7, 0], [p.r, p.r * 0.75, p.r], 0x4a7040);
        add('sph', p, [0, p.r * 1.15, 0], [p.r * 0.8, p.r * 0.45, p.r * 0.8], HYDR[Math.floor(t * 4) % 4]); break;
      case 'hedge': add('box', p, [0, 0.65, 0], [1.4, 1.3, 0.8], GREENS[Math.floor(t * 4) % 4], -0.04); break;
      case 'firewood':
        add('box', p, [0, 0.4, 0], [1.6, 0.8, 0.6], 0x7a5738);
        add('box', p, [0, 0.4, 0.31], [1.5, 0.7, 0.02], 0xb98a58); break;
      case 'pillar': add('box', p, [0, 0.9, 0], [0.5, 1.8, 0.5], 0x8a8780); add('box', p, [0, 1.85, 0], [0.62, 0.1, 0.62], 0x77746d); break;
      case 'pergola':
        {
        const hw = p.hw ?? 1.4, hd = p.hd ?? 1.1;
        for (const x of [-1, 1]) for (const z of [-1, 1])
          add('box', p, [x * (hw - 0.1), 1.1, z * (hd - 0.1)], [0.14, 2.2, 0.14], 0x7a766f);
        for (const z of [-1, 0, 1]) add('box', p, [0, 2.25, z * (hd - 0.1)], [2 * hw - 0.1, 0.1, 0.1], 0x6a4e34);
        for (let i = 0; i < 5; i++) {
          const x = -hw + 0.1 + (2 * hw - 0.2) * i / 4;
          add('box', p, [x, 2.3, 0], [0.09, 0.1, 2 * hd - 0.2], 0x806044);
        }
        // Follaxe estacional aproximada, non reconstrución do estado fotografado.
        for (const [x, z, sx, sz, color] of [
          [-1.02, -0.72, 0.25, 0.2, 0x53783b], [-0.64, 0.45, 0.3, 0.22, 0x6b8745],
          [-0.12, -0.62, 0.28, 0.23, 0x3f6638], [0.25, 0.64, 0.29, 0.19, 0x53783b],
          [0.82, -0.5, 0.26, 0.24, 0x6b8745], [1.1, 0.57, 0.22, 0.25, 0x3f6638],
          [-0.35, 0.92, 0.24, 0.17, 0x53783b],
        ]) add('stone', p, [x * hw / 1.4, 2.37, z * hd / 1.2],
          [sx * hw / 1.4, 0.12, sz * hd / 1.2], color);
        }
        break;
      case 'huerta':
        for (let r = 0; r < 4; r++) {
          add('box', p, [0, 0.12, -1.05 + r * 0.7], [3.6, 0.24, 0.5], 0x5c4331);
          add('box', p, [0, 0.27, -1.05 + r * 0.7], [3.4, 0.14, 0.28], r % 2 ? 0x6f9a45 : 0x4f8a3d);
        } break;
      case 'tank': add('cyl', p, [0, 0.6, 0], [1.0, 1.2, 1.0], 0x2b3a4a); add('cyl', p, [0, 1.22, 0], [0.5, 0.06, 0.5], 0x1d2630); break;
      case 'well': add('cyl', p, [0, 0.35, 0], [1.1, 0.7, 1.1], 0x8d8a82); add('cyl', p, [0, 0.72, 0], [0.7, 0.04, 0.7], 0x1d2630); break;
      case 'stone': add('stone', p, [0, 0.12, 0], [0.25 + (p.seed ?? 0) * 0.15, 0.17, 0.2 + (p.seed ?? 0) * 0.1], 0x8c8981, (p.seed ?? 0) * 0.06 - 0.03); break;
      default: break;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'house-surroundings-mesh';
  mesh.frustumCulled = true;
  const group = new THREE.Group();
  group.name = `house-surroundings-${zoneName}`;
  group.add(mesh);
  group.userData = { provenance: HOUSE_SURROUNDINGS_PROVENANCE, counts, pieceCount: pieces.length, houses: planResult.stats.houses, drawCalls: 1 };
  for (const g of Object.values(prims)) g.dispose();
  return group;
}

export function buildZoneSurroundings(THREE, world, overrides, zoneName = 'pedrouzos', options = {}) {
  const zone = SURROUNDING_ZONES[zoneName];
  const plan = planHouseSurroundings({
    buildings: world.buildings, parcels: world.parcels, roads: world.props.roads,
    overrides: overrides?.entries || overrides || {}, heightAt: world.heightAt, zone,
  });
  const group = buildHouseSurroundings(THREE, plan, { zoneName, ...options });
  group.userData.plan = plan;
  return group;
}
