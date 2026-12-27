// Render-only road clearance: local width narrowing / lateral shift so the drawn road keeps clear of
// Catastro facades. Source OSM data (props.json roads) is never modified; clones are returned.
const finite = Number.isFinite;
const MIN_VERTEX_GAP = 0.3;

export function chordNormal(points, i) {
  const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
  let dx = b[0] - a[0], dz = b[1] - a[1];
  const length = Math.hypot(dx, dz) || 1;
  dx /= length; dz /= length;
  return [-dz, dx];
}

export function cumulativeAlong(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return along;
}

// stations: [[along, halfWidth, offset], ...] sorted by along; offset > 0 is the +chordNormal side.
function sampleStations(stations, s, nominalHalf) {
  if (s < stations[0][0] || s > stations.at(-1)[0]) return [nominalHalf, 0];
  let lo = 0, hi = stations.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (stations[mid][0] <= s) lo = mid; else hi = mid;
  }
  const a = stations[lo], b = stations[hi], span = b[0] - a[0];
  const t = span > 1e-9 ? (s - a[0]) / span : 0;
  return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function pointAt(points, along, s) {
  let i = 1;
  while (i < points.length - 1 && along[i] < s) i++;
  const span = along[i] - along[i - 1], t = span > 1e-9 ? (s - along[i - 1]) / span : 0;
  return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
}

// Returns a render clone of `road` with densified, shifted points and per-point half widths.
export function applyRoadClearance(road, clearance) {
  const stations = clearance.stations;
  const along = cumulativeAlong(road.p);
  const nominalHalf = (finite(road.w) && road.w > 0 ? road.w : 4) / 2;
  const entries = road.p.map((point, index) => ({ s: along[index], point, index }));
  for (const [s] of stations) {
    if (s > 1e-6 && s < along.at(-1) - 1e-6 && !entries.some(e => Math.abs(e.s - s) < 1e-6)) {
      entries.push({ s, point: pointAt(road.p, along, s), index: -1 });
    }
  }
  entries.sort((a, b) => a.s - b.s);
  const normals = entries.map((_, i) => null);
  // normals come from the original centreline direction so shifts are independent of the insertions
  entries.forEach((entry, i) => {
    const probe = [pointAt(road.p, along, Math.max(0, entry.s - 0.5)), entry.point,
      pointAt(road.p, along, Math.min(along.at(-1), entry.s + 0.5))];
    normals[i] = chordNormal(probe, 1);
  });
  const protectedIndex = new Set([0, road.p.length - 1, ...(road.nodeIndices || [])]);
  const kept = [];
  entries.forEach((entry, i) => {
    const [half, offset] = sampleStations(stations, entry.s, nominalHalf);
    const point = [+(entry.point[0] + normals[i][0] * offset).toFixed(3), +(entry.point[1] + normals[i][1] * offset).toFixed(3)];
    const keep = { point, half, index: entry.index, locked: entry.index >= 0 && protectedIndex.has(entry.index) };
    const last = kept.at(-1);
    // Shifting can collapse near-duplicate vertices into slivers; drop the unprotected one of a too-close pair.
    if (last && Math.hypot(point[0] - last.point[0], point[1] - last.point[1]) < MIN_VERTEX_GAP) {
      if (!keep.locked) return;
      if (!last.locked) kept.pop();
    }
    kept.push(keep);
  });
  const points = kept.map(k => k.point), halfWidths = kept.map(k => k.half), indexMap = new Map();
  kept.forEach((k, i) => { if (k.index >= 0) indexMap.set(k.index, i); });
  const clone = { ...road, p: points, renderHalfWidths: halfWidths };
  if (Array.isArray(road.nodeIndices)) clone.nodeIndices = road.nodeIndices.map(index => indexMap.get(index) ?? index);
  return clone;
}

// Render clone whose points strictly between fromIndex and toIndex are replaced by `points` (detour around a footprint).
export function applyRoadReroute(road, reroute) {
  const { fromIndex, toIndex, points } = reroute, removed = toIndex - fromIndex - 1, delta = points.length - removed;
  const clone = { ...road, p: [...road.p.slice(0, fromIndex + 1), ...points, ...road.p.slice(toIndex)] };
  if (Array.isArray(road.nodeIndices) && Array.isArray(road.nodeIds)) {
    const keep = road.nodeIndices.map(index => index <= fromIndex || index >= toIndex);
    clone.nodeIndices = road.nodeIndices.filter((_, i) => keep[i]).map(index => index >= toIndex ? index + delta : index);
    clone.nodeIds = road.nodeIds.filter((_, i) => keep[i]);
  }
  return clone;
}

