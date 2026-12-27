import { validateRoadClearances, validateRoadReroutes } from './road-clearance.mjs';

export const CONCRETE_RENDER_CLASS = 4;

const finitePoint = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
const signedArea = polygon => polygon.reduce((sum, point, index) => {
  const next = polygon[(index + 1) % polygon.length];
  return sum + point[0] * next[1] - next[0] * point[1];
}, 0) / 2;

export function validateSiteCorrections(corrections, roads = null) {
  if (!corrections || corrections.schemaVersion !== 1 ||
      corrections.coordinateSystem !== 'world-local-x-east-z-south-m' ||
      !Array.isArray(corrections.roads) || !Array.isArray(corrections.surfaces)) {
    throw new TypeError('Invalid site-corrections schema or coordinate system');
  }

  const roadIds = new Set();
  for (const correction of corrections.roads) {
    if (!Number.isInteger(correction.osmId) || correction.osmId <= 0 || roadIds.has(correction.osmId) ||
        correction.renderSurface !== 'concrete' || correction.source?.type !== 'orthophoto-trace' ||
        typeof correction.source.file !== 'string' || !correction.source.file ||
        !['low', 'medium', 'high'].includes(correction.source.confidence)) {
      throw new TypeError(`Invalid road correction${correction.osmId ? ` for OSM ${correction.osmId}` : ''}`);
    }
    roadIds.add(correction.osmId);
  }

  validateRoadClearances(corrections.roadClearances, roads);
  validateRoadReroutes(corrections.roadReroutes, roads);

  const surfaceIds = new Set();
  for (const surface of corrections.surfaces) {
    if (!surface.id || surfaceIds.has(surface.id) || surface.kind !== 'hardstanding' ||
        surface.renderMaterial !== 'concrete' || !Array.isArray(surface.polygon) || surface.polygon.length < 3 ||
        surface.polygon.some(point => !finitePoint(point)) || Math.abs(signedArea(surface.polygon)) < 0.1 ||
        !surface.buildingRef || surface.source?.type !== 'orthophoto-trace' ||
        typeof surface.source.file !== 'string' || !Array.isArray(surface.source.pixelPolygon) ||
        surface.source.pixelPolygon.length !== surface.polygon.length ||
        surface.source.pixelPolygon.some(point => !finitePoint(point)) ||
        !['low', 'medium', 'high'].includes(surface.source.confidence)) {
      throw new TypeError(`Invalid site surface correction${surface.id ? ` ${surface.id}` : ''}`);
    }
    surfaceIds.add(surface.id);
  }

  if (Array.isArray(roads)) {
    const knownRoadIds = new Set(roads.map(road => road.osmId).filter(Number.isInteger));
    for (const osmId of roadIds) if (!knownRoadIds.has(osmId)) {
      throw new Error(`Site correction references missing OSM road ${osmId}`);
    }
  }

  return corrections;
}

export function applyRoadSurfaceCorrections(topology, roads, corrections) {
  const explicit = new Map((corrections?.enabled === false ? [] : corrections?.roads || [])
    .map(item => [item.osmId, item.renderSurface]));
  const painted = [], verticesChanged = { concrete: 0 };

  for (let roadIndex = 0; roadIndex < roads.length; roadIndex++) {
    const road = roads[roadIndex];
    if (explicit.get(road.osmId) !== 'concrete') continue;
    const meshes = topology?.ribbonMeshes?.[roadIndex] || [];
    if (!meshes.length) continue;
    for (const mesh of meshes) {
      if (!Array.isArray(mesh.aRd) && !ArrayBuffer.isView(mesh.aRd) || mesh.aRd.length % 4 !== 0) {
        throw new TypeError(`Invalid ribbon attributes for concrete road ${road.osmId}`);
      }
      for (let index = 3; index < mesh.aRd.length; index += 4) {
        if (mesh.aRd[index] !== CONCRETE_RENDER_CLASS) {
          mesh.aRd[index] = CONCRETE_RENDER_CLASS;
          verticesChanged.concrete++;
        }
      }
    }
    painted.push(road.osmId);
  }

  return { concreteRoadIds: painted, verticesChanged };
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
    if ((zi > point[1]) !== (zj > point[1]) &&
        point[0] < (xj - xi) * (point[1] - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(a, b, c, d) {
  const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const onSegment = (p, q, r) => Math.abs(orient(p, q, r)) <= 1e-9 &&
    q[0] >= Math.min(p[0], r[0]) - 1e-9 && q[0] <= Math.max(p[0], r[0]) + 1e-9 &&
    q[1] >= Math.min(p[1], r[1]) - 1e-9 && q[1] <= Math.max(p[1], r[1]) + 1e-9;
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  return onSegment(a, c, b) || onSegment(a, d, b) || onSegment(c, a, d) || onSegment(c, b, d);
}

export function polygonsOverlap(first, second) {
  if (first.some(point => pointInPolygon(point, second)) || second.some(point => pointInPolygon(point, first))) return true;
  return first.some((point, index) => {
    const next = first[(index + 1) % first.length];
    return second.some((other, otherIndex) =>
      segmentsIntersect(point, next, other, second[(otherIndex + 1) % second.length]));
  });
}
