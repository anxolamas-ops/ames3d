import { PHOTO_FACADES } from './photo-facade-data.mjs';
import { PHOTO_REFS } from './facade-select.mjs';
import { isVilarStone } from './vilar-stone.mjs';
import { isBaroutaPlasterFacade } from './barouta-roof.mjs';

const margin = .16;
const finite = Number.isFinite;
const sorted = a => [...new Set(a)].sort((x, y) => x - y);

export function photoFacadeCells(b, edgeIndex, enabled = true) {
  if (!enabled || !b || b.main !== true || PHOTO_REFS.has(b.ref) || b.photoReconstruction != null ||
      b.st?.m === 'N' || b.st?.m === 'I' || isVilarStone(b) || isBaroutaPlasterFacade(b)) return null;
  const data = PHOTO_FACADES[b.ref];
  if (!data) return null;
  const fail = () => { throw new Error(`Invalid photo facade data: ${b.ref}`); };
  if (!data.source || data.source.src !== `fotos_catastro/${b.ref}.jpg` ||
      !/^[0-9a-f]{64}$/.test(data.source.sha256) || data.source.confidence !== 'medium' ||
      data.source.placement !== 'approximate' || !Array.isArray(data.footprint) ||
      data.footprint.length < 3 || !data.footprint.every(p => Array.isArray(p) && p.length === 2 && p.every(finite)) ||
      !Array.isArray(data.facades)) fail();
  if (!Array.isArray(b.p) || JSON.stringify(b.p) !== JSON.stringify(data.footprint)) return null;
  if (!Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= b.p.length) fail();
  if (!finite(b.base) || !finite(b.eave)) fail();
  const bot = b.base, top = Math.max(b.eave, bot + 2.3), height = top - bot;
  const seen = new Set();
  let selected = null;
  for (const f of data.facades) {
    if (!Number.isInteger(f.edgeIndex) || f.edgeIndex < 0 || f.edgeIndex >= b.p.length || seen.has(f.edgeIndex) ||
        !Array.isArray(f.band) || f.band.length !== 2 || !f.band.every(finite) ||
        f.band[0] < 0 || f.band[1] > 1 || f.band[0] >= f.band[1] || !Array.isArray(f.openings)) fail();
    seen.add(f.edgeIndex);
    const A = b.p[f.edgeIndex], C = b.p[(f.edgeIndex + 1) % b.p.length];
    const L = Math.hypot(C[0] - A[0], C[1] - A[1]);
    if (!finite(L) || L <= 0) fail();
    const low = bot + height * f.band[0], high = bot + height * f.band[1];
    const openings = f.openings.map(o => {
      if (!o || ![o.u, o.bottom, o.width, o.height].every(finite) || o.u < 0 || o.u > 1 ||
          o.bottom < 0 || o.bottom > 1 || o.width <= 0 || o.height <= 0 ||
          !['window', 'door'].includes(o.kind)) fail();
      const r = { center: o.u * L, bottom: bot + o.bottom * height, width: o.width, height: o.height, kind: o.kind };
      if (r.center - r.width / 2 < 0 || r.center + r.width / 2 > L ||
          r.bottom < low || r.bottom + r.height > high) fail();
      return r;
    });
    for (let i = 0; i < openings.length; i++) for (let j = 0; j < i; j++) {
      const a = openings[i], c = openings[j];
      if (Math.abs(a.center - c.center) < (a.width + c.width) / 2 &&
          a.bottom < c.bottom + c.height && c.bottom < a.bottom + a.height) fail();
    }
    if (f.edgeIndex === edgeIndex) selected = { L, low, high, openings };
  }
  if (!selected) return null;
  const { L, low, high, openings } = selected;
  const ys = sorted([bot, top, low, high, ...openings.flatMap(o => [
    Math.max(low, o.bottom - margin), Math.min(high, o.bottom + o.height + margin),
  ])]);
  const cells = [];
  for (let i = 0; i < ys.length - 1; i++) {
    const y0 = ys[i], y1 = ys[i + 1], y = (y0 + y1) / 2;
    const reviewed = y >= low && y < high;
    const active = reviewed ? openings.filter(o => y >= o.bottom - margin && y <= o.bottom + o.height + margin) : [];
    const us = sorted([0, L, ...active.flatMap(o => [
      Math.max(0, o.center - o.width / 2 - margin), Math.min(L, o.center + o.width / 2 + margin),
    ])]);
    for (let j = 0; j < us.length - 1; j++) {
      const u0 = us[j], u1 = us[j + 1], u = (u0 + u1) / 2;
      const matches = active.filter(o => Math.abs(u - o.center) <= o.width / 2 + margin);
      if (matches.length > 1) fail();
      const opening = matches[0] || null;
      cells.push({ u0, u1, y0, y1, opening, mode: opening ? opening.kind : reviewed ? 'blank' : 'legacy' });
      if (cells.length > 256) fail();
    }
  }
  return cells;
}
