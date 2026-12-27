// Vexetación lineal de bordo (silvas, fentos, arbustos baixos e algún carballo illado)
// ao longo de muros e lindes de parcela. Pura e determinista: úsaa tools/prepare-edge-vegetation.mjs
// (build) e os tests. Rexistro de saída: Float32 x8 = x, z, altura, raio, clase, R, G, B.
// Clases: 0 silva, 1 fento, 2 arbusto baixo (van ao camiño de arbustos), 3 carballo (camiño das árbores).
export const EDGE_STRIDE = 8;
export const EDGE_KIND = { bramble: 0, fern: 1, shrub: 2, oak: 3 };

const COLORS = [[48, 78, 34], [72, 112, 46], [58, 88, 40], [62, 86, 42]];
const CELL = 24;

export function hash2(x, z, salt = 0) {
  let h = (Math.imul(Math.round(x * 4) | 0, 0x27d4eb2d) ^ Math.imul(Math.round(z * 4) | 0, 0x165667b1) ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

// Índice de segmentos con marxe (edificios: aneis; estradas: polilíñas con ancho)
function buildIndex(items) {
  const grid = new Map();
  const add = (x0, z0, x1, z1, item) => {
    for (let i = Math.floor((Math.min(x0, x1) - item.m) / CELL); i <= Math.floor((Math.max(x0, x1) + item.m) / CELL); i++) {
      for (let j = Math.floor((Math.min(z0, z1) - item.m) / CELL); j <= Math.floor((Math.max(z0, z1) + item.m) / CELL); j++) {
        const k = i + ',' + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(item);
      }
    }
  };
  for (const it of items) for (let s = 0; s < it.pts.length - 1; s++) add(it.pts[s][0], it.pts[s][1], it.pts[s + 1][0], it.pts[s + 1][1], { ...it, s });
  return (x, z) => grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) || [];
}

export function createExclusion({ buildings = [], roads = [] }) {
  const rings = buildings.map(b => b.p).filter(r => r && r.length > 2);
  const bIdx = buildIndex(rings.map(pts => ({ pts: [...pts, pts[0]], m: 16, ring: pts })));
  const rIdx = buildIndex(roads.filter(r => r.p && r.p.length > 1).map(r => ({ pts: r.p, m: (r.w || 5) / 2 + 3, hw: (r.w || 5) / 2 })));
  return {
    // distancia ao edificio máis próximo (0 se dentro), limitada a 16 m
    buildingDist(x, z) {
      let best = 16;
      for (const it of bIdx(x, z)) {
        if (pointInRing(x, z, it.ring)) return 0;
        const a = it.pts[it.s], b = it.pts[it.s + 1];
        best = Math.min(best, segDist(x, z, a[0], a[1], b[0], b[1]));
      }
      return best;
    },
    // distancia ao bordo da superficie da estrada (negativa dentro)
    roadEdgeDist(x, z) {
      let best = Infinity;
      for (const it of rIdx(x, z)) {
        const a = it.pts[it.s], b = it.pts[it.s + 1];
        best = Math.min(best, segDist(x, z, a[0], a[1], b[0], b[1]) - it.hw);
      }
      return best;
    },
  };
}

export function generateEdgeVegetation({ walls = [], parcels = [], buildings = [], roads = [] }, opts = {}) {
  const { spacing = 5, wallP = 0.4, parcelP = 0.05, oakP = 0.003, roadMargin = 1.5, houseRadius = 15 } = opts;
  const ex = createExclusion({ buildings, roads });
  const out = [], used = new Set();
  const place = (x, z, nx, nz, p) => {
    const hx = hash2(x, z, 1);
    if (hx > p) return;
    const side = hash2(x, z, 2) < 0.5 ? -1 : 1, off = 0.35 + hash2(x, z, 3) * 0.7;
    const px = x + nx * side * off, pz = z + nz * side * off;
    const cell = Math.round(px / 2) + ',' + Math.round(pz / 2);
    if (used.has(cell)) return;
    const bd = ex.buildingDist(px, pz);
    if (bd < 1.5 || ex.roadEdgeDist(px, pz) < roadMargin) return;
    // preto das casas: menos mato, nada de carballos; a 15 m volve a densidade normal
    const near = bd < houseRadius ? bd / houseRadius : 1;
    if (hash2(x, z, 4) > near * near) return;
    const kr = hash2(x, z, 5);
    let kind = kr < 0.45 ? 0 : kr < 0.72 ? 1 : 2;
    if (hash2(x, z, 6) < oakP / p && bd > 12 && ex.roadEdgeDist(px, pz) > 4) kind = 3;
    const v = hash2(x, z, 7);
    const h = kind === 0 ? 0.6 + v * 0.7 : kind === 1 ? 0.5 + v * 0.45 : kind === 2 ? 1.0 + v * 1.1 : 9 + v * 5;
    const r = kind === 3 ? 3 + hash2(x, z, 8) * 1.8 : h * 0.7;
    const c = COLORS[kind], t = 0.85 + hash2(x, z, 9) * 0.3;
    used.add(cell);
    out.push(px, pz, h, r, kind, c[0] * t, c[1] * t, c[2] * t);
  };
  const walk = (ax, az, bx, bz, p) => {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.5) return;
    const nx = -(bz - az) / len, nz = (bx - ax) / len, n = Math.max(1, Math.round(len / spacing));
    for (let k = 0; k < n; k++) {
      const t = (k + hash2(ax + k, az, 10)) / n;
      place(ax + (bx - ax) * t, az + (bz - az) * t, nx, nz, p);
    }
  };
  for (const w of walls) walk(w[0], w[1], w[2], w[3], wallP);
  for (const par of parcels) {
    for (const ring of par.p || []) {
      for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; walk(a[0], a[1], b[0], b[1], parcelP); }
    }
  }
  return new Float32Array(out);
}

// Reparte os rexistros en arbustos (x6) e árbores (x8, especie 0 = caducifolia)
export function splitEdgeVegetation(edge) {
  const bushes = [], trees = [];
  for (let i = 0; i < edge.length; i += EDGE_STRIDE) {
    if (edge[i + 4] === 3) trees.push(edge[i], edge[i + 1], edge[i + 2], edge[i + 3], 0, edge[i + 5], edge[i + 6], edge[i + 7]);
    else bushes.push(edge[i], edge[i + 1], edge[i + 2], edge[i + 5], edge[i + 6], edge[i + 7]);
  }
  return { bushes: new Float32Array(bushes), trees: new Float32Array(trees) };
}