export function applyRoadClearances(roads, corrections) {
  if (corrections?.enabled === false) return roads;
  const list = corrections?.roadClearances || [], reroutes = new Map((corrections?.roadReroutes || []).map(item => [item.osmId, item]));
  if (!list.length && !reroutes.size) return roads;
  const byId = new Map(list.map(item => [item.osmId, item]));
  return roads.map(original => {
    const road = reroutes.has(original.osmId) ? applyRoadReroute(original, reroutes.get(original.osmId)) : original;
    return byId.has(road.osmId) ? applyRoadClearance(road, byId.get(road.osmId)) : road;
  });
}

export function validateRoadReroutes(list, roads = null) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new TypeError('roadReroutes must be an array');
  const ids = new Set();
  for (const item of list) {
    const bad = message => new TypeError(`Invalid road reroute${item?.osmId ? ` for OSM ${item.osmId}` : ''}: ${message}`);
    if (!Number.isInteger(item?.osmId) || item.osmId <= 0 || ids.has(item.osmId)) throw bad('osmId');
    if (item.source?.type !== 'catastro-clearance' || !['low', 'medium', 'high'].includes(item.source.confidence) ||
        typeof item.source.notes !== 'string' || !item.source.notes) throw bad('source');
    if (!Number.isInteger(item.fromIndex) || !Number.isInteger(item.toIndex) || item.fromIndex < 0 || item.toIndex <= item.fromIndex + 1) throw bad('indices');
    if (!Array.isArray(item.points) || !item.points.length || item.points.some(pt => !Array.isArray(pt) || pt.length !== 2 || !pt.every(finite))) throw bad('points');
    const road = Array.isArray(roads) ? roads.find(r => r.osmId === item.osmId) : null;
    if (Array.isArray(roads) && !road) throw new Error(`Road reroute references missing OSM road ${item.osmId}`);
    if (road && item.toIndex >= road.p.length) throw bad('indices out of range');
    ids.add(item.osmId);
  }
  return list;
}

// Same vertex-coordinate lookup as the ribbon builder (road-topology.mjs renderHalfWidthLookup).
export function halfWidthLookup(road) {
  if (!Array.isArray(road.renderHalfWidths)) return null;
  const map = new Map(road.p.map((point, i) => [`${point[0]},${point[1]}`, road.renderHalfWidths[i]]));
  return point => map.get(`${point[0]},${point[1]}`);
}

// Inner drawn road (|offset| <= halfWidth) as per-segment quads, matching the ribbon row construction.
export function roadQuads(points, halfWidths) {
  const rows = points.map((point, i) => {
    const n = chordNormal(points, i), h = halfWidths[i];
    return [[point[0] - n[0] * h, point[1] - n[1] * h], [point[0] + n[0] * h, point[1] + n[1] * h]];
  });
  const quads = [];
  for (let i = 0; i + 1 < rows.length; i++) quads.push([rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0]]);
  // Vertex discs approximate the round joins / junction patches of the real mesh (stricter than bare quads).
  points.forEach((point, i) => quads.push(Array.from({ length: 12 }, (_, k) => [
    point[0] + Math.cos(k * Math.PI / 6) * halfWidths[i], point[1] + Math.sin(k * Math.PI / 6) * halfWidths[i]])));
  return quads;
}

export function renderedRoadQuads(road) {
  const half = road.renderHalfWidths || road.p.map(() => (finite(road.w) && road.w > 0 ? road.w : 4) / 2);
  return roadQuads(road.p, half);
}

export function validateRoadClearances(list, roads = null) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new TypeError('roadClearances must be an array');
  const ids = new Set();
  for (const item of list) {
    const bad = message => new TypeError(`Invalid road clearance${item?.osmId ? ` for OSM ${item.osmId}` : ''}: ${message}`);
    if (!Number.isInteger(item?.osmId) || item.osmId <= 0 || ids.has(item.osmId)) throw bad('osmId');
    if (item.source?.type !== 'catastro-clearance' || !['low', 'medium', 'high'].includes(item.source.confidence) ||
        typeof item.source.notes !== 'string' || !item.source.notes) throw bad('source');
    const stations = item.stations;
    if (!Array.isArray(stations) || stations.length < 2) throw bad('stations');
    stations.forEach((station, i) => {
      if (!Array.isArray(station) || station.length !== 3 || !station.every(finite) || station[1] <= 0 ||
          i > 0 && station[0] <= stations[i - 1][0]) throw bad('station values');
    });
    ids.add(item.osmId);
  }
  if (Array.isArray(roads)) {
    const known = new Set(roads.map(road => road.osmId));
    for (const id of ids) if (!known.has(id)) throw new Error(`Road clearance references missing OSM road ${id}`);
  }
  return list;
}
