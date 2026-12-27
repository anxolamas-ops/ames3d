import polygonClipping from 'polygon-clipping';
import { orient2d } from 'robust-predicates';
import * as poly2triNamespace from 'poly2tri';

const poly2tri = poly2triNamespace.default || globalThis.poly2tri;

const EPS = 1e-8;
const MAX_JUNCTION_EDGE_M = 1.5;
const MAX_JUNCTION_DEM_ERROR_M = 0.05;
const MAX_JUNCTION_REFINEMENT_ITERATIONS = 64;
const MAX_JUNCTION_VERTICES = 50000;
const MIN_REFINEMENT_EDGE_M = 0.01;
const MIN_REFINEMENT_DOUBLE_AREA = 1e-8;
const MAX_JUNCTION_CUT_DISTANCE_FACTOR = 2.5;
const MAX_ROAD_MITER_FACTOR = 4;
const MAX_ROAD_BEND_PATCH_POINTS = 64;
const MAX_ROAD_BEND_MICROHOLE_AREA_M2 = 1e-4;
const MAX_ROAD_BEND_MICROHOLE_SPAN_M = 0.2;
const MAX_ROAD_BEND_MICROHOLE_EFFECTIVE_WIDTH_M = 0.001;
const MAX_ZERO_AREA_FACE_FLOAT32_WIDTH_M = 0.001;
const MAX_ZERO_AREA_FACE_FLOAT32_AREA_M2 = 0.01;
const HOLE_BOUNDARY_TOLERANCE_M = 1e-7;
const MAX_FLOAT32_EDGE_FLIP_SEARCH_STATES = 64;
const MAX_FLOAT32_EDGE_FLIP_SEARCH_DEPTH = 6;
const R3_PLATEAU_PROGRESS_OSM_IDS = new Set([242156049, 941442047]);
const FIXED_HOLE_TRIANGULATION_STRATEGIES = new Map([
  [242156049, 'poly2tri-constrained-delaunay'],
  [941442047, 'poly2tri-constrained-delaunay'],
]);

export const ROAD_DIRT_TYPES = new Set(['track', 'path', 'footway', 'steps', 'bridleway', 'cycleway']);

const finitePoint = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const samePoint = (a, b, eps = EPS) => Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
const lerpPoint = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function clipSegmentParams(a, b, bounds) {
  if (!finitePoint(a) || !finitePoint(b)) return null;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const p = [-dx, dx, -dz, dz];
  const q = [a[0] - bounds.minX, bounds.maxX - a[0], a[1] - bounds.minZ, bounds.maxZ - a[1]];
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) <= EPS) {
      if (q[i] < -EPS) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) {
      if (t > t1 + EPS) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0 - EPS) return null;
      if (t < t1) t1 = t;
    }
  }
  if (t0 > t1 + EPS) return null;
  t0 = Math.max(0, Math.min(1, t0));
  t1 = Math.max(0, Math.min(1, t1));
  return { t0, t1, a: lerpPoint(a, b, t0), b: lerpPoint(a, b, t1) };
}

export function clipSegmentToRect(a, b, bounds) {
  const clipped = clipSegmentParams(a, b, bounds);
  return clipped ? [clipped.a, clipped.b] : null;
}

export function offsetPointWithinRect(point, normal, offset, bounds) {
  const x = point[0] + normal[0] * offset;
  const z = point[1] + normal[1] * offset;
  return [
    Math.max(bounds.minX, Math.min(bounds.maxX, x)),
    Math.max(bounds.minZ, Math.min(bounds.maxZ, z)),
  ];
}

export function expandRect(bounds, padding = 0) {
  if (!bounds || !['minX', 'maxX', 'minZ', 'maxZ'].every(key => Number.isFinite(bounds[key])) ||
      bounds.minX > bounds.maxX || bounds.minZ > bounds.maxZ || !Number.isFinite(padding) || padding < 0) {
    throw new TypeError('bounds and non-negative padding must be finite');
  }
  return { minX: bounds.minX - padding, maxX: bounds.maxX + padding,
    minZ: bounds.minZ - padding, maxZ: bounds.maxZ + padding };
}

export function roadSurfaceBounds(bounds, roads, water = []) {
  const roadReach = roads.reduce((maximum, road) => {
    const halfWidth = Number.isFinite(road.w) && road.w > 0 ? road.w / 2 : 2;
    const shoulder = ROAD_DIRT_TYPES.has(road.t) ? 0.4 : 0.8;
    return Math.max(maximum, halfWidth + shoulder);
  }, 0);
  const waterReach = water.reduce((maximum, stream) => {
    const width = Number.isFinite(stream.w) && stream.w > 0 ? stream.w : 1.5;
    return Math.max(maximum, width / 2 + 0.3);
  }, 0);
  // Covers the largest permitted junction cut distance plus its bounded arm miter.
  return expandRect(bounds, Math.max(roadReach * (MAX_JUNCTION_CUT_DISTANCE_FACTOR + MAX_ROAD_MITER_FACTOR), waterReach));
}

function clampPointToRect(point, bounds) {
  return [
    Math.max(bounds.minX, Math.min(bounds.maxX, point[0])),
    Math.max(bounds.minZ, Math.min(bounds.maxZ, point[1])),
  ];
}

export function clipPolylineToRect(points, bounds) {
  const runs = [];
  let current = [];
  const flush = () => {
    if (current.length >= 2) runs.push(current);
    current = [];
  };
  const append = p => {
    if (!current.length || !samePoint(current[current.length - 1], p)) current.push(p);
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const clipped = clipSegmentParams(points[i], points[i + 1], bounds);
    if (!clipped || distance(clipped.a, clipped.b) <= EPS) {
      flush();
      continue;
    }
    if (!current.length || !samePoint(current[current.length - 1], clipped.a)) {
      flush();
      append(clipped.a);
    }
    append(clipped.b);
    if (clipped.t1 < 1 - EPS) flush();
  }
  flush();
  return runs;
}

function clipPolylineDetailsToRect(run, bounds) {
  const runs = [];
  let current = null;
  const flush = endCut => {
    if (current?.points.length >= 2) runs.push({ ...current, cutEnd: endCut || current.cutEnd || null });
    current = null;
  };
  const append = (point, along) => {
    const last = current.points.length - 1;
    if (last < 0 || !samePoint(current.points[last], point)) {
      current.points.push(point);
      current.along.push(along);
    }
  };

  for (let i = 0; i + 1 < run.points.length; i++) {
    const clipped = clipSegmentParams(run.points[i], run.points[i + 1], bounds);
    if (!clipped || distance(clipped.a, clipped.b) <= EPS) {
      flush(null);
      continue;
    }
    const startsAtSource = clipped.t0 <= EPS;
    const endsAtSource = clipped.t1 >= 1 - EPS;
    if (!current || !samePoint(current.points[current.points.length - 1], clipped.a)) {
      flush(null);
      current = {
        points: [],
        along: [],
        cutStart: i === 0 && startsAtSource ? run.cutStart || null : null,
        cutEnd: null,
      };
    }
    const aAlong = run.along[i] + (run.along[i + 1] - run.along[i]) * clipped.t0;
    const bAlong = run.along[i] + (run.along[i + 1] - run.along[i]) * clipped.t1;
    append(clipped.a, aAlong);
    append(clipped.b, bAlong);
    if (!endsAtSource) flush(null);
    else if (i === run.points.length - 2 && run.cutEnd) current.cutEnd = run.cutEnd;
  }
  flush(null);
  return runs;
}

export function clipPolygonToRect(polygon, bounds) {
  let output = polygon.filter(finitePoint).map(p => [p[0], p[1]]);
  const planes = [
    { inside: p => p[0] >= bounds.minX - EPS, cross: (a, b) => lerpPoint(a, b, (bounds.minX - a[0]) / (b[0] - a[0])) },
    { inside: p => p[0] <= bounds.maxX + EPS, cross: (a, b) => lerpPoint(a, b, (bounds.maxX - a[0]) / (b[0] - a[0])) },
    { inside: p => p[1] >= bounds.minZ - EPS, cross: (a, b) => lerpPoint(a, b, (bounds.minZ - a[1]) / (b[1] - a[1])) },
    { inside: p => p[1] <= bounds.maxZ + EPS, cross: (a, b) => lerpPoint(a, b, (bounds.maxZ - a[1]) / (b[1] - a[1])) },
  ];
  for (const plane of planes) {
    if (!output.length) break;
    const input = output;
    output = [];
    let previous = input[input.length - 1], previousInside = plane.inside(previous);
    for (const point of input) {
      const pointInside = plane.inside(point);
      if (pointInside) {
        if (!previousInside) output.push(plane.cross(previous, point));
        output.push(point);
      } else if (previousInside) {
        output.push(plane.cross(previous, point));
      }
      previous = point;
      previousInside = pointInside;
    }
  }
  const clean = [];
  for (const p of output) if (!clean.length || !samePoint(clean[clean.length - 1], p)) clean.push(p);
  if (clean.length > 2 && samePoint(clean[0], clean[clean.length - 1])) clean.pop();
  return clean.length >= 3 && Math.abs(polygonArea(clean)) > EPS ? clean : [];
}

export function clipSurfaceMeshToRect(mesh, bounds, options = {}) {
  const fail = (reason, details = null) => ({ valid: false, reason, details, positions: [], aRd: [], indices: [] });
  const positions = mesh?.positions, aRd = mesh?.aRd, indices = mesh?.indices;
  if (!Array.isArray(positions) && !ArrayBuffer.isView(positions)) return fail('invalid-surface-positions');
  if (!Array.isArray(aRd) && !ArrayBuffer.isView(aRd)) return fail('invalid-surface-attributes');
  if (!Array.isArray(indices) && !ArrayBuffer.isView(indices)) return fail('invalid-surface-indices');
  if (positions.length % 3 || aRd.length !== positions.length / 3 * 4 || indices.length % 3 ||
      !['minX', 'maxX', 'minZ', 'maxZ'].every(key => Number.isFinite(bounds?.[key])) ||
      bounds.minX > bounds.maxX || bounds.minZ > bounds.maxZ) return fail('invalid-surface-layout-or-bounds');
  if ([...positions, ...aRd].some(value => !Number.isFinite(value))) return fail('non-finite-surface-attribute');

  const outputPositions = [], outputRd = [], outputIndices = [];
  const vertexIndices = new Map(), intersections = new Map();
  const float32Bits = new DataView(new ArrayBuffer(4));
  const nextFloat32 = (value, direction) => {
    const rounded = Math.fround(value);
    if (rounded === 0) {
      float32Bits.setUint32(0, direction > 0 ? 1 : 0x80000001, false);
      return float32Bits.getFloat32(0, false);
    }
    float32Bits.setFloat32(0, rounded, false);
    let bits = float32Bits.getUint32(0, false);
    bits += direction > 0 ? (rounded > 0 ? 1 : -1) : (rounded > 0 ? -1 : 1);
    float32Bits.setUint32(0, bits, false);
    return float32Bits.getFloat32(0, false);
  };
  const float32Inside = (value, minimum, maximum) => {
    let rounded = Math.fround(value);
    if (rounded < minimum) rounded = nextFloat32(rounded, 1);
    if (rounded > maximum) rounded = nextFloat32(rounded, -1);
    return rounded;
  };
  const localFloat32Inside = (value, origin, minimum, maximum) => {
    let local = Math.fround(value - origin);
    for (let attempt = 0; attempt < 4; attempt++) {
      const world = origin + local;
      if (world < minimum) local = nextFloat32(local, 1);
      else if (world > maximum) local = nextFloat32(local, -1);
      else break;
    }
    return local;
  };
  const valueKey = values => values.map(value => String(value === 0 ? 0 : value)).join(',');
  const positionKey = vertex => valueKey(vertex.position);
  const vertexKey = vertex => `${valueKey(vertex.position)}|${valueKey(vertex.rd)}`;
  const readVertex = index => ({
    position: [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]],
    rd: [aRd[index * 4], aRd[index * 4 + 1], aRd[index * 4 + 2], aRd[index * 4 + 3]],
  });
  const addVertex = vertex => {
    const key = vertexKey(vertex);
    let index = vertexIndices.get(key);
    if (index == null) {
      index = outputPositions.length / 3;
      vertexIndices.set(key, index);
      outputPositions.push(...vertex.position);
      outputRd.push(...vertex.rd);
    }
    return index;
  };
  const planes = [
    { id: 'minX', axis: 0, bound: bounds.minX },
    { id: 'maxX', axis: 0, bound: bounds.maxX },
    { id: 'minZ', axis: 2, bound: bounds.minZ },
    { id: 'maxZ', axis: 2, bound: bounds.maxZ },
  ];
  const intersection = (first, second, plane) => {
    let a = first, b = second, keyA = positionKey(first), keyB = positionKey(second);
    if (keyA > keyB) { [a, b] = [b, a]; [keyA, keyB] = [keyB, keyA]; }
    const key = `${plane.id}|${keyA}|${keyB}`;
    const denominator = b.position[plane.axis] - a.position[plane.axis];
    if (denominator === 0) return null;
    const t = (plane.bound - a.position[plane.axis]) / denominator;
    if (!Number.isFinite(t) || t < -1e-9 || t > 1 + 1e-9) return null;
    if (t <= 0) return a;
    if (t >= 1) return b;
    let position = intersections.get(key);
    if (!position) {
      position = a.position.map((value, i) => value + (b.position[i] - value) * t);
      position[plane.axis] = plane.bound;
      intersections.set(key, position);
    }
    const rd = [0, 1, 2].map(i => a.rd[i] + (b.rd[i] - a.rd[i]) * t);
    rd.push(a.rd[3]);
    return { position, rd };
  };
  const sameVertex = (a, b) => vertexKey(a) === vertexKey(b);
  let clippedTriangles = 0, droppedTriangles = 0, outputTriangles = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const sourceIndices = [indices[i], indices[i + 1], indices[i + 2]];
    if (sourceIndices.some(index => !Number.isInteger(index) || index < 0 || index >= positions.length / 3)) {
      return fail('invalid-surface-index');
    }
    let polygon = sourceIndices.map(readVertex);
    if (polygon.some(vertex => vertex.rd[3] !== polygon[0].rd[3])) return fail('mixed-categorical-triangle-attribute');
    const sourceArea = polygonArea(polygon.map(vertex => [vertex.position[0], vertex.position[2]]));
    if (!Number.isFinite(sourceArea)) return fail('non-finite-surface-triangle');
    if (sourceArea >= -1e-12) return fail(sourceArea > 1e-12 ? 'inverted-source-triangle' : 'degenerate-source-triangle',
      { triangleIndex: i / 3, sourceIndices, sourcePositions: polygon.map(vertex => vertex.position) });
    let wasClipped = false;
    for (const plane of planes) {
      if (!polygon.length) break;
      const input = polygon;
      polygon = [];
      let previous = input.at(-1), previousInside = plane.id === 'minX' || plane.id === 'minZ' ?
        previous.position[plane.axis] >= plane.bound : previous.position[plane.axis] <= plane.bound;
      for (const current of input) {
        const currentInside = plane.id === 'minX' || plane.id === 'minZ' ?
          current.position[plane.axis] >= plane.bound : current.position[plane.axis] <= plane.bound;
        if (currentInside !== previousInside) {
          const crossed = intersection(previous, current, plane);
          if (!crossed) return fail('surface-clipping-intersection-failed');
          polygon.push(crossed);
          wasClipped = true;
        }
        if (currentInside) polygon.push(current);
        else wasClipped = true;
        previous = current;
        previousInside = currentInside;
      }
      const clean = [];
      for (const vertex of polygon) if (!clean.length || !sameVertex(clean.at(-1), vertex)) clean.push(vertex);
      if (clean.length > 2 && sameVertex(clean[0], clean.at(-1))) clean.pop();
      polygon = clean;
    }
    if (wasClipped) clippedTriangles++;
    if (polygon.length < 3 || Math.abs(polygonArea(polygon.map(vertex => [vertex.position[0], vertex.position[2]]))) <= 1e-12) {
      droppedTriangles++;
      continue;
    }
    for (let vertex = 1; vertex + 1 < polygon.length; vertex++) {
      const triangle = [polygon[0], polygon[vertex], polygon[vertex + 1]];
      const area = polygonArea(triangle.map(point => [point.position[0], point.position[2]]));
      if (Math.abs(area) <= 1e-12) { droppedTriangles++; continue; }
      if (sourceArea !== 0 && Math.sign(area) !== Math.sign(sourceArea)) return fail('surface-clipping-winding-changed');
      outputIndices.push(...triangle.map(addVertex));
      outputTriangles++;
    }
  }
  const finalPositions = outputPositions.map((value, index) => index % 3 === 0 ?
    float32Inside(value, bounds.minX, bounds.maxX) : index % 3 === 2 ?
      float32Inside(value, bounds.minZ, bounds.maxZ) : Math.fround(value));
  const renderOrigin = [0, 0, 0];
  for (let index = 0; index < outputPositions.length; index += 3) {
    renderOrigin[0] += outputPositions[index] / (outputPositions.length / 3);
    renderOrigin[2] += outputPositions[index + 2] / (outputPositions.length / 3);
  }
  const renderPositions = outputPositions.map((value, index) => index % 3 === 0 ?
    localFloat32Inside(value, renderOrigin[0], bounds.minX, bounds.maxX) : index % 3 === 2 ?
      localFloat32Inside(value, renderOrigin[2], bounds.minZ, bounds.maxZ) : Math.fround(value));
  const finalRd = outputRd.map(Math.fround);
  if ([...finalPositions, ...renderPositions, ...finalRd].some(value => !Number.isFinite(value))) {
    return fail('non-finite-float32-clipped-attribute');
  }
  for (let i = 0; options.deferFloat32Validation !== true && i < outputIndices.length; i += 3) {
    const a = outputIndices[i] * 3, b = outputIndices[i + 1] * 3, c = outputIndices[i + 2] * 3;
    const ax = renderPositions[a], ay = renderPositions[a + 1], az = renderPositions[a + 2];
    const abx = renderPositions[b] - ax, aby = renderPositions[b + 1] - ay, abz = renderPositions[b + 2] - az;
    const acx = renderPositions[c] - ax, acy = renderPositions[c + 1] - ay, acz = renderPositions[c + 2] - az;
    const projectedDoubleArea = abx * acz - abz * acx;
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    if (projectedDoubleArea >= -1e-8 || ny <= 1e-8 || Math.hypot(nx, ny, nz) <= 1e-8) {
      return fail('invalid-float32-clipped-triangle', { triangleIndex: i / 3, indices: [outputIndices[i],
        outputIndices[i + 1], outputIndices[i + 2]], projectedDoubleArea, normalY: ny, positionOrigin: renderOrigin,
      precisePoints: [a, b, c].map(offset => [outputPositions[offset], outputPositions[offset + 1], outputPositions[offset + 2]]),
      renderPoints: [a, b, c].map(offset => [renderPositions[offset], renderPositions[offset + 1], renderPositions[offset + 2]]) });
    }
  }
  if (finalPositions.some((value, index) => index % 3 === 0 && (value < bounds.minX || value > bounds.maxX) ||
      index % 3 === 2 && (value < bounds.minZ || value > bounds.maxZ))) return fail('float32-clipped-vertex-outside-bounds');
  return { valid: true, positions: finalPositions, renderPositions, positionOrigin: renderOrigin,
    precisePositions: outputPositions,
    aRd: finalRd, indices: outputIndices,
    stats: { inputTriangles: indices.length / 3, clippedTriangles, droppedTriangles, outputTriangles,
      outputVertices: outputPositions.length / 3 } };
}

export function clipSurfaceMeshToTerrainGrid(mesh, terrain) {
  const fail = (reason, details = null) => ({ valid: false, reason, details, positions: [], aRd: [], indices: [] });
  const positions = mesh?.positions, aRd = mesh?.aRd, indices = mesh?.indices;
  const GS = terrain?.GS, I0 = terrain?.I0, J0 = terrain?.J0, heightAt = terrain?.heightAt;
  const lift = terrain?.lift ?? 0;
  if ((!Array.isArray(positions) && !ArrayBuffer.isView(positions)) ||
      (!Array.isArray(aRd) && !ArrayBuffer.isView(aRd)) ||
      (!Array.isArray(indices) && !ArrayBuffer.isView(indices)) || positions.length % 3 ||
      aRd.length !== positions.length / 3 * 4 || indices.length % 3 ||
      !Number.isFinite(GS) || GS <= 0 || !Number.isInteger(I0) || I0 < 1 ||
      !Number.isInteger(J0) || J0 < 1 || typeof heightAt !== 'function' || !Number.isFinite(lift)) {
    return fail('invalid-terrain-grid-mesh-or-options');
  }
  for (let index = 0; index < positions.length; index++) {
    if (!Number.isFinite(positions[index])) return fail('non-finite-terrain-grid-input', { attribute: 'positions', index });
  }
  for (let index = 0; index < aRd.length; index++) {
    if (!Number.isFinite(aRd[index])) return fail('non-finite-terrain-grid-input', { attribute: 'aRd', index });
  }
  const renderOrigin = [0, 0, 0], renderBounds = { minX: Infinity, maxX: -Infinity,
    minZ: Infinity, maxZ: -Infinity };
  for (let index = 0; index < positions.length; index += 3) {
    renderBounds.minX = Math.min(renderBounds.minX, positions[index]);
    renderBounds.maxX = Math.max(renderBounds.maxX, positions[index]);
    renderBounds.minZ = Math.min(renderBounds.minZ, positions[index + 2]);
    renderBounds.maxZ = Math.max(renderBounds.maxZ, positions[index + 2]);
  }
  // Minimise the largest local coordinate, independently of vertex density or
  // ordering. The arithmetic mean can push constrained seam facets across a
  // Float32 winding/area threshold when unrelated vertices enter the batch.
  if (positions.length) {
    renderOrigin[0] = (renderBounds.minX + renderBounds.maxX) / 2;
    renderOrigin[2] = (renderBounds.minZ + renderBounds.maxZ) / 2;
  }
  const float32Bits = new DataView(new ArrayBuffer(4));
  const nextFloat32 = (value, direction) => {
    const rounded = Math.fround(value);
    if (rounded === 0) {
      float32Bits.setUint32(0, direction > 0 ? 1 : 0x80000001, false);
      return float32Bits.getFloat32(0, false);
    }
    float32Bits.setFloat32(0, rounded, false);
    let bits = float32Bits.getUint32(0, false);
    bits += direction > 0 ? (rounded > 0 ? 1 : -1) : (rounded > 0 ? -1 : 1);
    float32Bits.setUint32(0, bits, false);
    return float32Bits.getFloat32(0, false);
  };
  const localFloat32Inside = (value, origin, minimum, maximum) => {
    let local = Math.fround(value - origin);
    for (let attempt = 0; attempt < 4; attempt++) {
      const world = origin + local;
      if (world < minimum) local = nextFloat32(local, 1);
      else if (world > maximum) local = nextFloat32(local, -1);
      else break;
    }
    return local;
  };

  // R5 clipping can leave sub-ulp slivers far from the world origin. Translate
  // before taking cross products: world-coordinate shoelace cancellation can
  // turn a near-point facet into a falsely positive (inverted) area.
  const terrainArea = polygon => {
    if (polygon.length < 3) return 0;
    const [x, , z] = polygon[0].position;
    let twiceArea = 0;
    for (let index = 1; index + 1 < polygon.length; index++) {
      const a = polygon[index].position, b = polygon[index + 1].position;
      twiceArea += (a[0] - x) * (b[2] - z) - (a[2] - z) * (b[0] - x);
    }
    return twiceArea * 0.5;
  };
  // Use precisely the final uploaded frame, including inward bounds rounding.
  const projectVertex = vertex => [
    localFloat32Inside(vertex.position[0], renderOrigin[0], renderBounds.minX, renderBounds.maxX),
    localFloat32Inside(vertex.position[2], renderOrigin[2], renderBounds.minZ, renderBounds.maxZ),
  ];

  const gridWidth = 2 * I0 + 1, gridHeight = 2 * J0 + 1;
  const originX = -GS * I0, originZ = -GS * J0;
  // Clip only at actual DEM facets. Artificial metre-grid cuts can isolate a
  // narrow endpoint carrier which has no representable Float32 face, even
  // though the containing DEM facet does. Bound edge lengths after clipping.
  const subdivisionsPerCell = 1;
  const subCellSize = GS / subdivisionsPerCell;
  const maxSubCellI = (gridWidth - 1) * subdivisionsPerCell - 1;
  const maxSubCellJ = (gridHeight - 1) * subdivisionsPerCell - 1;
  const createBuffer = (ArrayType, initialCapacity = 1024) => {
    let data = new ArrayType(initialCapacity), length = 0;
    const reserve = count => {
      if (length + count <= data.length) return;
      let capacity = data.length;
      while (capacity < length + count) capacity *= 2;
      const next = new ArrayType(capacity);
      next.set(data.subarray(0, length));
      data = next;
    };
    return {
      get length() { return length; },
      push(value) { reserve(1); data[length++] = value; },
      push3(a, b, c) { reserve(3); data[length++] = a; data[length++] = b; data[length++] = c; },
      push4(a, b, c, d) { reserve(4); data[length++] = a; data[length++] = b; data[length++] = c; data[length++] = d; },
      view() { return data.subarray(0, length); },
    };
  };
  const outputPositions = createBuffer(Float64Array), outputRd = createBuffer(Float32Array);
  const outputIndices = createBuffer(Uint32Array);
  const vertexIndices = new Map();
  const valueKey = values => values.map(value => String(value === 0 ? 0 : value)).join(',');
  const positionKey = vertex => valueKey([vertex.position[0], vertex.position[1], vertex.position[2]]);
  const vertexKey = vertex => `${positionKey(vertex)}|${valueKey(vertex.rd.map(Math.fround))}`;
  const addVertex = vertex => {
    const key = vertexKey(vertex);
    let index = vertexIndices.get(key);
    if (index == null) {
      index = outputPositions.length / 3;
      vertexIndices.set(key, index);
      outputPositions.push3(vertex.position[0], vertex.position[1], vertex.position[2]);
      outputRd.push4(vertex.rd[0], vertex.rd[1], vertex.rd[2], vertex.rd[3]);
    }
    return index;
  };
  const readVertex = index => ({
    position: [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]],
    rd: [aRd[index * 4], aRd[index * 4 + 1], aRd[index * 4 + 2], aRd[index * 4 + 3]],
  });
  const clipPolygon = (polygon, plane) => {
    if (!polygon.length) return [];
    const signedDistance = vertex => plane.signed(vertex.position[0], vertex.position[2]);
    const inside = value => plane.keepPositive ? value >= -1e-10 : value <= 1e-10;
    const intersection = (first, second, firstDistance, secondDistance) => {
      let a = first, b = second, da = firstDistance, db = secondDistance;
      if (positionKey(a) > positionKey(b)) { [a, b] = [b, a]; [da, db] = [db, da]; }
      const denominator = da - db;
      if (denominator === 0) return null;
      const t = da / denominator;
      if (!Number.isFinite(t) || t < -1e-9 || t > 1 + 1e-9) return null;
      if (t <= 0) return a;
      if (t >= 1) return b;
      const point = a.position.map((value, index) => value + (b.position[index] - value) * t);
      if (plane.axis === 0) point[0] = plane.bound;
      else if (plane.axis === 2) point[2] = plane.bound;
      else if (Number.isFinite(plane.sum)) point[2] = plane.sum - point[0];
      const rd = [0, 1, 2].map(index => a.rd[index] + (b.rd[index] - a.rd[index]) * t);
      rd.push(a.rd[3]);
      return { position: point, rd };
    };
    const output = [];
    let previous = polygon.at(-1), previousDistance = signedDistance(previous), previousInside = inside(previousDistance);
    for (const current of polygon) {
      const currentDistance = signedDistance(current), currentInside = inside(currentDistance);
      if (currentInside !== previousInside) {
        const crossed = intersection(previous, current, previousDistance, currentDistance);
        if (!crossed) return null;
        output.push(crossed);
      }
      if (currentInside) output.push(current);
      previous = current;
      previousDistance = currentDistance;
      previousInside = currentInside;
    }
    // Clipping is precise: coincident render coordinates do not imply equal
    // records. Collapsing them here can replace a boundary's attribute carrier.
    const sameRecord = (first, second) => first.position.every((value, component) =>
      value === second.position[component]) && first.rd.every((value, component) => value === second.rd[component]);
    const clean = [];
    for (const vertex of output) if (!clean.length || !sameRecord(clean.at(-1), vertex)) clean.push(vertex);
    if (clean.length > 2 && sameRecord(clean[0], clean.at(-1))) clean.pop();
    return clean;
  };

  let outputTriangles = 0, clippedTriangles = 0, subCellsVisited = 0;
  let droppedFloat32DegenerateTriangles = 0, droppedFloat32DegenerateArea = 0;
  let maxDroppedFloat32DegenerateWidth = 0;
  for (let triangleIndex = 0; triangleIndex < indices.length; triangleIndex += 3) {
    const ids = [indices[triangleIndex], indices[triangleIndex + 1], indices[triangleIndex + 2]];
    if (ids.some(index => !Number.isInteger(index) || index < 0 || index >= positions.length / 3)) {
      return fail('invalid-terrain-grid-index', { triangleIndex: triangleIndex / 3, ids });
    }
    const source = ids.map(readVertex);
    if (source.some(vertex => vertex.rd[3] !== source[0].rd[3])) {
      return fail('mixed-categorical-terrain-grid-attribute', { triangleIndex: triangleIndex / 3 });
    }
    const sourceArea = terrainArea(source);
    if (!Number.isFinite(sourceArea) || sourceArea >= -1e-12) {
      return fail(sourceArea > 1e-12 ? 'inverted-terrain-grid-triangle' : 'degenerate-terrain-grid-triangle',
        { triangleIndex: triangleIndex / 3, positions: source.map(vertex => vertex.position) });
    }
    const minX = Math.min(...source.map(vertex => vertex.position[0]));
    const maxX = Math.max(...source.map(vertex => vertex.position[0]));
    const minZ = Math.min(...source.map(vertex => vertex.position[2]));
    const maxZ = Math.max(...source.map(vertex => vertex.position[2]));
    const gridMaxX = originX + (gridWidth - 1) * GS, gridMaxZ = originZ + (gridHeight - 1) * GS;
    if (minX < originX - 1e-6 || maxX > gridMaxX + 1e-6 ||
        minZ < originZ - 1e-6 || maxZ > gridMaxZ + 1e-6) {
      return fail('terrain-grid-does-not-cover-surface', { triangleIndex: triangleIndex / 3,
        bounds: { minX, maxX, minZ, maxZ }, gridBounds: { minX: originX, maxX: gridMaxX, minZ: originZ, maxZ: gridMaxZ } });
    }
    const firstI = Math.max(0, Math.min(maxSubCellI, Math.floor((minX - originX) / subCellSize)));
    const lastI = Math.max(0, Math.min(maxSubCellI, Math.floor((maxX - originX) / subCellSize)));
    const firstJ = Math.max(0, Math.min(maxSubCellJ, Math.floor((minZ - originZ) / subCellSize)));
    const lastJ = Math.max(0, Math.min(maxSubCellJ, Math.floor((maxZ - originZ) / subCellSize)));
    let triangleWasClipped = false;
    for (let subI = firstI; subI <= lastI; subI++) for (let subJ = firstJ; subJ <= lastJ; subJ++) {
      subCellsVisited++;
      const cellMinX = originX + subI * subCellSize, cellMaxX = cellMinX + subCellSize;
      const cellMinZ = originZ + subJ * subCellSize, cellMaxZ = cellMinZ + subCellSize;
      let cellPolygon = source;
      for (const plane of [
        { id: `minX:${cellMinX}`, axis: 0, bound: cellMinX, keepPositive: true, signed: x => x - cellMinX },
        { id: `maxX:${cellMaxX}`, axis: 0, bound: cellMaxX, keepPositive: false, signed: x => x - cellMaxX },
        { id: `minZ:${cellMinZ}`, axis: 2, bound: cellMinZ, keepPositive: true, signed: (_x, z) => z - cellMinZ },
        { id: `maxZ:${cellMaxZ}`, axis: 2, bound: cellMaxZ, keepPositive: false, signed: (_x, z) => z - cellMaxZ },
      ]) {
        cellPolygon = clipPolygon(cellPolygon, { ...plane, signed: plane.signed });
        if (cellPolygon == null) return fail('terrain-grid-cell-intersection-failed', { triangleIndex: triangleIndex / 3, subI, subJ });
        if (cellPolygon.length < 3) break;
      }
      if (cellPolygon.length < 3 || Math.abs(terrainArea(cellPolygon)) <= 1e-12) continue;
      triangleWasClipped = true;

      const demI = Math.min(gridWidth - 2, Math.floor(subI / subdivisionsPerCell));
      const demJ = Math.min(gridHeight - 2, Math.floor(subJ / subdivisionsPerCell));
      const demMinX = originX + demI * GS, demMinZ = originZ + demJ * GS;
      const diagonalSum = demMinX + demMinZ + GS;
      const diagonal = { id: `dem-diagonal:${demI}:${demJ}`, keepPositive: false, sum: diagonalSum,
        signed: (x, z) => x + z - diagonalSum };
      const facetPolygons = [
        clipPolygon(cellPolygon, diagonal),
        clipPolygon(cellPolygon, { ...diagonal, id: `${diagonal.id}:other`, keepPositive: true }),
      ];
      if (facetPolygons.some(polygon => polygon == null)) {
        return fail('terrain-grid-facet-intersection-failed', { triangleIndex: triangleIndex / 3, subI, subJ });
      }
      for (const sourceFacet of facetPolygons) {
        const facet = sourceFacet.slice();
        let simplified = true;
        while (simplified && facet.length > 3) {
          simplified = false;
          for (let index = 0; index < facet.length; index++) {
            const previous = facet[(index + facet.length - 1) % facet.length];
            const current = facet[index], next = facet[(index + 1) % facet.length];
            const a = projectVertex(previous), b = projectVertex(current), c = projectVertex(next);
            const abx = b[0] - a[0], abz = b[1] - a[1];
            const acx = c[0] - a[0], acz = c[1] - a[1];
            if (Math.abs(abx * acz - abz * acx) > 1e-12) continue;
            const dx = c[0] - a[0], dz = c[1] - a[1], lengthSq = dx * dx + dz * dz;
            if (lengthSq <= 1e-16) { facet.splice(index, 1); simplified = true; break; }
            const t = ((b[0] - a[0]) * dx + (b[1] - a[1]) * dz) / lengthSq;
            if (t < -1e-6 || t > 1 + 1e-6) continue;
            const attributesMatch = current.rd.every((value, component) => {
              if (component === 3) return value === previous.rd[3] && value === next.rd[3];
              const expected = previous.rd[component] + (next.rd[component] - previous.rd[component]) * t;
              return Math.abs(value - expected) <= 1e-5 * Math.max(1, Math.abs(expected));
            });
            if (!attributesMatch) continue;
            facet.splice(index, 1);
            simplified = true;
            break;
          }
        }
        if (facet.length < 3) continue;
        const area = terrainArea(facet);
        if (Math.abs(area) <= 1e-12) continue;
        if (Math.sign(area) !== Math.sign(sourceArea)) return fail('terrain-grid-winding-changed', {
          triangleIndex: triangleIndex / 3, subI, subJ, area, sourceArea });
        const fitted = facet.map(vertex => {
          const y = heightAt(vertex.position[0], vertex.position[2]) + lift;
          return { position: [vertex.position[0], y, vertex.position[2]], rd: vertex.rd };
        });
        if (fitted.some(vertex => !Number.isFinite(vertex.position[1]))) {
          return fail('non-finite-terrain-grid-height', { triangleIndex: triangleIndex / 3, subI, subJ });
        }
        const triangles = fitted.slice(1, -1).map((vertex, index) => [fitted[0], vertex, fitted[index + 2]]);
        for (let pending = 0; pending < triangles.length; pending++) {
          const triangle = triangles[pending];
          const projected = triangle.map(projectVertex);
          const lengths = triangle.map((vertex, index) => {
            const nextIndex = (index + 1) % 3, next = triangle[nextIndex];
            return Math.max(Math.hypot(next.position[0] - vertex.position[0], next.position[2] - vertex.position[2]),
              Math.hypot(projected[nextIndex][0] - projected[index][0], projected[nextIndex][1] - projected[index][1]));
          });
          const longest = Math.max(...lengths);
          if (longest > MAX_JUNCTION_EDGE_M) {
            const edge = lengths.indexOf(longest), a = triangle[edge], b = triangle[(edge + 1) % 3];
            const c = triangle[(edge + 2) % 3];
            // Canonical interpolation keeps shared edges bit-identical.
            const first = positionKey(a) < positionKey(b) ? a : b, second = first === a ? b : a;
            const position = first.position.map((value, component) => value +
              (second.position[component] - value) * 0.5);
            position[1] = heightAt(position[0], position[2]) + lift;
            const rd = first.rd.map((value, component) => component === 3 ? value :
              value + (second.rd[component] - value) * 0.5);
            const midpoint = { position, rd };
            triangles.push([a, midpoint, c], [midpoint, b, c]);
            continue;
          }
          const triangleArea = terrainArea(triangle);
          if (Math.abs(triangleArea) <= 1e-12) continue;
          if (Math.sign(triangleArea) !== Math.sign(sourceArea)) return fail('terrain-grid-triangle-winding-changed', {
            triangleIndex: triangleIndex / 3, subI, subJ, triangleArea, sourceArea });
          const projectedDoubleArea = (projected[1][0] - projected[0][0]) * (projected[2][1] - projected[0][1]) -
            (projected[1][1] - projected[0][1]) * (projected[2][0] - projected[0][0]);
          const edgeLengths = projected.map((point, edge) => {
            const next = projected[(edge + 1) % 3];
            return Math.hypot(next[0] - point[0], next[1] - point[1]);
          });
          const longestEdge = Math.max(...edgeLengths);
          const float32Area = Math.abs(projectedDoubleArea) / 2;
          const effectiveWidth = longestEdge > 0 ? Math.abs(projectedDoubleArea) / longestEdge : 0;
          if (Math.abs(projectedDoubleArea) <= 1e-8 ||
              (projectedDoubleArea > 0 && effectiveWidth <= MAX_ZERO_AREA_FACE_FLOAT32_WIDTH_M)) {
            droppedFloat32DegenerateTriangles++;
            droppedFloat32DegenerateArea += float32Area;
            maxDroppedFloat32DegenerateWidth = Math.max(maxDroppedFloat32DegenerateWidth, effectiveWidth);
            continue;
          }
          if (projectedDoubleArea > 0) return fail('float32-terrain-grid-winding-changed', {
            triangleIndex: triangleIndex / 3, subI, subJ, projectedDoubleArea, triangleArea,
            effectiveWidth, points: triangle.map(item => item.position), projected });
          outputIndices.push3(addVertex(triangle[0]), addVertex(triangle[1]), addVertex(triangle[2]));
          outputTriangles++;
        }
      }
    }
    if (triangleWasClipped) clippedTriangles++;
  }

  if (droppedFloat32DegenerateArea > MAX_ZERO_AREA_FACE_FLOAT32_AREA_M2 ||
      maxDroppedFloat32DegenerateWidth > MAX_ZERO_AREA_FACE_FLOAT32_WIDTH_M) {
    return fail('terrain-grid-float32-degenerate-budget-exceeded', {
      droppedFloat32DegenerateTriangles, droppedFloat32DegenerateAreaM2: droppedFloat32DegenerateArea,
      maxDroppedFloat32DegenerateWidthM: maxDroppedFloat32DegenerateWidth,
      maximumAreaM2: MAX_ZERO_AREA_FACE_FLOAT32_AREA_M2,
      maximumEffectiveWidthM: MAX_ZERO_AREA_FACE_FLOAT32_WIDTH_M });
  }
  const precisePositions = outputPositions.view(), finalRd = outputRd.view(), finalIndices = outputIndices.view();
  const finalPositions = Float32Array.from(precisePositions, (value, index) => index % 3 === 0 ?
    Math.max(renderBounds.minX, Math.min(renderBounds.maxX, value)) : index % 3 === 2 ?
      Math.max(renderBounds.minZ, Math.min(renderBounds.maxZ, value)) : value);
  const renderPositions = Float32Array.from(precisePositions, (value, index) => index % 3 === 0 ?
    localFloat32Inside(value, renderOrigin[0], renderBounds.minX, renderBounds.maxX) : index % 3 === 2 ?
      localFloat32Inside(value, renderOrigin[2], renderBounds.minZ, renderBounds.maxZ) : Math.fround(value));
  for (let index = 0; index < precisePositions.length; index++) {
    if (!Number.isFinite(precisePositions[index]) || !Number.isFinite(renderPositions[index])) {
      return fail('non-finite-float32-terrain-grid-output', { attribute: 'positions', index });
    }
  }
  for (let index = 0; index < finalRd.length; index++) {
    if (!Number.isFinite(finalRd[index])) return fail('non-finite-float32-terrain-grid-output', { attribute: 'aRd', index });
  }
  for (let index = 0; index < finalIndices.length; index += 3) {
    const a = finalIndices[index] * 3, b = finalIndices[index + 1] * 3, c = finalIndices[index + 2] * 3;
    const ax = renderPositions[a], ay = renderPositions[a + 1], az = renderPositions[a + 2];
    const abx = renderPositions[b] - ax, aby = renderPositions[b + 1] - ay, abz = renderPositions[b + 2] - az;
    const acx = renderPositions[c] - ax, acy = renderPositions[c + 1] - ay, acz = renderPositions[c + 2] - az;
    const projectedDoubleArea = abx * acz - abz * acx;
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    if (projectedDoubleArea >= -1e-8 || ny <= 1e-8 || Math.hypot(nx, ny, nz) <= 1e-8) {
      return fail('invalid-float32-terrain-grid-triangle', { triangleIndex: index / 3,
        indices: Array.from(finalIndices.subarray(index, index + 3)), projectedDoubleArea, normalY: ny,
        positionOrigin: renderOrigin,
        points: [a, b, c].map(offset => [precisePositions[offset], precisePositions[offset + 1], precisePositions[offset + 2]]) });
    }
  }
  return { valid: true, positions: finalPositions, renderPositions, positionOrigin: renderOrigin,
    precisePositions, aRd: finalRd, indices: finalIndices,
    stats: { inputTriangles: indices.length / 3, clippedTriangles, outputTriangles, subCellsVisited,
      droppedFloat32DegenerateTriangles, droppedFloat32DegenerateAreaM2: droppedFloat32DegenerateArea,
      maxDroppedFloat32DegenerateWidthM: maxDroppedFloat32DegenerateWidth,
      outputVertices: outputPositions.length / 3, subCellSize } };
}

export function polygonArea(polygon) {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function segmentParameter(point, a, b, tolerance = 1e-5) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq <= EPS) return samePoint(point, a, tolerance) ? 0 : null;
  const px = point[0] - a[0], pz = point[1] - a[1];
  if (Math.abs(dx * pz - dz * px) > tolerance * Math.sqrt(lengthSq)) return null;
  const t = (px * dx + pz * dz) / lengthSq;
  return t >= -tolerance && t <= 1 + tolerance ? Math.max(0, Math.min(1, t)) : null;
}

function sectionOnPolygonBoundary(section, polygon) {
  return sectionBoundaryDiagnostics(section, polygon).valid;
}

function sectionBoundaryDiagnostics(section, polygon) {
  const missingSegments = [];
  for (let i = 0; i + 1 < section.positions.length; i++) {
    const a = section.positions[i], b = section.positions[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1], lengthSq = dx * dx + dz * dz;
    if (lengthSq <= EPS) continue;
    const intervals = [], nearest = { distance: Infinity, edgeIndex: -1, points: null };
    for (let j = 0; j < polygon.length; j++) {
      const edgeA = polygon[j], edgeB = polygon[(j + 1) % polygon.length];
      const edgeDx = edgeB[0] - edgeA[0], edgeDz = edgeB[1] - edgeA[1], edgeLengthSq = edgeDx * edgeDx + edgeDz * edgeDz;
      const closestT = edgeLengthSq > 0 ? Math.max(0, Math.min(1,
        ((a[0] - edgeA[0]) * edgeDx + (a[1] - edgeA[1]) * edgeDz) / edgeLengthSq)) : 0;
      const closest = [edgeA[0] + edgeDx * closestT, edgeA[1] + edgeDz * closestT];
      const endpointDistance = distance(a, closest);
      if (endpointDistance < nearest.distance) Object.assign(nearest, { distance: endpointDistance, edgeIndex: j,
        points: [edgeA.slice(), edgeB.slice()] });
      const collinear = point => Math.abs(dx * (point[1] - a[1]) - dz * (point[0] - a[0])) <= 1e-5 * Math.sqrt(lengthSq);
      if (!collinear(edgeA) || !collinear(edgeB)) continue;
      const ta = ((edgeA[0] - a[0]) * dx + (edgeA[1] - a[1]) * dz) / lengthSq;
      const tb = ((edgeB[0] - a[0]) * dx + (edgeB[1] - a[1]) * dz) / lengthSq;
      const lo = Math.max(0, Math.min(ta, tb)), hi = Math.min(1, Math.max(ta, tb));
      if (hi >= lo - 1e-7) intervals.push([lo, hi]);
    }
    intervals.sort((a, b) => a[0] - b[0]);
    let covered = 0;
    for (const [lo, hi] of intervals) {
      if (lo > covered + 1e-6) break;
      covered = Math.max(covered, hi);
      if (covered >= 1 - 1e-6) break;
    }
    if (covered < 1 - 1e-6) missingSegments.push({ sectionSegmentIndex: i,
      points: [a.slice(), b.slice()], coveredUntil: covered,
      uncovered: [lerpPoint(a, b, covered), b.slice()], nearestBoundaryEdge: nearest });
  }
  return { valid: missingSegments.length === 0, missingSegments };
}

function pointInPolygonStrict(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    const onSegment = orient2d(a[0], a[1], b[0], b[1], point[0], point[1]) === 0 &&
      point[0] >= Math.min(a[0], b[0]) && point[0] <= Math.max(a[0], b[0]) &&
      point[1] >= Math.min(a[1], b[1]) && point[1] <= Math.max(a[1], b[1]);
    if (onSegment) return false;
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
        point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];

function segmentsIntersectOrTouch(a, b, c, d) {
  const o1 = orient2d(a[0], a[1], b[0], b[1], c[0], c[1]);
  const o2 = orient2d(a[0], a[1], b[0], b[1], d[0], d[1]);
  const o3 = orient2d(c[0], c[1], d[0], d[1], a[0], a[1]);
  const o4 = orient2d(c[0], c[1], d[0], d[1], b[0], b[1]);
  const onSegment = (p, q, r) => r[0] >= Math.min(p[0], q[0]) - 1e-9 &&
    r[0] <= Math.max(p[0], q[0]) + 1e-9 && r[1] >= Math.min(p[1], q[1]) - 1e-9 &&
    r[1] <= Math.max(p[1], q[1]) + 1e-9;
  if (o1 === 0 && onSegment(a, b, c) || o2 === 0 && onSegment(a, b, d) ||
      o3 === 0 && onSegment(c, d, a) || o4 === 0 && onSegment(c, d, b)) return true;
  return (o1 < 0) !== (o2 < 0) && (o3 < 0) !== (o4 < 0);
}

function simplePolygonFailure(polygon) {
  const count = polygon.length;
  for (let i = 0; i < count; i++) {
    const previous = polygon[(i + count - 1) % count], shared = polygon[i], next = polygon[(i + 1) % count];
    if (orient2d(previous[0], previous[1], shared[0], shared[1], next[0], next[1]) === 0) {
      const incoming = [previous[0] - shared[0], previous[1] - shared[1]];
      const outgoing = [next[0] - shared[0], next[1] - shared[1]];
      if (incoming[0] * outgoing[0] + incoming[1] * outgoing[1] > 1e-12) {
        return { reason: 'backtracking-adjacent-edges', edgeIndices: [i - 1, i] };
      }
    }
    for (let j = i + 1; j < count; j++) {
      if (j === i + 1 || i === 0 && j === count - 1) continue;
      if (segmentsIntersectOrTouch(polygon[i], polygon[(i + 1) % count], polygon[j], polygon[(j + 1) % count])) {
        return { reason: 'non-adjacent-edges-intersect', edgeIndices: [i, j] };
      }
    }
  }
  return null;
}

function removeZeroAreaBacktracks(source) {
  let polygon = source.map(point => point.slice());
  const originalArea = polygonArea(polygon);
  let removed = 0, changed = true;
  while (changed && polygon.length >= 3) {
    changed = false;
    for (let index = 0; index < polygon.length; index++) {
      const next = (index + 1) % polygon.length, after = (index + 2) % polygon.length;
      if (!samePoint(polygon[index], polygon[after], 1e-9)) continue;
      if (after > index) polygon.splice(next, 2);
      else {
        polygon = polygon.slice(index).concat(polygon.slice(0, index));
        polygon.splice(1, 2);
      }
      removed++;
      changed = true;
      break;
    }
  }
  const areaDelta = Math.abs(polygonArea(polygon) - originalArea);
  return { polygon, removed, areaDelta,
    valid: polygon.length >= 3 && areaDelta <= 1e-6 && !simplePolygonFailure(polygon) };
}

export function polygonUnionBoundary(sourcePolygons, diagnostics = null) {
  const fail = (reason, details = null) => {
    if (diagnostics && typeof diagnostics === 'object') Object.assign(diagnostics, { reason, details });
    return [];
  };
  if (!Array.isArray(sourcePolygons) || !sourcePolygons.length) return fail('empty-polygon-input');
  const inputs = [];
  for (const source of sourcePolygons) {
    if (!Array.isArray(source) || source.some(point => !finitePoint(point))) return fail('invalid-polygon-input');
    const ring = [];
    for (const point of source) {
      if (!ring.length || distance(ring.at(-1), point) > 1e-9) ring.push(point.slice());
    }
    if (ring.length > 2 && samePoint(ring[0], ring.at(-1), 1e-9)) ring.pop();
    if (ring.length < 3 || Math.abs(polygonArea(ring)) <= 1e-8) return fail('degenerate-polygon-input');
    const invalid = simplePolygonFailure(ring);
    if (invalid) return fail('self-intersecting-polygon-input', invalid);
    ring.push(ring[0].slice());
    inputs.push([ [ring] ]);
  }

  try {
    let origin = [0, 0], union, primaryError = null;
    try {
      union = polygonClipping.union(...inputs);
    } catch (error) {
      primaryError = error;
      const points = inputs.flatMap(multipolygon => multipolygon.flatMap(polygon => polygon[0]));
      origin = points.reduce((sum, point) => [sum[0] + point[0] / points.length,
        sum[1] + point[1] / points.length], [0, 0]);
      const localInputs = inputs.map(multipolygon => multipolygon.map(polygon => polygon.map(ring =>
        ring.map(([x, y]) => [x - origin[0], y - origin[1]]))));
      try {
        union = polygonClipping.union(...localInputs);
      } catch (fallbackError) {
        return fail('polygon-union-threw', { inputCount: inputs.length,
          errorName: primaryError?.name || 'Error', errorMessage: String(primaryError?.message || primaryError),
          fallbackErrorName: fallbackError?.name || 'Error',
          fallbackErrorMessage: String(fallbackError?.message || fallbackError),
          ...(diagnostics?.includeInputs ? { sourcePolygons: sourcePolygons.map(polygon => polygon.map(point => point.slice())) } : {}) });
      }
    }
    const loops = [];
    for (const polygon of union || []) for (const ring of polygon || []) {
      const clean = [];
      for (const point of ring) {
        const mapped = [point[0] + origin[0], point[1] + origin[1]];
        if (!finitePoint(mapped)) return fail('non-finite-polygon-union-output');
        if (!clean.length || distance(clean.at(-1), mapped) > 1e-9) clean.push(mapped);
      }
      if (clean.length > 2 && samePoint(clean[0], clean.at(-1), 1e-9)) clean.pop();
      if (clean.length >= 3 && Math.abs(polygonArea(clean)) > 1e-8) {
        const simplified = removeZeroAreaBacktracks(clean);
        if (!simplified.valid) return fail('invalid-polygon-union-output', { reason: 'non-simple-loop',
          removedBacktracks: simplified.removed, areaDelta: simplified.areaDelta });
        if (simplified.removed && diagnostics && typeof diagnostics === 'object') {
          diagnostics.removedBacktracks = (diagnostics.removedBacktracks || 0) + simplified.removed;
          diagnostics.removedBacktrackAreaDelta = (diagnostics.removedBacktrackAreaDelta || 0) + simplified.areaDelta;
        }
        loops.push(simplified.polygon);
      }
    }
    return loops.sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
  } catch (error) {
    return fail('polygon-union-threw', { inputCount: inputs.length,
      errorName: error?.name || 'Error', errorMessage: String(error?.message || error),
      ...(diagnostics?.includeInputs ? { sourcePolygons: sourcePolygons.map(polygon => polygon.map(point => point.slice())) } : {}) });
  }
}

function clipPolygonLoopsToHalfPlane(loops, cutPoint, tangent, keepForward) {
  const outer = loops.filter(loop => polygonArea(loop) > 0), holes = loops.filter(loop => polygonArea(loop) < 0);
  if (outer.length !== 1 || !finitePoint(cutPoint) || !finitePoint(tangent)) {
    return { valid: false, reason: 'invalid-seam-clip-region' };
  }
  const length = Math.hypot(tangent[0], tangent[1]);
  if (!(length > EPS)) return { valid: false, reason: 'invalid-seam-clip-tangent' };
  const tx = tangent[0] / length, tz = tangent[1] / length, nx = -tz, nz = tx;
  const points = loops.flat(), projections = points.map(point => {
    const dx = point[0] - cutPoint[0], dz = point[1] - cutPoint[1];
    return [dx * tx + dz * tz, dx * nx + dz * nz];
  });
  const minU = Math.min(...projections.map(point => point[0])), maxU = Math.max(...projections.map(point => point[0]));
  const minV = Math.min(...projections.map(point => point[1])), maxV = Math.max(...projections.map(point => point[1]));
  const margin = Math.max(1, maxU - minU, maxV - minV) * 2 + 1;
  const clipMinU = keepForward ? 0 : minU - margin, clipMaxU = keepForward ? maxU + margin : 0;
  const clipRing = [[clipMinU, minV - margin], [clipMaxU, minV - margin],
    [clipMaxU, maxV + margin], [clipMinU, maxV + margin], [clipMinU, minV - margin]]
    .map(([u, v]) => [cutPoint[0] + tx * u + nx * v, cutPoint[1] + tz * u + nz * v]);
  const closeRing = ring => [...ring.map(point => point.slice()), ring[0].slice()];
  try {
    const clipped = polygonClipping.intersection([
      [closeRing(outer[0]), ...holes.map(closeRing)],
    ], [[clipRing]]);
    const resultLoops = [];
    for (const polygon of clipped || []) for (const sourceRing of polygon || []) {
      const clean = [];
      for (const point of sourceRing) if (!clean.length || distance(clean.at(-1), point) > 1e-9) {
        clean.push(point.slice());
      }
      if (clean.length > 2 && samePoint(clean[0], clean.at(-1), 1e-9)) clean.pop();
      if (clean.length < 3 || Math.abs(polygonArea(clean)) <= 1e-8) continue;
      const simplified = removeZeroAreaBacktracks(clean);
      if (!simplified.valid) return { valid: false, reason: 'invalid-seam-clipped-ring', details: {
        removedBacktracks: simplified.removed, areaDelta: simplified.areaDelta } };
      resultLoops.push(simplified.polygon);
    }
    return resultLoops.length ? { valid: true, loops: resultLoops } :
      { valid: false, reason: 'empty-seam-clipped-region' };
  } catch (error) {
    return { valid: false, reason: 'seam-half-plane-clip-threw',
      details: { message: String(error?.message || error) } };
  }
}

export function buildRoadSurfaceBatches(roads, roadSurface, bounds, options = {}) {
  const surfaces = new Map(['paved', 'dirt'].map(surface => [surface, { positions: [], aRd: [], indices: [] }]));
  const failures = [];
  const appendMesh = (target, mesh) => {
    const base = target.positions.length / 3;
    for (const value of mesh.positions) target.positions.push(value);
    for (const value of mesh.aRd) target.aRd.push(value);
    for (const index of mesh.indices) target.indices.push(base + index);
  };
  const runDetails = roadSurface?.meshRunDetails || [];
  const ribbonMeshes = roadSurface?.ribbonMeshes || [];
  let complete = Array.isArray(roads) && runDetails.length === roads.length && ribbonMeshes.length === roads.length;
  if (roadSurface?.ribbonFailures?.length) complete = false;

  for (let roadIndex = 0; roadIndex < (roads || []).length; roadIndex++) {
    const road = roads[roadIndex], surface = ROAD_DIRT_TYPES.has(road.t) ? 'dirt' : 'paved';
    const target = surfaces.get(surface);
    const runs = runDetails[roadIndex], meshes = ribbonMeshes[roadIndex];
    if (!Array.isArray(runs) || !Array.isArray(meshes)) {
      complete = false;
      failures.push({ kind: 'ribbon', osmId: road.osmId ?? roadIndex, roadIndex,
        reason: 'missing-road-run-mesh-list' });
      continue;
    }
    if (runs.length !== meshes.length) {
      complete = false;
      failures.push({ kind: 'ribbon', osmId: road.osmId ?? roadIndex, roadIndex,
        reason: 'road-run-mesh-count-mismatch', runCount: runs.length, meshCount: meshes.length });
    }
    for (let runIndex = 0; runIndex < runs.length; runIndex++) {
      const mesh = meshes[runIndex];
      if (!mesh?.valid) {
        complete = false;
        failures.push({ kind: 'ribbon', osmId: road.osmId ?? roadIndex, roadIndex, runIndex,
          reason: mesh?.reason || 'missing-road-ribbon-mesh', details: mesh?.details || null });
        continue;
      }
      appendMesh(target, mesh);
    }
  }

  for (const patch of roadSurface?.junctions || []) {
    const mesh = roadSurface.junctionMeshes?.get(patch.nodeId);
    if (!mesh?.valid) {
      complete = false;
      failures.push({ kind: 'junction', nodeId: patch.nodeId, reason: mesh?.reason || 'missing-junction-mesh' });
      continue;
    }
    const target = surfaces.get(patch.surface);
    if (!target) {
      complete = false;
      failures.push({ kind: 'junction', nodeId: patch.nodeId, reason: 'unknown-junction-surface',
        surface: patch.surface });
      continue;
    }
    appendMesh(target, mesh);
  }

  const batches = {};
  let allClipsValid = true;
  for (const [surface, mesh] of surfaces) {
    const bboxClipped = clipSurfaceMeshToRect(mesh, bounds, {
      deferFloat32Validation: Boolean(options.terrain),
    });
    const terrain = options.terrain && { ...options.terrain,
      lift: surface === 'dirt' ? 0.05 : 0.07 };
    const terrainInput = bboxClipped.valid && terrain ? { ...bboxClipped,
      positions: bboxClipped.precisePositions || bboxClipped.positions } : bboxClipped;
    const fitted = bboxClipped.valid && terrain ? clipSurfaceMeshToTerrainGrid(terrainInput, terrain) : bboxClipped;
    if (!fitted.valid) allClipsValid = false;
    batches[surface] = { surface, valid: fitted.valid, complete,
      positions: fitted.valid ? fitted.positions : [],
      renderPositions: fitted.valid ? fitted.renderPositions || fitted.positions : [],
      positionOrigin: fitted.valid ? fitted.positionOrigin || [0, 0, 0] : [0, 0, 0],
      aRd: fitted.valid ? fitted.aRd : [],
      indices: fitted.valid ? fitted.indices : [],
      stats: fitted.valid ? fitted.stats : null,
      reason: fitted.valid ? null : fitted.reason,
      details: fitted.valid ? null : fitted.details };
  }
  return { valid: complete && allClipsValid, complete, meshValid: allClipsValid,
    failures, ribbonFailures: roadSurface?.ribbonFailures || [],
    rejectedJunctions: roadSurface?.rejectedMeshes || [],
    rejected: { meshes: roadSurface?.rejectedMeshes || [], seams: roadSurface?.rejectedSeams || [],
      overlaps: roadSurface?.rejectedOverlaps || [], candidates: roadSurface?.rejectedCandidates || [] },
    batches };
}

function pathToDistance(points, index, side, amount) {
  const result = [points[index].slice()];
  let remaining = amount;
  for (let i = index; i + side >= 0 && i + side < points.length; i += side) {
    const next = i + side, length = distance(points[i], points[next]);
    if (length <= EPS) continue;
    if (remaining <= length + EPS) {
      result.push(lerpPoint(points[i], points[next], Math.max(0, Math.min(1, remaining / length))));
      break;
    }
    result.push(points[next].slice());
    remaining -= length;
  }
  return result;
}

function offsetPath(path, offset, bounds) {
  return path.map((point, index) => {
    let tangent;
    if (index === 0) tangent = [path[1][0] - point[0], path[1][1] - point[1]];
    else if (index === path.length - 1) tangent = [point[0] - path[index - 1][0], point[1] - path[index - 1][1]];
    else {
      const incoming = [point[0] - path[index - 1][0], point[1] - path[index - 1][1]];
      const outgoing = [path[index + 1][0] - point[0], path[index + 1][1] - point[1]];
      const li = Math.hypot(...incoming) || 1, lo = Math.hypot(...outgoing) || 1;
      incoming[0] /= li; incoming[1] /= li; outgoing[0] /= lo; outgoing[1] /= lo;
      const ni = [-incoming[1], incoming[0]], no = [-outgoing[1], outgoing[0]];
      let miter = [ni[0] + no[0], ni[1] + no[1]], length = Math.hypot(...miter);
      if (length <= EPS) miter = no;
      else { miter[0] /= length; miter[1] /= length; }
      const denominator = miter[0] * no[0] + miter[1] * no[1];
      const scale = Math.abs(denominator) > 0.25 ? offset / denominator : offset * MAX_ROAD_MITER_FACTOR;
      return clampPointToRect([point[0] + miter[0] * Math.max(-Math.abs(offset) * MAX_ROAD_MITER_FACTOR,
        Math.min(Math.abs(offset) * MAX_ROAD_MITER_FACTOR, scale)),
        point[1] + miter[1] * Math.max(-Math.abs(offset) * MAX_ROAD_MITER_FACTOR,
          Math.min(Math.abs(offset) * MAX_ROAD_MITER_FACTOR, scale))], bounds);
    }
    const length = Math.hypot(...tangent) || 1;
    const normal = [-tangent[1] / length, tangent[0] / length];
    return clampPointToRect([point[0] + normal[0] * offset, point[1] + normal[1] * offset], bounds);
  });
}

function armCorridorPolygon(arm, bounds) {
  const lower = offsetPath(arm.path, -(arm.halfWidth + arm.shoulder), bounds);
  const upper = offsetPath(arm.path, arm.halfWidth + arm.shoulder, bounds);
  const polygon = [...lower, ...arm.section.positions, ...upper.slice(0, -1).reverse()];
  const clean = [];
  for (const point of polygon) if (!clean.length || !samePoint(clean.at(-1), point)) clean.push(point);
  if (clean.length > 2 && samePoint(clean[0], clean.at(-1))) clean.pop();
  return clean.length >= 3 ? clean : [];
}

export function convexHull(points) {
  const sorted = points.filter(finitePoint).map(p => [p[0], p[1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique = [];
  for (const p of sorted) if (!unique.length || !samePoint(unique[unique.length - 1], p)) unique.push(p);
  if (unique.length < 3) return [];
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= EPS) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= EPS) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  const hull = lower.concat(upper);
  return hull.length >= 3 && Math.abs(polygonArea(hull)) > EPS ? hull : [];
}

function tagged(tags, key) {
  const value = tags?.[key];
  return value != null && !['', 'no', 'false', '0', 'none'].includes(String(value).trim().toLowerCase());
}

export function roadLevelKey(road) {
  const tags = road?.tags || {};
  const raw = tags.layer == null || String(tags.layer).trim() === '' ? '0' : String(tags.layer).trim().toLowerCase();
  const parsed = Number(raw);
  const layer = Number.isFinite(parsed) ? String(parsed) : `unknown:${raw}`;
  return `${layer}|bridge:${tagged(tags, 'bridge') ? 1 : 0}|tunnel:${tagged(tags, 'tunnel') ? 1 : 0}`;
}

function roadArmCutKey(nodeId, roadIndex, pathIndex, side) {
  return `${nodeId}|${roadIndex}|${pathIndex}|${side}`;
}

function cumulativeLengths(points) {
  const cumulative = new Array(points.length).fill(0);
  for (let i = 1; i < points.length; i++) cumulative[i] = cumulative[i - 1] + distance(points[i - 1], points[i]);
  return cumulative;
}

function availableAlong(points, index, side) {
  let total = 0;
  for (let i = index; i + side >= 0 && i + side < points.length; i += side) {
    total += distance(points[i], points[i + side]);
  }
  return total;
}

function pointAlong(points, index, side, amount) {
  let remaining = amount;
  for (let i = index; i + side >= 0 && i + side < points.length; i += side) {
    const a = points[i], b = points[i + side];
    const length = distance(a, b);
    if (length <= EPS) continue;
    if (remaining <= length + EPS) {
      const t = Math.max(0, Math.min(1, remaining / length));
      const dx = b[0] - a[0], dz = b[1] - a[1];
      return { point: lerpPoint(a, b, t), tangent: [dx / length, dz / length] };
    }
    remaining -= length;
  }
  return null;
}

function makeCutSection(road, arm, tangent, along, bounds, nodeId) {
  // pointAlong() walks from the shared node toward either side, so tangent is already outward.
  const direction = tangent;
  const normal = [-direction[1], direction[0]];
  const offsets = [-(arm.halfWidth + arm.shoulder), -arm.halfWidth, 0, arm.halfWidth, arm.halfWidth + arm.shoulder];
  const positions = offsets.map(offset => {
    const point = [arm.cutPoint[0] + normal[0] * offset, arm.cutPoint[1] + normal[1] * offset];
    return bounds ? clampPointToRect(point, bounds) : point;
  });
  const ribbonPositions = arm.side > 0 ? positions : [...positions].reverse();
  const ribbonOffsets = arm.side > 0 ? offsets : [...offsets].reverse();
  const refinedPositions = [], refinedOffsets = [], refinedParameters = [];
  for (let column = 0; column < ribbonPositions.length - 1; column++) {
    const steps = Math.max(1, Math.ceil(distance(ribbonPositions[column], ribbonPositions[column + 1]) / MAX_JUNCTION_EDGE_M));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      refinedPositions.push(lerpPoint(ribbonPositions[column], ribbonPositions[column + 1], t));
      refinedOffsets.push(ribbonOffsets[column] + (ribbonOffsets[column + 1] - ribbonOffsets[column]) * t);
      refinedParameters.push((column + t) / (ribbonPositions.length - 1));
    }
  }
  refinedPositions.push(ribbonPositions.at(-1).slice());
  refinedOffsets.push(ribbonOffsets.at(-1));
  refinedParameters.push(1);
  return {
    nodeId: String(nodeId),
    roadIndex: arm.roadIndex,
    roadId: road.osmId ?? arm.roadIndex,
    pathIndex: arm.pathIndex,
    side: arm.side,
    along,
    halfWidth: arm.halfWidth,
    surface: arm.surface,
    offsets,
    positions,
    ribbonOffsets: refinedOffsets,
    ribbonPositions: refinedPositions,
    ribbonParameters: refinedParameters,
  };
}

function insertSharedSectionParameter(section, parameter) {
  const parameters = section?.ribbonParameters, positions = section?.ribbonPositions, offsets = section?.ribbonOffsets;
  if (!Array.isArray(parameters) || !Array.isArray(positions) || !Array.isArray(offsets) ||
      parameters.length < 2 || positions.length !== parameters.length || offsets.length !== parameters.length ||
      !Number.isFinite(parameter) || parameter <= parameters[0] + 1e-9 ||
      parameter >= parameters.at(-1) - 1e-9) return false;
  if (parameters.some(value => Math.abs(value - parameter) <= 1e-9)) return false;
  let right = parameters.findIndex(value => value > parameter);
  if (right <= 0) return false;
  const left = right - 1, span = parameters[right] - parameters[left];
  if (!(span > 1e-9)) return false;
  const t = (parameter - parameters[left]) / span;
  parameters.splice(right, 0, parameter);
  positions.splice(right, 0, lerpPoint(positions[left], positions[right], t));
  offsets.splice(right, 0, offsets[left] + (offsets[right] - offsets[left]) * t);
  return true;
}

function pointAtDistance(points, cumulative, value) {
  if (value <= 0) return points[0].slice();
  const total = cumulative[cumulative.length - 1];
  if (value >= total) return points[points.length - 1].slice();
  for (let i = 1; i < cumulative.length; i++) {
    if (cumulative[i] < value - EPS) continue;
    const span = cumulative[i] - cumulative[i - 1];
    if (span <= EPS) continue;
    return lerpPoint(points[i - 1], points[i], (value - cumulative[i - 1]) / span);
  }
  return points[points.length - 1].slice();
}

function roadsForNodeHaveStraightContinuation(arms, directions) {
  for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) {
    if (arms[i].roadIndex === arms[j].roadIndex) continue;
    if (directions[i][0] * directions[j][0] + directions[i][1] * directions[j][1] > 0.94) return true;
  }
  return false;
}

function polylineSliceDetails(points, cumulative, start, end) {
  const result = { points: [], along: [] };
  const append = (point, along) => {
    if (!result.points.length || !samePoint(result.points[result.points.length - 1], point)) {
      result.points.push(point.slice());
      result.along.push(along);
    }
  };
  append(pointAtDistance(points, cumulative, start), start);
  for (let i = 1; i + 1 < points.length; i++) {
    if (cumulative[i] > start + EPS && cumulative[i] < end - EPS) append(points[i], cumulative[i]);
  }
  append(pointAtDistance(points, cumulative, end), end);
  return result;
}

function runsOutsideIntervals(points, cumulative, intervals, cutSections) {
  if (!Array.isArray(points) || points.length < 2 || !cumulative.length) return [];
  const total = cumulative[cumulative.length - 1];
  const cutAt = along => cutSections.find(cut => Math.abs(cut.along - along) <= 1e-6) || null;
  const makeRun = (start, end) => ({ ...polylineSliceDetails(points, cumulative, start, end),
    cutStart: cutAt(start), cutEnd: cutAt(end) });
  if (!intervals.length) return [makeRun(0, total)];
  const sorted = intervals.map(([a, b]) => [Math.max(0, a), Math.min(total, b)])
    .filter(([a, b]) => b - a > EPS).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval[0] <= last[1] + EPS) last[1] = Math.max(last[1], interval[1]);
    else merged.push(interval.slice());
  }
  const runs = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start - cursor > EPS) runs.push(makeRun(cursor, start));
    cursor = Math.max(cursor, end);
  }
  if (total - cursor > EPS) runs.push(makeRun(cursor, total));
  return runs;
}

function polygonBounds(polygon) {
  return polygon.reduce((bounds, point) => ({
    minX: Math.min(bounds.minX, point[0]), maxX: Math.max(bounds.maxX, point[0]),
    minZ: Math.min(bounds.minZ, point[1]), maxZ: Math.max(bounds.maxZ, point[1]),
  }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
}

function polygonsOverlap(a, b) {
  const ba = polygonBounds(a), bb = polygonBounds(b);
  if (ba.maxX <= bb.minX + EPS || bb.maxX <= ba.minX + EPS || ba.maxZ <= bb.minZ + EPS || bb.maxZ <= ba.minZ + EPS) return false;
  if (a.some(point => pointInPolygonStrict(point, b)) || b.some(point => pointInPolygonStrict(point, a))) return true;
  const properCross = (p, q, r, s) => {
    const pq = [q[0] - p[0], q[1] - p[1]], pr = [r[0] - p[0], r[1] - p[1]], ps = [s[0] - p[0], s[1] - p[1]];
    const rs = [s[0] - r[0], s[1] - r[1]], rp = [p[0] - r[0], p[1] - r[1]], rq = [q[0] - r[0], q[1] - r[1]];
    const c1 = cross2(pq, pr), c2 = cross2(pq, ps), c3 = cross2(rs, rp), c4 = cross2(rs, rq);
    return ((c1 > EPS && c2 < -EPS) || (c1 < -EPS && c2 > EPS)) &&
      ((c3 > EPS && c4 < -EPS) || (c3 < -EPS && c4 > EPS));
  };
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    if (properCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  }
  for (const [polygon, other] of [[a, b], [b, a]]) {
    if (polygonArea(polygon) < 0) continue;
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i], q = polygon[(i + 1) % polygon.length];
      const length = distance(p, q);
      if (length <= EPS) continue;
      const midpoint = lerpPoint(p, q, 0.5), inward = [-(q[1] - p[1]) / length * 1e-5, (q[0] - p[0]) / length * 1e-5];
      if (pointInPolygonStrict([midpoint[0] + inward[0], midpoint[1] + inward[1]], other)) return true;
    }
  }
  return false;
}

export function buildRoadTopology(roads, bounds, options = {}) {
  const nodes = new Map();
  const roadLengths = roads.map(road => cumulativeLengths(road.p || []));
  const roadIntervals = roads.map(() => []);

  roads.forEach((road, roadIndex) => {
    const nodeIds = road.nodeIds, nodeIndices = road.nodeIndices, points = road.p;
    if (!Array.isArray(nodeIds) || !Array.isArray(nodeIndices) || !Array.isArray(points) ||
        road.nodeGeometryAligned === false || nodeIds.length < 2 || nodeIds.length !== nodeIndices.length) return;
    for (let pathIndex = 0; pathIndex < nodeIds.length; pathIndex++) {
      const nodeId = nodeIds[pathIndex];
      const pointIndex = nodeIndices[pathIndex];
      if (nodeId == null || String(nodeId) === '' || !Number.isInteger(pointIndex) ||
          pointIndex < 0 || pointIndex >= points.length || !finitePoint(points[pointIndex])) continue;
      const key = String(nodeId);
      let node = nodes.get(key);
      if (!node) {
        node = { nodeId: key, center: points[pointIndex].slice(), coordinateMismatch: false, arms: [] };
        nodes.set(key, node);
      } else if (distance(node.center, points[pointIndex]) > 1e-6) {
        // Same OSM node ID, inconsistent source coordinates: retain the graph record, but do not snap.
        node.coordinateMismatch = true;
      }
      const level = roadLevelKey(road);
      const surface = ROAD_DIRT_TYPES.has(road.t) ? 'dirt' : 'paved';
      const width = Number(road.w);
      const halfWidth = Number.isFinite(width) && width > 0 ? width / 2 : 2;
      const shoulder = surface === 'dirt' ? 0.4 : 0.8;
      for (const side of [-1, 1]) {
        if ((side < 0 && pointIndex === 0) || (side > 0 && pointIndex === points.length - 1)) continue;
        node.arms.push({ roadIndex, roadId: road.osmId ?? roadIndex, pathIndex, pointIndex, side,
          level, surface, halfWidth, shoulder });
      }
    }
  });

  const transitions = [];
  const candidates = [];
  const rejectedSeams = [];
  const rejectedCandidates = [];
  for (const node of nodes.values()) {
    const levels = new Map();
    for (const arm of node.arms) {
      const group = levels.get(arm.level) || [];
      group.push(arm);
      levels.set(arm.level, group);
    }
    if (levels.size > 1) transitions.push({ nodeId: node.nodeId, ways: [...new Set(node.arms.map(a => a.roadId))], levels: [...levels.keys()] });
    if (levels.size !== 1 || node.coordinateMismatch || !node.arms.length) continue;
    if (bounds && (node.center[0] < bounds.minX || node.center[0] > bounds.maxX || node.center[1] < bounds.minZ || node.center[1] > bounds.maxZ)) continue;
    const arms = [...levels.values()][0];
    if (arms.length < 3 || new Set(arms.map(a => a.surface)).size !== 1) continue;

    // Do not merge separate road approaches into a fabricated junction patch.
    const roadIds = new Set(arms.map(a => a.roadIndex));
    const directions = arms.map(arm => {
      const point = pointAlong(roads[arm.roadIndex].p, arm.pointIndex, arm.side, Math.min(2, availableAlong(roads[arm.roadIndex].p, arm.pointIndex, arm.side)));
      return point ? point.tangent : null;
    });
    if (roadIds.size < 2 || directions.some(direction => !direction) || roadsForNodeHaveStraightContinuation(arms, directions)) continue;

    const baseRadius = Math.max(...arms.map(a => a.halfWidth + a.shoulder));
    const shortestArm = Math.min(...arms.map(a => availableAlong(roads[a.roadIndex].p, a.pointIndex, a.side)));
    const cutDistance = Math.min(baseRadius, shortestArm * 0.45);
    if (!Number.isFinite(cutDistance) || cutDistance < 0.2) {
      rejectedCandidates.push({ nodeId: node.nodeId, roadIds: [...new Set(arms.map(arm => arm.roadId))],
        reason: 'junction-cut-distance-below-minimum', cutDistance, shortestArm, baseRadius });
      continue;
    }

    const cutDistances = arms.map(arm => {
      const available = availableAlong(roads[arm.roadIndex].p, arm.pointIndex, arm.side);
      const maximum = Math.min(available * 0.85, baseRadius * MAX_JUNCTION_CUT_DISTANCE_FACTOR);
      const initial = Math.min(cutDistance, available * 0.45, maximum);
      const key = roadArmCutKey(node.nodeId, arm.roadIndex, arm.pathIndex, arm.side);
      const override = options.cutDistanceOverrides instanceof Map ? options.cutDistanceOverrides.get(key) :
        options.cutDistanceOverrides?.[key];
      return Number.isFinite(override) ? Math.max(initial, Math.min(maximum, override)) : initial;
    });
    let cutArms = [], corridors = [], polygon = [], invalidSeams = [], failed = false;
    let failureReason = null, failureDetails = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      cutArms = [];
      for (let armIndex = 0; armIndex < arms.length; armIndex++) {
        const arm = arms[armIndex], distanceFromNode = cutDistances[armIndex];
        const cut = pointAlong(roads[arm.roadIndex].p, arm.pointIndex, arm.side, distanceFromNode);
        if (!cut) {
          failed = true;
          failureReason = 'junction-cut-unavailable';
          failureDetails = { roadId: arm.roadId, pathIndex: arm.pathIndex, side: arm.side, distanceFromNode };
          break;
        }
        const cumulative = roadLengths[arm.roadIndex];
        const at = cumulative[arm.pointIndex];
        const interval = arm.side < 0 ? [at - distanceFromNode, at] : [at, at + distanceFromNode];
        const cutAlong = at + arm.side * distanceFromNode;
        const path = pathToDistance(roads[arm.roadIndex].p, arm.pointIndex, arm.side, distanceFromNode);
        const cutDistanceLimit = Math.min(availableAlong(roads[arm.roadIndex].p, arm.pointIndex, arm.side) * 0.85,
          baseRadius * MAX_JUNCTION_CUT_DISTANCE_FACTOR);
        const cutArm = { ...arm, cutPoint: cut.point, tangent: cut.tangent, interval, cutAlong, path,
          cutDistance: distanceFromNode, cutDistanceLimit,
          cutKey: roadArmCutKey(node.nodeId, arm.roadIndex, arm.pathIndex, arm.side) };
        cutArm.section = makeCutSection(roads[arm.roadIndex], cutArm, cut.tangent, cutAlong, bounds, node.nodeId);
        cutArms.push(cutArm);
      }
      if (failed) break;
      corridors = cutArms.map(arm => armCorridorPolygon(arm, bounds)).filter(item => item.length >= 3);
      if (corridors.length !== cutArms.length) {
        failed = true;
        failureReason = 'junction-corridor-invalid';
        failureDetails = { corridorCount: corridors.length, cutCount: cutArms.length };
        break;
      }
      const unionDiagnostics = {};
      const boundaries = polygonUnionBoundary(corridors, unionDiagnostics);
      if (boundaries.length !== 1 || polygonArea(boundaries[0]) <= 0) {
        failed = true;
        failureReason = unionDiagnostics.reason || 'junction-corridor-union-invalid';
        failureDetails = { boundaryCount: boundaries.length, union: unionDiagnostics };
        break;
      }
      const boundary = boundaries[0];
      polygon = bounds ? clipPolygonToRect(boundary, bounds) : boundary;
      if (polygon.length < 3 || Math.abs(polygonArea(polygon)) < 0.05) {
        failed = true;
        failureReason = 'junction-polygon-degenerate-after-clipping';
        failureDetails = { vertexCount: polygon.length, area: polygon.length ? polygonArea(polygon) : 0 };
        break;
      }
      invalidSeams = cutArms.filter(arm => !sectionOnPolygonBoundary(arm.section, polygon));
      if (!invalidSeams.length) break;
      let expanded = false;
      for (const arm of invalidSeams) {
        const armIndex = cutArms.indexOf(arm);
        const maximum = arm.cutDistanceLimit;
        const step = Math.max(0.15, Math.min(0.4, baseRadius * 0.12));
        if (cutDistances[armIndex] < maximum - EPS) {
          cutDistances[armIndex] = Math.min(maximum, cutDistances[armIndex] + step);
          expanded = true;
        }
      }
      if (!expanded) break;
    }
    if (failed || polygon.length < 3 || Math.abs(polygonArea(polygon)) < 0.05) {
      rejectedCandidates.push({ nodeId: node.nodeId, roadIds: [...new Set(arms.map(arm => arm.roadId))],
        reason: failureReason || 'junction-polygon-invalid', details: failureDetails });
      continue;
    }
    if (invalidSeams.length) {
      rejectedSeams.push({ nodeId: node.nodeId, reason: 'junction-cut-section-not-on-patch-boundary',
        roadIds: [...new Set(invalidSeams.map(arm => arm.roadId))], cuts: invalidSeams.map(arm => ({
          roadId: arm.roadId, roadIndex: arm.roadIndex, pathIndex: arm.pathIndex, side: arm.side,
          cutDistance: arm.cutDistance, cutDistanceLimit: arm.cutDistanceLimit,
          boundaryGaps: sectionBoundaryDiagnostics(arm.section, polygon).missingSegments,
        })) });
      continue;
    }

    const referenceArm = cutArms.slice().sort((a, b) => String(a.roadId).localeCompare(String(b.roadId)) ||
      a.pathIndex - b.pathIndex || a.side - b.side)[0];
    const referenceTangent = referenceArm.side > 0 ? referenceArm.tangent : [-referenceArm.tangent[0], -referenceArm.tangent[1]];
    const normal = [-referenceTangent[1], referenceTangent[0]];
    const textureHalfWidth = Math.max(...polygon.map(p => Math.abs((p[0] - node.center[0]) * normal[0] + (p[1] - node.center[1]) * normal[1]))) + 1;
    candidates.push({ nodeId: node.nodeId, center: node.center, level: cutArms[0].level,
      surface: cutArms[0].surface, polygon, arms: cutArms.length, cutDistance,
      referenceTangent, referenceAlong: roadLengths[referenceArm.roadIndex][referenceArm.pointIndex],
      textureHalfWidth, uvRule: 'source-cumulative-at-seams; reference-tangent-projection-in-patch-interior', cuts: cutArms });
  }

  const heightAt = options.heightAt || (() => 0);
  const triangulateShape = options.triangulateShape;
  const liftForSurface = options.liftForSurface || (surface => surface === 'dirt' ? 0.05 : 0.07);
  const meshByNodeId = new Map();
  const rejectedMeshes = [];
  const validCandidates = [];
  for (const candidate of candidates) {
    if (typeof triangulateShape !== 'function') {
      rejectedMeshes.push({ nodeId: candidate.nodeId, reason: 'triangulator-unavailable' });
      continue;
    }
    const mesh = createJunctionMesh(candidate, heightAt, liftForSurface(candidate.surface), triangulateShape, options.meshLimits);
    if (!mesh?.valid) {
      rejectedMeshes.push({ nodeId: candidate.nodeId, reason: mesh?.reason || 'invalid-mesh', stats: mesh?.stats || null });
      continue;
    }
    validCandidates.push(candidate);
    meshByNodeId.set(candidate.nodeId, mesh);
  }

  // A node patch may not overlap another patch or remove the same road interval twice.
  const conflicted = new Set();
  const rejectedOverlaps = [];
  for (let i = 0; i < validCandidates.length; i++) for (let j = i + 1; j < validCandidates.length; j++) {
    const a = validCandidates[i], b = validCandidates[j];
    const patchOverlap = polygonsOverlap(a.polygon, b.polygon);
    const sharedInterval = a.cuts.some(ca => b.cuts.some(cb => ca.roadIndex === cb.roadIndex &&
      Math.min(ca.interval[1], cb.interval[1]) - Math.max(ca.interval[0], cb.interval[0]) > EPS));
    if (patchOverlap || sharedInterval) {
      conflicted.add(i); conflicted.add(j);
      rejectedOverlaps.push({ nodeIds: [a.nodeId, b.nodeId],
        reason: [patchOverlap && 'overlapping-junction-patch-polygons',
          sharedInterval && 'overlapping-road-cut-intervals'].filter(Boolean) });
    }
  }
  const junctions = validCandidates.filter((_, i) => !conflicted.has(i));
  const roadCutSections = roads.map(() => []);
  const publishedMeshes = new Map();
  for (const patch of junctions) for (const arm of patch.cuts) {
    roadIntervals[arm.roadIndex].push(arm.interval);
    roadCutSections[arm.roadIndex].push({ along: arm.cutAlong, section: arm.section,
      nodeId: patch.nodeId, roadId: arm.roadId, roadIndex: arm.roadIndex, pathIndex: arm.pathIndex,
      side: arm.side, tangent: arm.tangent, cutDistance: arm.cutDistance,
      cutDistanceLimit: arm.cutDistanceLimit, cutKey: arm.cutKey,
      patchPolygon: patch.polygon });
  }
  for (const patch of junctions) publishedMeshes.set(patch.nodeId, meshByNodeId.get(patch.nodeId));

  const meshRunDetails = roads.map((road, i) => runsOutsideIntervals(road.p || [], roadLengths[i], roadIntervals[i], roadCutSections[i])
    .flatMap(run => bounds ? clipPolylineDetailsToRect(run, bounds) : [run])
    .map(run => ({ ...run, points: run.points.map(point => clampPointToRect(point, bounds)) })));
  const meshRuns = meshRunDetails.map(runs => runs.map(run => run.points));
  return {
    meshRuns,
    meshRunDetails,
    junctions,
    junctionMeshes: publishedMeshes,
    transitions,
    rejectedMeshes,
    rejectedSeams,
    rejectedOverlaps,
    rejectedCandidates,
    stats: { sharedNodes: nodes.size, mixedLevelNodes: transitions.length, patches: junctions.length,
      rejectedOverlaps: conflicted.size, rejectedSeams: rejectedSeams.length, rejectedMeshes: rejectedMeshes.length,
      rejectedSeamExamples: rejectedSeams.slice(0, 8) },
  };
}

function pointOnSegmentT2(point, a, b, tolerance = 1e-6) {
  const dx = b[0] - a[0], dz = b[1] - a[1], lengthSq = dx * dx + dz * dz;
  if (lengthSq <= EPS) return samePoint(point, a, tolerance) ? 0 : null;
  const px = point[0] - a[0], pz = point[1] - a[1];
  if (Math.abs(dx * pz - dz * px) > tolerance * Math.sqrt(lengthSq)) return null;
  const t = (px * dx + pz * dz) / lengthSq;
  return t >= -tolerance && t <= 1 + tolerance ? Math.max(0, Math.min(1, t)) : null;
}

function pointKey(point) {
  return `${Math.round(point[0] * 1e6)},${Math.round(point[1] * 1e6)}`;
}

function indexEdgeKey(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function planarCross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsTouch(a, b, c, d) {
  const abC = planarCross(a, b, c), abD = planarCross(a, b, d);
  const cdA = planarCross(c, d, a), cdB = planarCross(c, d, b);
  const tolerance = 1e-9 * Math.max(1, distance(a, b), distance(c, d));
  if (((abC > tolerance && abD < -tolerance) || (abC < -tolerance && abD > tolerance)) &&
      ((cdA > tolerance && cdB < -tolerance) || (cdA < -tolerance && cdB > tolerance))) return true;
  return pointOnSegmentT2(a, c, d, tolerance) != null || pointOnSegmentT2(b, c, d, tolerance) != null ||
    pointOnSegmentT2(c, a, b, tolerance) != null || pointOnSegmentT2(d, a, b, tolerance) != null;
}

function simplePolygonIssue(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return { reason: 'fewer-than-three-vertices' };
  const area = polygonArea(polygon);
  if (!Number.isFinite(area) || Math.abs(area) <= 1e-8) return { reason: 'degenerate-area', area };
  for (let i = 0; i < polygon.length; i++) {
    if (distance(polygon[i], polygon[(i + 1) % polygon.length]) <= 1e-7) {
      return { reason: 'degenerate-edge', edgeIndex: i,
        points: [polygon[i], polygon[(i + 1) % polygon.length]] };
    }
    for (let j = i + 1; j < polygon.length; j++) {
      if (j === i + 1 || (i === 0 && j === polygon.length - 1)) continue;
      if (segmentsTouch(polygon[i], polygon[(i + 1) % polygon.length], polygon[j], polygon[(j + 1) % polygon.length])) {
        return { reason: 'non-adjacent-edges-touch', edgeIndices: [i, j],
          points: [polygon[i], polygon[(i + 1) % polygon.length], polygon[j], polygon[(j + 1) % polygon.length]] };
      }
    }
  }
  return null;
}

function simplePolygon(polygon) {
  return simplePolygonIssue(polygon) == null;
}

function makePatchBoundary(patch, heightAt, lift, defaultRd) {
  const polygon = patch.polygon || [];
  const holes = patch.holes || [];
  const regionIssue = polygonRegionIssue(polygon, holes);
  if (regionIssue) return { error: 'invalid-patch-hole-topology', details: regionIssue };
  const patchAttributeClass = Number.isFinite(patch.attributeClass) ? patch.attributeClass : 3;
  const sectionRecords = [], seamSegments = [], byPoint = new Map();
  for (const cut of patch.cuts || []) {
    const section = cut.section;
    if (!section) return { error: 'missing-cut-section' };
    const points = section.ribbonPositions || section.positions;
    const offsets = section.ribbonOffsets || section.offsets;
    if (!Array.isArray(points) || !Array.isArray(offsets) || points.length < 5 || offsets.length !== points.length ||
      !Array.isArray(section.ribbonParameters) || section.ribbonParameters.length !== points.length ||
        !Number.isFinite(section.along) || !Number.isFinite(section.halfWidth)) return { error: 'invalid-cut-section' };
    const current = [];
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      if (!finitePoint(point) || !Number.isFinite(offsets[i])) return { error: 'non-finite-cut-section' };
      const attributeClass = Number.isFinite(section.attributeClass) ? section.attributeClass : patchAttributeClass;
      const record = { point: point.slice(), y: heightAt(point[0], point[1]) + lift,
        rd: [offsets[i], section.along, section.halfWidth, attributeClass], section: true };
      const key = pointKey(point);
      if (!byPoint.has(key)) byPoint.set(key, record);
      sectionRecords.push(record);
      current.push(record);
    }
    for (let i = 0; i + 1 < current.length; i++) seamSegments.push([current[i], current[i + 1]]);
  }

  const boundary = [];
  const append = record => {
    const last = boundary.at(-1);
    if (last && samePoint(last.point, record.point, 1e-6)) {
      if (record.section && !last.section) boundary[boundary.length - 1] = record;
      return true;
    }
    boundary.push(record);
    return true;
  };

  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const candidates = [
      { t: 0, record: byPoint.get(pointKey(a)) || { point: a.slice(), y: heightAt(a[0], a[1]) + lift, rd: defaultRd(a), section: false } },
      { t: 1, record: byPoint.get(pointKey(b)) || { point: b.slice(), y: heightAt(b[0], b[1]) + lift, rd: defaultRd(b), section: false } },
    ];
    for (const record of sectionRecords) {
      const t = pointOnSegmentT2(record.point, a, b, 1e-5);
      if (t != null) candidates.push({ t, record });
    }
    candidates.sort((left, right) => left.t - right.t || Number(right.record.section) - Number(left.record.section));
    const ordered = [];
    for (const candidate of candidates) {
      const last = ordered.at(-1);
      if (last && (Math.abs(last.t - candidate.t) <= 1e-7 || samePoint(last.record.point, candidate.record.point, 1e-6))) {
        if (candidate.record.section && !last.record.section) ordered[ordered.length - 1] = candidate;
      } else ordered.push(candidate);
    }
    for (let j = 0; j + 1 < ordered.length; j++) {
      const start = ordered[j].record, end = ordered[j + 1].record;
      if (!append(start)) return { error: 'ambiguous-boundary-vertex' };
      const protectedSeam = seamSegments.some(([s0, s1]) =>
        pointOnSegmentT2(start.point, s0.point, s1.point, 1e-6) != null &&
        pointOnSegmentT2(end.point, s0.point, s1.point, 1e-6) != null);
      const steps = protectedSeam ? 1 : Math.max(1, Math.ceil(distance(start.point, end.point) / MAX_JUNCTION_EDGE_M));
      for (let step = 1; step < steps; step++) {
        const t = step / steps, point = lerpPoint(start.point, end.point, t);
        if (!append({ point, y: heightAt(point[0], point[1]) + lift,
          rd: start.rd.map((value, k) => value + (end.rd[k] - value) * t), section: false })) {
          return { error: 'ambiguous-subdivided-boundary' };
        }
      }
    }
  }
  if (boundary.length > 2 && samePoint(boundary[0].point, boundary.at(-1).point, 1e-6)) {
    const last = boundary.pop();
    if (last.section && !boundary[0].section) boundary[0] = last;
  }
  if (boundary.length < 3 || sectionRecords.some(record => !boundary.some(vertex => samePoint(vertex.point, record.point, 1e-6)))) {
    return { error: 'cut-section-not-on-patch-boundary' };
  }
  const holeBoundaries = [];
  for (const hole of holes) {
    const ring = [];
    for (let i = 0; i < hole.length; i++) {
      const start = hole[i], end = hole[(i + 1) % hole.length];
      const startRecord = { point: start, rd: defaultRd(start) };
      const endRecord = { point: end, rd: defaultRd(end) };
      const steps = Math.max(1, Math.ceil(distance(start, end) / MAX_JUNCTION_EDGE_M));
      for (let step = 0; step < steps; step++) {
        const t = step / steps, point = lerpPoint(start, end, t);
        ring.push({ point, y: heightAt(point[0], point[1]) + lift,
          rd: startRecord.rd.map((value, k) => value + (endRecord.rd[k] - value) * t), section: false });
      }
    }
    if (ring.length < 3) return { error: 'invalid-patch-hole-boundary' };
    holeBoundaries.push(ring);
  }
  const boundaryRings = [{ startIndex: 0, count: boundary.length }];
  const flattenedBoundary = boundary.slice();
  for (const ring of holeBoundaries) {
    boundaryRings.push({ startIndex: flattenedBoundary.length, count: ring.length });
    flattenedBoundary.push(...ring);
  }
  const protectedEdges = new Set(), seamEdgeAssignments = new Map();
  for (let i = 0; i < boundary.length; i++) {
    const a = boundary[i].point, b = boundary[(i + 1) % boundary.length].point;
    const key = indexEdgeKey(i, (i + 1) % boundary.length);
    for (const [start, end] of seamSegments) {
      const t0 = pointOnSegmentT2(a, start.point, end.point, 1e-6);
      const t1 = pointOnSegmentT2(b, start.point, end.point, 1e-6);
      if (t0 == null || t1 == null) continue;
      const assignment = { startIndex: i, endIndex: (i + 1) % boundary.length,
        startRd: start.rd.map((value, k) => value + (end.rd[k] - value) * t0),
        endRd: start.rd.map((value, k) => value + (end.rd[k] - value) * t1) };
      const previous = seamEdgeAssignments.get(key);
      if (previous && (previous.startRd.some((value, k) => Math.abs(value - assignment.startRd[k]) > 1e-5) ||
          previous.endRd.some((value, k) => Math.abs(value - assignment.endRd[k]) > 1e-5))) {
        return { error: 'overlapping-seam-edge-has-conflicting-uv' };
      }
      seamEdgeAssignments.set(key, assignment);
      protectedEdges.add(key);
    }
  }
  for (const [start, end] of seamSegments) {
    const intervals = [];
    for (let i = 0; i < boundary.length; i++) {
      const a = boundary[i].point, b = boundary[(i + 1) % boundary.length].point;
      const t0 = pointOnSegmentT2(a, start.point, end.point, 1e-6);
      const t1 = pointOnSegmentT2(b, start.point, end.point, 1e-6);
      if (t0 != null && t1 != null) intervals.push([Math.min(t0, t1), Math.max(t0, t1)]);
    }
    intervals.sort((left, right) => left[0] - right[0]);
    let covered = 0;
    for (const [lo, hi] of intervals) {
      if (lo > covered + 1e-6) break;
      covered = Math.max(covered, hi);
    }
    if (covered < 1 - 1e-6) return { error: 'cut-seam-edge-not-preserved' };
  }
  return { boundary: flattenedBoundary, boundaryRings, protectedEdges, seamSegments, seamEdgeAssignments };
}

function upwardTriangle(face, vertices) {
  if (new Set(face).size !== 3 || face.some(index => !Number.isInteger(index) || index < 0 || index >= vertices.length)) return null;
  const cross = planarCross(vertices[face[0]].point, vertices[face[1]].point, vertices[face[2]].point);
  if (!Number.isFinite(cross) || Math.abs(cross) <= MIN_REFINEMENT_DOUBLE_AREA) return null;
  // In the viewer's (x, y, z) frame, positive normal Y requires clockwise XZ winding.
  return cross < 0 ? face.slice() : [face[0], face[2], face[1]];
}

function edgeIncidences(faces) {
  const edges = new Map();
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
    const face = faces[faceIndex];
    for (let k = 0; k < 3; k++) {
      const a = face[k], b = face[(k + 1) % 3], key = indexEdgeKey(a, b);
      const owners = edges.get(key) || [];
      owners.push({ faceIndex, a, b });
      edges.set(key, owners);
    }
  }
  return edges;
}

function faceCavityBoundaryRing(ownerFaceIndices, faces, edges) {
  const selected = new Set(ownerFaceIndices), boundaryEdges = [];
  for (const faceIndex of selected) for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
    const face = faces[faceIndex], a = face[edgeIndex], b = face[(edgeIndex + 1) % 3], key = indexEdgeKey(a, b);
    if ((edges.get(key) || []).filter(owner => selected.has(owner.faceIndex)).length === 1) {
      boundaryEdges.push({ a, b });
    }
  }
  if (boundaryEdges.length < 3) return null;
  const nextByStart = new Map(), incoming = new Set();
  for (const edge of boundaryEdges) {
    if (nextByStart.has(edge.a) || incoming.has(edge.b)) return null;
    nextByStart.set(edge.a, edge.b);
    incoming.add(edge.b);
  }
  const ring = [], start = boundaryEdges[0].a;
  let current = start;
  while (ring.length <= boundaryEdges.length) {
    if (ring.includes(current)) return current === start && ring.length === boundaryEdges.length ? ring : null;
    ring.push(current);
    current = nextByStart.get(current);
    if (current == null) return null;
  }
  return null;
}

function scoreRefinementSubdivision(candidates, vertices) {
  const triangles = [], edgeLengths = [];
  let minimumAreaRatio = Infinity;
  for (const candidate of candidates) {
    const triangle = upwardTriangle(candidate, vertices);
    if (!triangle) return null;
    const points = triangle.map(index => vertices[index].point);
    const doubleArea = Math.abs(planarCross(points[0], points[1], points[2]));
    if (doubleArea <= MIN_REFINEMENT_DOUBLE_AREA) return null;
    const lengths = [distance(points[0], points[1]), distance(points[1], points[2]), distance(points[2], points[0])];
    const maxEdge = Math.max(...lengths);
    minimumAreaRatio = Math.min(minimumAreaRatio, doubleArea / (maxEdge * maxEdge));
    edgeLengths.push(...lengths);
    triangles.push(triangle);
  }
  return { triangles, maxEdge: Math.max(...edgeLengths), minimumAreaRatio,
    totalSquaredEdgeLength: edgeLengths.reduce((sum, length) => sum + length * length, 0) };
}

function triangleHeightErrorFromSamples(points, heights, heightAt, lift, protectedEdges = [false, false, false]) {
  const center = { point: [points.reduce((sum, point) => sum + point[0], 0) / 3,
    points.reduce((sum, point) => sum + point[1], 0) / 3], predicted: heights.reduce((sum, value) => sum + value, 0) / 3 };
  const errorAt = sample => {
    const expected = heightAt(sample.point[0], sample.point[1]) + lift;
    return Number.isFinite(expected) ? Math.abs(sample.predicted - expected) : Infinity;
  };
  const centerError = errorAt(center), edgeErrors = [];
  for (let i = 0; i < 3; i++) {
    if (protectedEdges[i]) continue;
    const j = (i + 1) % 3;
    edgeErrors.push(errorAt({ point: [(points[i][0] + points[j][0]) / 2,
      (points[i][1] + points[j][1]) / 2], predicted: (heights[i] + heights[j]) / 2 }));
  }
  return { centerError, maxError: Math.max(centerError, ...edgeErrors) };
}

function scoreEdgeBisection(key, owners, parameter, faces, vertices, heightAt, lift, protectedEdges) {
  if (!owners?.length || !Number.isFinite(parameter) || parameter <= 0 || parameter >= 1) return null;
  const [aIndex, bIndex] = key.split(':').map(Number);
  const a = vertices[aIndex]?.point, b = vertices[bIndex]?.point;
  if (!a || !b) return null;
  const splitPoint = lerpPoint(a, b, parameter);
  const splitHeight = heightAt(splitPoint[0], splitPoint[1]) + lift;
  if (!Number.isFinite(splitHeight)) return null;
  let minimumAreaRatio = Infinity, minimumChildDoubleArea = Infinity, maxEdge = 0;
  let totalSquaredEdgeLength = 0, maxHeightError = 0, totalExcessHeightError = 0;
  const ownerMaxHeightErrors = [];
  for (const owner of owners) {
    const opposite = faces[owner.faceIndex]?.find(index => index !== owner.a && index !== owner.b);
    if (opposite == null) return null;
    const pointA = vertices[owner.a].point, pointB = vertices[owner.b].point;
    const pointC = vertices[opposite].point;
    const parentArea = planarCross(pointA, pointB, pointC);
    const firstArea = planarCross(pointA, splitPoint, pointC);
    const secondArea = planarCross(splitPoint, pointB, pointC);
    if (![parentArea, firstArea, secondArea].every(Number.isFinite) ||
        Math.abs(firstArea) <= MIN_REFINEMENT_DOUBLE_AREA ||
        Math.abs(secondArea) <= MIN_REFINEMENT_DOUBLE_AREA ||
        Math.sign(firstArea) !== Math.sign(parentArea) || Math.sign(secondArea) !== Math.sign(parentArea)) return null;
    const children = [
      { area: firstArea, points: [pointA, splitPoint, pointC], heights: [vertices[owner.a].y, splitHeight, vertices[opposite].y],
        protectedEdges: [false, false, protectedEdges.has(indexEdgeKey(owner.a, opposite))],
        lengths: [distance(pointA, splitPoint), distance(splitPoint, pointC), distance(pointC, pointA)] },
      { area: secondArea, points: [splitPoint, pointB, pointC], heights: [splitHeight, vertices[owner.b].y, vertices[opposite].y],
        protectedEdges: [false, protectedEdges.has(indexEdgeKey(owner.b, opposite)), false],
        lengths: [distance(splitPoint, pointB), distance(pointB, pointC), distance(pointC, splitPoint)] },
    ];
    let ownerMaxHeightError = 0;
    for (const child of children) {
      const doubleArea = Math.abs(child.area);
      minimumChildDoubleArea = Math.min(minimumChildDoubleArea, doubleArea);
      if (doubleArea <= MIN_REFINEMENT_DOUBLE_AREA) return null;
      const heightError = triangleHeightErrorFromSamples(child.points, child.heights, heightAt, lift,
        child.protectedEdges).maxError;
      if (doubleArea <= MIN_REFINEMENT_DOUBLE_AREA * 2 && heightError > MAX_JUNCTION_DEM_ERROR_M) return null;
      maxHeightError = Math.max(maxHeightError, heightError);
      ownerMaxHeightError = Math.max(ownerMaxHeightError, heightError);
      totalExcessHeightError += Math.max(0, heightError - MAX_JUNCTION_DEM_ERROR_M);
      const lengths = child.lengths;
      const childMaxEdge = Math.max(...lengths);
      maxEdge = Math.max(maxEdge, childMaxEdge);
      minimumAreaRatio = Math.min(minimumAreaRatio, Math.abs(child.area) / (childMaxEdge * childMaxEdge));
      totalSquaredEdgeLength += lengths.reduce((sum, length) => sum + length * length, 0);
    }
    ownerMaxHeightErrors.push(ownerMaxHeightError);
  }
  return { parameter, splitPoint, minimumAreaRatio, minimumChildDoubleArea, maxEdge,
    totalSquaredEdgeLength, maxHeightError, totalExcessHeightError, ownerMaxHeightErrors };
}

function chooseEdgeSplit(key, owners, faces, vertices, heightAt, lift, protectedEdges, adaptiveSearch = false) {
  if (!owners?.length) return null;
  const parameters = [0.5, 0.375, 0.625, 1 / 3, 2 / 3, 0.25, 0.75];
  const candidates = [];
  for (const parameter of parameters) {
    const scored = scoreEdgeBisection(key, owners, parameter, faces, vertices, heightAt, lift, protectedEdges);
    if (scored) candidates.push(scored);
  }
  const previousOwnerErrors = adaptiveSearch ? owners.map(owner =>
    triangleHeightError(faces[owner.faceIndex], vertices, heightAt, lift, protectedEdges)) : null;
  const previousOwnerMaxError = adaptiveSearch ? Math.max(...previousOwnerErrors) : null;
  const previousTotalExcessError = adaptiveSearch ? previousOwnerErrors.reduce((sum, error) =>
    sum + Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M), 0) : null;
  const improvesMaximum = adaptiveSearch && candidates.some(candidate =>
    candidate.maxHeightError < previousOwnerMaxError - 1e-9);
  const improvesTotalExcess = adaptiveSearch && candidates.some(candidate =>
    candidate.maxHeightError <= previousOwnerMaxError + 1e-9 &&
    candidate.totalExcessHeightError < previousTotalExcessError - 1e-9);
  if (adaptiveSearch && (!candidates.length || !improvesMaximum && !improvesTotalExcess)) {
    let minimumParameter = 0, maximumParameter = 1;
    for (const owner of owners) {
      const opposite = faces[owner.faceIndex]?.find(index => index !== owner.a && index !== owner.b);
      if (opposite == null) return null;
      const area = Math.abs(planarCross(vertices[owner.a].point, vertices[owner.b].point,
        vertices[opposite].point));
      if (!(area > MIN_REFINEMENT_DOUBLE_AREA)) return null;
      const areaFraction = MIN_REFINEMENT_DOUBLE_AREA / area;
      minimumParameter = Math.max(minimumParameter, areaFraction);
      maximumParameter = Math.min(maximumParameter, 1 - areaFraction);
    }
    if (minimumParameter < maximumParameter) {
      const sampleCount = 32;
      for (let sample = 1; sample <= sampleCount; sample++) {
        const parameter = minimumParameter + (maximumParameter - minimumParameter) * sample / (sampleCount + 1);
        const scored = scoreEdgeBisection(key, owners, parameter, faces, vertices, heightAt, lift, protectedEdges);
        if (scored) candidates.push(scored);
      }
    }
  }
  candidates.sort((a, b) => a.maxHeightError - b.maxHeightError ||
    a.totalExcessHeightError - b.totalExcessHeightError ||
    b.minimumChildDoubleArea - a.minimumChildDoubleArea || b.minimumAreaRatio - a.minimumAreaRatio ||
    a.maxEdge - b.maxEdge || a.totalSquaredEdgeLength - b.totalSquaredEdgeLength ||
    Math.abs(a.parameter - 0.5) - Math.abs(b.parameter - 0.5));
  return candidates[0] || null;
}

function hasViableTwoEdgeSubdivision(face, splitEdges, vertices, splitParameters, heightAt, lift, protectedEdges) {
  if (splitEdges.length !== 2) return false;
  const shared = face.find(index => splitEdges.every(edge => edge.a === index || edge.b === index));
  if (shared == null) return false;
  const edgeA = splitEdges.find(edge => edge.a === shared || edge.b === shared);
  const edgeB = splitEdges.find(edge => edge !== edgeA && (edge.a === shared || edge.b === shared));
  if (!edgeA || !edgeB) return false;
  const otherA = edgeA.a === shared ? edgeA.b : edgeA.a;
  const otherB = edgeB.a === shared ? edgeB.b : edgeB.a;
  const vertex = index => ({ point: vertices[index].point, y: vertices[index].y, index });
  const splitPoint = edge => {
    if (Number.isInteger(edge.index)) return vertex(edge.index);
    const [a, b] = edge.key.split(':').map(Number);
    const point = lerpPoint(vertices[a].point, vertices[b].point, splitParameters?.get(edge.key) ?? 0.5);
    return { point, y: heightAt(point[0], point[1]) + lift, index: null };
  };
  const middleA = splitPoint(edgeA), middleB = splitPoint(edgeB);
  const alternatives = [
    [[vertex(shared), middleA, middleB], [middleA, vertex(otherA), vertex(otherB)],
      [middleA, vertex(otherB), middleB]],
    [[vertex(shared), middleA, middleB], [middleA, vertex(otherA), middleB],
      [vertex(otherA), vertex(otherB), middleB]],
  ];
  const viableTriangle = triangle => {
    const points = triangle.map(item => item.point), heights = triangle.map(item => item.y);
    const doubleArea = Math.abs(planarCross(points[0], points[1], points[2]));
    if (!Number.isFinite(doubleArea) || doubleArea <= MIN_REFINEMENT_DOUBLE_AREA ||
        heights.some(value => !Number.isFinite(value))) return false;
    if (doubleArea > MIN_REFINEMENT_DOUBLE_AREA * 2) return true;
    const edgeIsProtected = (a, b) => a.index != null && b.index != null &&
      protectedEdges.has(indexEdgeKey(a.index, b.index));
    return triangleHeightErrorFromSamples(points, heights, heightAt, lift, [
      edgeIsProtected(triangle[0], triangle[1]), edgeIsProtected(triangle[1], triangle[2]),
      edgeIsProtected(triangle[2], triangle[0]),
    ]).maxError <= MAX_JUNCTION_DEM_ERROR_M;
  };
  return alternatives.some(candidates => candidates.every(viableTriangle));
}

function boundaryChain(from, to, vertices, ring) {
  if (from < ring.startIndex || from >= ring.startIndex + ring.count ||
      to < ring.startIndex || to >= ring.startIndex + ring.count) return null;
  const count = ring.count, startIndex = ring.startIndex;
  const start = vertices[from].point, end = vertices[to].point;
  for (const direction of [1, -1]) {
    const chain = [from];
    let index = from;
    while (chain.length <= count) {
      index = startIndex + ((index - startIndex + direction + count) % count);
      chain.push(index);
      if (index === to) break;
    }
    if (chain.at(-1) !== to) continue;
    let previous = -Infinity, valid = true;
    for (const vertexIndex of chain) {
      const t = pointOnSegmentT2(vertices[vertexIndex].point, start, end, 1e-6);
      if (t == null || t < previous - 1e-6) { valid = false; break; }
      previous = t;
    }
    if (valid) return chain;
  }
  return null;
}

function zeroAreaBackedBoundaryVertex(index, vertices, boundaryRings, protectedEdges, zeroAreaFaceEdges) {
  if (vertices[index]?.section || !zeroAreaFaceEdges?.size) return false;
  const ringIndex = boundaryRings.findIndex(ring => index >= ring.startIndex && index < ring.startIndex + ring.count);
  if (ringIndex < 0) return false;
  const ring = boundaryRings[ringIndex], offset = index - ring.startIndex;
  const previous = ring.startIndex + (offset + ring.count - 1) % ring.count;
  const next = ring.startIndex + (offset + 1) % ring.count;
  const incident = [indexEdgeKey(previous, index), indexEdgeKey(index, next)];
  return incident.every(key => zeroAreaFaceEdges.has(key) && !protectedEdges.has(key));
}

function restoreBoundaryVertices(faces, vertices, boundaryRings, protectedEdges = new Set(), zeroAreaFaceEdges = new Set()) {
  const limit = vertices.length * 2;
  for (let iteration = 0; iteration < limit; iteration++) {
    const used = new Set(faces.flat());
    const missing = vertices.findIndex((_, index) => !used.has(index) &&
      !zeroAreaBackedBoundaryVertex(index, vertices, boundaryRings, protectedEdges, zeroAreaFaceEdges));
    const edges = edgeIncidences(faces);
    let split = null;
    for (const owners of edges.values()) {
      if (owners.length !== 1) continue;
      const owner = owners[0];
      const chain = boundaryRings.map(ring => boundaryChain(owner.a, owner.b, vertices, ring)).find(Boolean);
      if (!chain || chain.length <= 2) continue;
      const boundaryVertex = chain.slice(1, -1).find(index => {
        const t = pointOnSegmentT2(vertices[index].point, vertices[owner.a].point, vertices[owner.b].point, 1e-6);
        return t != null && t > 1e-7 && t < 1 - 1e-7;
      });
      if (boundaryVertex != null) { split = { owner, boundaryVertex }; break; }
    }
    if (!split) {
      if (missing < 0) return { valid: true,
        zeroAreaBackedUnusedVertices: vertices.flatMap((_, index) => !used.has(index) &&
          zeroAreaBackedBoundaryVertex(index, vertices, boundaryRings, protectedEdges, zeroAreaFaceEdges) ? [index] : []) };
      const point = vertices[missing].point;
      const ringIndex = boundaryRings.findIndex(ring => missing >= ring.startIndex && missing < ring.startIndex + ring.count);
      const ring = boundaryRings[ringIndex];
      const ringOffset = ring ? missing - ring.startIndex : -1;
      const findUsedNeighbor = direction => {
        if (!ring) return null;
        for (let step = 1; step < ring.count; step++) {
          const offset = (ringOffset + direction * step + ring.count * 2) % ring.count;
          const index = ring.startIndex + offset;
          if (used.has(index)) return { index, point: vertices[index].point.slice(), steps: step };
        }
        return null;
      };
      const previousUsed = findUsedNeighbor(-1), nextUsed = findUsedNeighbor(1);
      const candidateBoundaryEdge = previousUsed && nextUsed ?
        edges.get(indexEdgeKey(previousUsed.index, nextUsed.index)) || [] : [];
      const previous = previousUsed && vertices[previousUsed.index], next = nextUsed && vertices[nextUsed.index];
      const dx = previous && next ? next.point[0] - previous.point[0] : 0;
      const dz = previous && next ? next.point[1] - previous.point[1] : 0;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0 ? Math.max(0, Math.min(1,
        ((point[0] - previous.point[0]) * dx + (point[1] - previous.point[1]) * dz) / lengthSq)) : 0;
      const interpolatedRd = previous && next ? previous.rd.map((value, index) =>
        value + (next.rd[index] - value) * t) : null;
      const interpolatedY = previous && next ? previous.y + (next.y - previous.y) * t : null;
      const incidentEdges = ring && ringOffset >= 0 ? [
        indexEdgeKey(missing, ring.startIndex + (ringOffset + ring.count - 1) % ring.count),
        indexEdgeKey(missing, ring.startIndex + (ringOffset + 1) % ring.count),
      ] : [];
      const openEdges = [];
      for (const owners of edges.values()) {
        if (owners.length !== 1) continue;
        const owner = owners[0], a = vertices[owner.a].point, b = vertices[owner.b].point;
        const dx = b[0] - a[0], dz = b[1] - a[1], lengthSq = dx * dx + dz * dz;
        const parameter = lengthSq > 0 ? Math.max(0, Math.min(1,
          ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq)) : 0;
        const projected = [a[0] + dx * parameter, a[1] + dz * parameter];
        const collinearityError = distance(point, projected);
        const chain = ring ? boundaryChain(owner.a, owner.b, vertices, ring) : null;
        openEdges.push({ faceIndex: owner.faceIndex, edge: [owner.a, owner.b], points: [a.slice(), b.slice()],
          parameter, collinearityError, liesOnBoundaryChain: !!chain,
          missingVertexOnChain: !!chain?.includes(missing) });
      }
      openEdges.sort((a, b) => a.collinearityError - b.collinearityError || a.faceIndex - b.faceIndex);
      return { valid: false, reason: 'triangulator-dropped-nonrecoverable-boundary-vertex',
        missingBoundaryVertex: { index: missing, point: point.slice(), section: !!vertices[missing].section,
          y: vertices[missing].y, rd: vertices[missing].rd.slice(),
          ringIndex: ringIndex < 0 ? null : ringIndex, ringVertexIndex: ringOffset < 0 ? null : ringOffset,
          protectedVertex: !!vertices[missing].section,
          protectedIncidentEdges: incidentEdges.filter(key => protectedEdges.has(key)),
          previousUsed, nextUsed,
          previousVertex: previous && { y: previous.y, rd: previous.rd.slice() },
          nextVertex: next && { y: next.y, rd: next.rd.slice() },
          interpolation: { parameter: t,
            collinearityError: previous && next ? distance(point,
              [previous.point[0] + dx * t, previous.point[1] + dz * t]) : null,
            heightError: interpolatedY == null ? null : Math.abs(vertices[missing].y - interpolatedY),
            attributeError: interpolatedRd == null ? null : Math.max(...interpolatedRd.map((value, index) =>
              Math.abs(value - vertices[missing].rd[index]))) },
          candidateBoundaryEdgeOwners: candidateBoundaryEdge.map(owner => ({ faceIndex: owner.faceIndex,
            edge: [owner.a, owner.b] })) },
        nearestOpenEdges: openEdges.slice(0, 4) };
    }
    const { owner, boundaryVertex } = split;
    const face = faces[owner.faceIndex], opposite = face.find(index => index !== owner.a && index !== owner.b);
    const first = upwardTriangle([owner.a, boundaryVertex, opposite], vertices);
    const second = upwardTriangle([boundaryVertex, owner.b, opposite], vertices);
    if (!first || !second) return { valid: false, reason: 'degenerate-collinear-boundary-restoration' };
    faces.splice(owner.faceIndex, 1, first, second);
  }
  const used = new Set(faces.flat());
  return vertices.every((_, index) => used.has(index)) ? { valid: true } :
    { valid: false, reason: 'boundary-vertex-restoration-limit' };
}

function splitFacesAtSeamCorners(vertices, faces, protectedEdges, heightAt, lift) {
  const output = [];
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
    const face = faces[faceIndex];
    const seamCount = face.reduce((count, index, i) => count +
      Number(protectedEdges.has(indexEdgeKey(index, face[(i + 1) % 3]))), 0);
    if (seamCount <= 1) { output.push(face); continue; }
    const point = [face.reduce((sum, index) => sum + vertices[index].point[0], 0) / 3,
      face.reduce((sum, index) => sum + vertices[index].point[1], 0) / 3];
    const rd = [0, 1, 2, 3].map(component => face.reduce((sum, index) => sum + vertices[index].rd[component], 0) / 3);
    const center = vertices.length;
    vertices.push({ point, y: heightAt(point[0], point[1]) + lift, rd, section: false });
    for (let i = 0; i < 3; i++) {
      const triangle = upwardTriangle([center, face[i], face[(i + 1) % 3]], vertices);
      if (!triangle) return { valid: false, reason: 'degenerate-seam-corner-split' };
      output.push(triangle);
    }
  }
  faces.splice(0, faces.length, ...output);
  return { valid: true };
}

function buildRenderableMesh(vertices, faces, seamEdgeAssignments) {
  const positions = [], aRd = [], indices = [], boundarySeamEdges = [], vertexCache = new Map();
  const edges = edgeIncidences(faces);
  for (const [key, assignment] of seamEdgeAssignments) {
    if (edges.get(key)?.length !== 1) return { valid: false, reason: 'seam-edge-not-on-final-boundary' };
  }
  for (const face of faces) {
    const faceRd = new Map();
    for (let i = 0; i < 3; i++) {
      const a = face[i], b = face[(i + 1) % 3], assignment = seamEdgeAssignments.get(indexEdgeKey(a, b));
      if (!assignment) continue;
      const aRd = a === assignment.startIndex ? assignment.startRd : assignment.endRd;
      const bRd = b === assignment.endIndex ? assignment.endRd : assignment.startRd;
      for (const [index, rd] of [[a, aRd], [b, bRd]]) {
        const previous = faceRd.get(index);
        if (previous && previous.some((value, component) => Math.abs(value - rd[component]) > 1e-5)) {
          return { valid: false, reason: 'one-triangle-has-conflicting-seam-uv' };
        }
        faceRd.set(index, rd);
      }
    }
    const renderFace = [];
    for (const canonicalIndex of face) {
      const vertex = vertices[canonicalIndex], rd = faceRd.get(canonicalIndex) || vertex.rd;
      const uvKey = rd.map(value => Math.round(value * 1e6)).join(',');
      const key = `${canonicalIndex}|${uvKey}`;
      let outputIndex = vertexCache.get(key);
      if (outputIndex == null) {
        outputIndex = positions.length / 3;
        vertexCache.set(key, outputIndex);
        positions.push(vertex.point[0], vertex.y, vertex.point[1]);
        aRd.push(...rd);
      }
      indices.push(outputIndex);
      renderFace.push(outputIndex);
    }
    // Canonical seam assignments have exactly one owner above. Record that
    // owner's actual render indices after per-face attribute splitting; nearby
    // internal edges must never acquire boundary provenance from geometry.
    for (let i = 0; i < 3; i++) {
      const next = (i + 1) % 3;
      if (seamEdgeAssignments.has(indexEdgeKey(face[i], face[next]))) {
        boundarySeamEdges.push([renderFace[i], renderFace[next]]);
      }
    }
  }
  return { valid: true, positions, aRd, indices, boundarySeamEdges };
}

function pointStrictlyInTriangle(point, a, b, c) {
  const ab = planarCross(a, b, point), bc = planarCross(b, c, point), ca = planarCross(c, a, point);
  return ab < -1e-9 && bc < -1e-9 && ca < -1e-9;
}

function triangleOverlapsHole(face, holeRing, holePolygon, vertices) {
  const triangle = face.map(index => vertices[index].point);
  const onHoleBoundary = point => holePolygon.some((start, index) =>
    pointOnSegmentT2(point, start, holePolygon[(index + 1) % holePolygon.length], HOLE_BOUNDARY_TOLERANCE_M) != null);
  // Subdivided ring vertices are computed independently from the original ring;
  // their last-bit rounding must not turn a shared boundary point into an overlap.
  if (triangle.some(point => pointInPolygonStrict(point, holePolygon) && !onHoleBoundary(point))) return true;
  const holeIndices = Array.from({ length: holeRing.count }, (_, i) => holeRing.startIndex + i);
  for (const index of holeIndices) {
    const point = vertices[index].point;
    if (pointStrictlyInTriangle(point, triangle[0], triangle[1], triangle[2])) return true;
    for (let edge = 0; edge < 3; edge++) {
      const a = face[edge], b = face[(edge + 1) % 3];
      const t = pointOnSegmentT2(point, vertices[a].point, vertices[b].point, 1e-7);
      if (t != null && t > 1e-6 && t < 1 - 1e-6 && index !== a && index !== b) return true;
    }
  }
  for (let edge = 0; edge < 3; edge++) {
    const a = face[edge], b = face[(edge + 1) % 3];
    for (let holeEdge = 0; holeEdge < holeIndices.length; holeEdge++) {
      const c = holeIndices[holeEdge], d = holeIndices[(holeEdge + 1) % holeIndices.length];
      if (properSegmentsCross(vertices[a].point, vertices[b].point, vertices[c].point, vertices[d].point)) return true;
    }
  }
  return false;
}

function pointInPolygonOrOn(point, polygon, tolerance = 1e-5) {
  if (pointInPolygonStrict(point, polygon)) return true;
  for (let i = 0; i < polygon.length; i++) {
    if (pointOnSegmentT2(point, polygon[i], polygon[(i + 1) % polygon.length], tolerance) != null) return true;
  }
  return false;
}

function polygonRegionIssue(outer, holes = []) {
  const outerIssue = simplePolygonIssue(outer);
  if (outerIssue) return { reason: 'invalid-outer-ring', issue: outerIssue };
  if (!Array.isArray(holes)) return { reason: 'invalid-hole-list' };
  for (let holeIndex = 0; holeIndex < holes.length; holeIndex++) {
    const hole = holes[holeIndex], issue = simplePolygonIssue(hole);
    if (issue) return { reason: 'invalid-hole-ring', holeIndex, issue };
    if (!hole.every(point => pointInPolygonStrict(point, outer))) {
      return { reason: 'hole-not-strictly-contained', holeIndex };
    }
    for (let i = 0; i < outer.length; i++) for (let j = 0; j < hole.length; j++) {
      if (segmentsTouch(outer[i], outer[(i + 1) % outer.length], hole[j], hole[(j + 1) % hole.length])) {
        return { reason: 'hole-touches-outer-boundary', holeIndex, edgeIndices: [i, j] };
      }
    }
    for (let previousIndex = 0; previousIndex < holeIndex; previousIndex++) {
      const previous = holes[previousIndex];
      if (hole.some(point => pointInPolygonStrict(point, previous)) ||
          previous.some(point => pointInPolygonStrict(point, hole))) {
        return { reason: 'nested-hole-rings', holeIndices: [previousIndex, holeIndex] };
      }
      for (let i = 0; i < previous.length; i++) for (let j = 0; j < hole.length; j++) {
        if (segmentsTouch(previous[i], previous[(i + 1) % previous.length], hole[j], hole[(j + 1) % hole.length])) {
          return { reason: 'hole-rings-touch', holeIndices: [previousIndex, holeIndex], edgeIndices: [i, j] };
        }
      }
    }
  }
  return null;
}

function pointInPolygonRegionOrBoundary(point, outer, holes = []) {
  return pointInPolygonOrOn(point, outer) && !holes.some(hole => pointInPolygonStrict(point, hole));
}

function properSegmentsCross(a, b, c, d) {
  const abC = planarCross(a, b, c), abD = planarCross(a, b, d);
  const cdA = planarCross(c, d, a), cdB = planarCross(c, d, b);
  return ((abC > 1e-9 && abD < -1e-9) || (abC < -1e-9 && abD > 1e-9)) &&
    ((cdA > 1e-9 && cdB < -1e-9) || (cdA < -1e-9 && cdB > 1e-9));
}

function trianglesOverlap(first, second, vertices) {
  const a = first.map(index => vertices[index].point), b = second.map(index => vertices[index].point);
  const common = first.filter(index => second.includes(index));
  if (common.length >= 2) {
    const edgeA = vertices[common[0]].point, edgeB = vertices[common[1]].point;
    const oppositeA = vertices[first.find(index => !common.includes(index))].point;
    const oppositeB = vertices[second.find(index => !common.includes(index))].point;
    return planarCross(edgeA, edgeB, oppositeA) * planarCross(edgeA, edgeB, oppositeB) > 1e-12;
  }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    if (properSegmentsCross(a[i], a[(i + 1) % 3], b[j], b[(j + 1) % 3])) return true;
  }
  return a.some(point => pointStrictlyInTriangle(point, b[0], b[1], b[2])) ||
    b.some(point => pointStrictlyInTriangle(point, a[0], a[1], a[2]));
}

function validateNoTriangleOverlaps(faces, vertices) {
  const bounds = faces.map(face => {
    const points = face.map(index => vertices[index].point);
    return { minX: Math.min(...points.map(point => point[0])), maxX: Math.max(...points.map(point => point[0])),
      minZ: Math.min(...points.map(point => point[1])), maxZ: Math.max(...points.map(point => point[1])) };
  });
  for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
    if (bounds[i].maxX <= bounds[j].minX + 1e-9 || bounds[j].maxX <= bounds[i].minX + 1e-9 ||
        bounds[i].maxZ <= bounds[j].minZ + 1e-9 || bounds[j].maxZ <= bounds[i].minZ + 1e-9) continue;
    if (trianglesOverlap(faces[i], faces[j], vertices)) return false;
  }
  return true;
}

function triangleHeightErrorDetails(face, vertices, heightAt, lift, protectedEdges) {
  const points = face.map(index => vertices[index].point), heights = face.map(index => vertices[index].y);
  const center = { point: [points.reduce((sum, p) => sum + p[0], 0) / 3,
    points.reduce((sum, p) => sum + p[1], 0) / 3], predicted: heights.reduce((sum, value) => sum + value, 0) / 3 };
  const edgePoints = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    if (protectedEdges.has(indexEdgeKey(face[i], face[j]))) continue;
    center[`edge${i}`] = { point: [(points[i][0] + points[j][0]) / 2, (points[i][1] + points[j][1]) / 2],
      predicted: (heights[i] + heights[j]) / 2 };
    edgePoints[i] = center[`edge${i}`].point;
  }
  const errorAt = sample => {
    const expected = heightAt(sample.point[0], sample.point[1]) + lift;
    return Number.isFinite(expected) ? Math.abs(sample.predicted - expected) : Infinity;
  };
  const centerError = errorAt(center), edgeErrors = [0, 1, 2].map(index =>
    center[`edge${index}`] ? errorAt(center[`edge${index}`]) : null);
  return { maxError: Math.max(centerError, ...edgeErrors.filter(Number.isFinite)), centerError, edgeErrors,
    centerPoint: center.point, edgePoints };
}

function triangleHeightError(face, vertices, heightAt, lift, protectedEdges) {
  return triangleHeightErrorDetails(face, vertices, heightAt, lift, protectedEdges).maxError;
}

function boundaryRingEdges(boundaryRings) {
  const edges = new Map();
  for (let ringIndex = 0; ringIndex < boundaryRings.length; ringIndex++) {
    const ring = boundaryRings[ringIndex];
    for (let offset = 0; offset < ring.count; offset++) {
      const a = ring.startIndex + offset;
      const b = ring.startIndex + (offset + 1) % ring.count;
      edges.set(indexEdgeKey(a, b), { ringIndex, offset, a, b });
    }
  }
  return edges;
}

function shiftEdgeSetAfterVertexInsertion(edges, insertIndex) {
  if (!edges) return;
  const shifted = [...edges].map(key => key.split(':').map(Number).map(index =>
    index >= insertIndex ? index + 1 : index));
  edges.clear();
  for (const [a, b] of shifted) edges.add(indexEdgeKey(a, b));
}

function compactUnusedRefinementVertices(vertices, faces, boundaryRings, protectedEdges, zeroAreaFaceEdges,
  seamEdgeAssignments) {
  const originalVertexCount = vertices.length;
  const retained = new Set();
  for (const ring of boundaryRings) for (let offset = 0; offset < ring.count; offset++) {
    retained.add(ring.startIndex + offset);
  }
  for (const face of faces) for (const index of face) retained.add(index);
  for (const set of [protectedEdges, zeroAreaFaceEdges]) for (const key of set || []) {
    for (const index of key.split(':').map(Number)) retained.add(index);
  }
  for (const [key, assignment] of seamEdgeAssignments || []) {
    for (const index of key.split(':').map(Number)) retained.add(index);
    retained.add(assignment.startIndex);
    retained.add(assignment.endIndex);
  }
  if (retained.size === originalVertexCount) return 0;

  const remap = new Map(), compacted = [];
  for (let index = 0; index < vertices.length; index++) if (retained.has(index)) {
    remap.set(index, compacted.length);
    compacted.push(vertices[index]);
  }
  for (const ring of boundaryRings) ring.startIndex = remap.get(ring.startIndex);
  for (const face of faces) for (let offset = 0; offset < face.length; offset++) face[offset] = remap.get(face[offset]);
  const remapEdges = edges => {
    if (!edges) return;
    const mapped = [...edges].map(key => key.split(':').map(Number).map(index => remap.get(index)));
    edges.clear();
    for (const [a, b] of mapped) edges.add(indexEdgeKey(a, b));
  };
  remapEdges(protectedEdges);
  remapEdges(zeroAreaFaceEdges);
  if (seamEdgeAssignments?.size) {
    const assignments = [...seamEdgeAssignments.entries()];
    seamEdgeAssignments.clear();
    for (const [key, assignment] of assignments) {
      const [a, b] = key.split(':').map(Number).map(index => remap.get(index));
      seamEdgeAssignments.set(indexEdgeKey(a, b), { ...assignment,
        startIndex: remap.get(assignment.startIndex), endIndex: remap.get(assignment.endIndex) });
    }
  }
  vertices.length = 0;
  for (const vertex of compacted) vertices.push(vertex);
  return originalVertexCount - compacted.length;
}

function splitUnprotectedBoundaryEdge(vertices, faces, boundaryRings, protectedEdges, seamEdgeAssignments,
  zeroAreaFaceEdges, edgeKey, owner, parameter, heightAt, lift) {
  const ringEdges = boundaryRingEdges(boundaryRings), boundaryEdge = ringEdges.get(edgeKey);
  if (!boundaryEdge || protectedEdges.has(edgeKey)) return { valid: false, reason: 'invalid-boundary-refinement-edge' };
  const [aIndex, bIndex] = edgeKey.split(':').map(Number);
  const point = lerpPoint(vertices[aIndex].point, vertices[bIndex].point, parameter);
  const y = heightAt(point[0], point[1]) + lift;
  if (!Number.isFinite(y)) return { valid: false, reason: 'non-finite-boundary-refinement-height' };
  const rd = vertices[aIndex].rd.map((value, index) => value +
    (vertices[bIndex].rd[index] - value) * parameter);
  const ring = boundaryRings[boundaryEdge.ringIndex];
  const insertIndex = ring.startIndex + boundaryEdge.offset + 1;
  const newVertex = { point, y, rd, section: false };
  const wasZeroAreaBacked = zeroAreaFaceEdges?.has(edgeKey) || false;

  vertices.splice(insertIndex, 0, newVertex);
  const shiftIndex = index => index >= insertIndex ? index + 1 : index;
  for (const face of faces) for (let i = 0; i < face.length; i++) face[i] = shiftIndex(face[i]);
  boundaryRings.forEach((current, index) => {
    if (index === boundaryEdge.ringIndex) current.count++;
    else if (current.startIndex >= insertIndex) current.startIndex++;
  });
  shiftEdgeSetAfterVertexInsertion(protectedEdges, insertIndex);
  shiftEdgeSetAfterVertexInsertion(zeroAreaFaceEdges, insertIndex);
  if (seamEdgeAssignments?.size) {
    const assignments = [...seamEdgeAssignments.entries()];
    seamEdgeAssignments.clear();
    for (const [key, assignment] of assignments) {
      const [a, b] = key.split(':').map(Number).map(shiftIndex);
      seamEdgeAssignments.set(indexEdgeKey(a, b), { ...assignment,
        startIndex: shiftIndex(assignment.startIndex), endIndex: shiftIndex(assignment.endIndex) });
    }
  }

  const edgeA = shiftIndex(owner.a), edgeB = shiftIndex(owner.b), opposite =
    faces[owner.faceIndex].find(index => index !== edgeA && index !== edgeB);
  const rawChildren = [[edgeA, insertIndex, opposite], [insertIndex, edgeB, opposite]];
  const subdivision = scoreRefinementSubdivision(rawChildren, vertices);
  if (!subdivision) return { valid: false, reason: 'degenerate-boundary-edge-split',
    edgeKey, parameter, candidateFaces: rawChildren.map(face => ({ points: face.map(index => vertices[index].point),
      doubleArea: planarCross(...face.map(index => vertices[index].point)) })) };
  faces.splice(owner.faceIndex, 1, ...subdivision.triangles);
  if (wasZeroAreaBacked && zeroAreaFaceEdges) {
    zeroAreaFaceEdges.delete(indexEdgeKey(edgeA, edgeB));
    zeroAreaFaceEdges.add(indexEdgeKey(edgeA, insertIndex));
    zeroAreaFaceEdges.add(indexEdgeKey(insertIndex, edgeB));
  }
  return { valid: true, vertexIndex: insertIndex, ringIndex: boundaryEdge.ringIndex,
    parameter, edgeKey, children: subdivision.triangles };
}

function findLongestInteriorEdge(face, edges, vertices, protectedEdges, minimumLength = 0, zeroAreaFaceEdges = null,
  canBisectEdge = null, boundaryEdges = null) {
  let best = null, length = minimumLength;
  for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
    const a = face[edgeIndex], b = face[(edgeIndex + 1) % 3], key = indexEdgeKey(a, b);
    const owners = edges.get(key);
    const refinableBoundary = owners?.length === 1 &&
      (zeroAreaFaceEdges?.has(key) || boundaryEdges?.has(key));
    if (owners?.length !== 2 && !refinableBoundary || protectedEdges.has(key)) continue;
    if (canBisectEdge && !canBisectEdge(owners)) continue;
    const candidateLength = distance(vertices[a].point, vertices[b].point);
    if (candidateLength > length) { best = { key, owners }; length = candidateLength; }
  }
  return best;
}

function findBestRefinementEdgeFlip(faceIndex, faces, edges, vertices, heightAt, lift, protectedEdges,
  zeroAreaFaceEdges, faceSplitEdges, diagnostics = null) {
  const face = faces[faceIndex];
  if (!face) return null;
  let best = null;
  const record = (edgeKey, details) => diagnostics?.edges.push({ edgeKey, ...details });
  for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
    const a = face[edgeIndex], b = face[(edgeIndex + 1) % 3], key = indexEdgeKey(a, b);
    const owners = edges.get(key);
    if (owners?.length !== 2 || protectedEdges.has(key) || zeroAreaFaceEdges?.has(key)) {
      record(key, { reason: 'edge-not-flippable', ownerCount: owners?.length || 0,
        protectedSeam: protectedEdges.has(key), zeroAreaFaceBacked: zeroAreaFaceEdges?.has(key) || false });
      continue;
    }
    const ownerFaceIndices = owners.map(owner => owner.faceIndex);
    if (!ownerFaceIndices.includes(faceIndex) || ownerFaceIndices.some(index => faceSplitEdges[index]?.length)) {
      record(key, { reason: 'owner-face-has-scheduled-split', ownerFaceIndices });
      continue;
    }
    const opposite = owners.map(owner => faces[owner.faceIndex]?.find(index => index !== owner.a && index !== owner.b));
    if (opposite.some(index => index == null) || opposite[0] === opposite[1]) {
      record(key, { reason: 'invalid-opposite-vertices', ownerFaceIndices, opposite });
      continue;
    }
    const [c, d] = opposite, diagonal = indexEdgeKey(c, d);
    if (edges.has(diagonal) || protectedEdges.has(diagonal) || zeroAreaFaceEdges?.has(diagonal)) {
      record(key, { reason: 'replacement-diagonal-unavailable', ownerFaceIndices, diagonal,
        diagonalExists: edges.has(diagonal), diagonalProtected: protectedEdges.has(diagonal),
        diagonalZeroAreaBacked: zeroAreaFaceEdges?.has(diagonal) || false });
      continue;
    }
    const pointA = vertices[a].point, pointB = vertices[b].point;
    const pointC = vertices[c].point, pointD = vertices[d].point;
    const sideOf = (from, to, point) => orient2d(from[0], from[1], to[0], to[1], point[0], point[1]);
    const oppositeSigns = (left, right) => left !== 0 && right !== 0 && Math.sign(left) !== Math.sign(right);
    if (!oppositeSigns(sideOf(pointA, pointB, pointC), sideOf(pointA, pointB, pointD)) ||
        !oppositeSigns(sideOf(pointC, pointD, pointA), sideOf(pointC, pointD, pointB))) {
      record(key, { reason: 'non-convex-flip-quad', ownerFaceIndices, opposite,
        points: [pointA, pointB, pointC, pointD] });
      continue;
    }

    const previousFaces = ownerFaceIndices.map(index => faces[index]);
    const previousMaxError = Math.max(...ownerFaceIndices.map(index =>
      triangleHeightError(faces[index], vertices, heightAt, lift, protectedEdges)));
    const previousSubdivision = scoreRefinementSubdivision(previousFaces, vertices);
    const subdivision = scoreRefinementSubdivision([[c, d, a], [d, c, b]], vertices);
    if (!previousSubdivision || !subdivision) {
      record(key, { reason: 'degenerate-flip-triangle', ownerFaceIndices, opposite });
      continue;
    }
    const nextMaxError = Math.max(...subdivision.triangles.map(triangle =>
      triangleHeightError(triangle, vertices, heightAt, lift, protectedEdges)));
    const improvement = previousMaxError - nextMaxError;
    const improvesQuality = subdivision.minimumAreaRatio > previousSubdivision.minimumAreaRatio + 1e-9 ||
      Math.abs(subdivision.minimumAreaRatio - previousSubdivision.minimumAreaRatio) <= 1e-9 &&
        subdivision.maxEdge < previousSubdivision.maxEdge - 1e-9;
    if (!(improvement > 1e-9) && !(nextMaxError <= previousMaxError + 1e-9 && improvesQuality)) {
      record(key, { reason: 'no-error-or-quality-improvement', ownerFaceIndices,
        previousMaxError, nextMaxError, previousMinimumAreaRatio: previousSubdivision.minimumAreaRatio,
        nextMinimumAreaRatio: subdivision.minimumAreaRatio, previousMaxEdge: previousSubdivision.maxEdge,
        nextMaxEdge: subdivision.maxEdge });
      continue;
    }
    const candidate = { edgeKey: key, ownerFaceIndices, previousFaces: previousFaces.map(face => face.slice()),
      triangles: subdivision.triangles.map(triangle => triangle.slice()), previousMaxError, nextMaxError,
      improvement, maxEdge: subdivision.maxEdge, minimumAreaRatio: subdivision.minimumAreaRatio,
      qualityImprovement: improvesQuality,
      vertexIndices: [a, b, c, d] };
    diagnostics?.candidates?.push(candidate);
    record(key, { reason: 'accepted', ownerFaceIndices, previousMaxError, nextMaxError, improvement,
      previousMinimumAreaRatio: previousSubdivision.minimumAreaRatio,
      nextMinimumAreaRatio: subdivision.minimumAreaRatio, previousMaxEdge: previousSubdivision.maxEdge,
      nextMaxEdge: subdivision.maxEdge });
    if (!best || candidate.nextMaxError < best.nextMaxError - 1e-9 ||
        Math.abs(candidate.nextMaxError - best.nextMaxError) <= 1e-9 &&
          (candidate.maxEdge < best.maxEdge - 1e-9 ||
            Math.abs(candidate.maxEdge - best.maxEdge) <= 1e-9 &&
              candidate.minimumAreaRatio > best.minimumAreaRatio)) best = candidate;
  }
  return best;
}

function optimizeRefinementSubdivisionByEdgeFlips(triangles, vertices, heightAt, lift, protectedEdges,
  zeroAreaFaceEdges) {
  const optimized = triangles.map(face => face.slice()), seen = new Set();
  let flips = 0;
  const maximumFlips = Math.max(1, optimized.length * 4);
  while (flips < maximumFlips) {
    const state = optimized.map(face => face.slice().sort((a, b) => a - b).join(':')).sort().join('|');
    if (seen.has(state)) break;
    seen.add(state);
    const edges = edgeIncidences(optimized), noPendingSplits = optimized.map(() => []);
    const candidates = [...new Set(optimized.map((_, index) => index).flatMap(faceIndex => {
      const candidate = findBestRefinementEdgeFlip(faceIndex, optimized, edges, vertices, heightAt, lift,
        protectedEdges, zeroAreaFaceEdges, noPendingSplits);
      return candidate ? [candidate] : [];
    }))];
    const bestByEdge = new Map(candidates.map(candidate => [candidate.edgeKey, candidate]));
    const best = [...bestByEdge.values()].sort((a, b) => b.improvement - a.improvement ||
      a.nextMaxError - b.nextMaxError || a.maxEdge - b.maxEdge || a.edgeKey.localeCompare(b.edgeKey))[0];
    if (!best) break;
    optimized[best.ownerFaceIndices[0]] = best.triangles[0];
    optimized[best.ownerFaceIndices[1]] = best.triangles[1];
    flips++;
  }
  return { triangles: optimized, flips };
}

function triangulateCavityByError(ring, vertices, heightAt, lift, protectedEdges, maxVertices = 32) {
  const count = ring.length;
  if (count < 3 || count > maxVertices) return null;
  const polygon = ring.map(index => vertices[index].point);
  if (simplePolygonFailure(polygon)) return null;
  const diagonalCache = new Map();
  const isBoundaryEdge = (a, b) => (a + 1) % count === b || (b + 1) % count === a;
  const diagonalIsValid = (aIndex, bIndex) => {
    if (aIndex === bIndex) return false;
    if (isBoundaryEdge(aIndex, bIndex)) return true;
    const key = indexEdgeKey(aIndex, bIndex);
    if (diagonalCache.has(key)) return diagonalCache.get(key);
    const a = polygon[aIndex], b = polygon[bIndex];
    let valid = true;
    for (let edgeIndex = 0; edgeIndex < count; edgeIndex++) {
      const nextIndex = (edgeIndex + 1) % count;
      if (edgeIndex === aIndex || nextIndex === aIndex || edgeIndex === bIndex || nextIndex === bIndex) continue;
      if (segmentsIntersectOrTouch(a, b, polygon[edgeIndex], polygon[nextIndex])) { valid = false; break; }
    }
    if (valid) valid = pointInPolygonStrict([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], polygon);
    diagonalCache.set(key, valid);
    return valid;
  };
  const triangleCache = new Map();
  const triangleMetrics = (i, k, j) => {
    const key = `${i}:${k}:${j}`;
    if (triangleCache.has(key)) return triangleCache.get(key);
    const triangle = upwardTriangle([ring[i], ring[k], ring[j]], vertices);
    if (!triangle) { triangleCache.set(key, null); return null; }
    const points = triangle.map(index => vertices[index].point);
    const centroid = [points.reduce((sum, point) => sum + point[0], 0) / 3,
      points.reduce((sum, point) => sum + point[1], 0) / 3];
    if (!pointInPolygonStrict(centroid, polygon)) { triangleCache.set(key, null); return null; }
    const score = scoreRefinementSubdivision([triangle], vertices);
    if (!score || score.maxEdge > MAX_JUNCTION_EDGE_M + 1e-6) {
      triangleCache.set(key, null);
      return null;
    }
    const error = triangleHeightError(triangle, vertices, heightAt, lift, protectedEdges);
    const metrics = Number.isFinite(error) ? { triangle, error,
      excessError: Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M),
      maxEdge: score.maxEdge, minimumAreaRatio: score.minimumAreaRatio } : null;
    triangleCache.set(key, metrics);
    return metrics;
  };
  const compare = (a, b) => a.maxHeightError - b.maxHeightError ||
    a.totalExcessError - b.totalExcessError || a.maxEdge - b.maxEdge ||
    b.minimumAreaRatio - a.minimumAreaRatio;
  const prune = candidates => {
    candidates.sort(compare);
    const frontier = [];
    for (const candidate of candidates) {
      const existingIndex = frontier.findIndex(existing => existing.maxHeightError <= candidate.maxHeightError + 1e-12 &&
        existing.totalExcessError <= candidate.totalExcessError + 1e-12);
      if (existingIndex !== -1) {
        const existing = frontier[existingIndex];
        if (existing.maxHeightError < candidate.maxHeightError - 1e-12 ||
            existing.totalExcessError < candidate.totalExcessError - 1e-12 || compare(existing, candidate) <= 0) continue;
        frontier.splice(existingIndex, 1);
      }
      for (let index = frontier.length - 1; index >= 0; index--) {
        const existing = frontier[index];
        if (candidate.maxHeightError <= existing.maxHeightError + 1e-12 &&
            candidate.totalExcessError <= existing.totalExcessError + 1e-12) frontier.splice(index, 1);
      }
      frontier.push(candidate);
    }
    return frontier.sort(compare).slice(0, 64);
  };
  const memo = new Map();
  const solve = (start, end) => {
    if (end <= start + 1) return [{ triangles: [], maxHeightError: 0, totalExcessError: 0,
      maxEdge: 0, minimumAreaRatio: Infinity }];
    const memoKey = `${start}:${end}`;
    if (memo.has(memoKey)) return memo.get(memoKey);
    const candidates = [];
    for (let split = start + 1; split < end; split++) {
      if (!diagonalIsValid(start, split) || !diagonalIsValid(split, end)) continue;
      const triangle = triangleMetrics(start, split, end);
      if (!triangle) continue;
      const left = solve(start, split), right = solve(split, end);
      for (const leftState of left) for (const rightState of right) {
        candidates.push({ triangles: [...leftState.triangles, ...rightState.triangles, triangle.triangle],
          maxHeightError: Math.max(leftState.maxHeightError, rightState.maxHeightError, triangle.error),
          totalExcessError: leftState.totalExcessError + rightState.totalExcessError + triangle.excessError,
          maxEdge: Math.max(leftState.maxEdge, rightState.maxEdge, triangle.maxEdge),
          minimumAreaRatio: Math.min(leftState.minimumAreaRatio, rightState.minimumAreaRatio,
            triangle.minimumAreaRatio) });
      }
    }
    const result = prune(candidates);
    memo.set(memoKey, result);
    return result;
  };
  return solve(0, count - 1).sort(compare);
}

function insertRefinementVertex(triangles, vertexIndex, vertices, boundaryEdges) {
  const point = vertices[vertexIndex]?.point;
  if (!point || triangles.some(face => face.some(index => distance(point, vertices[index].point) <= 1e-9))) return null;
  const currentEdges = edgeIncidences(triangles);
  for (const [key, owners] of currentEdges) {
    const [a, b] = key.split(':').map(Number);
    const parameter = pointOnSegmentT2(point, vertices[a].point, vertices[b].point, 1e-8);
    if (parameter == null || parameter <= 1e-8 || parameter >= 1 - 1e-8) continue;
    if (boundaryEdges.has(key) || owners.length !== 2) return null;
    const replacement = new Map();
    for (const owner of owners) {
      const opposite = triangles[owner.faceIndex].find(index => index !== a && index !== b);
      replacement.set(owner.faceIndex, [
        upwardTriangle([a, vertexIndex, opposite], vertices),
        upwardTriangle([vertexIndex, b, opposite], vertices),
      ]);
    }
    const result = triangles.flatMap((face, index) => replacement.get(index) ?? [face]);
    return result.every(Boolean) && scoreRefinementSubdivision(result, vertices) ? result : null;
  }
  const containing = triangles.findIndex(face => {
    const [a, b, c] = face.map(index => vertices[index].point);
    const signs = [planarCross(a, b, point), planarCross(b, c, point), planarCross(c, a, point)];
    return signs.every(value => value <= 1e-9);
  });
  if (containing < 0) return null;
  const [a, b, c] = triangles[containing];
  const result = triangles.slice();
  result.splice(containing, 1,
    upwardTriangle([a, b, vertexIndex], vertices),
    upwardTriangle([b, c, vertexIndex], vertices),
    upwardTriangle([c, a, vertexIndex], vertices));
  return result.every(Boolean) && scoreRefinementSubdivision(result, vertices) ? result : null;
}

function searchRefinementSubdivisionByEdgeFlips(seedFaces, ownerFaceIndices, vertices, heightAt, lift,
  protectedEdges, zeroAreaFaceEdges, boundaryEdgeKeys, previousMaxError, previousTotalExcessError,
  maxVisitedStates = 1024) {
  const scoreState = triangles => {
    const geometry = scoreRefinementSubdivision(triangles, vertices);
    if (!geometry || geometry.maxEdge > MAX_JUNCTION_EDGE_M + 1e-6) return null;
    const edges = edgeIncidences(triangles), boundary = new Set(boundaryEdgeKeys);
    if ([...edges].some(([key, owners]) => boundary.has(key) ? owners.length !== 1 : owners.length !== 2) ||
        [...boundary].some(key => edges.get(key)?.length !== 1) ||
        !validateNoTriangleOverlaps(triangles, vertices)) return null;
    const errors = triangles.map(face => triangleHeightError(face, vertices, heightAt, lift, protectedEdges));
    return { maxHeightError: Math.max(...errors), totalExcessError: errors.reduce((sum, error) =>
      sum + Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M), 0),
      minimumAreaRatio: geometry.minimumAreaRatio, maxEdge: geometry.maxEdge };
  };
  const canonicalKey = triangles => triangles.map(face => face.slice().sort((a, b) => a - b).join(':'))
    .sort().join('|');
  const compare = (a, b) => a.score.maxHeightError - b.score.maxHeightError ||
    a.score.totalExcessError - b.score.totalExcessError || a.score.maxEdge - b.score.maxEdge ||
    b.score.minimumAreaRatio - a.score.minimumAreaRatio;
  const initial = seedFaces.map(face => face.slice()), initialScore = scoreState(initial);
  if (!initialScore) return null;
  const queue = [{ triangles: initial, score: initialScore }], visited = new Set([canonicalKey(initial)]);
  let best = null, visitedCount = 0;
  while (queue.length && visitedCount < maxVisitedStates) {
    queue.sort(compare);
    const state = queue.shift();
    visitedCount++;
    if (state.score.maxHeightError <= previousMaxError + 1e-9 &&
        (state.score.maxHeightError < previousMaxError - 1e-9 ||
          state.score.totalExcessError < previousTotalExcessError - 1e-9)) {
      if (!best || compare(state, best) < 0) best = state;
      if (state.score.maxHeightError <= MAX_JUNCTION_DEM_ERROR_M + 1e-9) break;
    }
    const edges = edgeIncidences(state.triangles);
    for (const [key, owners] of edges) {
      if (owners.length !== 2 || boundaryEdgeKeys.has(key) || protectedEdges.has(key) ||
          zeroAreaFaceEdges?.has(key)) continue;
      const [a, b] = key.split(':').map(Number), opposites = owners.map(owner =>
        state.triangles[owner.faceIndex].find(index => index !== a && index !== b));
      const [c, d] = opposites;
      if (c == null || d == null || c === d) continue;
      const diagonal = indexEdgeKey(c, d);
      if (edges.has(diagonal) || protectedEdges.has(diagonal) || zeroAreaFaceEdges?.has(diagonal)) continue;
      const pointA = vertices[a].point, pointB = vertices[b].point;
      const pointC = vertices[c].point, pointD = vertices[d].point;
      const sideOf = (from, to, point) => orient2d(from[0], from[1], to[0], to[1], point[0], point[1]);
      const oppositeSigns = (left, right) => left !== 0 && right !== 0 && Math.sign(left) !== Math.sign(right);
      if (!oppositeSigns(sideOf(pointA, pointB, pointC), sideOf(pointA, pointB, pointD)) ||
          !oppositeSigns(sideOf(pointC, pointD, pointA), sideOf(pointC, pointD, pointB))) continue;
      const replacements = new Map();
      for (const owner of owners) replacements.set(owner.faceIndex, null);
      const replacementTriangles = scoreRefinementSubdivision([[c, d, a], [d, c, b]], vertices)?.triangles;
      if (!replacementTriangles) continue;
      replacements.set(owners[0].faceIndex, replacementTriangles[0]);
      replacements.set(owners[1].faceIndex, replacementTriangles[1]);
      const triangles = state.triangles.map((face, index) => replacements.has(index) ? replacements.get(index) : face);
      const stateKey = canonicalKey(triangles);
      if (visited.has(stateKey)) continue;
      visited.add(stateKey);
      const score = scoreState(triangles);
      if (score) queue.push({ triangles, score });
    }
  }
  if (!best) return null;
  const geometry = scoreRefinementSubdivision(best.triangles, vertices);
  return { ownerFaceIndices, triangles: best.triangles, vertexIndices: [],
    previousMaxError, nextMaxError: best.score.maxHeightError,
    improvement: previousMaxError - best.score.maxHeightError,
    excessImprovement: previousTotalExcessError - best.score.totalExcessError,
    previousMinimumAreaRatio: scoreRefinementSubdivision(seedFaces, vertices).minimumAreaRatio,
    minimumAreaRatio: geometry.minimumAreaRatio, maxEdge: geometry.maxEdge,
    replacesPendingSplits: true, edgeFlipSearchStates: visitedCount };
}

function findDemErrorDrivenSubdivision(faceIndex, faces, edges, vertices, heightAt, lift, protectedEdges,
  zeroAreaFaceEdges, faceSplitEdges, maxDepth = 4, diagnostics = null) {
  if (diagnostics) diagnostics.demCavityAttempts ||= [];
  const queue = [{ faces: [faceIndex], depth: 0 }], seen = new Set(), candidates = [];
  while (queue.length) {
    const current = queue.shift();
    let ownerFaceIndices = current.faces;
    if (ownerFaceIndices.some(index => !faces[index])) continue;
    const closure = new Set(ownerFaceIndices);
    let canReplacePendingSplits = true, expandedBySplit = true;
    while (expandedBySplit && canReplacePendingSplits) {
      expandedBySplit = false;
      for (const index of [...closure]) for (const split of faceSplitEdges[index] || []) {
        const owners = edges.get(split.key) || [];
        if (owners.length !== 2) { canReplacePendingSplits = false; break; }
        for (const owner of owners) if (!closure.has(owner.faceIndex)) {
          closure.add(owner.faceIndex);
          expandedBySplit = true;
        }
      }
    }
    if (!canReplacePendingSplits || closure.size > 64) continue;
    ownerFaceIndices = [...closure].sort((a, b) => a - b);
    const selected = new Set(ownerFaceIndices), boundaryEdges = [];
    for (const index of ownerFaceIndices) for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
      const face = faces[index], a = face[edgeIndex], b = face[(edgeIndex + 1) % 3], key = indexEdgeKey(a, b);
      const localOwners = (edges.get(key) || []).filter(owner => selected.has(owner.faceIndex));
      if (localOwners.length === 1) boundaryEdges.push({ a, b, key });
    }
    const nextByStart = new Map(), incoming = new Set();
    let simpleRing = boundaryEdges.length >= 3;
    for (const edge of boundaryEdges) {
      if (nextByStart.has(edge.a) || incoming.has(edge.b)) { simpleRing = false; break; }
      nextByStart.set(edge.a, edge.b);
      incoming.add(edge.b);
    }
    const ring = [];
    if (simpleRing) {
      const start = boundaryEdges[0].a;
      let currentVertex = start;
      while (ring.length <= boundaryEdges.length) {
        if (ring.includes(currentVertex)) { simpleRing = currentVertex === start && ring.length === boundaryEdges.length; break; }
        ring.push(currentVertex);
        currentVertex = nextByStart.get(currentVertex);
        if (currentVertex == null) { simpleRing = false; break; }
      }
    }
    if (simpleRing && ring.length === boundaryEdges.length) {
      const ringKey = [...ring].sort((a, b) => a - b).join(':');
      if (!seen.has(ringKey)) {
        seen.add(ringKey);
        const boundaryVertices = new Set(ring), interior = [...new Set(ownerFaceIndices.flatMap(index => faces[index]))]
          .filter(index => !boundaryVertices.has(index));
        const constrainedInternalEdge = ownerFaceIndices.some(index => {
          const face = faces[index];
          return face.some((vertexIndex, edgeIndex) => {
            const key = indexEdgeKey(vertexIndex, face[(edgeIndex + 1) % 3]);
            const localCount = (edges.get(key) || []).filter(owner => selected.has(owner.faceIndex)).length;
            return localCount === 2 && (protectedEdges.has(key) || zeroAreaFaceEdges?.has(key));
          });
        });
        const interiorUsedOutside = interior.some(vertexIndex => faces.some((face, index) =>
          !selected.has(index) && face.includes(vertexIndex)));
        const requiredInterior = interior.filter(vertexIndex => faces.some((face, index) =>
          !selected.has(index) && face.includes(vertexIndex)));
        const attempt = { depth: current.depth, faceCount: ownerFaceIndices.length,
          boundaryVertexCount: ring.length, interiorVertexIndices: interior,
          constrainedInternalEdge, interiorUsedOutside, requiredInteriorVertexIndices: requiredInterior };
        diagnostics?.demCavityAttempts.push(attempt);
        const boundaryKeys = new Set(boundaryEdges.map(edge => edge.key));
        const previousFaces = ownerFaceIndices.map(index => faces[index]);
        const previousScore = scoreRefinementSubdivision(previousFaces, vertices);
        const previousMaxError = Math.max(...previousFaces.map(face =>
          triangleHeightError(face, vertices, heightAt, lift, protectedEdges)));
        const previousTotalExcessError = previousFaces.reduce((sum, face) => sum +
          Math.max(0, triangleHeightError(face, vertices, heightAt, lift, protectedEdges) -
            MAX_JUNCTION_DEM_ERROR_M), 0);
        const flipCandidate = !interiorUsedOutside ? searchRefinementSubdivisionByEdgeFlips(previousFaces,
          ownerFaceIndices, vertices, heightAt, lift, protectedEdges, zeroAreaFaceEdges, boundaryKeys,
          previousMaxError, previousTotalExcessError) : null;
        if (flipCandidate) {
          candidates.push({ ...flipCandidate, depth: current.depth,
            edgeKey: boundaryEdges.map(edge => edge.key).sort().join('|') });
          attempt.flipSearchStates = flipCandidate.edgeFlipSearchStates;
          attempt.flipSearchNextMaxError = flipCandidate.nextMaxError;
          attempt.flipSearchExcessImprovement = flipCandidate.excessImprovement;
        }
        if (!constrainedInternalEdge && !interiorUsedOutside &&
          (!flipCandidate || flipCandidate.nextMaxError > MAX_JUNCTION_DEM_ERROR_M)) {
          const triangulations = triangulateCavityByError(ring, vertices, heightAt, lift, protectedEdges) || [];
          attempt.previousMaxError = previousMaxError;
          attempt.previousTotalExcessError = previousTotalExcessError;
          attempt.triangulationCount = triangulations.length;
          const optionalInterior = interior.filter(index => !requiredInterior.includes(index));
          const vertexSets = new Map(), addVertexSet = indices => {
            const normalized = [...new Set(indices)].sort((a, b) => a - b);
            vertexSets.set(normalized.join(','), normalized);
          };
          addVertexSet(interior);
          addVertexSet(requiredInterior);
          if (optionalInterior.length <= 5) {
            for (let mask = 0; mask < 2 ** optionalInterior.length; mask++) {
              addVertexSet([...requiredInterior, ...optionalInterior.filter((_, index) => mask & (1 << index))]);
            }
          } else {
            for (const index of optionalInterior) {
              addVertexSet([...requiredInterior, index]);
              addVertexSet([...requiredInterior, ...optionalInterior.filter(item => item !== index)]);
            }
          }
          const previousArea = previousFaces.reduce((sum, face) => sum +
            Math.abs(planarCross(...face.map(index => vertices[index].point))) / 2, 0);
          let bestCandidate = null;
          for (const seed of triangulations.slice(0, 16)) for (const vertexSet of vertexSets.values()) {
            const orders = [vertexSet, [...vertexSet].reverse(), [...vertexSet].sort((a, b) =>
              vertices[a].y - vertices[b].y || a - b)];
            const seenOrders = new Set();
            for (const order of orders) {
              const orderKey = order.join(',');
              if (seenOrders.has(orderKey)) continue;
              seenOrders.add(orderKey);
              let triangles = seed.triangles;
              let insertionValid = true;
              for (const vertexIndex of order) {
                if (!pointInPolygonStrict(vertices[vertexIndex].point, ring.map(index => vertices[index].point))) {
                  insertionValid = false;
                  break;
                }
                triangles = insertRefinementVertex(triangles, vertexIndex, vertices, boundaryKeys);
                if (!triangles) { insertionValid = false; break; }
              }
              if (!insertionValid || triangles.length !== ring.length - 2 + 2 * vertexSet.length) continue;
              if (triangles.some(face => triangleHeightError(face, vertices, heightAt, lift,
                  protectedEdges) > MAX_JUNCTION_DEM_ERROR_M)) {
                triangles = optimizeRefinementSubdivisionByEdgeFlips(triangles, vertices, heightAt, lift,
                  protectedEdges, zeroAreaFaceEdges).triangles;
              }
              const next = scoreRefinementSubdivision(triangles, vertices);
              if (!next) continue;
              const candidateEdges = edgeIncidences(triangles);
              const preservesBoundary = [...candidateEdges].every(([key, owners]) =>
                boundaryKeys.has(key) ? owners.length === 1 : owners.length === 2) &&
                [...boundaryKeys].every(key => candidateEdges.get(key)?.length === 1);
              const nextArea = triangles.reduce((sum, face) => sum +
                Math.abs(planarCross(...face.map(index => vertices[index].point))) / 2, 0);
              const sameArea = Math.abs(nextArea - previousArea) <= Math.max(1e-10, previousArea * 1e-7);
              if (!preservesBoundary || !sameArea || !validateNoTriangleOverlaps(triangles, vertices)) continue;
              const errors = triangles.map(face => triangleHeightError(face, vertices, heightAt, lift, protectedEdges));
              const nextMaxError = Math.max(...errors), nextTotalExcessError = errors.reduce((sum, error) =>
                sum + Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M), 0);
              if (nextMaxError > previousMaxError + 1e-9 ||
                  !(nextMaxError < previousMaxError - 1e-9 ||
                    nextTotalExcessError < previousTotalExcessError - 1e-9)) continue;
              const candidate = { ownerFaceIndices, triangles, vertexIndices: ring, previousMaxError,
                nextMaxError, improvement: previousMaxError - nextMaxError,
                excessImprovement: previousTotalExcessError - nextTotalExcessError,
                previousMinimumAreaRatio: previousScore.minimumAreaRatio,
                minimumAreaRatio: next.minimumAreaRatio, maxEdge: next.maxEdge,
                depth: current.depth, edgeKey: boundaryEdges.map(edge => edge.key).sort().join('|'),
                replacesPendingSplits: true, retainedInteriorVertexIndices: vertexSet };
              if (!bestCandidate || candidate.improvement > bestCandidate.improvement + 1e-9 ||
                  Math.abs(candidate.improvement - bestCandidate.improvement) <= 1e-9 &&
                    (candidate.excessImprovement > bestCandidate.excessImprovement + 1e-9 ||
                      Math.abs(candidate.excessImprovement - bestCandidate.excessImprovement) <= 1e-9 &&
                        (candidate.minimumAreaRatio > bestCandidate.minimumAreaRatio + 1e-9 ||
                          Math.abs(candidate.minimumAreaRatio - bestCandidate.minimumAreaRatio) <= 1e-9 &&
                            candidate.maxEdge < bestCandidate.maxEdge))) bestCandidate = candidate;
            }
          }
          if (bestCandidate) {
            candidates.push(bestCandidate);
            attempt.accepted = true;
            attempt.nextMaxError = bestCandidate.nextMaxError;
            attempt.excessImprovement = bestCandidate.excessImprovement;
            attempt.retainedInteriorVertexIndices = bestCandidate.retainedInteriorVertexIndices;
          }
        }
      }
    }
    if (current.depth >= maxDepth) continue;
    const expanded = new Set(ownerFaceIndices);
    for (const index of ownerFaceIndices) for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
      const face = faces[index], key = indexEdgeKey(face[edgeIndex], face[(edgeIndex + 1) % 3]);
      const owners = edges.get(key) || [];
      if (owners.length !== 2) continue;
      for (const owner of owners) if (!selected.has(owner.faceIndex)) {
        expanded.add(owner.faceIndex);
      }
    }
    if (expanded.size > ownerFaceIndices.length) queue.push({ faces: [...expanded].sort((a, b) => a - b), depth: current.depth + 1 });
  }
  return candidates.sort((a, b) => b.improvement - a.improvement || b.excessImprovement - a.excessImprovement ||
    b.minimumAreaRatio - a.minimumAreaRatio || a.maxEdge - b.maxEdge || a.ownerFaceIndices.length - b.ownerFaceIndices.length)[0] || null;
}

function findLocalRetriangulation(faceIndex, faces, edges, vertices, heightAt, lift, protectedEdges,
  zeroAreaFaceEdges, faceSplitEdges, triangulateShape, maxDepth = 3, diagnostics = null, maxCandidateDepth = 3) {
  if (typeof triangulateShape !== 'function') return null;
  const candidates = [];
  let cavity = new Set([faceIndex]);
  for (let depth = 0; depth <= maxDepth; depth++) {
    const selectedFaces = [...cavity].sort((a, b) => a - b);
    if (selectedFaces.some(index => !faces[index] || faceSplitEdges[index]?.length)) break;
    const selected = new Set(selectedFaces), boundaryEdges = [];
    for (const index of selectedFaces) {
      const face = faces[index];
      for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
        const a = face[edgeIndex], b = face[(edgeIndex + 1) % 3], key = indexEdgeKey(a, b);
        const localOwnerCount = (edges.get(key) || []).filter(owner => selected.has(owner.faceIndex)).length;
        if (localOwnerCount === 1) boundaryEdges.push({ a, b, key });
      }
    }
    const nextByStart = new Map(), incoming = new Set();
    let simpleRing = boundaryEdges.length >= 3;
    for (const edge of boundaryEdges) {
      if (nextByStart.has(edge.a) || incoming.has(edge.b)) { simpleRing = false; break; }
      nextByStart.set(edge.a, edge.b);
      incoming.add(edge.b);
    }
    const attempt = { depth, faceCount: selectedFaces.length, ownerFaceIndices: selectedFaces,
      boundaryEdgeCount: boundaryEdges.length,
      boundaryEdgeKeys: boundaryEdges.map(edge => edge.key) };
    const ring = [];
    if (simpleRing) {
      const start = boundaryEdges[0].a;
      let current = start;
      while (ring.length <= boundaryEdges.length) {
        if (ring.includes(current)) { simpleRing = current === start && ring.length === boundaryEdges.length; break; }
        ring.push(current);
        current = nextByStart.get(current);
        if (current == null) { simpleRing = false; break; }
      }
    }
    if (simpleRing && ring.length === boundaryEdges.length) {
      const rotation = (faceIndex + depth) % ring.length;
      let candidateRing = [...ring.slice(rotation), ...ring.slice(0, rotation)];
      const reversed = (faceIndex + depth) % 2 === 1;
      if (reversed) candidateRing.reverse();
      const points = candidateRing.map(index => vertices[index].point);
      const polygonIssue = simplePolygonIssue(points);
      attempt.boundaryVertexIndices = candidateRing;
      attempt.triangulationRotation = rotation;
      attempt.triangulationReversed = reversed;
      attempt.polygonIssue = polygonIssue;
      const previous = scoreRefinementSubdivision(selectedFaces.map(index => faces[index]), vertices);
      const previousErrors = selectedFaces.map(index =>
        triangleHeightError(faces[index], vertices, heightAt, lift, protectedEdges));
      const previousMaxError = Math.max(...previousErrors);
      const previousTotalExcessError = previousErrors.reduce((sum, error) =>
        sum + Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M), 0);
      if (!polygonIssue && previous) {
        try {
          const localFaces = triangulateShape(points);
          attempt.triangulatedFaceCount = Array.isArray(localFaces) ? localFaces.length : null;
          const boundaryVertices = new Set(candidateRing);
          const allInteriorVertices = [...new Set(selectedFaces.flatMap(index => faces[index]))]
            .filter(index => !boundaryVertices.has(index));
          const requiredInteriorVertices = new Set();
          const requiredInternalEdges = new Set();
          for (const index of selectedFaces) for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
            const face = faces[index], key = indexEdgeKey(face[edgeIndex], face[(edgeIndex + 1) % 3]);
            const localOwnerCount = (edges.get(key) || []).filter(owner => selected.has(owner.faceIndex)).length;
            if (localOwnerCount === 2 && (protectedEdges.has(key) || zeroAreaFaceEdges?.has(key))) {
              requiredInternalEdges.add(key);
              for (const vertexIndex of key.split(':').map(Number)) requiredInteriorVertices.add(vertexIndex);
            }
          }
          for (const vertexIndex of allInteriorVertices) {
            if (faces.some((face, index) => !selected.has(index) && face.includes(vertexIndex))) {
              requiredInteriorVertices.add(vertexIndex);
            }
          }
          const optionalInteriorVertices = allInteriorVertices.filter(index => !requiredInteriorVertices.has(index));
          const variantSets = new Map(), addVariant = indices => {
            const normalized = [...new Set(indices)].sort((a, b) => a - b);
            variantSets.set(normalized.join(','), normalized);
          };
          addVariant(allInteriorVertices);
          addVariant([...requiredInteriorVertices]);
          if (optionalInteriorVertices.length <= 5) {
            for (let mask = 0; mask < 2 ** optionalInteriorVertices.length; mask++) {
              addVariant([...requiredInteriorVertices, ...optionalInteriorVertices.filter((_, index) => mask & (1 << index))]);
            }
          } else {
            for (const index of optionalInteriorVertices) {
              addVariant([...requiredInteriorVertices, index]);
              addVariant([...requiredInteriorVertices, ...optionalInteriorVertices.filter(item => item !== index)]);
            }
          }
          attempt.variants = [];
          for (const interiorVertices of variantSets.values()) {
            const variant = { interiorVertexIndices: interiorVertices,
              discardedInteriorVertexIndices: allInteriorVertices.filter(index => !interiorVertices.includes(index)) };
            attempt.variants.push(variant);
            let triangles = Array.isArray(localFaces) ? localFaces.map(localFace => Array.isArray(localFace) && localFace.length === 3 &&
                localFace.every(index => Number.isInteger(index) && index >= 0 && index < candidateRing.length) ?
                upwardTriangle(localFace.map(index => candidateRing[index]), vertices) : null) : null;
            let insertionValid = Array.isArray(triangles) && triangles.every(Boolean);
            if (!insertionValid) variant.insertionFailure = { reason: 'invalid-boundary-triangulation' };
            for (const vertexIndex of interiorVertices) {
              if (!insertionValid) break;
              const point = vertices[vertexIndex].point;
              if (!pointInPolygonStrict(point, points)) {
                variant.insertionFailure = { reason: 'interior-vertex-outside-cavity', vertexIndex, point };
                insertionValid = false;
                break;
              }
              const currentEdges = edgeIncidences(triangles);
              let onEdge = null;
              for (const [key, owners] of currentEdges) {
                const [a, b] = key.split(':').map(Number), parameter = pointOnSegmentT2(point,
                  vertices[a].point, vertices[b].point, 1e-8);
                if (parameter == null || parameter <= 1e-8 || parameter >= 1 - 1e-8) continue;
                onEdge = { key, owners, a, b };
                break;
              }
              if (onEdge) {
                if (boundaryEdges.some(edge => edge.key === onEdge.key)) {
                  variant.insertionFailure = { reason: 'interior-vertex-on-cavity-boundary-edge', vertexIndex,
                    edgeKey: onEdge.key, point };
                  insertionValid = false;
                  break;
                }
                const replacement = new Map();
                for (const owner of onEdge.owners) {
                  const opposite = triangles[owner.faceIndex].find(index => index !== onEdge.a && index !== onEdge.b);
                  replacement.set(owner.faceIndex, [
                    upwardTriangle([onEdge.a, vertexIndex, opposite], vertices),
                    upwardTriangle([vertexIndex, onEdge.b, opposite], vertices),
                  ]);
                }
                triangles = triangles.flatMap((triangle, index) => replacement.get(index) ?? [triangle]);
              } else {
                const containing = triangles.findIndex(triangle => {
                  const [a, b, c] = triangle.map(index => vertices[index].point);
                  const signs = [planarCross(a, b, point), planarCross(b, c, point), planarCross(c, a, point)];
                  return signs.every(value => value <= 1e-9);
                });
                if (containing < 0) {
                  variant.insertionFailure = { reason: 'interior-vertex-not-in-triangulation', vertexIndex, point };
                  insertionValid = false;
                  break;
                }
                const [a, b, c] = triangles[containing];
                triangles.splice(containing, 1,
                  upwardTriangle([a, b, vertexIndex], vertices),
                  upwardTriangle([b, c, vertexIndex], vertices),
                  upwardTriangle([c, a, vertexIndex], vertices));
              }
              if (!triangles.every(Boolean) || !scoreRefinementSubdivision(triangles, vertices)) {
                variant.insertionFailure = { reason: 'interior-vertex-created-invalid-face', vertexIndex, point };
                insertionValid = false;
              }
            }
            variant.insertionValid = insertionValid;
            variant.retriangulatedFaceCount = triangles?.length ?? null;
            const expectedFaceCount = candidateRing.length - 2 + 2 * interiorVertices.length;
            variant.expectedFaceCount = expectedFaceCount;
            if (!insertionValid || triangles.length !== expectedFaceCount) {
              variant.reason = insertionValid ? 'retriangulated-face-count-changed' : 'interior-vertex-insertion-failed';
              continue;
            }
            if (triangles.some(triangle => triangleHeightError(triangle, vertices, heightAt, lift,
                protectedEdges) > MAX_JUNCTION_DEM_ERROR_M)) {
              const optimized = optimizeRefinementSubdivisionByEdgeFlips(triangles, vertices, heightAt, lift,
                protectedEdges, zeroAreaFaceEdges);
              triangles = optimized.triangles;
              variant.localEdgeFlips = optimized.flips;
            }
            const candidateEdges = edgeIncidences(triangles), boundaryKeys = new Set(boundaryEdges.map(edge => edge.key));
            const preservesBoundary = [...candidateEdges].every(([key, owners]) =>
              boundaryKeys.has(key) ? owners.length === 1 : owners.length === 2) &&
              [...boundaryKeys].every(key => candidateEdges.get(key)?.length === 1);
            const preservesConstraints = [...requiredInternalEdges].every(key => candidateEdges.get(key)?.length === 2);
            const next = scoreRefinementSubdivision(triangles, vertices);
            const nextArea = triangles.reduce((sum, triangle) =>
              sum + Math.abs(planarCross(...triangle.map(index => vertices[index].point))) / 2, 0);
            const previousArea = selectedFaces.reduce((sum, index) =>
              sum + Math.abs(planarCross(...faces[index].map(vertexIndex => vertices[vertexIndex].point))) / 2, 0);
            const nextErrors = triangles.map(triangle =>
              triangleHeightError(triangle, vertices, heightAt, lift, protectedEdges));
            const nextMaxError = Math.max(...nextErrors);
            const nextTotalExcessError = nextErrors.reduce((sum, error) =>
              sum + Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M), 0);
            const improvesError = nextMaxError < previousMaxError - 1e-9 ||
              nextMaxError <= previousMaxError + 1e-9 &&
                nextTotalExcessError < previousTotalExcessError - 1e-9;
            const improvesQuality = next && (next.minimumAreaRatio > previous.minimumAreaRatio + 1e-9 ||
              Math.abs(next.minimumAreaRatio - previous.minimumAreaRatio) <= 1e-9 &&
              next.maxEdge < previous.maxEdge - 1e-9);
            const sameArea = Math.abs(nextArea - previousArea) <= Math.max(1e-10, previousArea * 1e-7);
            const discardedInteriorCount = variant.discardedInteriorVertexIndices.length;
            const improvesWithoutOscillation = improvesError || improvesQuality && discardedInteriorCount === 0;
            Object.assign(variant, { preservesBoundary, preservesConstraints, sameArea,
              previousMaxError, nextMaxError, previousTotalExcessError, nextTotalExcessError,
              improvesError, previousMinimumAreaRatio: previous.minimumAreaRatio,
              nextMinimumAreaRatio: next?.minimumAreaRatio ?? null, improvesQuality,
              discardedInteriorCount });
            if (next && preservesBoundary && preservesConstraints && sameArea &&
                validateNoTriangleOverlaps(triangles, vertices) && nextMaxError <= previousMaxError + 1e-9 &&
                improvesWithoutOscillation) {
              variant.accepted = true;
              candidates.push({ ownerFaceIndices: selectedFaces, triangles, vertexIndices: candidateRing,
                previousMaxError, nextMaxError, improvement: previousMaxError - nextMaxError,
                excessImprovement: previousTotalExcessError - nextTotalExcessError,
                previousMinimumAreaRatio: previous.minimumAreaRatio,
                minimumAreaRatio: next.minimumAreaRatio, maxEdge: next.maxEdge, depth,
                edgeKey: boundaryEdges.map(edge => edge.key).sort().join('|'),
                discardedInteriorCount, diagnosticAttempt: diagnostics ? variant : null });
            } else variant.reason = 'candidate-did-not-pass-validity-or-improvement-checks';
          }
          attempt.accepted = attempt.variants.some(variant => variant.accepted);
          if (!attempt.accepted) attempt.reason = attempt.variants.at(-1)?.reason ||
            'candidate-did-not-pass-validity-or-improvement-checks';
        } catch (error) {
          attempt.reason = 'triangulator-threw';
          attempt.error = String(error?.message || error);
        }
      } else attempt.reason = polygonIssue ? 'invalid-cavity-polygon' : 'invalid-face-subdivision-score';
    } else attempt.reason = 'cavity-boundary-is-not-one-simple-ring';
    diagnostics?.cavities.push(attempt);

    if (depth >= maxDepth) break;
    if (depth >= maxCandidateDepth) continue;
    const expanded = new Set(cavity);
    for (const index of selectedFaces) {
      const face = faces[index];
      for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
        const key = indexEdgeKey(face[edgeIndex], face[(edgeIndex + 1) % 3]);
        const owners = edges.get(key) || [];
        if (owners.length !== 2) continue;
        for (const owner of owners) if (!selected.has(owner.faceIndex) &&
            !faceSplitEdges[owner.faceIndex]?.length) expanded.add(owner.faceIndex);
      }
    }
    if (expanded.size === cavity.size) break;
    cavity = expanded;
  }
  return candidates.sort((a, b) => b.improvement - a.improvement ||
    b.excessImprovement - a.excessImprovement || b.minimumAreaRatio - a.minimumAreaRatio ||
    a.maxEdge - b.maxEdge || a.ownerFaceIndices.length - b.ownerFaceIndices.length)[0] || null;
}

function refineTriangulation(vertices, faces, heightAt, lift, protectedEdges, limits = {},
  zeroAreaFaceEdges = null, boundaryRings = [], seamEdgeAssignments = new Map(), triangulateShape = null) {
  const requestedIterationLimit = Number.isInteger(limits.maxIterations) && limits.maxIterations > 0 ?
    limits.maxIterations : MAX_JUNCTION_REFINEMENT_ITERATIONS;
  const iterationLimit = Math.min(MAX_JUNCTION_REFINEMENT_ITERATIONS, requestedIterationLimit);
  const vertexLimit = Number.isInteger(limits.maxVertices) && limits.maxVertices > 0 ?
    Math.min(MAX_JUNCTION_VERTICES, limits.maxVertices) : MAX_JUNCTION_VERTICES;
  let peakHeightError = 0, iteration = 0, boundaryEdgeSplits = 0;
  const withLimits = result => ({ ...result, requestedIterationLimit,
    effectiveIterationLimit: iterationLimit, vertexLimit, boundaryEdgeSplits,
    ...(!result.history && (limits.traceRefinement || !result.valid) ?
      { history: limits.traceRefinement ? history : history.slice(-6) } : {}) });
  const history = [];
  const seenStates = new Map();
  const refinementStateKey = () => {
    const usedVertices = new Set(faces.flat());
    for (const ring of boundaryRings) {
      for (let offset = 0; offset < ring.count; offset++) usedVertices.add(ring.startIndex + offset);
    }
    const encodeVertex = index => {
      const vertex = vertices[index];
      return `${index}:${[...vertex.point, vertex.y, ...vertex.rd].map(value => value.toPrecision(17)).join(',')}:` +
        `${vertex.section ? 1 : 0}`;
    };
    const faceKeys = faces.map(face => {
      const rotations = [0, 1, 2].map(offset => [face[offset], face[(offset + 1) % 3],
        face[(offset + 2) % 3]].join(':'));
      return rotations.sort()[0];
    }).sort();
    const edgeSetKey = edgeSet => [...(edgeSet || [])].sort();
    const seamAssignments = [...seamEdgeAssignments].map(([key, assignment]) =>
      `${key}:${[...assignment.startRd, ...assignment.endRd].map(value => value.toPrecision(17)).join(',')}`).sort();
    return JSON.stringify({ faceKeys, vertices: [...usedVertices].sort((a, b) => a - b).map(encodeVertex),
      boundaryRings: boundaryRings.map(ring => Array.from({ length: ring.count }, (_, offset) =>
        ring.startIndex + offset)), protectedEdges: edgeSetKey(protectedEdges),
      zeroAreaFaceEdges: edgeSetKey(zeroAreaFaceEdges), seamAssignments });
  };
  for (; iteration < iterationLimit; iteration++) {
    const stateKey = refinementStateKey(), firstIteration = seenStates.get(stateKey);
    if (firstIteration !== undefined) {
      const currentMaxHeightError = Math.max(...faces.map(face =>
        triangleHeightError(face, vertices, heightAt, lift, protectedEdges)));
      return withLimits({ valid: false, reason: 'refinement-cycle-detected',
        stopReason: 'repeated-refinement-state', iteration, iterationsRun: iteration,
        cycleStartIteration: firstIteration, cycleLength: iteration - firstIteration,
        maxHeightError: currentMaxHeightError, peakHeightError, vertices: vertices.length,
        triangles: faces.length });
    }
    seenStates.set(stateKey, iteration);
    const edges = edgeIncidences(faces), splitEdges = new Map(), splitParameters = new Map();
    const boundaryEdges = boundaryRingEdges(boundaryRings);
    const boundaryEdgeIssues = limits.traceRefinement ? [...boundaryEdges].flatMap(([key, edge]) => {
      const count = edges.get(key)?.length || 0;
      if (count === 1 || count === 0 && zeroAreaFaceEdges?.has(key) && !protectedEdges.has(key)) return [];
      return [{ key, count, points: [vertices[edge.a].point.slice(), vertices[edge.b].point.slice()],
        length: distance(vertices[edge.a].point, vertices[edge.b].point),
        zeroAreaFaceBacked: zeroAreaFaceEdges?.has(key) || false, protectedSeam: protectedEdges.has(key) }];
    }) : null;
    const splitPriorities = new Map(), splitChoices = new Map(), adaptiveSplitChoices = new Map();
    const refineFaces = new Set(), demErrorFaces = new Set(), deferredDemFaces = new Set();
    const edgeSplitChoice = (key, owners, adaptive = false) => {
      const cache = adaptive ? adaptiveSplitChoices : splitChoices;
      if (!cache.has(key)) cache.set(key,
        chooseEdgeSplit(key, owners, faces, vertices, heightAt, lift, protectedEdges, adaptive));
      return cache.get(key);
    };
    const canBisectEdge = (owners, allowPlateau = false) => {
      if (!owners?.length) return false;
      const choice = edgeSplitChoice(indexEdgeKey(owners[0].a, owners[0].b), owners, true);
      const previousErrors = owners.map(owner =>
        triangleHeightError(faces[owner.faceIndex], vertices, heightAt, lift, protectedEdges));
      const previousMaxError = Math.max(...previousErrors);
      const previousTotalExcessError = previousErrors.reduce((sum, error) =>
        sum + Math.max(0, error - MAX_JUNCTION_DEM_ERROR_M), 0);
      return !!choice && choice.maxHeightError <= previousMaxError + 1e-9 &&
        (choice.maxHeightError < previousMaxError - 1e-9 ||
          allowPlateau && choice.totalExcessHeightError <= previousTotalExcessError + 1e-9);
    };
    const scheduleSplit = (key, owners, priority, choiceOverride = null) => {
      const choice = choiceOverride || edgeSplitChoice(key, owners);
      if (!choice) return false;
      splitEdges.set(key, owners);
      splitParameters.set(key, choice.parameter);
      splitPriorities.set(key, Math.max(splitPriorities.get(key) ?? -Infinity, priority));
      return true;
    };
    const subdivisions = limits.traceRefinement ? [] : null;
    const demCandidateDetails = limits.traceRefinement ? [] : null;
    const plateauSplitCandidates = [], plateauSplitFaceIndices = new Set();
    let selectedPlateauSplit = null;
    let longestInteriorEdge = 0, longestInteriorEndpoints = null;
    let currentMaxHeightError = 0, errorFaceCount = 0, worstErrorFace = null, worstErrorDetails = null;
    for (const [key, owners] of edges) {
      if (protectedEdges.has(key)) continue;
      const refinableEdge = owners.length === 2 || owners.length === 1 &&
        (zeroAreaFaceEdges?.has(key) || boundaryEdges.has(key));
      if (!refinableEdge) continue;
      const a = vertices[owners[0].a].point, b = vertices[owners[0].b].point;
      const length = distance(a, b);
      if (length > longestInteriorEdge) {
        longestInteriorEdge = length;
        longestInteriorEndpoints = [a.slice(), b.slice()];
      }
      if (length > MAX_JUNCTION_EDGE_M + 1e-6) scheduleSplit(key, owners, 1e6 + length);
    }
    for (let i = 0; i < faces.length; i++) {
      const details = triangleHeightErrorDetails(faces[i], vertices, heightAt, lift, protectedEdges);
      const error = details.maxError;
      if (error > currentMaxHeightError) {
        currentMaxHeightError = error;
        worstErrorFace = faces[i].map(index => vertices[index].point.slice());
        worstErrorDetails = details;
      }
      peakHeightError = Math.max(peakHeightError, error);
      if (error > MAX_JUNCTION_DEM_ERROR_M) {
        demErrorFaces.add(i);
        errorFaceCount++;
        const candidates = [], edgeChecks = [];
        for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
          const a = faces[i][edgeIndex], b = faces[i][(edgeIndex + 1) % 3], key = indexEdgeKey(a, b);
          const owners = edges.get(key), length = distance(vertices[a].point, vertices[b].point);
          const refinable = !protectedEdges.has(key) &&
            (owners?.length === 2 || owners?.length === 1 &&
              (zeroAreaFaceEdges?.has(key) || boundaryEdges.has(key)));
          const check = { key, length, ownerCount: owners?.length || 0,
            protected: protectedEdges.has(key), refinable, edgeError: details.edgeErrors[edgeIndex] ?? 0 };
          if (!refinable) check.reason = 'edge-not-refinable';
          else if (length < MIN_REFINEMENT_EDGE_M) check.reason = 'edge-below-minimum-length';
          else {
            const choice = edgeSplitChoice(key, owners, true);
            const previousOwnerErrors = owners.map(owner =>
              triangleHeightError(faces[owner.faceIndex], vertices, heightAt, lift, protectedEdges));
            const previousOwnerMaxError = Math.max(...previousOwnerErrors);
            const previousTotalExcessError = previousOwnerErrors.reduce((sum, ownerError) =>
              sum + Math.max(0, ownerError - MAX_JUNCTION_DEM_ERROR_M), 0);
            const improvesMaximum = choice && choice.maxHeightError < previousOwnerMaxError - 1e-9;
            const improvesTotalExcess = choice && choice.maxHeightError <= previousOwnerMaxError + 1e-9 &&
              choice.totalExcessHeightError < previousTotalExcessError - 1e-9;
            const preservesErrorEnvelope = choice && choice.maxHeightError <= previousOwnerMaxError + 1e-9 &&
              choice.totalExcessHeightError <= previousTotalExcessError + 1e-9;
            if (choice && (improvesMaximum || improvesTotalExcess)) {
              candidates.push({ key, owners, choice, length, edgeError: details.edgeErrors[edgeIndex] ?? 0 });
              check.choice = { parameter: choice.parameter, maxHeightError: choice.maxHeightError,
                totalExcessHeightError: choice.totalExcessHeightError,
                ownerMaxHeightErrors: choice.ownerMaxHeightErrors,
                minimumChildDoubleArea: choice.minimumChildDoubleArea, previousOwnerMaxError,
                previousTotalExcessError, preservesErrorEnvelope: !!preservesErrorEnvelope };
            } else if (choice && limits.allowPlateauDemSplits === true && preservesErrorEnvelope) {
              const candidate = { key, owners, choice, length, edgeError: details.edgeErrors[edgeIndex] ?? 0,
                faceIndex: i };
              plateauSplitCandidates.push(candidate);
              plateauSplitFaceIndices.add(i);
              check.reason = 'bisection-preserves-error-envelope';
              check.choice = { parameter: choice.parameter, maxHeightError: choice.maxHeightError,
                totalExcessHeightError: choice.totalExcessHeightError,
                ownerMaxHeightErrors: choice.ownerMaxHeightErrors,
                minimumChildDoubleArea: choice.minimumChildDoubleArea, previousOwnerMaxError,
                previousTotalExcessError, preservesErrorEnvelope: true };
            } else if (choice) {
              check.reason = choice.maxHeightError > previousOwnerMaxError + 1e-9 ?
                'bisection-worsens-owner-error' : 'bisection-does-not-reduce-maximum-or-total-error';
              check.choice = { parameter: choice.parameter, maxHeightError: choice.maxHeightError,
                totalExcessHeightError: choice.totalExcessHeightError,
                ownerMaxHeightErrors: choice.ownerMaxHeightErrors,
                minimumChildDoubleArea: choice.minimumChildDoubleArea, previousOwnerMaxError,
                previousTotalExcessError };
            } else check.reason = 'no-valid-bisection-parameter';
          }
          if (demCandidateDetails) edgeChecks.push(check);
        }
        candidates.sort((a, b) => Number(b.edgeError > MAX_JUNCTION_DEM_ERROR_M) -
          Number(a.edgeError > MAX_JUNCTION_DEM_ERROR_M) ||
          (a.edgeError > MAX_JUNCTION_DEM_ERROR_M ? b.edgeError - a.edgeError : 0) ||
          a.choice.maxHeightError - b.choice.maxHeightError ||
          a.choice.totalExcessHeightError - b.choice.totalExcessHeightError ||
          b.choice.minimumChildDoubleArea - a.choice.minimumChildDoubleArea ||
          b.length - a.length || a.key.localeCompare(b.key));
        if (demCandidateDetails) demCandidateDetails.push({ faceIndex: i,
          points: faces[i].map(index => vertices[index].point.slice()), error, centerError: details.centerError,
          edgeErrors: details.edgeErrors, edgeChecks, candidates: candidates.map(candidate => ({ key: candidate.key,
            length: candidate.length, parameter: candidate.choice.parameter,
            predictedMaxHeightError: candidate.choice.maxHeightError,
            predictedTotalExcessHeightError: candidate.choice.totalExcessHeightError,
            ownerMaxHeightErrors: candidate.choice.ownerMaxHeightErrors,
            minimumChildDoubleArea: candidate.choice.minimumChildDoubleArea,
            minimumAreaRatio: candidate.choice.minimumAreaRatio })) });
        const selected = candidates[0];
        let scheduled = selected ? scheduleSplit(selected.key, selected.owners,
          1e3 - selected.choice.maxHeightError * 1e3 + selected.edgeError * 10 + selected.length * 1e-3,
          selected.choice) : false;
        // A centroid fan preserves a failing edge. Bisect it on both owners
        // instead, even if the newly exposed facet temporarily worsens their
        // sampled maximum. The final validation and all budgets remain strict.
        if (!scheduled) {
          const repairs = [];
          for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
            if (!(details.edgeErrors[edgeIndex] > MAX_JUNCTION_DEM_ERROR_M)) continue;
            const a = faces[i][edgeIndex], b = faces[i][(edgeIndex + 1) % 3];
            const key = indexEdgeKey(a, b), owners = edges.get(key);
            if (protectedEdges.has(key) || distance(vertices[a].point, vertices[b].point) < MIN_REFINEMENT_EDGE_M ||
                !(owners?.length === 2 || owners?.length === 1 &&
                  (zeroAreaFaceEdges?.has(key) || boundaryEdges.has(key)))) continue;
            const choice = scoreEdgeBisection(key, owners, 0.5, faces, vertices, heightAt, lift, protectedEdges);
            if (choice) repairs.push({ key, owners, choice, error: details.edgeErrors[edgeIndex] });
          }
          repairs.sort((a, b) => b.error - a.error || a.key.localeCompare(b.key));
          const repair = repairs[0];
          if (repair) scheduled = scheduleSplit(repair.key, repair.owners, 1e5 + repair.error, repair.choice);
        }
        if (!scheduled && details.centerError > MAX_JUNCTION_DEM_ERROR_M) {
          const edge = findLongestInteriorEdge(faces[i], edges, vertices, protectedEdges, MIN_REFINEMENT_EDGE_M,
            zeroAreaFaceEdges, owners => canBisectEdge(owners, limits.allowPlateauDemSplits === true), boundaryEdges);
          if (edge) {
            const choice = edgeSplitChoice(edge.key, edge.owners, true);
            if (choice) scheduled = scheduleSplit(edge.key, edge.owners,
              1e3 + distance(vertices[edge.owners[0].a].point, vertices[edge.owners[0].b].point), choice);
          }
        }
        if (!scheduled) refineFaces.add(i);
      }
    }
    if (limits.allowPlateauDemSplits === true && !splitEdges.size && plateauSplitCandidates.length) {
      plateauSplitCandidates.sort((a, b) => a.choice.maxHeightError - b.choice.maxHeightError ||
        a.choice.totalExcessHeightError - b.choice.totalExcessHeightError ||
        b.choice.minimumChildDoubleArea - a.choice.minimumChildDoubleArea ||
        b.length - a.length || a.key.localeCompare(b.key));
      const candidate = plateauSplitCandidates[0];
      if (scheduleSplit(candidate.key, candidate.owners,
        1e3 - candidate.choice.maxHeightError * 1e3 + candidate.edgeError * 10 + candidate.length * 1e-3,
        candidate.choice)) selectedPlateauSplit = candidate;
    }
    const requestedSplits = [...splitEdges.entries()].map(([key, owners]) => ({ key, owners,
      parameter: splitParameters.get(key), priority: splitPriorities.get(key) ?? 0 }))
      .sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));
    splitEdges.clear();
    splitParameters.clear();
    splitPriorities.clear();
    const faceSplitEdges = faces.map(() => []);
    for (const candidate of requestedSplits) {
      const candidateParameters = new Map(splitParameters);
      candidateParameters.set(candidate.key, candidate.parameter);
      const descriptors = candidate.owners.map(owner => ({ key: candidate.key, a: owner.a, b: owner.b }));
      const compatibleOwners = descriptors.map(({ key, a, b }, ownerIndex) => {
        const faceIndex = candidate.owners[ownerIndex].faceIndex;
        const existing = faceSplitEdges[faceIndex];
        return { faceIndex, existing,
          compatible: existing.length < 2 && (existing.length === 0 ||
            hasViableTwoEdgeSubdivision(faces[faceIndex], [...existing, { key, a, b }], vertices,
              candidateParameters, heightAt, lift, protectedEdges)) };
      });
      const compatible = compatibleOwners.every(owner => owner.compatible);
      if (!compatible) continue;
      splitEdges.set(candidate.key, candidate.owners);
      splitParameters.set(candidate.key, candidate.parameter);
      candidate.owners.forEach((owner, index) => faceSplitEdges[owner.faceIndex].push(descriptors[index]));
    }
    const boundaryRequest = requestedSplits.find(candidate => candidate.owners.length === 1 &&
      boundaryEdges.has(candidate.key) && !protectedEdges.has(candidate.key));
    if (boundaryRequest) {
      splitEdges.clear();
      splitParameters.clear();
      splitPriorities.clear();
      splitEdges.set(boundaryRequest.key, boundaryRequest.owners);
      splitParameters.set(boundaryRequest.key, boundaryRequest.parameter);
      splitPriorities.set(boundaryRequest.key, boundaryRequest.priority);
      faceSplitEdges.forEach(ownerEdges => { ownerEdges.length = 0; });
      const owner = boundaryRequest.owners[0];
      faceSplitEdges[owner.faceIndex].push({ key: boundaryRequest.key, a: owner.a, b: owner.b });
    }
    if (selectedPlateauSplit && splitEdges.has(selectedPlateauSplit.key)) {
      for (const owner of selectedPlateauSplit.owners) {
        if (demErrorFaces.has(owner.faceIndex)) deferredDemFaces.add(owner.faceIndex);
      }
    }
    for (const faceIndex of demErrorFaces) {
      if (faceSplitEdges[faceIndex].length || deferredDemFaces.has(faceIndex)) refineFaces.delete(faceIndex);
      else refineFaces.add(faceIndex);
    }
    const faceRefinementDetails = limits.traceRefinement ? [] : null;
    const flipOptions = [...refineFaces].map(faceIndex => {
      const diagnostic = faceRefinementDetails ? { faceIndex, edges: [], cavities: [] } : null;
      const candidate = findBestRefinementEdgeFlip(faceIndex, faces, edges, vertices, heightAt, lift,
        protectedEdges, zeroAreaFaceEdges, faceSplitEdges, diagnostic);
      if (diagnostic) {
        const face = faces[faceIndex], points = face.map(index => vertices[index].point.slice());
        diagnostic.points = points;
        diagnostic.doubleArea = Math.abs(planarCross(...points));
        diagnostic.heightError = triangleHeightError(face, vertices, heightAt, lift, protectedEdges);
        faceRefinementDetails.push(diagnostic);
      }
      return candidate;
    }).filter(Boolean);
    const claimedFaces = new Set(), claimedVertices = new Set(), edgeFlips = [];
    const retessellationCandidates = [];
    if (!boundaryRequest && triangulateShape) for (const faceIndex of refineFaces) {
      const diagnostic = faceRefinementDetails?.find(detail => detail.faceIndex === faceIndex) || null;
      let candidate = null;
      if (demErrorFaces.has(faceIndex)) {
        candidate = findDemErrorDrivenSubdivision(faceIndex, faces, edges, vertices, heightAt,
          lift, protectedEdges, zeroAreaFaceEdges, faceSplitEdges, 4, diagnostic);
      }
      if (!candidate) candidate = findLocalRetriangulation(faceIndex, faces, edges, vertices, heightAt, lift,
        protectedEdges, zeroAreaFaceEdges, faceSplitEdges, triangulateShape, 3, diagnostic);
      if (!candidate) candidate = findLocalRetriangulation(faceIndex, faces, edges, vertices, heightAt, lift,
        protectedEdges, zeroAreaFaceEdges, faceSplitEdges, triangulateShape, 4, diagnostic, 4);
      if (candidate) retessellationCandidates.push(candidate);
    }
    const localRetriangulations = [];
    retessellationCandidates.sort((a, b) => b.improvement - a.improvement ||
      b.excessImprovement - a.excessImprovement ||
      b.minimumAreaRatio - a.minimumAreaRatio || a.maxEdge - b.maxEdge ||
      a.ownerFaceIndices.length - b.ownerFaceIndices.length);
    for (const candidate of retessellationCandidates) {
      const selectedFaces = new Set(candidate.ownerFaceIndices), canceledSplits = new Set();
      let conflictingFace = candidate.ownerFaceIndices.find(index => claimedFaces.has(index));
      if (conflictingFace === undefined) for (const index of candidate.ownerFaceIndices) {
        for (const split of faceSplitEdges[index] || []) {
          const owners = edges.get(split.key) || [];
          if (!candidate.replacesPendingSplits || owners.length !== 2 ||
              owners.some(owner => !selectedFaces.has(owner.faceIndex))) {
            conflictingFace = index;
            break;
          }
          canceledSplits.add(split.key);
        }
        if (conflictingFace !== undefined) break;
      }
      if (conflictingFace !== undefined) {
        if (candidate.diagnosticAttempt) candidate.diagnosticAttempt.applicationBlockedBy = {
          faceIndex: conflictingFace, scheduledSplit: !!faceSplitEdges[conflictingFace]?.length,
          claimedReplacement: claimedFaces.has(conflictingFace) };
        continue;
      }
      for (const key of canceledSplits) {
        splitEdges.delete(key);
        splitParameters.delete(key);
        splitPriorities.delete(key);
        for (const ownerEdges of faceSplitEdges) {
          const edgeIndex = ownerEdges.findIndex(edge => edge.key === key);
          if (edgeIndex !== -1) ownerEdges.splice(edgeIndex, 1);
        }
      }
      localRetriangulations.push(candidate);
      if (candidate.diagnosticAttempt) candidate.diagnosticAttempt.applicationStatus = 'applied';
      candidate.ownerFaceIndices.forEach(index => { claimedFaces.add(index); refineFaces.delete(index); });
    }
    const distinctFlipOptions = [...new Map(flipOptions.map(candidate => [candidate.edgeKey, candidate])).values()]
      .sort((a, b) => b.improvement - a.improvement || a.nextMaxError - b.nextMaxError ||
        a.maxEdge - b.maxEdge || a.edgeKey.localeCompare(b.edgeKey));
    for (const candidate of distinctFlipOptions) {
      if (candidate.ownerFaceIndices.some(index => claimedFaces.has(index) || faceSplitEdges[index]?.length) ||
          candidate.vertexIndices.some(index => claimedVertices.has(index))) continue;
      edgeFlips.push(candidate);
      candidate.ownerFaceIndices.forEach(index => { claimedFaces.add(index); refineFaces.delete(index); });
      candidate.vertexIndices.forEach(index => claimedVertices.add(index));
    }
    if (boundaryRequest) {
      refineFaces.clear();
      edgeFlips.length = 0;
    }
    const splitEdgeDetails = [...splitEdges.entries()].map(([key, owners], index) => ({
      key,
      vertexIndices: key.split(':').map(Number),
      midpointIndex: vertices.length + index,
      ownerFaceIndices: owners.map(owner => owner.faceIndex),
      splitParameter: splitParameters.get(key),
      minimumChildDoubleArea: edgeSplitChoice(key, owners)?.minimumChildDoubleArea ?? null,
      maximumChildHeightError: edgeSplitChoice(key, owners)?.maxHeightError ?? null,
      points: [vertices[owners[0].a].point.slice(), vertices[owners[0].b].point.slice()],
      sectionEndpoints: [!!vertices[owners[0].a].section, !!vertices[owners[0].b].section],
      length: distance(vertices[owners[0].a].point, vertices[owners[0].b].point),
    }));
    history.push({ iteration, vertices: vertices.length, triangles: faces.length, splitEdges: splitEdges.size,
      refineFaces: refineFaces.size, edgeFlips: edgeFlips.map(candidate => ({ edgeKey: candidate.edgeKey,
        ownerFaceIndices: candidate.ownerFaceIndices, vertexIndices: candidate.vertexIndices,
        previousMaxError: candidate.previousMaxError, nextMaxError: candidate.nextMaxError,
        improvement: candidate.improvement })),
      localRetriangulations: localRetriangulations.map(candidate => ({ ownerFaceIndices: candidate.ownerFaceIndices,
        boundaryVertexIndices: candidate.vertexIndices, previousMaxError: candidate.previousMaxError,
        nextMaxError: candidate.nextMaxError, previousMinimumAreaRatio: candidate.previousMinimumAreaRatio,
        minimumAreaRatio: candidate.minimumAreaRatio, maxEdge: candidate.maxEdge, depth: candidate.depth })),
      longestInteriorEdge, longestInteriorEndpoints, splitEdgeDetails,
      currentMaxHeightError, errorFaceCount, worstErrorFace,
      worstErrorDetails,
      ...(subdivisions ? { subdivisions } : {}),
      ...(demCandidateDetails ? { demCandidateDetails } : {}),
      ...(faceRefinementDetails ? { faceRefinementDetails } : {}),
      ...(limits.traceRefinement ? { splitAssignments: faceSplitEdges.flatMap((assigned, faceIndex) =>
        assigned.map(edge => ({ faceIndex, edgeKey: edge.key }))),
        boundaryRequestKey: boundaryRequest?.key || null } : {}),
      ...(boundaryEdgeIssues ? { boundaryEdgeIssues } : {}) });
    if (!splitEdges.size && !refineFaces.size && !edgeFlips.length && !localRetriangulations.length)
      return withLimits({ valid: true, stopReason: 'converged',
        iteration, iterationsRun: iteration + 1, maxHeightError: currentMaxHeightError });
    const iterationLimitReached = iteration === iterationLimit - 1;
    const vertexLimitReached = vertices.length + splitEdges.size + refineFaces.size > vertexLimit;
    if (iterationLimitReached || vertexLimitReached) {
      const stopReason = iterationLimitReached && vertexLimitReached ? 'iteration-and-vertex-limit' :
        iterationLimitReached ? 'iteration-limit' : 'vertex-limit';
      return withLimits({ valid: false, reason: 'refinement-budget-exceeded', stopReason, iteration,
        iterationsRun: iteration + 1, maxHeightError: currentMaxHeightError,
        peakHeightError, vertices: vertices.length, triangles: faces.length, splitEdges: splitEdges.size, refineFaces: refineFaces.size,
        history: history.slice(-6) });
    }

    if (boundaryRequest) {
      const boundarySplit = splitUnprotectedBoundaryEdge(vertices, faces, boundaryRings, protectedEdges,
        seamEdgeAssignments, zeroAreaFaceEdges, boundaryRequest.key, boundaryRequest.owners[0],
        boundaryRequest.parameter, heightAt, lift);
      if (!boundarySplit.valid) return withLimits({ valid: false, reason: boundarySplit.reason,
        stopReason: 'boundary-edge-split-failed', iteration, maxHeightError: currentMaxHeightError,
        peakHeightError, boundarySplit });
      boundaryEdgeSplits++;
      history.at(-1).boundarySplit = { edgeKey: boundarySplit.edgeKey, vertexIndex: boundarySplit.vertexIndex,
        ringIndex: boundarySplit.ringIndex, parameter: boundarySplit.parameter };
      continue;
    }

    const replacements = new Map();
    if (edgeFlips.length || localRetriangulations.length) {
      for (const flip of edgeFlips) {
        replacements.set(flip.ownerFaceIndices[0], [flip.triangles[0]]);
        replacements.set(flip.ownerFaceIndices[1], [flip.triangles[1]]);
      }
      for (const candidate of localRetriangulations) {
        candidate.ownerFaceIndices.forEach((index, offset) =>
          replacements.set(index, offset === 0 ? candidate.triangles : []));
        if (subdivisions) subdivisions.push({ method: 'local-cavity-retriangulation',
          ownerFaceIndices: candidate.ownerFaceIndices.slice(), boundaryVertexIndices: candidate.vertexIndices.slice(),
          childFaces: candidate.triangles.map(triangle => triangle.slice()), depth: candidate.depth });
      }
    }

    const midpoints = new Map();
    for (const [key, owners] of splitEdges) {
      const [a, b] = key.split(':').map(Number), parameter = splitParameters.get(key);
      const point = lerpPoint(vertices[a].point, vertices[b].point, parameter);
      const rd = vertices[a].rd.map((value, i) => value + (vertices[b].rd[i] - value) * parameter);
      const index = vertices.length;
      vertices.push({ point, y: heightAt(point[0], point[1]) + lift, rd, section: false });
      midpoints.set(key, index);
    }
    if (zeroAreaFaceEdges) for (const [key, midpoint] of midpoints) {
      if (!zeroAreaFaceEdges.has(key)) continue;
      const [a, b] = key.split(':').map(Number);
      zeroAreaFaceEdges.delete(key);
      zeroAreaFaceEdges.add(indexEdgeKey(a, midpoint));
      zeroAreaFaceEdges.add(indexEdgeKey(midpoint, b));
    }
    const refined = [];
    for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
      // All scheduled operations refer to the original iteration's face indices.
      // A cavity can change the face count; publish its replacement here rather
      // than shifting indices before applying the remaining splits and fans.
      if (replacements.has(faceIndex)) {
        refined.push(...replacements.get(faceIndex));
        continue;
      }
      const face = faces[faceIndex], boundary = [];
      const split = [];
      for (let i = 0; i < 3; i++) {
        const a = face[i], b = face[(i + 1) % 3];
        const midpoint = midpoints.get(indexEdgeKey(a, b));
        split.push(midpoint == null ? null : { index: midpoint, a, b, key: indexEdgeKey(a, b) });
      }
      const splitCount = split.filter(Boolean).length;
      if (splitCount === 0 && !refineFaces.has(faceIndex)) { refined.push(face); continue; }
      if (splitCount === 1) {
        const edge = split.find(Boolean), opposite = face.find(index => index !== edge.a && index !== edge.b);
        const candidates = [[edge.a, edge.index, opposite], [edge.index, edge.b, opposite]];
          const subdivision = scoreRefinementSubdivision(candidates, vertices);
        if (!subdivision) return withLimits({ valid: false, reason: 'degenerate-edge-split',
          stopReason: 'degenerate-child-face', iteration,
          maxHeightError: currentMaxHeightError, peakHeightError,
          splitEdge: [vertices[edge.a].point, vertices[edge.b].point],
          candidateFaces: candidates.map(candidate => ({ points: candidate.map(index => vertices[index].point),
            doubleArea: planarCross(...candidate.map(index => vertices[index].point)) })) });
        if (subdivisions) subdivisions.push({ method: 'one-edge-bisection', parentFaceIndex: faceIndex,
          parentVertexIndices: face.slice(), splitEdgeKeys: [edge.key], childFaces: subdivision.triangles.map(triangle => triangle.slice()) });
        refined.push(...subdivision.triangles);
        continue;
      }
      if (splitCount === 2) {
        const shared = face.find(index => split.filter(Boolean).every(edge => edge.a === index || edge.b === index));
        if (shared == null) return withLimits({ valid: false, reason: 'invalid-two-edge-split',
          stopReason: 'invalid-split-topology', iteration, maxHeightError: currentMaxHeightError, peakHeightError });
        const edgeA = split.find(edge => edge && (edge.a === shared || edge.b === shared));
        const edgeB = split.find((edge, index) => edge && edge !== edgeA && (edge.a === shared || edge.b === shared));
        const otherA = edgeA.a === shared ? edgeA.b : edgeA.a;
        const otherB = edgeB.a === shared ? edgeB.b : edgeB.a;
        const alternatives = [
          { diagonal: [edgeA.index, otherB], candidates: [
            [shared, edgeA.index, edgeB.index],
            [edgeA.index, otherA, otherB],
            [edgeA.index, otherB, edgeB.index],
          ] },
          { diagonal: [otherA, edgeB.index], candidates: [
            [shared, edgeA.index, edgeB.index],
            [edgeA.index, otherA, edgeB.index],
            [otherA, otherB, edgeB.index],
          ] },
        ].map(alternative => ({ ...alternative,
          score: scoreRefinementSubdivision(alternative.candidates, vertices) }));
        const viable = alternatives.filter(alternative => alternative.score).sort((a, b) =>
          a.score.maxEdge - b.score.maxEdge || b.score.minimumAreaRatio - a.score.minimumAreaRatio ||
          a.score.totalSquaredEdgeLength - b.score.totalSquaredEdgeLength);
        if (!viable.length) {
          return withLimits({ valid: false, reason: 'degenerate-two-edge-split', stopReason: 'no-valid-green-diagonal',
            iteration, maxHeightError: currentMaxHeightError, peakHeightError,
            candidateFaces: alternatives.map(alternative => ({ diagonalVertexIndices: alternative.diagonal,
              points: alternative.candidates.map(candidate => candidate.map(index => vertices[index].point)),
              doubleAreas: alternative.candidates.map(candidate => Math.abs(planarCross(...candidate.map(index => vertices[index].point)))) })) });
        }
        const chosen = viable[0];
        if (subdivisions) subdivisions.push({ method: 'two-edge-green', parentFaceIndex: faceIndex,
          parentVertexIndices: face.slice(), splitEdgeKeys: split.filter(Boolean).map(edge => edge.key),
          diagonalCandidates: alternatives.map(alternative => ({ vertexIndices: alternative.diagonal,
            edgeKey: indexEdgeKey(...alternative.diagonal), valid: !!alternative.score,
            maxEdge: alternative.score?.maxEdge ?? null,
            minimumAreaRatio: alternative.score?.minimumAreaRatio ?? null,
            childFaces: alternative.score?.triangles.map(triangle => triangle.slice()) ?? null })),
          selectedDiagonal: chosen.diagonal.slice() });
        refined.push(...chosen.score.triangles);
        continue;
      }
      if (splitCount === 3) {
        const [a, b, c] = face, [ab, bc, ca] = split.map(edge => edge.index);
        const candidates = [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
        const subdivision = scoreRefinementSubdivision(candidates, vertices);
        if (!subdivision) return withLimits({ valid: false, reason: 'degenerate-three-edge-split',
          stopReason: 'degenerate-child-face', iteration,
          maxHeightError: currentMaxHeightError, peakHeightError,
          candidateFaces: candidates.map(candidate => ({ points: candidate.map(index => vertices[index].point),
            doubleArea: planarCross(...candidate.map(index => vertices[index].point)) })) });
        if (subdivisions) subdivisions.push({ method: 'three-edge-red', parentFaceIndex: faceIndex,
          parentVertexIndices: face.slice(), splitEdgeKeys: split.filter(Boolean).map(edge => edge.key),
          childFaces: subdivision.triangles.map(triangle => triangle.slice()) });
        refined.push(...subdivision.triangles);
        continue;
      }

      for (let i = 0; i < 3; i++) {
        boundary.push(face[i]);
        if (split[i]) boundary.push(split[i].index);
      }
      const point = [face.reduce((sum, index) => sum + vertices[index].point[0], 0) / 3,
        face.reduce((sum, index) => sum + vertices[index].point[1], 0) / 3];
      const rd = [0, 1, 2, 3].map(component => face.reduce((sum, index) => sum + vertices[index].rd[component], 0) / 3);
      const center = vertices.length;
      vertices.push({ point, y: heightAt(point[0], point[1]) + lift, rd, section: false });
      const candidates = [];
      for (let i = 0; i < boundary.length; i++) {
        candidates.push([center, boundary[i], boundary[(i + 1) % boundary.length]]);
      }
      const subdivision = scoreRefinementSubdivision(candidates, vertices);
      if (!subdivision) return withLimits({ valid: false, reason: 'degenerate-refinement-triangle',
        stopReason: 'degenerate-child-face', iteration,
        maxHeightError: currentMaxHeightError, peakHeightError,
        failedTriangles: candidates.map(candidate => ({ indices: candidate,
          points: candidate.map(index => vertices[index].point),
          doubleArea: planarCross(...candidate.map(index => vertices[index].point)), parentFace: face,
          parentDoubleArea: planarCross(...face.map(index => vertices[index].point)) })) });
      if (demErrorFaces.has(faceIndex)) {
        const previousMaxError = triangleHeightError(face, vertices, heightAt, lift, protectedEdges);
        const childErrors = subdivision.triangles.map(triangle => triangleHeightError(triangle, vertices,
          heightAt, lift, protectedEdges));
        const nextMaxError = Math.max(...childErrors);
        // Compatibility may postpone this face's split while a neighbouring
        // owner is refined. Do not substitute a known non-improving fan for the
        // postponed operation; retry the unchanged face in the next bounded pass.
        if (!(nextMaxError < previousMaxError - 1e-9) && splitEdges.size) {
          vertices.pop();
          refined.push(face);
          continue;
        }
        if (!(nextMaxError < previousMaxError - 1e-9)) return withLimits({ valid: false,
          reason: 'dem-refinement-no-improvement', stopReason: 'non-improving-centroid-subdivision',
          iteration, iterationsRun: iteration + 1, faceIndex, previousMaxError, nextMaxError, childErrors,
          parentFace: face.map(index => ({ index, point: vertices[index].point.slice(), height: vertices[index].y })),
          childFaces: subdivision.triangles.map((triangle, index) => ({ indices: triangle.slice(),
            points: triangle.map(vertexIndex => vertices[vertexIndex].point.slice()), maxHeightError: childErrors[index] })),
          maxHeightError: currentMaxHeightError, peakHeightError });
      }
      refined.push(...subdivision.triangles);
      if (subdivisions && refineFaces.has(faceIndex)) subdivisions.push({ method: 'interior-face-fan',
        parentFaceIndex: faceIndex, parentVertexIndices: face.slice(), childFaces: subdivision.triangles.map(triangle => triangle.slice()) });
    }
    faces.splice(0, faces.length, ...refined);
    if (localRetriangulations.length) {
      const removedVertices = compactUnusedRefinementVertices(vertices, faces, boundaryRings, protectedEdges,
        zeroAreaFaceEdges, seamEdgeAssignments);
      history.at(-1).compactedRefinementVertices = removedVertices;
    }
  }
  return withLimits({ valid: false, reason: 'refinement-iteration-limit', stopReason: 'iteration-limit',
    iteration, iterationsRun: iteration, maxHeightError: peakHeightError, history: history.slice(-6) });
}

function validateMeshData(vertices, faces, boundaryRings, regionPolygons, protectedEdges, heightAt, lift,
  requireRefinement = true, zeroAreaFaceEdges = null, zeroAreaFaceAreaBudget = 0) {
  const fail = (reason, details = null) => ({ valid: false, reason, ...(details ? { details } : {}) });
  const boundaryCount = boundaryRings?.reduce((sum, ring) => sum + ring.count, 0) || 0;
  if (!vertices.length || !faces.length || boundaryCount < 3 || !Array.isArray(regionPolygons) || !regionPolygons.length) {
    return fail('empty-triangulation');
  }
  if (vertices.some(vertex => !finitePoint(vertex.point) || !Number.isFinite(vertex.y) ||
      !Array.isArray(vertex.rd) || vertex.rd.length !== 4 || vertex.rd.some(value => !Number.isFinite(value)))) return fail('non-finite-mesh-attribute');
  const boundaryPoints = vertices.slice(0, boundaryCount).map(vertex => vertex.point);
  const boundaryEdges = new Set(boundaryRings.flatMap(ring => Array.from({ length: ring.count }, (_, i) =>
    indexEdgeKey(ring.startIndex + i, ring.startIndex + (i + 1) % ring.count))));
  const expectedArea = Math.abs(polygonArea(regionPolygons[0])) -
    regionPolygons.slice(1).reduce((sum, hole) => sum + Math.abs(polygonArea(hole)), 0);
  if (!Number.isFinite(expectedArea) || expectedArea <= 1e-8) return fail('invalid-polygon-region-area');
  const owners = edgeIncidences(faces), used = new Set(), toleranceArea = Math.max(1e-6, expectedArea * 1e-7);
  let areaSum = 0, maxHeightError = 0, maxInteriorEdge = 0, maxBoundaryEdge = 0, maxProtectedEdge = 0;
  const zeroAreaFaceBackedInteriorEdges = [];
  const zeroAreaFaceBackedBoundaryEdges = [];
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
    const face = faces[faceIndex];
    if (face.length !== 3 || new Set(face).size !== 3 || face.some(index => !Number.isInteger(index) || index < 0 || index >= vertices.length)) return fail('invalid-triangle-index');
    face.forEach(index => used.add(index));
    const [a, b, c] = face.map(index => vertices[index]);
    const planar = planarCross(a.point, b.point, c.point);
    if (!Number.isFinite(planar) || planar >= -MIN_REFINEMENT_DOUBLE_AREA) return fail('inverted-or-projected-degenerate-triangle', {
      faceIndex, vertexIndices: face.slice(), points: [a.point, b.point, c.point].map(point => point.slice()),
      projectedDoubleArea: planar, edgeLengths: [distance(a.point, b.point), distance(b.point, c.point),
        distance(c.point, a.point)], coordinateMagnitude: Math.max(...[a.point, b.point, c.point]
        .flatMap(point => point.map(Math.abs))),
    });
    const ab = [b.point[0] - a.point[0], b.y - a.y, b.point[1] - a.point[1]];
    const ac = [c.point[0] - a.point[0], c.y - a.y, c.point[1] - a.point[1]];
    const nx = ab[1] * ac[2] - ab[2] * ac[1], ny = ab[2] * ac[0] - ab[0] * ac[2], nz = ab[0] * ac[1] - ab[1] * ac[0];
    if (!Number.isFinite(nx + ny + nz) || Math.hypot(nx, ny, nz) <= 1e-8) return fail('spatially-degenerate-triangle', {
      faceIndex, vertexIndices: face.slice(), points: [a.point, b.point, c.point].map(point => point.slice()),
      normal: [nx, ny, nz],
    });
    areaSum += Math.abs(planar) / 2;
    const center = [(a.point[0] + b.point[0] + c.point[0]) / 3, (a.point[1] + b.point[1] + c.point[1]) / 3];
    if (!pointInPolygonRegionOrBoundary(center, regionPolygons[0], regionPolygons.slice(1))) {
      return fail('triangle-centroid-outside-polygon-region');
    }
    for (let holeIndex = 0; holeIndex < boundaryRings.length - 1; holeIndex++) {
      if (triangleOverlapsHole(face, boundaryRings[holeIndex + 1], regionPolygons[holeIndex + 1], vertices)) {
        const hole = regionPolygons[holeIndex + 1];
        return fail('triangle-overlaps-polygon-hole', { faceIndex, holeIndex, vertexIndices: face.slice(),
          triangle: face.map(index => vertices[index].point.slice()), holeVertexCount: hole.length,
          hole: hole.map(point => point.slice()), holeArea: Math.abs(polygonArea(hole)), holeBounds: polygonBounds(hole) });
      }
    }
    const error = triangleHeightError(face, vertices, heightAt, lift, protectedEdges);
    if (!Number.isFinite(error)) return fail('non-finite-dem-sample');
    maxHeightError = Math.max(maxHeightError, error);
  }
  const unusedVertices = vertices.flatMap((_, index) => !used.has(index) ? [index] : []);
  const unbackedUnusedVertex = unusedVertices.find(index =>
    !zeroAreaBackedBoundaryVertex(index, vertices, boundaryRings, protectedEdges, zeroAreaFaceEdges));
  if (unbackedUnusedVertex != null) return fail('unreferenced-mesh-vertex', { vertexIndex: unbackedUnusedVertex,
    point: vertices[unbackedUnusedVertex].point.slice(), zeroAreaBackedUnusedVertices: unusedVertices });
  if (Math.abs(areaSum - expectedArea) > toleranceArea + zeroAreaFaceAreaBudget) {
    return fail('triangulation-area-mismatch');
  }
  for (const [key, adjacent] of owners) {
    if (adjacent.length === 1) {
      if (!boundaryEdges.has(key) && !zeroAreaFaceEdges?.has(key)) {
        const edgePoints = [vertices[adjacent[0].a].point, vertices[adjacent[0].b].point];
        const face = faces[adjacent[0].faceIndex];
        const dx = edgePoints[1][0] - edgePoints[0][0], dz = edgePoints[1][1] - edgePoints[0][1];
        const edgeLength = Math.hypot(dx, dz), midpoint = [(edgePoints[0][0] + edgePoints[1][0]) / 2,
          (edgePoints[0][1] + edgePoints[1][1]) / 2];
        const sideOffset = Math.min(0.05, edgeLength / 10);
        const edgeSideSamples = [-1, 1].map(side => {
          const point = [midpoint[0] - side * dz / edgeLength * sideOffset,
            midpoint[1] + side * dx / edgeLength * sideOffset];
          return { point, inside: pointInPolygonRegionOrBoundary(point, regionPolygons[0], regionPolygons.slice(1)) };
        });
        return fail('unexpected-open-interior-edge', {
          key, faceIndex: adjacent[0].faceIndex, vertexIndices: [adjacent[0].a, adjacent[0].b],
          points: edgePoints.map(point => point.slice()), edgeLength, midpoint,
          ownerTriangle: face.map(index => ({ index, point: vertices[index].point.slice() })),
          edgeSideSamples,
          boundaryVertexCount: boundaryCount, areaSum, boundaryArea: expectedArea,
        });
      }
      if (!boundaryEdges.has(key)) zeroAreaFaceBackedInteriorEdges.push(key);
      if (!boundaryEdges.has(key)) {
        const d = distance(vertices[adjacent[0].a].point, vertices[adjacent[0].b].point);
        maxInteriorEdge = Math.max(maxInteriorEdge, d);
        if (requireRefinement && d > MAX_JUNCTION_EDGE_M + 1e-5) return fail('long-interior-edge');
        continue;
      }
      const d = distance(vertices[adjacent[0].a].point, vertices[adjacent[0].b].point);
      if (protectedEdges.has(key)) maxProtectedEdge = Math.max(maxProtectedEdge, d);
      else {
        maxBoundaryEdge = Math.max(maxBoundaryEdge, d);
        if (requireRefinement && d > MAX_JUNCTION_EDGE_M + 1e-5) return fail('long-unprotected-boundary-edge');
      }
    } else if (adjacent.length === 2) {
      if (boundaryEdges.has(key) || adjacent[0].a === adjacent[1].a || adjacent[0].b === adjacent[1].b) return fail('non-manifold-edge-or-inconsistent-winding');
      const d = distance(vertices[adjacent[0].a].point, vertices[adjacent[0].b].point);
      maxInteriorEdge = Math.max(maxInteriorEdge, d);
      if (requireRefinement && d > MAX_JUNCTION_EDGE_M + 1e-5) return fail('long-interior-edge');
    } else return fail('non-manifold-edge');
  }
  for (const key of boundaryEdges) {
    const count = owners.get(key)?.length || 0;
    if (count === 0 && zeroAreaFaceEdges?.has(key) && !protectedEdges.has(key)) {
      const [a, b] = key.split(':').map(Number), length = distance(boundaryPoints[a], boundaryPoints[b]);
      if (requireRefinement && length > MAX_JUNCTION_EDGE_M + 1e-5) return fail('long-unprotected-boundary-edge');
      maxBoundaryEdge = Math.max(maxBoundaryEdge, length);
      zeroAreaFaceBackedBoundaryEdges.push(key);
      continue;
    }
    if (count !== 1) return fail('missing-or-duplicated-boundary-edge', {
      key, count, points: key.split(':').map(Number).map(index => boundaryPoints[index]?.slice()),
      length: key.split(':').map(Number).every(index => boundaryPoints[index]) ?
        distance(...key.split(':').map(Number).map(index => boundaryPoints[index])) : null,
      zeroAreaFaceBacked: zeroAreaFaceEdges?.has(key) || false,
      protectedSeam: protectedEdges.has(key),
    });
    if (zeroAreaFaceEdges?.has(key)) zeroAreaFaceBackedBoundaryEdges.push(key);
  }
  if (requireRefinement && maxHeightError > MAX_JUNCTION_DEM_ERROR_M + 1e-6) return fail('dem-error-budget-exceeded');
  return { valid: true, triangles: faces.length, vertices: vertices.length, area: areaSum, expectedArea,
    maxInteriorEdge, maxUnprotectedBoundaryEdge: maxBoundaryEdge, maxProtectedSeamEdge: maxProtectedEdge,
    maxHeightError, zeroAreaFaceBackedInteriorEdges, zeroAreaFaceBackedBoundaryEdges,
    zeroAreaBackedUnusedVertices: unusedVertices };
}

export function createJunctionMesh(patch, heightAt, lift = 0, triangulateShape, limits = {}) {
  const selectedHoleStrategy = limits.holeTriangulationStrategy;
  if (patch.holes?.length && selectedHoleStrategy) {
    let selectedTriangulator = triangulateShape;
    if (selectedHoleStrategy === 'poly2tri-constrained-delaunay' && typeof poly2tri?.SweepContext === 'function') {
      selectedTriangulator = (contour, holes = []) => {
        const pointIndices = new Map();
        const makePoints = (ring, startIndex) => ring.map((coordinates, offset) => {
          const point = new poly2tri.Point(coordinates[0], coordinates[1]);
          pointIndices.set(point, startIndex + offset);
          return point;
        });
        let vertexOffset = contour.length;
        const outer = makePoints(contour, 0), holeRings = holes.map(hole => {
          const points = makePoints(hole, vertexOffset);
          vertexOffset += hole.length;
          return points;
        });
        const context = new poly2tri.SweepContext(outer);
        if (holeRings.length) context.addHoles(holeRings);
        context.triangulate();
        return context.getTriangles().map(triangle => triangle.getPoints().map(point => pointIndices.get(point)));
      };
    }
    const selected = createJunctionMeshOnce(patch, heightAt, lift, selectedTriangulator, limits);
    const phase = selected.reason?.startsWith('invalid-float32') ? 'Float32-validation' :
      selected.reason?.startsWith('dem-refinement') || selected.reason?.startsWith('refinement-') ||
        selected.reason?.startsWith('invalid-refined-mesh') ? 'DEM-refinement' :
      selected.reason?.includes('boundary-vertex') || selected.reason?.includes('restoration') ?
        'constraint-restoration' : selected.valid ? 'accepted' : 'initial-triangulation';
    const details = { ...(selected.details || {}), triangulationStrategy: selectedHoleStrategy,
      triangulationPhase: phase, triangulationAttempts: 1 };
    if (!selected.valid && limits.traceInvalidTriangulation === true) selected.details = details;
    if (selected.valid) selected.stats = { ...selected.stats,
      triangulationStrategy: selectedHoleStrategy, triangulationAttempts: 1 };
    return selected;
  }

  const initial = createJunctionMeshOnce(patch, heightAt, lift, triangulateShape, limits);
  if (initial.valid || typeof triangulateShape !== 'function' ||
      !['triangulator-produced-invalid-face', 'triangulator-produced-no-area-faces',
        'invalid-initial-triangulation:triangle-overlaps-polygon-hole'].includes(initial.reason)) return initial;
  const failurePhaseRank = reason => {
    if (reason?.startsWith('invalid-float32')) return 6;
    if (reason === 'dem-refinement-no-improvement') return 5;
    if (reason?.startsWith('dem-refinement') || reason?.startsWith('refinement-') ||
      reason?.startsWith('invalid-refined-mesh') || reason === 'dem-error-budget-exceeded') return 4;
    if (reason?.includes('boundary-vertex') || reason?.includes('restoration')) return 3;
    if (reason?.startsWith('invalid-initial-triangulation') || reason?.startsWith('triangulator-produced')) return 2;
    return 1;
  };
  const failureErrorScore = candidate => {
    const detail = candidate.details || candidate.stats || {};
    const error = detail.nextMaxError ?? detail.maxHeightError;
    return Number.isFinite(error) ? error : Infinity;
  };
  let mostAdvancedFailure = initial, mostAdvancedRank = failurePhaseRank(initial.reason);
  const considerFailure = candidate => {
    if (candidate?.valid) return;
    const rank = failurePhaseRank(candidate.reason), score = failureErrorScore(candidate);
    if (rank > mostAdvancedRank || rank === mostAdvancedRank && score < failureErrorScore(mostAdvancedFailure)) {
      mostAdvancedFailure = candidate;
      mostAdvancedRank = rank;
    }
  };

  // Earcut's hole bridge can be sensitive to coordinate magnitude when a narrow
  // polygon-union sliver is nearly collinear. Try translated triangulation inputs;
  // returned indices still address the untouched source rings and every candidate
  // must pass the exact same geometry, hole, DEM, seam, and Float32 validators.
  const offsets = [1000, -1000, 4096, -4096, 8192, -8192, 65536, -65536];
  const retryDiagnostics = limits.traceInvalidTriangulation === true ? [] : null;
  for (let attempts = 0; attempts < offsets.length; attempts++) {
    const offset = offsets[attempts];
    const translatedTriangulator = (contour, holes = []) => triangulateShape(
      contour.map(([x, z]) => [x - offset, z - offset]),
      holes.map(hole => hole.map(([x, z]) => [x - offset, z - offset])));
    const candidate = createJunctionMeshOnce(patch, heightAt, lift, translatedTriangulator, limits);
    if (candidate.valid) return { ...candidate, stats: { ...candidate.stats,
      triangulationCoordinateRetries: attempts + 1 } };
    considerFailure(candidate);
    retryDiagnostics?.push({ offset, reason: candidate.reason,
      faceIndex: candidate.details?.faceIndex ?? candidate.details?.details?.faceIndex,
      holeIndex: candidate.details?.holeIndex ?? candidate.details?.details?.holeIndex,
      projectedDoubleArea: candidate.details?.projectedDoubleArea ?? candidate.details?.details?.projectedDoubleArea,
      previousMaxError: candidate.details?.previousMaxError,
      nextMaxError: candidate.details?.nextMaxError,
      stopReason: candidate.details?.stopReason,
      iterationsRun: candidate.details?.iterationsRun,
      maxHeightError: candidate.details?.maxHeightError,
      childErrors: candidate.details?.childErrors,
      parentFace: candidate.details?.parentFace,
      failureFaceIndex: candidate.details?.faceIndex,
      history: candidate.details?.history?.slice(-3).map(item => ({ iteration: item.iteration,
        error: item.currentMaxHeightError, errorFaceCount: item.errorFaceCount,
        demCandidate: item.demCandidateDetails?.find(face => face.faceIndex === candidate.details?.faceIndex) ||
          item.demCandidateDetails?.find(face => Math.abs(face.error - candidate.details?.previousMaxError) <= 1e-9),
        faceRefinement: item.faceRefinementDetails?.find(face => face.faceIndex === candidate.details?.faceIndex) ||
          item.faceRefinementDetails?.find(face => Math.abs(face.heightError - candidate.details?.previousMaxError) <= 1e-9) })) });
  }
  const holeBridgeDiagnostics = limits.traceInvalidTriangulation === true ? [] : null;
  const bridgeTriangulator = strategy => (contour, holes = []) => {
    if (!holes.length) return triangulateShape(contour, holes);
    let loop = contour.map((point, index) => ({ point, index }));
    const flattenedHoleOffsets = [];
    let flattenedVertexCount = contour.length;
    for (const hole of holes) {
      flattenedHoleOffsets.push(flattenedVertexCount);
      flattenedVertexCount += hole.length;
    }
    const bridgeIsVisible = (outerPoint, holePoint, outerLoop, holeIndex) => {
      const crossesRing = ring => {
        for (let index = 0; index < ring.length; index++) {
          const a = ring[index], b = ring[(index + 1) % ring.length];
          if (samePoint(a, outerPoint, 1e-9) || samePoint(b, outerPoint, 1e-9) ||
              samePoint(a, holePoint, 1e-9) || samePoint(b, holePoint, 1e-9)) continue;
          if (segmentsTouch(outerPoint, holePoint, a, b)) return true;
        }
        return false;
      };
      if (crossesRing(outerLoop)) return false;
      for (let index = 0; index < holes.length; index++) {
        if (crossesRing(holes[index])) return false;
      }
      for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
        const point = lerpPoint(outerPoint, holePoint, t);
        if (!pointInPolygonRegionOrBoundary(point, contour, holes)) return false;
      }
      return true;
    };
    const holeOrder = strategy >= 48 ? holes.map((_, index) => holes.length - index - 1) :
      holes.map((_, index) => index);
    for (const holeIndex of holeOrder) {
      const hole = holes[holeIndex], base = flattenedHoleOffsets[holeIndex], pairs = [];
      for (let outerIndex = 0; outerIndex < loop.length; outerIndex++) for (let holeVertexIndex = 0;
          holeVertexIndex < hole.length; holeVertexIndex++) {
        const outerPoint = loop[outerIndex].point, holePoint = hole[holeVertexIndex];
        const squaredDistance = (outerPoint[0] - holePoint[0]) ** 2 + (outerPoint[1] - holePoint[1]) ** 2;
        if (squaredDistance > 1e-18 && bridgeIsVisible(outerPoint, holePoint, loop.map(node => node.point), holeIndex)) {
          pairs.push({ outerIndex, holeVertexIndex, squaredDistance });
        }
      }
      pairs.sort((a, b) => a.squaredDistance - b.squaredDistance || a.outerIndex - b.outerIndex ||
        a.holeVertexIndex - b.holeVertexIndex);
      const candidateCount = pairs.length;
      const bridgeIndex = strategy % 48 + holeIndex * 17;
      const selected = pairs[bridgeIndex % candidateCount];
      if (!selected) return [];
      const holeNodes = Array.from({ length: hole.length }, (_, offset) => {
        const index = (selected.holeVertexIndex + offset) % hole.length;
        return { point: hole[index], index: base + index };
      });
      const holeStart = holeNodes[0], outerStart = loop[selected.outerIndex];
      loop = [...loop.slice(0, selected.outerIndex + 1), holeStart, ...holeNodes.slice(1),
        holeStart, outerStart, ...loop.slice(selected.outerIndex + 1)];
    }
    return triangulateShape(loop.map(node => node.point), []).map(face => face.map(index => loop[index].index));
  };
  for (let strategy = 0; strategy < 24; strategy++) {
    const candidate = createJunctionMeshOnce(patch, heightAt, lift, bridgeTriangulator(strategy), limits);
    if (candidate.valid) return { ...candidate, stats: { ...candidate.stats,
      triangulationHoleBridgeRetries: strategy + 1 } };
    considerFailure(candidate);
    holeBridgeDiagnostics?.push({ strategy, reason: candidate.reason,
      faceIndex: candidate.details?.faceIndex ?? candidate.details?.details?.faceIndex,
      holeIndex: candidate.details?.holeIndex ?? candidate.details?.details?.holeIndex,
      previousMaxError: candidate.details?.previousMaxError,
      nextMaxError: candidate.details?.nextMaxError,
      stopReason: candidate.details?.stopReason,
      iterationsRun: candidate.details?.iterationsRun,
      maxHeightError: candidate.details?.maxHeightError,
      childErrors: candidate.details?.childErrors,
      parentFace: candidate.details?.parentFace,
      failureFaceIndex: candidate.details?.faceIndex,
      history: candidate.details?.history?.slice(-3).map(item => ({ iteration: item.iteration,
        error: item.currentMaxHeightError, errorFaceCount: item.errorFaceCount,
        demCandidate: item.demCandidateDetails?.find(face => face.faceIndex === candidate.details?.faceIndex) ||
          item.demCandidateDetails?.find(face => Math.abs(face.error - candidate.details?.previousMaxError) <= 1e-9),
        faceRefinement: item.faceRefinementDetails?.find(face => face.faceIndex === candidate.details?.faceIndex) ||
          item.faceRefinementDetails?.find(face => Math.abs(face.heightError - candidate.details?.previousMaxError) <= 1e-9) })) });
  }
  const selectedFailure = mostAdvancedFailure;
  const diagnostics = { sourceHoleCount: patch.holes?.length || 0,
    ...(retryDiagnostics?.length ? { triangulationRetries: retryDiagnostics } : {}),
    ...(holeBridgeDiagnostics?.length ? { holeBridgeRetries: holeBridgeDiagnostics } : {}) };
  if (Object.keys(diagnostics).length > 1) {
    selectedFailure.details = { ...(selectedFailure.details || {}), ...diagnostics };
    selectedFailure.stats = { ...(selectedFailure.stats || {}), ...diagnostics };
  }
  return selectedFailure;
}

function createJunctionMeshOnce(patch, heightAt, lift = 0, triangulateShape, limits = {}) {
  const fail = (reason, stats = {}) => ({ valid: false, reason, stats, details: stats, positions: [], aRd: [], indices: [] });
  if (typeof heightAt !== 'function' || typeof triangulateShape !== 'function') return fail('mesh-builder-dependency-unavailable');
  const contourIssue = simplePolygonIssue(patch.polygon);
  if (contourIssue) return fail('patch-contour-not-simple', { contourIssue });
  const [tx, tz] = patch.referenceTangent, nx = -tz, nz = tx;
  const patchAttributeClass = Number.isFinite(patch.attributeClass) ? patch.attributeClass : 3;
  const defaultRd = point => {
    if (typeof patch.attributesAt === 'function') return patch.attributesAt(point);
    const dx = point[0] - patch.center[0], dz = point[1] - patch.center[1];
    return [dx * nx + dz * nz, patch.referenceAlong + dx * tx + dz * tz, patch.textureHalfWidth, patchAttributeClass];
  };
  const prepared = makePatchBoundary(patch, heightAt, lift, defaultRd);
  if (prepared.error) return fail(prepared.error);
  const vertices = prepared.boundary;
  const boundaryRings = prepared.boundaryRings;
  const regionPolygons = boundaryRings.map(ring => vertices.slice(ring.startIndex, ring.startIndex + ring.count)
    .map(vertex => vertex.point.slice()));
  let faces, droppedCollinearFaces = 0;
  const droppedCollinearFaceDetails = [];
  try {
    const triangulated = triangulateShape(regionPolygons[0], regionPolygons.slice(1));
    if (!Array.isArray(triangulated)) return fail('triangulator-returned-invalid-result');
    faces = [];
    for (const face of triangulated) {
      if (!Array.isArray(face) || face.length !== 3 || face.some(index => !Number.isInteger(index) || index < 0 || index >= vertices.length)) {
        return fail('triangulator-returned-invalid-face');
      }
      const area = Math.abs(planarCross(vertices[face[0]].point, vertices[face[1]].point, vertices[face[2]].point));
      if (area <= MIN_REFINEMENT_DOUBLE_AREA) {
        droppedCollinearFaces++;
        droppedCollinearFaceDetails.push({ indices: face.slice(), points: face.map(index => vertices[index].point.slice()), doubleArea: area,
          edges: face.map((index, edge) => indexEdgeKey(index, face[(edge + 1) % face.length])) });
        continue;
      }
      const normalized = upwardTriangle(face, vertices);
      if (!normalized) return fail('triangulator-produced-invalid-face', limits.traceInvalidTriangulation ? {
        faceIndex: faces.length, vertexIndices: face.slice(),
        points: face.map(index => vertices[index].point.slice()),
        projectedDoubleArea: planarCross(...face.map(index => vertices[index].point)),
        edgeLengths: face.map((index, edge) => distance(vertices[index].point,
          vertices[face[(edge + 1) % face.length]].point)),
      } : undefined);
      faces.push(normalized);
    }
  } catch (error) {
    return fail('triangulator-threw', { message: String(error?.message || error) });
  }
  if (!faces.length) return fail('triangulator-produced-no-area-faces', { droppedCollinearFaces });
  const zeroAreaFaceEdges = new Set(droppedCollinearFaceDetails.flatMap(face => face.edges));
  const restored = restoreBoundaryVertices(faces, vertices, boundaryRings, prepared.protectedEdges, zeroAreaFaceEdges);
  if (!restored.valid) return fail(restored.reason, restored);
  const droppedCollinearFloat32 = droppedCollinearFaceDetails.reduce((summary, face) => {
    const points = face.points.map(point => point.map(Math.fround));
    const doubleArea = Math.abs(planarCross(points[0], points[1], points[2]));
    const longestEdge = Math.max(distance(points[0], points[1]), distance(points[1], points[2]),
      distance(points[2], points[0]));
    const area = doubleArea / 2, width = longestEdge > 0 ? doubleArea / longestEdge : 0;
    return { faceCount: summary.faceCount + 1, totalArea: summary.totalArea + area,
      maxArea: Math.max(summary.maxArea, area), maxWidth: Math.max(summary.maxWidth, width) };
  }, { faceCount: 0, totalArea: 0, maxArea: 0, maxWidth: 0 });
  if (droppedCollinearFloat32.totalArea > MAX_ZERO_AREA_FACE_FLOAT32_AREA_M2 ||
      droppedCollinearFloat32.maxWidth > MAX_ZERO_AREA_FACE_FLOAT32_WIDTH_M) {
    return fail('dropped-collinear-face-float32-budget-exceeded', droppedCollinearFloat32);
  }
  const seamCorners = splitFacesAtSeamCorners(vertices, faces, prepared.protectedEdges, heightAt, lift);
  if (!seamCorners.valid) return fail(seamCorners.reason);
  const initialCheck = validateMeshData(vertices, faces, boundaryRings, [patch.polygon, ...(patch.holes || [])], prepared.protectedEdges,
    heightAt, lift, false, zeroAreaFaceEdges, droppedCollinearFloat32.totalArea);
  if (!initialCheck.valid) {
    const details = initialCheck.reason === 'unexpected-open-interior-edge' ? {
      ...initialCheck,
      droppedCollinearFaceCount: droppedCollinearFaces,
      droppedCollinearFloat32,
      droppedFacesSharingOpenEdge: droppedCollinearFaceDetails.filter(face => face.edges.includes(initialCheck.details.key)),
    } : initialCheck;
    if (limits.traceInvalidTriangulation === true) {
      details.regionPolygons = regionPolygons.map(ring => ring.map(point => point.slice()));
      details.faces = faces.map(face => face.slice());
    }
    return fail(`invalid-initial-triangulation:${initialCheck.reason}`, details);
  }
  if (!validateNoTriangleOverlaps(faces, vertices)) return fail('initial-triangulation-overlap');
  const zeroAreaFaceRefinementEdges = new Set([
    ...initialCheck.zeroAreaFaceBackedBoundaryEdges,
    ...initialCheck.zeroAreaFaceBackedInteriorEdges,
  ]);
  const refinementLimits = { ...limits,
    allowPlateauDemSplits: limits.allowPlateauDemSplits === true && boundaryRings.length > 1 };
  const refinement = refineTriangulation(vertices, faces, heightAt, lift, prepared.protectedEdges, refinementLimits,
    zeroAreaFaceRefinementEdges, boundaryRings, prepared.seamEdgeAssignments, triangulateShape);
  const zeroAreaFaceValidationEdges = zeroAreaFaceRefinementEdges;
  if (!refinement.valid) return fail(refinement.reason, refinement);
  const refinementDiagnostics = () => ({ iteration: refinement.iteration,
    iterationsRun: refinement.iterationsRun, stopReason: refinement.stopReason,
    maxHeightError: refinement.maxHeightError, peakHeightError: refinement.peakHeightError,
    boundaryEdgeSplits: refinement.boundaryEdgeSplits, vertices: vertices.length, triangles: faces.length,
    ...(limits.traceRefinement ? { history: refinement.history } : {}) });
  let doubleCheck = validateMeshData(vertices, faces, boundaryRings, [patch.polygon, ...(patch.holes || [])], prepared.protectedEdges,
    heightAt, lift, true, zeroAreaFaceValidationEdges, droppedCollinearFloat32.totalArea);
  if (!doubleCheck.valid) return fail(`invalid-refined-mesh:${doubleCheck.reason}`,
    { ...doubleCheck, refinement: refinementDiagnostics() });

  const renderBounds = vertices.reduce((bounds, vertex) => ({
    minX: Math.min(bounds.minX, vertex.point[0]), maxX: Math.max(bounds.maxX, vertex.point[0]),
    minZ: Math.min(bounds.minZ, vertex.point[1]), maxZ: Math.max(bounds.maxZ, vertex.point[1]),
  }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
  const defaultPositionOrigin = [(renderBounds.minX + renderBounds.maxX) / 2, 0,
    (renderBounds.minZ + renderBounds.maxZ) / 2];
  const makeFloat32Frame = origin => {
    const frameVertices = vertices.map(vertex => ({
      point: [Math.fround(vertex.point[0] - origin[0]), Math.fround(vertex.point[1] - origin[2])],
      y: Math.fround(vertex.y), rd: vertex.rd.map(Math.fround), section: vertex.section,
    }));
    const framePolygons = boundaryRings.map(ring =>
      frameVertices.slice(ring.startIndex, ring.startIndex + ring.count).map(vertex => vertex.point));
    const frameHeightAt = (x, z) => heightAt(x + origin[0], z + origin[2]);
    const check = validateMeshData(frameVertices, faces, boundaryRings, framePolygons, prepared.protectedEdges,
      frameHeightAt, lift, true, zeroAreaFaceValidationEdges, droppedCollinearFloat32.totalArea);
    return { positionOrigin: origin, float32Vertices: frameVertices, float32Polygons: framePolygons,
      float32HeightAt: frameHeightAt, float32Check: check };
  };
  let float32Frame = makeFloat32Frame(defaultPositionOrigin), float32OriginSearchAttempts = 0;
  if (!float32Frame.float32Check.valid &&
      float32Frame.float32Check.reason === 'inverted-or-projected-degenerate-triangle') {
    const originKey = origin => `${origin[0].toPrecision(17)}:${origin[2].toPrecision(17)}`;
    const queuedOrigins = [], seenOrigins = new Set([originKey(defaultPositionOrigin)]);
    const enqueueFaceOrigins = check => {
      const face = faces[check.details?.faceIndex];
      if (!face) return;
      const points = face.map(index => vertices[index].point);
      const candidates = [...points,
        [points.reduce((sum, point) => sum + point[0], 0) / 3,
          points.reduce((sum, point) => sum + point[1], 0) / 3],
        ...points.map((point, index) => {
          const next = points[(index + 1) % points.length];
          return [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
        })];
      for (const [x, z] of candidates) {
        const origin = [x, 0, z], key = originKey(origin);
        if (seenOrigins.has(key)) continue;
        seenOrigins.add(key);
        queuedOrigins.push(origin);
      }
    };
    enqueueFaceOrigins(float32Frame.float32Check);
    let selectedFrame = null;
    while (queuedOrigins.length && float32OriginSearchAttempts < 24 && !selectedFrame) {
      const origin = queuedOrigins.shift(), candidateFrame = makeFloat32Frame(origin);
      float32OriginSearchAttempts++;
      if (candidateFrame.float32Check.valid) selectedFrame = candidateFrame;
      else if (candidateFrame.float32Check.reason === 'inverted-or-projected-degenerate-triangle') {
        enqueueFaceOrigins(candidateFrame.float32Check);
      }
    }
    if (selectedFrame) float32Frame = selectedFrame;
  }
  let { positionOrigin, float32Vertices, float32Polygons, float32HeightAt, float32Check } = float32Frame;
  let float32RepairEdgeFlips = 0, float32RepairCavityTriangulations = 0;
  if (!float32Check.valid && float32Check.reason === 'inverted-or-projected-degenerate-triangle' &&
      Number.isInteger(float32Check.details?.faceIndex)) {
    const originalFaces = faces.map(face => face.slice()), stateKey = stateFaces =>
      stateFaces.map(face => face.slice().sort((a, b) => a - b).join(':')).sort().join('|');
    const queue = [{ faces: originalFaces, depth: 0, edgePath: [], cavityCount: 0 }];
    const visited = new Set([stateKey(originalFaces)]);
    let expandedStates = 0, candidateFlipsTried = 0, repaired = null;
    const cavityCandidateDiagnostics = [];
    while (queue.length && expandedStates < MAX_FLOAT32_EDGE_FLIP_SEARCH_STATES && !repaired) {
      const state = queue.shift();
      expandedStates++;
      const stateCheck = validateMeshData(float32Vertices, state.faces, boundaryRings, float32Polygons,
        prepared.protectedEdges, float32HeightAt, lift, true, zeroAreaFaceValidationEdges,
        droppedCollinearFloat32.totalArea);
      if (stateCheck.valid) { repaired = { ...state, doubleCheck, float32Check: stateCheck }; break; }
      if (state.depth >= MAX_FLOAT32_EDGE_FLIP_SEARCH_DEPTH ||
          stateCheck.reason !== 'inverted-or-projected-degenerate-triangle' ||
          !Number.isInteger(stateCheck.details?.faceIndex)) continue;
      const failedFaceIndex = stateCheck.details.faceIndex, failedFace = state.faces[failedFaceIndex];
      const edges = edgeIncidences(state.faces), affectedFaces = new Set([failedFaceIndex]);
      for (let edge = 0; edge < failedFace.length; edge++) {
        const key = indexEdgeKey(failedFace[edge], failedFace[(edge + 1) % failedFace.length]);
        for (const owner of edges.get(key) || []) affectedFaces.add(owner.faceIndex);
      }
      const cavityRing = faceCavityBoundaryRing(affectedFaces, state.faces, edges);
      if (cavityRing) {
        const selectedVertices = new Set([...affectedFaces].flatMap(index => state.faces[index]));
        const boundaryVertices = new Set(cavityRing);
        const interiorVertices = [...selectedVertices].filter(index => !boundaryVertices.has(index));
        const constrainedInternalEdge = [...affectedFaces].some(index => state.faces[index].some((vertex, edge) => {
          const key = indexEdgeKey(vertex, state.faces[index][(edge + 1) % 3]);
          const localCount = (edges.get(key) || []).filter(owner => affectedFaces.has(owner.faceIndex)).length;
          return localCount === 2 && (prepared.protectedEdges.has(key) || zeroAreaFaceValidationEdges.has(key));
        }));
        const interiorUsedOutside = interiorVertices.some(vertex => state.faces.some((face, index) =>
          !affectedFaces.has(index) && face.includes(vertex)));
        if (!constrainedInternalEdge && !interiorUsedOutside) {
          const triangulations = triangulateCavityByError(cavityRing, vertices, heightAt, lift,
            prepared.protectedEdges) || [];
          let queuedCavities = 0;
          for (const triangulation of triangulations) {
            const candidateFaces = state.faces.filter((_, index) => !affectedFaces.has(index))
              .map(face => face.slice()).concat(triangulation.triangles.map(face => face.slice()));
            const candidateDoubleCheck = validateMeshData(vertices, candidateFaces, boundaryRings,
              [patch.polygon, ...(patch.holes || [])], prepared.protectedEdges, heightAt, lift, true,
              zeroAreaFaceValidationEdges, droppedCollinearFloat32.totalArea);
            const doubleOverlapValid = candidateDoubleCheck.valid && validateNoTriangleOverlaps(candidateFaces, vertices);
            if (!doubleOverlapValid) {
              if (limits.traceFloat32Failure === true && state.depth === 0 && cavityCandidateDiagnostics.length < 8) {
                cavityCandidateDiagnostics.push({ reason: 'double-validation', triangles: triangulation.triangles,
                  validation: candidateDoubleCheck, overlapValid: candidateDoubleCheck.valid ? false : null });
              }
              continue;
            }
            const candidateFloat32Check = validateMeshData(float32Vertices, candidateFaces, boundaryRings,
              float32Polygons, prepared.protectedEdges, float32HeightAt, lift, true,
              zeroAreaFaceValidationEdges, droppedCollinearFloat32.totalArea);
            const float32OverlapValid = candidateFloat32Check.valid && validateNoTriangleOverlaps(candidateFaces, float32Vertices);
            if (limits.traceFloat32Failure === true && state.depth === 0 && cavityCandidateDiagnostics.length < 8) {
              cavityCandidateDiagnostics.push({ reason: candidateFloat32Check.valid ?
                (float32OverlapValid ? 'valid' : 'float32-overlap') : 'float32-validation',
                triangles: triangulation.triangles, validation: candidateFloat32Check,
                overlapValid: float32OverlapValid });
            }
            const cavityStateKey = stateKey(candidateFaces);
            if (candidateFloat32Check.valid && float32OverlapValid) {
              repaired = { faces: candidateFaces, edgePath: state.edgePath,
                cavityCount: state.cavityCount + 1, doubleCheck: candidateDoubleCheck,
                float32Check: candidateFloat32Check };
              break;
            }
            if (candidateFloat32Check.reason !== 'inverted-or-projected-degenerate-triangle' ||
                visited.has(cavityStateKey) || queuedCavities >= 4) continue;
            visited.add(cavityStateKey);
            queue.push({ faces: candidateFaces, depth: state.depth + 1,
              edgePath: state.edgePath, cavityCount: state.cavityCount + 1 });
            queuedCavities++;
          }
        }
        if (repaired) break;
      }
      const candidateByEdge = new Map();
      for (const faceIndex of affectedFaces) {
        const diagnostics = { edges: [], candidates: [] };
        findBestRefinementEdgeFlip(faceIndex, state.faces, edges, vertices, heightAt, lift,
          prepared.protectedEdges, zeroAreaFaceValidationEdges, state.faces.map(() => []), diagnostics);
        for (const candidate of diagnostics.candidates) {
          const current = candidateByEdge.get(candidate.edgeKey);
          if (!current || candidate.improvement > current.improvement ||
              candidate.improvement === current.improvement && candidate.nextMaxError < current.nextMaxError) {
            candidateByEdge.set(candidate.edgeKey, candidate);
          }
        }
      }
      const candidates = [...candidateByEdge.values()].sort((a, b) => b.improvement - a.improvement ||
        a.nextMaxError - b.nextMaxError || a.maxEdge - b.maxEdge ||
        b.minimumAreaRatio - a.minimumAreaRatio || a.edgeKey.localeCompare(b.edgeKey));
      for (const candidate of candidates) {
        candidateFlipsTried++;
        const candidateFaces = state.faces.map(face => face.slice());
        candidateFaces[candidate.ownerFaceIndices[0]] = candidate.triangles[0].slice();
        candidateFaces[candidate.ownerFaceIndices[1]] = candidate.triangles[1].slice();
        const candidateDoubleCheck = validateMeshData(vertices, candidateFaces, boundaryRings,
          [patch.polygon, ...(patch.holes || [])], prepared.protectedEdges, heightAt, lift, true,
          zeroAreaFaceValidationEdges, droppedCollinearFloat32.totalArea);
        if (!candidateDoubleCheck.valid) continue;
        const candidateFloat32Check = validateMeshData(float32Vertices, candidateFaces, boundaryRings,
          float32Polygons, prepared.protectedEdges, float32HeightAt, lift, true,
          zeroAreaFaceValidationEdges, droppedCollinearFloat32.totalArea);
        const edgePath = [...state.edgePath, candidate.edgeKey];
        if (candidateFloat32Check.valid) {
          repaired = { faces: candidateFaces, edgePath, cavityCount: state.cavityCount,
            doubleCheck: candidateDoubleCheck, float32Check: candidateFloat32Check };
          break;
        }
        if (candidateFloat32Check.reason !== 'inverted-or-projected-degenerate-triangle') continue;
        const key = stateKey(candidateFaces);
        if (visited.has(key)) continue;
        visited.add(key);
        queue.push({ faces: candidateFaces, depth: state.depth + 1,
          edgePath, cavityCount: state.cavityCount });
      }
    }
    if (repaired) {
      faces.splice(0, faces.length, ...repaired.faces.map(face => face.slice()));
      doubleCheck = repaired.doubleCheck;
      float32Check = repaired.float32Check;
      float32RepairEdgeFlips = repaired.edgePath.length;
      float32RepairCavityTriangulations = repaired.cavityCount;
      if (limits.traceFloat32Failure === true) float32Check.float32RepairPath = {
        edgeFlips: repaired.edgePath, cavityTriangulations: repaired.cavityCount };
    } else if (limits.traceFloat32Failure === true) {
      float32Check.float32RepairSearch = { expandedStates, candidateFlipsTried, queuedStates: visited.size,
        cavityCandidates: cavityCandidateDiagnostics };
    }
  }
  if (!float32Check.valid) {
    const details = { ...float32Check, refinement: refinementDiagnostics() };
    if (limits.traceFloat32Failure === true && Number.isInteger(float32Check.details?.faceIndex)) {
      const face = faces[float32Check.details.faceIndex];
      if (face) {
        details.sourceDoubleTriangle = face.map(index => ({ index, point: vertices[index].point.slice(),
          y: vertices[index].y, section: vertices[index].section,
          boundaryRingIndex: boundaryRings.findIndex(ring => index >= ring.startIndex &&
            index < ring.startIndex + ring.count) }));
        details.float32Triangle = face.map(index => ({ index, point: float32Vertices[index].point.slice(),
          y: float32Vertices[index].y }));
        details.faceEdges = face.map((index, edge) => {
          const next = face[(edge + 1) % face.length], key = indexEdgeKey(index, next);
          return { key, length: distance(vertices[index].point, vertices[next].point),
            protectedSeam: prepared.protectedEdges.has(key),
            owners: edgeIncidences(faces).get(key)?.map(owner => ({ faceIndex: owner.faceIndex,
              opposite: faces[owner.faceIndex].find(vertexIndex => vertexIndex !== owner.a && vertexIndex !== owner.b) })) };
        });
        details.sourceDoubleProjectedDoubleArea = planarCross(...face.map(index => vertices[index].point));
        details.float32ProjectedDoubleArea = planarCross(...face.map(index => float32Vertices[index].point));
        const flipDiagnostics = { edges: [] }, edges = edgeIncidences(faces);
        details.localEdgeFlipCandidate = findBestRefinementEdgeFlip(float32Check.details.faceIndex, faces,
          edges, vertices, heightAt, lift, prepared.protectedEdges, zeroAreaFaceValidationEdges,
          faces.map(() => []), flipDiagnostics);
        details.localEdgeFlipChecks = flipDiagnostics.edges;
        const affectedFaces = new Set([float32Check.details.faceIndex]);
        for (let edge = 0; edge < face.length; edge++) {
          const key = indexEdgeKey(face[edge], face[(edge + 1) % face.length]);
          for (const owner of edges.get(key) || []) affectedFaces.add(owner.faceIndex);
        }
        const ring = faceCavityBoundaryRing(affectedFaces, faces, edges);
        const triangulations = ring ? triangulateCavityByError(ring, vertices, heightAt, lift,
          prepared.protectedEdges) || [] : [];
        details.localCavity = { faceIndices: [...affectedFaces], ring,
          triangulationCount: triangulations.length,
          candidateSummary: triangulations.slice(0, 8).map(candidate => ({ triangles: candidate.triangles,
            maxHeightError: candidate.maxHeightError, maxEdge: candidate.maxEdge,
            minimumAreaRatio: candidate.minimumAreaRatio })) };
      }
    }
    return fail(`invalid-float32-mesh:${float32Check.reason}`, details);
  }

  const renderable = buildRenderableMesh(vertices, faces, prepared.seamEdgeAssignments);
  if (!renderable.valid) return fail(renderable.reason);
  if (renderable.positions.some(value => !Number.isFinite(value)) || renderable.aRd.some(value => !Number.isFinite(value)) ||
      renderable.indices.some(index => !Number.isInteger(index) || index < 0 || index >= renderable.positions.length / 3)) {
    return fail('invalid-renderable-attributes');
  }
  const renderPositions = renderable.positions.map((value, index) => index % 3 === 0 ?
    Math.fround(value - positionOrigin[0]) : index % 3 === 2 ?
      Math.fround(value - positionOrigin[2]) : Math.fround(value));
  return { valid: true, ...renderable, renderPositions, positionOrigin,
    stats: { ...float32Check, refinementIterations: refinement.iteration,
      refinementIterationsRun: refinement.iterationsRun,
      refinementBoundaryEdgeSplits: refinement.boundaryEdgeSplits,
      requestedIterationLimit: refinement.requestedIterationLimit,
      effectiveIterationLimit: refinement.effectiveIterationLimit,
      refinementStopReason: refinement.stopReason,
      ...(limits.traceRefinement ? { refinementHistory: refinement.history?.slice(-8) || [] } : {}),
      refinementMaxHeightError: refinement.maxHeightError, doubleMaxHeightError: doubleCheck.maxHeightError,
      canonicalVertices: vertices.length, droppedCollinearFaces, seamProtectedEdges: prepared.protectedEdges.size,
      zeroAreaBackedUnusedBoundaryVertices: restored.zeroAreaBackedUnusedVertices || [],
      droppedCollinearFloat32, zeroAreaFaceBackedInteriorEdges: float32Check.zeroAreaFaceBackedInteriorEdges,
      float32RepairEdgeFlips, float32RepairCavityTriangulations,
      maxHeightError: float32Check.maxHeightError } };
}

// Render-only per-vertex half widths (see road-clearance.mjs); vertices are matched by coordinates.
function renderHalfWidthLookup(road) {
  if (!Array.isArray(road.renderHalfWidths)) return null;
  const map = new Map(road.p.map((point, i) => [`${point[0]},${point[1]}`, road.renderHalfWidths[i]]));
  return point => map.get(`${point[0]},${point[1]}`);
}

export function buildRoadRibbonRun(run, options = {}) {
  const fail = (reason, details = null) => ({ valid: false, reason, details,
    positions: [], renderPositions: [], positionOrigin: [0, 0, 0], aRd: [], indices: [], stats: { bendPatches: [] } });
  const points = run?.points;
  const halfWidth = options.halfWidth;
  const shoulder = options.shoulder ?? 0;
  const type = options.type ?? 1;
  const lift = options.lift ?? 0;
  const heightAt = options.heightAt || (() => 0);
  const triangulateShape = options.triangulateShape;
  if (!Array.isArray(points) || points.length < 2 || points.some(point => !finitePoint(point))) {
    return fail('invalid-road-ribbon-centerline');
  }
  if (!Number.isFinite(halfWidth) || halfWidth <= 0 || !Number.isFinite(shoulder) || shoulder < 0 ||
      !Number.isFinite(type) || !Number.isFinite(lift) || typeof heightAt !== 'function') {
    return fail('invalid-road-ribbon-options');
  }
  const along = Array.isArray(run.along) ? run.along : cumulativeLengths(points);
  if (along.length !== points.length || along.some((value, index) => !Number.isFinite(value) ||
      index > 0 && value < along[index - 1] - EPS)) return fail('invalid-road-ribbon-distance');
  for (let i = 0; i + 1 < points.length; i++) {
    if (distance(points[i], points[i + 1]) <= EPS) return fail('degenerate-road-ribbon-segment', { segmentIndex: i });
  }

  const columns = [-(halfWidth + shoulder), -halfWidth, 0, halfWidth, halfWidth + shoulder];
  const sections = [run.cutStart?.section, run.cutEnd?.section].filter(Boolean);
  const parameters = new Set([0, 0.25, 0.5, 0.75, 1]);
  const sharedSeamParameters = [...new Set((options.sharedSeamParameters || []).filter(parameter =>
    Number.isFinite(parameter) && parameter > 1e-9 && parameter < 1 - 1e-9))].sort((a, b) => a - b);
  if (sharedSeamParameters.length > MAX_JUNCTION_REFINEMENT_ITERATIONS) {
    return fail('road-ribbon-shared-seam-refinement-limit', {
      requestedParameters: sharedSeamParameters.length, limit: MAX_JUNCTION_REFINEMENT_ITERATIONS });
  }
  for (const parameter of sharedSeamParameters) {
    parameters.add(parameter);
    sections.forEach(section => insertSharedSectionParameter(section, parameter));
  }
  for (const section of sections) {
    if (!Array.isArray(section.ribbonPositions) || !Array.isArray(section.ribbonOffsets) ||
        !Array.isArray(section.ribbonParameters) || section.ribbonPositions.length < 5 ||
        section.ribbonOffsets.length !== section.ribbonPositions.length ||
        section.ribbonParameters.length !== section.ribbonPositions.length ||
        !Number.isFinite(section.along) || !Number.isFinite(section.halfWidth)) {
      return fail('invalid-road-ribbon-cut-section');
    }
    for (const parameter of section.ribbonParameters) {
      if (!Number.isFinite(parameter) || parameter < -EPS || parameter > 1 + EPS) return fail('invalid-road-ribbon-cut-parameter');
      parameters.add(Math.max(0, Math.min(1, parameter)));
    }
  }
  const sectionParameterSeeds = [...parameters].sort((a, b) => a - b);
  const offsetWith = (cols, parameter) => {
    const scaled = parameter * (cols.length - 1);
    const column = Math.min(cols.length - 2, Math.floor(scaled));
    const t = scaled - column;
    return cols[column] + (cols[column + 1] - cols[column]) * t;
  };
  const offsetAt = parameter => offsetWith(columns, parameter);
  const halfWidthAt = typeof options.halfWidthAt === 'function' ? options.halfWidthAt : null;
  const interpolateSection = (section, parameter) => {
    const samples = section.ribbonParameters;
    let i = samples.findIndex(value => Math.abs(value - parameter) <= 1e-9);
    if (i >= 0) return { point: section.ribbonPositions[i], offset: section.ribbonOffsets[i] };
    i = 1;
    while (i < samples.length && samples[i] < parameter) i++;
    if (i >= samples.length) return { point: section.ribbonPositions.at(-1), offset: section.ribbonOffsets.at(-1) };
    const lo = i - 1, t = (parameter - samples[lo]) / (samples[i] - samples[lo]);
    return { point: lerpPoint(section.ribbonPositions[lo], section.ribbonPositions[i], t),
      offset: section.ribbonOffsets[lo] + (section.ribbonOffsets[i] - section.ribbonOffsets[lo]) * t };
  };
  const crossSectionParameters = [sectionParameterSeeds[0]];
  for (let i = 0; i + 1 < sectionParameterSeeds.length; i++) {
    const start = sectionParameterSeeds[i], end = sectionParameterSeeds[i + 1];
    const nominalSpan = Math.abs(offsetAt(end) - offsetAt(start));
    const cutSectionSpan = sections.reduce((maximum, section) => Math.max(maximum,
      Math.abs(interpolateSection(section, end).offset - interpolateSection(section, start).offset)), 0);
    const steps = Math.max(1, Math.ceil(Math.max(nominalSpan, cutSectionSpan) / MAX_JUNCTION_EDGE_M));
    for (let step = 1; step <= steps; step++) {
      crossSectionParameters.push(start + (end - start) * step / steps);
    }
  }

  const rows = [];
  for (let i = 0; i < points.length; i++) {
    const section = i === 0 ? run.cutStart?.section : i === points.length - 1 ? run.cutEnd?.section : null;
    let rowPoints, rowOffsets, rowHalf = halfWidth;
    if (section) {
      const samples = crossSectionParameters.map(parameter => interpolateSection(section, parameter));
      rowPoints = samples.map(sample => sample.point.slice());
      rowOffsets = samples.map(sample => sample.offset);
    } else {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const length = Math.hypot(dx, dz) || 1;
      dx /= length; dz /= length;
      const normal = [-dz, dx];
      rowHalf = halfWidthAt?.(points[i]);
      if (!(rowHalf > 0)) rowHalf = halfWidth;
      const rowColumns = [-(rowHalf + shoulder), -rowHalf, 0, rowHalf, rowHalf + shoulder];
      rowOffsets = crossSectionParameters.map(parameter => offsetWith(rowColumns, parameter));
      rowPoints = rowOffsets.map(offset => [points[i][0] + normal[0] * offset,
        points[i][1] + normal[1] * offset]);
    }
    rows.push({ points: rowPoints, offsets: rowOffsets,
      along: section?.along ?? along[i], halfWidth: section?.halfWidth ?? rowHalf });
  }

  const positions = [], aRd = [];
  for (const row of rows) for (let column = 0; column < row.points.length; column++) {
    const [x, z] = row.points[column], y = heightAt(x, z) + lift;
    if (![x, y, z, row.offsets[column], row.along, row.halfWidth, type].every(Number.isFinite)) {
      return fail('non-finite-road-ribbon-attribute');
    }
    positions.push(x, y, z);
    aRd.push(row.offsets[column], row.along, row.halfWidth, type);
  }

  const badSegments = [];
  for (let segment = 0; segment + 1 < rows.length; segment++) {
    let invalid = false;
    for (let column = 0; column + 1 < crossSectionParameters.length; column++) {
      const previous = rows[segment].points, current = rows[segment + 1].points;
      const triangles = [[previous[column], previous[column + 1], current[column]],
        [previous[column + 1], current[column + 1], current[column]]];
      if (triangles.some(triangle => planarCross(...triangle) >= -1e-8)) invalid = true;
    }
    if (invalid) badSegments.push(segment);
  }

  let ranges = [];
  if (badSegments.length) {
    if (typeof triangulateShape !== 'function') return fail('ribbon-fold-without-triangulator', { badSegments });
    const seamAdjacentRun = points.length > MAX_ROAD_BEND_PATCH_POINTS && badSegments.length > 0 &&
      badSegments[0] <= 8 && along[badSegments[0]] - along[0] <= (halfWidth + shoulder) * 2 &&
      (!!run.cutStart?.section || !!run.cutEnd?.section);
    const clusterGap = Math.max(1, (halfWidth + shoulder) * (seamAdjacentRun ? 1 : 2));
    for (const segment of badSegments) {
      const previous = ranges.at(-1);
      if (previous && along[segment] - along[previous.lastBadSegment] <= clusterGap) {
        previous.hi = segment + 1;
        previous.lastBadSegment = segment;
        previous.badSegments.push(segment);
      } else ranges.push({ lo: segment, hi: segment + 1, lastBadSegment: segment,
        badSegments: [segment], mesh: null, failure: null });
    }
    for (const range of ranges) {
      // Give a folded corridor a small, fixed geometric context so its union is
      // defined by neighboring source segments. This seed does not depend on a
      // mesh failure; only measured missing-seam failures may grow it later.
      // Keep at least the first segment outside a junction-owned seam when the
      // fold begins immediately after a cut; the local bend and junction meshes
      // then meet at their original shared section instead of competing for it.
      const contextSegments = seamAdjacentRun ? 1 : 2;
      let remaining = Math.min(contextSegments * 2, Math.max(0, MAX_ROAD_BEND_PATCH_POINTS - (range.hi - range.lo)));
      const leftAvailable = Math.max(0, range.lo - (seamAdjacentRun && run.cutStart?.section ? 1 : 0));
      const left = Math.min(contextSegments, leftAvailable, Math.ceil(remaining / 2));
      range.lo -= left;
      remaining -= left;
      const rightContextLimit = seamAdjacentRun ? 1 : 2;
      const right = Math.min(rightContextLimit, points.length - 1 - range.hi, remaining);
      range.hi += right;
    }

    const buildPatch = range => {
      if (range.hi - range.lo > MAX_ROAD_BEND_PATCH_POINTS) return { valid: false, reason: 'bend-patch-span-limit' };
      const corridorPolygons = [];
      for (let segment = range.lo; segment < range.hi; segment++) {
        const dx = points[segment + 1][0] - points[segment][0];
        const dz = points[segment + 1][1] - points[segment][1];
        const length = Math.hypot(dx, dz);
        if (length <= EPS) return { valid: false, reason: 'degenerate-bend-patch-segment' };
        const normal = [-dz / length, dx / length];
        const segmentSection = index => crossSectionParameters.map(parameter => {
          const offset = offsetAt(parameter);
          return [points[index][0] + normal[0] * offset, points[index][1] + normal[1] * offset];
        });
        const start = segment === range.lo ? rows[segment].points : segmentSection(segment);
        const end = segment + 1 === range.hi ? rows[segment + 1].points : segmentSection(segment + 1);
        const polygon = [start[0], end[0], end.at(-1), start.at(-1)];
        if (Math.abs(polygonArea(polygon)) <= 1e-8) return { valid: false, reason: 'degenerate-bend-corridor' };
        corridorPolygons.push(polygon);
      }
      const unionDiagnostics = { includeInputs: options.tracePolygonUnion === true };
      let boundaries = polygonUnionBoundary(corridorPolygons, unionDiagnostics);
      const unpartitionedBoundaries = options.meshLimits?.tracePolygonUnion === true ?
        boundaries.map(loop => loop.map(point => point.slice())) : null;
      let seamClippedStart = false, seamClippedEnd = false, seamClippedArea = 0;
      const bendSeamClips = [];
      const clipAtSeam = (point, tangent, keepForward) => {
        const previousArea = boundaries.reduce((sum, loop) => sum + polygonArea(loop), 0);
        const clipped = clipPolygonLoopsToHalfPlane(boundaries, point, tangent, keepForward);
        if (!clipped.valid) return clipped;
        boundaries = clipped.loops;
        const nextArea = boundaries.reduce((sum, loop) => sum + polygonArea(loop), 0);
        seamClippedArea += Math.max(0, previousArea - nextArea);
        return { valid: true };
      };
      const adjacentStartRange = seamAdjacentRun && ranges.some(other => other !== range && other.hi === range.lo);
      const adjacentEndRange = seamAdjacentRun && ranges.some(other => other !== range && other.lo === range.hi);
      const needsStartPartition = seamAdjacentRun && range.lo === 0 && !!run.cutStart?.section || adjacentStartRange;
      const needsEndPartition = seamAdjacentRun && range.hi === points.length - 1 && !!run.cutEnd?.section || adjacentEndRange;
      const tangentAtRow = index => {
        const section = rows[index].points, across = [section.at(-1)[0] - section[0][0],
          section.at(-1)[1] - section[0][1]];
        let tangent = [across[1], -across[0]];
        const forward = [points[Math.min(points.length - 1, index + 1)][0] -
          points[Math.max(0, index - 1)][0], points[Math.min(points.length - 1, index + 1)][1] -
          points[Math.max(0, index - 1)][1]];
        if (tangent[0] * forward[0] + tangent[1] * forward[1] < 0) tangent = [-tangent[0], -tangent[1]];
        return tangent;
      };
      if (needsStartPartition && points.length > 1) {
        const tangent = tangentAtRow(range.lo);
        const clipped = clipAtSeam(points[range.lo], tangent, true);
        if (!clipped.valid) return { valid: false, reason: 'bend-start-seam-partition-failed', details: clipped };
        seamClippedStart = true;
        bendSeamClips.push({ point: points[range.lo], tangent, keepForward: true });
      }
      if (needsEndPartition && points.length > 1) {
        const tangent = tangentAtRow(range.hi);
        const clipped = clipAtSeam(points[range.hi], tangent, false);
        if (!clipped.valid) return { valid: false, reason: 'bend-end-seam-partition-failed', details: clipped };
        seamClippedEnd = true;
        bendSeamClips.push({ point: points[range.hi], tangent, keepForward: false });
      }
      let filledMicroholeArea = 0;
      let filledMicroholes = [];
      let preservedHoles = [];
      const loopDiagnostics = () => boundaries.map(loop => {
        const extent = polygonBounds(loop);
        const signedArea = polygonArea(loop), area = Math.abs(signedArea), perimeter = loop.reduce((sum, point, index) =>
          sum + distance(point, loop[(index + 1) % loop.length]), 0);
        return { role: signedArea > 0 ? 'outer' : 'hole', signedArea, area, perimeter,
          effectiveWidth: perimeter > 0 ? 2 * area / perimeter : Infinity,
          bounds: extent, maxSpan: Math.hypot(extent.maxX - extent.minX, extent.maxZ - extent.minZ) };
      });
      if (!boundaries.length && unionDiagnostics.reason) {
        return { valid: false, reason: 'bend-polygon-union-failed', details: unionDiagnostics };
      }
      const outerLoops = boundaries.filter(loop => polygonArea(loop) > 0);
      const holeLoops = boundaries.filter(loop => polygonArea(loop) < 0);
      if (outerLoops.length !== 1 || outerLoops.length + holeLoops.length !== boundaries.length) {
        return { valid: false, reason: 'bend-union-not-single-loop', loopCount: boundaries.length,
          outerLoopCount: outerLoops.length, loops: loopDiagnostics() };
      }
      const polygon = outerLoops[0];
      const holeTopologyIssue = polygonRegionIssue(polygon, holeLoops);
      if (holeTopologyIssue) return { valid: false, reason: 'bend-union-invalid-hole-topology', details: holeTopologyIssue,
        loops: loopDiagnostics() };
      const holeMetrics = holeLoops.map(hole => {
          const extent = polygonBounds(hole), area = Math.abs(polygonArea(hole));
          const perimeter = hole.reduce((sum, point, index) =>
            sum + distance(point, hole[(index + 1) % hole.length]), 0);
          return { area, perimeter, effectiveWidth: perimeter > 0 ? 2 * area / perimeter : Infinity,
            bounds: extent, maxSpan: Math.hypot(extent.maxX - extent.minX, extent.maxZ - extent.minZ),
            points: hole.map(point => point.slice()) };
      });
      preservedHoles = [];
      for (let i = 0; i < holeLoops.length; i++) {
        const hole = holeMetrics[i];
        const microscopic = hole.area <= MAX_ROAD_BEND_MICROHOLE_AREA_M2 &&
          hole.maxSpan <= MAX_ROAD_BEND_MICROHOLE_SPAN_M &&
          hole.effectiveWidth <= MAX_ROAD_BEND_MICROHOLE_EFFECTIVE_WIDTH_M;
        if (microscopic) {
          filledMicroholeArea += hole.area;
          filledMicroholes.push(hole);
        } else {
          preservedHoles.push(hole);
        }
      }
      const exactHoles = holeLoops.filter((_, index) => preservedHoles.includes(holeMetrics[index]));
      if (options.meshLimits?.tracePolygonUnion === true) return { valid: false,
        reason: 'trace-bend-seam-partition', details: { range: [range.lo, range.hi], badSegments: range.badSegments,
          needsStartPartition, needsEndPartition, seamClippedStart, seamClippedEnd, seamClippedArea,
          loops: boundaries.map(loop => ({ area: polygonArea(loop), points: loop })),
          seamChecks: { start: sectionBoundaryDiagnostics({ positions: rows[range.lo].points }, polygon),
            end: sectionBoundaryDiagnostics({ positions: rows[range.hi].points }, polygon) },
          endPartitionAlternatives: [false, true].map(keepForward => {
            const alternative = clipPolygonLoopsToHalfPlane(unpartitionedBoundaries, points[range.hi],
              tangentAtRow(range.hi), keepForward);
            const alternativeOuter = alternative.loops?.filter(loop => polygonArea(loop) > 0) || [];
            return { keepForward, valid: alternative.valid, outerCount: alternativeOuter.length,
              boundary: alternativeOuter.length === 1 ? sectionBoundaryDiagnostics({
                positions: rows[range.hi].points }, alternativeOuter[0]) : null };
          }),
          clipOrders: [[range.lo, range.hi], [range.hi, range.lo]].map(order => {
            let loops = unpartitionedBoundaries.map(loop => loop.map(point => point.slice()));
            for (const index of order) {
              const start = index === range.lo, point = points[index], tangent = tangentAtRow(index);
              const result = clipPolygonLoopsToHalfPlane(loops, point, tangent, start);
              if (!result.valid) return { order, reason: result.reason };
              loops = result.loops;
            }
            const outer = loops.filter(loop => polygonArea(loop) > 0);
            return { order, outerCount: outer.length,
              startValid: outer.length === 1 ? sectionBoundaryDiagnostics({ positions: rows[range.lo].points }, outer[0]).valid : false,
              endValid: outer.length === 1 ? sectionBoundaryDiagnostics({ positions: rows[range.hi].points }, outer[0]).valid : false };
          }), sideVariants: [false, true].flatMap(startSide => [false, true].map(endSide => {
            const first = clipPolygonLoopsToHalfPlane(unpartitionedBoundaries, points[range.lo],
              tangentAtRow(range.lo), startSide);
            if (!first.valid) return { startSide, endSide, reason: first.reason };
            const second = clipPolygonLoopsToHalfPlane(first.loops, points[range.hi], tangentAtRow(range.hi), endSide);
            if (!second.valid) return { startSide, endSide, reason: second.reason };
            const outer = second.loops.filter(loop => polygonArea(loop) > 0);
            return { startSide, endSide, outerCount: outer.length,
              startValid: outer.length === 1 ? sectionBoundaryDiagnostics({ positions: rows[range.lo].points }, outer[0]).valid : false,
              endValid: outer.length === 1 ? sectionBoundaryDiagnostics({ positions: rows[range.hi].points }, outer[0]).valid : false };
          })) } };
      const inRetainedBendRegion = point => bendSeamClips.every(clip => {
        const length = Math.hypot(clip.tangent[0], clip.tangent[1]);
        const along = ((point[0] - clip.point[0]) * clip.tangent[0] +
          (point[1] - clip.point[1]) * clip.tangent[1]) / length;
        return (clip.keepForward ? along : -along) >= -1e-6;
      });
      const covered = corridorPolygons.every(corridor => {
        const centroid = corridor.reduce((sum, point) => [sum[0] + point[0] / corridor.length,
          sum[1] + point[1] / corridor.length], [0, 0]);
        const samples = [...corridor, centroid];
        for (const clip of bendSeamClips) {
          const length = Math.hypot(clip.tangent[0], clip.tangent[1]);
          const signedDistance = point => {
            const along = ((point[0] - clip.point[0]) * clip.tangent[0] +
              (point[1] - clip.point[1]) * clip.tangent[1]) / length;
            return clip.keepForward ? along : -along;
          };
          for (let edge = 0; edge < corridor.length; edge++) {
            const a = corridor[edge], b = corridor[(edge + 1) % corridor.length];
            const from = signedDistance(a), to = signedDistance(b);
            if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
              const t = from / (from - to);
              samples.push(lerpPoint(a, b, t));
            }
          }
        }
        return samples.filter(inRetainedBendRegion).every(point =>
          pointInPolygonRegionOrBoundary(point, polygon, exactHoles));
      });
      if (!covered) return { valid: false, reason: 'bend-union-coverage-mismatch' };
      const startSection = { positions: rows[range.lo].points };
      const endSection = { positions: rows[range.hi].points };
      const validateStartBoundary = range.lo > 0 || !!run.cutStart?.section;
      const validateEndBoundary = range.hi < points.length - 1 || !!run.cutEnd?.section;
      const startBoundary = sectionBoundaryDiagnostics(startSection, polygon);
      const endBoundary = sectionBoundaryDiagnostics(endSection, polygon);
      const missingStart = validateStartBoundary && !startBoundary.valid;
      const missingEnd = validateEndBoundary && !endBoundary.valid;
      if (missingStart || missingEnd) return { valid: false, reason: 'bend-cut-not-on-boundary',
        missingStart, missingEnd, range: [range.lo, range.hi],
        checkedBoundaries: { start: validateStartBoundary, end: validateEndBoundary },
        sections: { start: rows[range.lo].points.map(point => point.slice()),
          end: rows[range.hi].points.map(point => point.slice()) },
        boundaryGaps: { start: startBoundary.missingSegments, end: endBoundary.missingSegments } };

      const makeSection = row => ({ ribbonPositions: row.points.map(point => point.slice()),
        ribbonOffsets: row.offsets.slice(), ribbonParameters: crossSectionParameters.slice(),
        along: row.along, halfWidth: row.halfWidth, attributeClass: type });
      const attributesAt = point => {
        let bestDistanceSq = Infinity, best = null;
        for (let segment = range.lo; segment < range.hi; segment++) {
          const start = points[segment], end = points[segment + 1];
          const dx = end[0] - start[0], dz = end[1] - start[1], lengthSq = dx * dx + dz * dz;
          if (lengthSq <= EPS) continue;
          const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dz) / lengthSq));
          const projected = [start[0] + dx * t, start[1] + dz * t];
          const distanceSq = (point[0] - projected[0]) ** 2 + (point[1] - projected[1]) ** 2;
          if (distanceSq >= bestDistanceSq) continue;
          const length = Math.sqrt(lengthSq);
          const signedOffset = (point[0] - projected[0]) * -dz / length +
            (point[1] - projected[1]) * dx / length;
          bestDistanceSq = distanceSq;
          best = [signedOffset, along[segment] + (along[segment + 1] - along[segment]) * t,
            halfWidth, type];
        }
        return best || [0, rows[range.lo].along, halfWidth, type];
      };
      const firstTangent = [points[range.lo + 1][0] - points[range.lo][0],
        points[range.lo + 1][1] - points[range.lo][1]];
      const patch = { nodeId: `ribbon-bend-${range.lo}-${range.hi}`, center: points[range.lo], polygon, holes: exactHoles,
        cuts: [
          ...(validateStartBoundary ? [{ section: makeSection(rows[range.lo]) }] : []),
          ...(validateEndBoundary ? [{ section: makeSection(rows[range.hi]) }] : []),
        ],
        referenceTangent: firstTangent, referenceAlong: rows[range.lo].along,
        textureHalfWidth: halfWidth + shoulder + 1, attributeClass: type, attributesAt };
      const meshLimits = { ...(options.meshLimits || {}),
        maxIterations: Math.max(MAX_JUNCTION_REFINEMENT_ITERATIONS, options.meshLimits?.maxIterations || 0, 64) };
      const mesh = createJunctionMesh(patch, heightAt, lift, triangulateShape, meshLimits);
      if (mesh?.valid && (seamClippedStart || seamClippedEnd)) mesh.stats = { ...mesh.stats,
        bendSeamClippedStart: seamClippedStart, bendSeamClippedEnd: seamClippedEnd,
        bendSeamClippedArea: seamClippedArea };
      const sharedSeamParameters = [];
      if (!mesh?.valid && ['degenerate-refinement-triangle', 'dem-refinement-no-improvement',
        'refinement-cycle-detected'].includes(mesh?.reason)) {
        const failedTriangles = mesh.details?.failedTriangles || [], vertexPoints = new Map();
        for (const failed of failedTriangles) for (let index = 0; index < failed.indices?.length; index++) {
          vertexPoints.set(failed.indices[index], failed.points[index]);
        }
        // A stalled fan can preserve a seam crossing a DEM facet just as a
        // degenerate fan does. Request a shared ribbon/patch split, never a
        // unilateral change to the protected patch boundary.
        for (const vertex of mesh.details?.parentFace || []) vertexPoints.set(vertex.index, vertex.point);
        const parentFace = failedTriangles[0]?.parentFace || mesh.details?.parentFace?.map(vertex => vertex.index);
        for (let edgeIndex = 0; edgeIndex < (parentFace?.length || 1); edgeIndex++) {
          const start = parentFace && vertexPoints.get(parentFace[edgeIndex]);
          const end = parentFace && vertexPoints.get(parentFace[(edgeIndex + 1) % parentFace.length]);
          if (parentFace && (!start || !end)) continue;
          for (const cut of patch.cuts) {
            const section = cut.section;
            for (let index = 0; index + 1 < section.ribbonPositions.length; index++) {
              const sectionStart = section.ribbonPositions[index], sectionEnd = section.ribbonPositions[index + 1];
              const matchesForward = !parentFace || distance(start, sectionStart) <= 1e-6 && distance(end, sectionEnd) <= 1e-6;
              const matchesReverse = !parentFace || distance(start, sectionEnd) <= 1e-6 && distance(end, sectionStart) <= 1e-6;
              if (!matchesForward && !matchesReverse) continue;
              const midpoint = lerpPoint(sectionStart, sectionEnd, 0.5);
              const startHeight = heightAt(sectionStart[0], sectionStart[1]) + lift;
              const endHeight = heightAt(sectionEnd[0], sectionEnd[1]) + lift;
              const midpointHeight = heightAt(midpoint[0], midpoint[1]) + lift;
              const seamError = Math.abs((startHeight + endHeight) / 2 - midpointHeight);
              if (Number.isFinite(seamError) && seamError > MAX_JUNCTION_DEM_ERROR_M + 1e-9) {
                sharedSeamParameters.push((section.ribbonParameters[index] +
                  section.ribbonParameters[index + 1]) / 2);
              }
            }
          }
        }
      }
          if (mesh?.valid && (filledMicroholeArea > 0 || preservedHoles.length || unionDiagnostics.removedBacktracks)) {
        mesh.stats = { ...mesh.stats, filledMicroholeArea, filledMicroholes,
          preservedHoleCount: preservedHoles.length, preservedHoles,
          removedBoundaryBacktracks: unionDiagnostics.removedBacktracks || 0,
          removedBacktrackAreaDelta: unionDiagnostics.removedBacktrackAreaDelta || 0 };
      }
      return mesh?.valid ? { valid: true, mesh } :
        { valid: false, reason: mesh?.reason || 'bend-mesh-invalid', stats: mesh?.stats || null,
          details: mesh?.details || mesh?.stats || null,
          sharedSeamParameters: [...new Set(sharedSeamParameters)] };
    };

    const mergeOverlappingRanges = source => {
      const sorted = source.slice().sort((a, b) => a.lo - b.lo);
      const merged = [];
      for (const range of sorted) {
        const previous = merged.at(-1);
        if (!previous || range.lo >= previous.hi) { merged.push(range); continue; }
        previous.hi = Math.max(previous.hi, range.hi);
        previous.lastBadSegment = range.lastBadSegment;
        previous.badSegments.push(...range.badSegments);
        previous.mesh = null;
        previous.failure = null;
      }
      return merged;
    };

    ranges = mergeOverlappingRanges(ranges);
    let resolved = false;
    for (let pass = 0; pass < points.length * 2; pass++) {
      const unresolved = [];
      for (const range of ranges) {
        if (range.mesh) continue;
        const result = buildPatch(range);
        if (result.valid) range.mesh = result.mesh;
        else { range.failure = result; unresolved.push(range); }
      }
      if (!unresolved.length) { resolved = true; break; }
      const requestedSeamParameters = [...new Set(unresolved.flatMap(range =>
        range.failure?.sharedSeamParameters || []))];
      const newSeamParameters = requestedSeamParameters.filter(parameter =>
        !crossSectionParameters.some(existing => Math.abs(existing - parameter) <= 1e-9));
      if (newSeamParameters.length) {
        const nextParameters = [...new Set([...sharedSeamParameters, ...newSeamParameters])].sort((a, b) => a - b);
        if (nextParameters.length > MAX_JUNCTION_REFINEMENT_ITERATIONS) {
          return fail('road-ribbon-shared-seam-refinement-limit', {
            requestedParameters: nextParameters.length, limit: MAX_JUNCTION_REFINEMENT_ITERATIONS,
            rejectedRanges: unresolved.map(range => [range.lo, range.hi]) });
        }
        return buildRoadRibbonRun(run, { ...options, sharedSeamParameters: nextParameters });
      }
      let expanded = false;
      for (const range of unresolved) {
        if (range.failure?.reason !== 'bend-cut-not-on-boundary') continue;
        if (range.hi - range.lo >= MAX_ROAD_BEND_PATCH_POINTS) {
          const missingStart = range.failure.missingStart;
          const missingEnd = range.failure.missingEnd;
          const canReleaseStart = missingStart && range.lo === 0 && !!run.cutStart?.section;
          const canReleaseEnd = missingEnd && range.hi === points.length - 1 && !!run.cutEnd?.section;
          if (canReleaseStart || canReleaseEnd) {
            const sharedCutParameters = [...(options.sharedSeamParameters || [])];
            for (const [isStart, cut] of [[true, run.cutStart], [false, run.cutEnd]]) {
              if (isStart && !canReleaseStart || !isStart && !canReleaseEnd || !cut?.section) continue;
              const section = cut.section;
              const ribbonPositions = section.ribbonPositions || section.positions;
              const ribbonParameters = section.ribbonParameters;
              for (let column = 0; column + 1 < ribbonPositions.length; column++) {
                const midpoint = lerpPoint(ribbonPositions[column], ribbonPositions[column + 1], 0.5);
                const startHeight = heightAt(ribbonPositions[column][0], ribbonPositions[column][1]) + lift;
                const endHeight = heightAt(ribbonPositions[column + 1][0], ribbonPositions[column + 1][1]) + lift;
                const midpointHeight = heightAt(midpoint[0], midpoint[1]) + lift;
                const error = Math.abs((startHeight + endHeight) / 2 - midpointHeight);
                if (Number.isFinite(error) && error > MAX_JUNCTION_DEM_ERROR_M + 1e-9) {
                  sharedCutParameters.push((ribbonParameters[column] + ribbonParameters[column + 1]) / 2);
                }
              }
            }
            const newSharedParameters = [...new Set(sharedCutParameters)].filter(parameter =>
              !(options.sharedSeamParameters || []).some(current => Math.abs(current - parameter) <= 1e-9));
            if (newSharedParameters.length) {
              const nextParameters = [...new Set([...(options.sharedSeamParameters || []), ...newSharedParameters])]
                .sort((a, b) => a - b);
              if (nextParameters.length > MAX_JUNCTION_REFINEMENT_ITERATIONS) return fail(
                'road-ribbon-shared-seam-refinement-limit', { requestedParameters: nextParameters.length,
                  limit: MAX_JUNCTION_REFINEMENT_ITERATIONS, rejectedRanges: unresolved.map(item => [item.lo, item.hi]) });
              return buildRoadRibbonRun(run, { ...options, sharedSeamParameters: nextParameters });
            }
          }
          continue;
        }
        const missingStart = range.failure.missingStart, missingEnd = range.failure.missingEnd;
        const canExpandLeft = missingStart && range.lo > 0;
        const canExpandRight = missingEnd && range.hi < points.length - 1;
        if (!canExpandLeft && !canExpandRight) continue;
        let changed = false;
        if (range.failure?.reason === 'bend-cut-not-on-boundary') {
          // Expand each repairable local edge independently. A true run endpoint
          // remains a junction-owned seam and is handled transactionally below.
          if (missingStart && canExpandLeft) { range.lo--; changed = true; }
          if (missingEnd && range.hi - range.lo < MAX_ROAD_BEND_PATCH_POINTS) {
            if (canExpandRight) { range.hi++; changed = true; }
          }
        } else if (canExpandLeft && canExpandRight && range.hi - range.lo + 2 <= MAX_ROAD_BEND_PATCH_POINTS) {
          range.lo--;
          range.hi++;
          changed = true;
        } else if (canExpandLeft && (range.hi - range.lo >= MAX_ROAD_BEND_PATCH_POINTS || !canExpandRight)) {
          range.lo--;
          changed = true;
        } else if (canExpandRight) {
          range.hi++;
          changed = true;
        }
        if (!changed) continue;
        range.mesh = null;
        expanded = true;
      }
      ranges = mergeOverlappingRanges(ranges);
      if (!expanded) break;
    }
    if (!resolved) {
      const rejected = ranges.find(range => !range.mesh);
      return fail('road-ribbon-bend-patch-rejected', { range: rejected && { startIndex: rejected.lo,
        endIndex: rejected.hi, badSegments: rejected.badSegments, cause: rejected.failure } });
    }
  }

  const patchedSegments = new Set();
  for (const range of ranges) for (let segment = range.lo; segment < range.hi; segment++) patchedSegments.add(segment);
  const indices = [];
  const rowSize = crossSectionParameters.length;
  for (let segment = 0; segment + 1 < rows.length; segment++) {
    if (patchedSegments.has(segment)) continue;
    for (let column = 0; column + 1 < rowSize; column++) {
      const previous = segment * rowSize + column, current = previous + rowSize;
      indices.push(previous, previous + 1, current, previous + 1, current + 1, current);
    }
  }
  const finalPositions = positions.slice(), finalAttributes = aRd.slice(), finalIndices = indices.slice();
  for (const range of ranges) {
    const base = finalPositions.length / 3;
    finalPositions.push(...range.mesh.positions);
    finalAttributes.push(...range.mesh.aRd);
    for (const index of range.mesh.indices) finalIndices.push(base + index);
  }

  let invalidTriangles = 0;
  for (let i = 0; i < finalIndices.length; i += 3) {
    const a = finalIndices[i] * 3, b = finalIndices[i + 1] * 3, c = finalIndices[i + 2] * 3;
    if (planarCross([finalPositions[a], finalPositions[a + 2]], [finalPositions[b], finalPositions[b + 2]],
      [finalPositions[c], finalPositions[c + 2]]) >= -1e-8) invalidTriangles++;
  }
  if (invalidTriangles) return fail('road-ribbon-invalid-after-bend-replacement', { invalidTriangles });
  const renderBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let index = 0; index < finalPositions.length; index += 3) {
    renderBounds.minX = Math.min(renderBounds.minX, finalPositions[index]);
    renderBounds.maxX = Math.max(renderBounds.maxX, finalPositions[index]);
    renderBounds.minZ = Math.min(renderBounds.minZ, finalPositions[index + 2]);
    renderBounds.maxZ = Math.max(renderBounds.maxZ, finalPositions[index + 2]);
  }
  const defaultPositionOrigin = [(renderBounds.minX + renderBounds.maxX) / 2, 0,
    (renderBounds.minZ + renderBounds.maxZ) / 2];
  const renderFrameAt = positionOrigin => {
    const renderPositions = finalPositions.map((value, index) => index % 3 === 0 ?
      Math.fround(value - positionOrigin[0]) : index % 3 === 2 ?
        Math.fround(value - positionOrigin[2]) : Math.fround(value));
    let invalidFloat32Triangles = 0, firstInvalidFaceIndex = null;
    const invalidFaceIndices = [];
    const invalidFloat32FaceDetails = options.meshLimits?.traceFloat32Failure === true ? [] : null;
    for (let i = 0; i < finalIndices.length; i += 3) {
      const a = finalIndices[i] * 3, b = finalIndices[i + 1] * 3, c = finalIndices[i + 2] * 3;
      const projected = (renderPositions[b] - renderPositions[a]) * (renderPositions[c + 2] - renderPositions[a + 2]) -
        (renderPositions[b + 2] - renderPositions[a + 2]) * (renderPositions[c] - renderPositions[a]);
      if (!Number.isFinite(projected) || projected >= -1e-8) {
        invalidFloat32Triangles++;
        if (firstInvalidFaceIndex == null) firstInvalidFaceIndex = i / 3;
        if (invalidFaceIndices.length < 8) invalidFaceIndices.push(i / 3);
        if (invalidFloat32FaceDetails && invalidFloat32FaceDetails.length < 8) {
          const indices = finalIndices.slice(i, i + 3), offsets = indices.map(index => index * 3);
          const precisePoints = offsets.map(offset => [finalPositions[offset], finalPositions[offset + 2]]);
          const renderedPoints = offsets.map(offset => [renderPositions[offset], renderPositions[offset + 2]]);
          invalidFloat32FaceDetails.push({ faceIndex: i / 3, vertexIndices: indices,
            precisePoints, renderedPoints,
            preciseProjectedDoubleArea: planarCross(...precisePoints), float32ProjectedDoubleArea: projected,
            edgeLengths: [distance(precisePoints[0], precisePoints[1]), distance(precisePoints[1], precisePoints[2]),
              distance(precisePoints[2], precisePoints[0])] });
        }
      }
    }
    return { positionOrigin, renderPositions, invalidFloat32Triangles, firstInvalidFaceIndex,
      invalidFaceIndices,
      ...(invalidFloat32FaceDetails ? { invalidFloat32FaceDetails } : {}) };
  };
  let renderFrame = renderFrameAt(defaultPositionOrigin), float32OriginSearchAttempts = 0;
  const float32OriginSearchTrace = options.meshLimits?.traceFloat32Failure === true ? [] : null;
  if (renderFrame.invalidFloat32Triangles) {
    const originKey = origin => `${origin[0].toPrecision(17)}:${origin[2].toPrecision(17)}`;
    const queuedOrigins = [], seenOrigins = new Set([originKey(defaultPositionOrigin)]);
    const enqueueOriginsForFace = faceIndex => {
      if (!Number.isInteger(faceIndex)) return;
      const indices = finalIndices.slice(faceIndex * 3, faceIndex * 3 + 3);
      if (indices.length !== 3) return;
      const points = indices.map(index => [finalPositions[index * 3], finalPositions[index * 3 + 2]]);
      const candidates = [...points,
        [points.reduce((sum, point) => sum + point[0], 0) / 3,
          points.reduce((sum, point) => sum + point[1], 0) / 3],
        ...points.map((point, index) => {
          const next = points[(index + 1) % points.length];
          return [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
        }),
        ...points.flatMap(point => [[0.1, -0.1], [-0.1, 0.1], [0.1, 0.1], [-0.1, -0.1]]
          .map(([dx, dz]) => [point[0] + dx, point[1] + dz]))];
      for (const [x, z] of candidates) {
        const origin = [x, 0, z], key = originKey(origin);
        if (seenOrigins.has(key)) continue;
        seenOrigins.add(key);
        queuedOrigins.push(origin);
      }
    };
    const enqueueOriginsForFrame = frame => {
      for (const faceIndex of frame.invalidFaceIndices) enqueueOriginsForFace(faceIndex);
    };
    enqueueOriginsForFrame(renderFrame);
    let repairedFrame = null, bestFrame = renderFrame;
    while (queuedOrigins.length && float32OriginSearchAttempts < 64 && !repairedFrame) {
      const candidateOrigin = queuedOrigins.shift();
      const candidate = renderFrameAt(candidateOrigin);
      float32OriginSearchAttempts++;
      if (candidate.invalidFloat32Triangles < bestFrame.invalidFloat32Triangles) bestFrame = candidate;
      float32OriginSearchTrace?.push({ positionOrigin: candidate.positionOrigin,
        invalidFloat32Triangles: candidate.invalidFloat32Triangles,
        firstInvalidFaceIndex: candidate.firstInvalidFaceIndex });
      if (!candidate.invalidFloat32Triangles) repairedFrame = candidate;
      else enqueueOriginsForFrame(candidate);
    }
    renderFrame = repairedFrame || bestFrame;
  }
  let float32RepairEdgeFlips = 0, float32RepairSearchStates = 0;
  if (renderFrame.invalidFloat32Triangles) {
    const frameVertices = Array.from({ length: finalPositions.length / 3 }, (_, index) => ({
      point: [finalPositions[index * 3], finalPositions[index * 3 + 2]],
      y: finalPositions[index * 3 + 1], rd: finalAttributes.slice(index * 4, index * 4 + 4), section: false,
    }));
    const facesFromIndices = indices => Array.from({ length: indices.length / 3 }, (_, index) =>
      indices.slice(index * 3, index * 3 + 3));
    const projectedArea = (face, frame) => planarCross(...face.map(index => {
      const offset = index * 3;
      return [frame.renderPositions[offset], frame.renderPositions[offset + 2]];
    }));
    const invalidFaceCount = (faces, frame) => faces.reduce((count, face) =>
      count + Number(!Number.isFinite(projectedArea(face, frame)) || projectedArea(face, frame) >= -1e-8), 0);
    const validReplacement = (face, frame) => {
      const points = face.map(index => frameVertices[index].point);
      if (planarCross(...points) >= -MIN_REFINEMENT_DOUBLE_AREA) return false;
      const edgeLengths = [distance(points[0], points[1]), distance(points[1], points[2]),
        distance(points[2], points[0])];
      if (Math.max(...edgeLengths) > MAX_JUNCTION_EDGE_M + 1e-6) return false;
      return triangleHeightError(face, frameVertices, heightAt, lift, new Set()) <= MAX_JUNCTION_DEM_ERROR_M + 1e-6 &&
        projectedArea(face, frame) < -1e-8;
    };
    const initialFaces = facesFromIndices(finalIndices);
    const faceStateKey = faces => faces.map(face => face.slice().sort((a, b) => a - b).join(':'))
      .sort().join('|');
    const queue = [{ faces: initialFaces, depth: 0 }], seen = new Set([faceStateKey(initialFaces)]);
    let repairedFaces = null;
    while (queue.length && float32RepairSearchStates < 256 && !repairedFaces) {
      const state = queue.shift();
      float32RepairSearchStates++;
      const frame = renderFrameAt(renderFrame.positionOrigin);
      if (!invalidFaceCount(state.faces, frame)) { repairedFaces = state.faces; break; }
      if (state.depth >= 6) continue;
      const failedFaceIndex = state.faces.findIndex(face =>
        !Number.isFinite(projectedArea(face, frame)) || projectedArea(face, frame) >= -1e-8);
      if (failedFaceIndex < 0) continue;
      const edges = edgeIncidences(state.faces), failedFace = state.faces[failedFaceIndex];
      const candidates = [];
      for (let edgeIndex = 0; edgeIndex < 3; edgeIndex++) {
        const a = failedFace[edgeIndex], b = failedFace[(edgeIndex + 1) % 3];
        const owners = edges.get(indexEdgeKey(a, b)) || [];
        if (owners.length !== 2) continue;
        const c = state.faces[owners[0].faceIndex].find(index => index !== a && index !== b);
        const d = state.faces[owners[1].faceIndex].find(index => index !== a && index !== b);
        if (c == null || d == null || c === d || edges.has(indexEdgeKey(c, d))) continue;
        const side = (from, to, point) => planarCross(frameVertices[from].point,
          frameVertices[to].point, frameVertices[point].point);
        const oppositeSigns = (first, second) => first !== 0 && second !== 0 && Math.sign(first) !== Math.sign(second);
        if (!oppositeSigns(side(a, b, c), side(a, b, d)) || !oppositeSigns(side(c, d, a), side(c, d, b))) continue;
        const replacements = [[c, d, a], [d, c, b]].map(face => {
          const area = planarCross(...face.map(index => frameVertices[index].point));
          return area < 0 ? face : [face[0], face[2], face[1]];
        });
        if (!replacements.every(face => validReplacement(face, frame))) continue;
        const nextFaces = state.faces.map((face, index) => index === owners[0].faceIndex ? replacements[0] :
          index === owners[1].faceIndex ? replacements[1] : face);
        const key = faceStateKey(nextFaces);
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({ faces: nextFaces, depth: state.depth + 1,
          invalidCount: invalidFaceCount(nextFaces, frame),
          area: Math.min(...replacements.map(face => -projectedArea(face, frame))) });
      }
      candidates.sort((a, b) => a.invalidCount - b.invalidCount || b.area - a.area);
      queue.push(...candidates);
    }
    if (repairedFaces) {
      finalIndices.splice(0, finalIndices.length, ...repairedFaces.flat());
      renderFrame = renderFrameAt(renderFrame.positionOrigin);
      float32RepairEdgeFlips = repairedFaces.reduce((count, face, index) =>
        count + Number(face.join(':') !== initialFaces[index]?.join(':')), 0);
      if (renderFrame.invalidFloat32Triangles) float32RepairEdgeFlips = 0;
    }
  }
  let { positionOrigin, renderPositions, invalidFloat32Triangles } = renderFrame;
  if (invalidFloat32Triangles) return fail('road-ribbon-invalid-float32-after-bend-replacement', {
    invalidFloat32Triangles, positionOrigin,
    ...(renderFrame.invalidFloat32FaceDetails ? { invalidFloat32FaceDetails: renderFrame.invalidFloat32FaceDetails } : {}),
    ...(options.meshLimits?.traceFloat32Failure === true ? { float32OriginSearchAttempts,
      float32OriginSearchTrace, float32RepairSearchStates } : {}) });
  return { valid: true, positions: finalPositions, renderPositions, positionOrigin,
    aRd: finalAttributes, indices: finalIndices,
    stats: { sourceSegments: points.length - 1, badSegments: badSegments.length,
      patchedSegments: patchedSegments.size, invalidTriangles,
      float32RepairEdgeFlips,
      ...(sharedSeamParameters.length ? { sharedSeamRefinementParameters: sharedSeamParameters.slice() } : {}),
      bendPatches: ranges.map(range => ({ startIndex: range.lo, endIndex: range.hi,
        sourceBadSegments: range.badSegments, triangles: range.mesh.indices.length / 3,
        maxHeightError: range.mesh.stats.maxHeightError,
        maxInteriorEdge: range.mesh.stats.maxInteriorEdge,
        maxUnprotectedBoundaryEdge: range.mesh.stats.maxUnprotectedBoundaryEdge,
        maxProtectedSeamEdge: range.mesh.stats.maxProtectedSeamEdge,
        refinementIterations: range.mesh.stats.refinementIterations,
        refinementIterationsRun: range.mesh.stats.refinementIterationsRun,
        refinementBoundaryEdgeSplits: range.mesh.stats.refinementBoundaryEdgeSplits || 0,
        requestedIterationLimit: range.mesh.stats.requestedIterationLimit,
        effectiveIterationLimit: range.mesh.stats.effectiveIterationLimit,
        refinementStopReason: range.mesh.stats.refinementStopReason,
        float32RepairEdgeFlips: range.mesh.stats.float32RepairEdgeFlips || 0,
        bendSeamClippedStart: range.mesh.stats.bendSeamClippedStart || false,
        bendSeamClippedEnd: range.mesh.stats.bendSeamClippedEnd || false,
        bendSeamClippedArea: range.mesh.stats.bendSeamClippedArea || 0,
        triangulationStrategy: range.mesh.stats.triangulationStrategy || 'configured-default',
        triangulationPhase: range.mesh.stats.triangulationPhase || 'validated',
        triangulationAttempts: range.mesh.stats.triangulationAttempts || 1,
        triangulationHoleBridgeRetries: range.mesh.stats.triangulationHoleBridgeRetries || 0,
        ...(range.mesh.stats.refinementHistory ? { refinementHistory: range.mesh.stats.refinementHistory } : {}),
        preservedHoleCount: range.mesh.stats.preservedHoleCount || 0,
        preservedHoles: range.mesh.stats.preservedHoles || [],
        droppedCollinearFloat32: range.mesh.stats.droppedCollinearFloat32 ||
          { faceCount: 0, totalArea: 0, maxArea: 0, maxWidth: 0 },
        zeroAreaFaceBackedInteriorEdgeCount: range.mesh.stats.zeroAreaFaceBackedInteriorEdges?.length || 0,
        zeroAreaFaceBackedBoundaryEdgeCount: range.mesh.stats.zeroAreaFaceBackedBoundaryEdges?.length || 0,
        filledMicroholeArea: range.mesh.stats.filledMicroholeArea || 0,
        filledMicroholes: range.mesh.stats.filledMicroholes || [],
        removedBoundaryBacktracks: range.mesh.stats.removedBoundaryBacktracks || 0,
        removedBacktrackAreaDelta: range.mesh.stats.removedBacktrackAreaDelta || 0 })) } };
}

  export function buildRoadSurfaceMeshes(roads, bounds, options = {}) {
    const heightAt = options.heightAt || (() => 0);
    const triangulateShape = options.triangulateShape;
    const cutDistanceOverrides = new Map();
    const replanHistory = [];
    const maxReplans = Number.isInteger(options.maxSeamReplans) && options.maxSeamReplans >= 0 ?
      options.maxSeamReplans : 32;
    const build = () => {
      const topology = buildRoadTopology(roads, bounds, { ...options, heightAt, triangulateShape, cutDistanceOverrides });
      const originalSectionParameterCounts = new Map();
      for (const patch of topology.junctions) for (const arm of patch.cuts) {
        const section = arm.section;
        if (section && !originalSectionParameterCounts.has(section)) {
          originalSectionParameterCounts.set(section, section.ribbonParameters?.length ?? 0);
        }
      }
      const ribbonMeshes = roads.map((road, roadIndex) => {
        const dirt = ROAD_DIRT_TYPES.has(road.t);
        const width = Number.isFinite(road.w) && road.w > 0 ? road.w : 4;
        const type = ['primary', 'secondary', 'tertiary', 'primary_link', 'secondary_link', 'tertiary_link'].includes(road.t) ? 0 :
          dirt ? 2 : 1;
        return topology.meshRunDetails[roadIndex].map((run, runIndex) => ({
          run,
          roadIndex,
          runIndex,
          mesh: buildRoadRibbonRun(run, { halfWidth: width / 2, halfWidthAt: renderHalfWidthLookup(road), shoulder: dirt ? 0.4 : 0.8,
            lift: dirt ? 0.05 : 0.07, type, heightAt, triangulateShape,
            meshLimits: { ...(options.meshLimits || {}),
              allowPlateauDemSplits: R3_PLATEAU_PROGRESS_OSM_IDS.has(road.osmId) && runIndex === 0,
              holeTriangulationStrategy: FIXED_HOLE_TRIANGULATION_STRATEGIES.get(road.osmId) } }),
        }));
      });
      const junctionFailures = [];
      const liftForSurface = options.liftForSurface || (surface => surface === 'dirt' ? 0.05 : 0.07);
      for (const patch of topology.junctions) {
        const sectionChanged = patch.cuts.some(arm => arm.section &&
          originalSectionParameterCounts.has(arm.section) &&
          arm.section.ribbonParameters.length !== originalSectionParameterCounts.get(arm.section));
        if (!sectionChanged) continue;
        const mesh = createJunctionMesh(patch, heightAt, liftForSurface(patch.surface), triangulateShape,
          options.meshLimits);
        topology.junctionMeshes.set(patch.nodeId, mesh);
        if (!mesh?.valid) {
          junctionFailures.push({ nodeId: patch.nodeId, reason: mesh?.reason || 'invalid-shared-seam-remesh',
            stats: mesh?.stats || mesh?.details || null });
          topology.rejectedMeshes.push(junctionFailures.at(-1));
          topology.stats.rejectedMeshes++;
        }
      }
      return { topology, ribbonMeshes, junctionFailures };
    };

    let current = build(), replanStopReason = 'no-replanable-seam-failure';
    for (let attempt = 0; attempt <= maxReplans; attempt++) {
      const adjustments = new Map();
      const seams = [];
      for (let roadIndex = 0; roadIndex < current.ribbonMeshes.length; roadIndex++) {
        for (const item of current.ribbonMeshes[roadIndex]) {
          const mesh = item.mesh, cause = mesh.details?.range?.cause;
          if (mesh.valid || cause?.reason !== 'bend-cut-not-on-boundary') continue;
          const endpoints = [
            { name: 'start', missing: cause.missingStart,
              atRunEndpoint: mesh.details.range?.startIndex === 0, cut: item.run.cutStart },
            { name: 'end', missing: cause.missingEnd,
              atRunEndpoint: mesh.details.range?.endIndex === item.run.points.length - 1, cut: item.run.cutEnd },
          ];
          for (const endpoint of endpoints) {
            const cut = endpoint.cut;
            if (!endpoint.missing || !endpoint.atRunEndpoint || !cut?.cutKey || !Number.isFinite(cut.cutDistance) ||
                !Number.isFinite(cut.cutDistanceLimit) || cutDistanceOverrides.get(cut.cutKey) >= cut.cutDistanceLimit - EPS) continue;
            const step = Math.max(0.15, Math.min(0.4, cut.cutDistanceLimit * 0.12));
            const currentDistance = Math.max(cut.cutDistance, cutDistanceOverrides.get(cut.cutKey) || 0);
            const nextDistance = Math.min(cut.cutDistanceLimit, currentDistance + step);
            if (nextDistance <= currentDistance + EPS) continue;
            const previous = adjustments.get(cut.cutKey);
            adjustments.set(cut.cutKey, { key: cut.cutKey, nodeId: cut.nodeId, roadId: cut.roadId,
              roadIndex: cut.roadIndex, pathIndex: cut.pathIndex, side: cut.side,
              from: previous?.from ?? currentDistance, to: nextDistance,
              affectedBy: [...(previous?.affectedBy || []), { roadId: roads[roadIndex].osmId ?? roadIndex,
                runIndex: item.runIndex, seam: endpoint.name,
                range: [mesh.details.range.startIndex, mesh.details.range.endIndex],
                boundaryGaps: (cause.boundaryGaps?.[endpoint.name] || []).slice(0, 4).map(gap => ({
                  sectionSegmentIndex: gap.sectionSegmentIndex, coveredUntil: gap.coveredUntil,
                  points: gap.points, uncovered: gap.uncovered, nearestBoundaryEdge: gap.nearestBoundaryEdge,
                })) }] });
            seams.push({ roadId: roads[roadIndex].osmId ?? roadIndex, runIndex: item.runIndex,
              seam: endpoint.name, cutKey: cut.cutKey, nodeId: cut.nodeId,
              reason: 'bend-cut-not-on-boundary' });
          }
        }
      }
      if (!adjustments.size) break;
      if (attempt === maxReplans) { replanStopReason = 'seam-replan-attempt-limit'; break; }
      for (const [key, adjustment] of adjustments) cutDistanceOverrides.set(key, adjustment.to);
      replanHistory.push({ attempt: attempt + 1, adjustments: [...adjustments.values()], seams });
      current = build();
      replanStopReason = 'replanned';
    }

    const ribbonFailures = current.ribbonMeshes.flatMap((items, roadIndex) => items.flatMap(item => item.mesh.valid ? [] : [{
      osmId: roads[roadIndex].osmId ?? roadIndex,
      roadIndex,
      runIndex: item.runIndex,
      reason: item.mesh.reason,
      details: item.mesh.details,
    }]));
    return { ...current.topology, ribbonMeshes: current.ribbonMeshes.map(items => items.map(item => item.mesh)),
      junctionFailures: current.junctionFailures, ribbonFailures, replan: { attempts: replanHistory.length, maxAttempts: maxReplans,
        stopReason: replanStopReason, history: replanHistory,
        cutDistanceOverrides: Object.fromEntries(cutDistanceOverrides) },
      valid: ribbonFailures.length === 0 && current.junctionFailures.length === 0 };
  }
