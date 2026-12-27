const HEIGHT_EPS = 1e-6;
const isArray = value => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));

function boundaryOf(lodA, lodB) {
  const bounds = [lodA, lodB].map(lod => {
    const chunk = lod?.userData?.chunk;
    if (!chunk || !['x0', 'x1', 'z0', 'z1'].every(key => Number.isFinite(chunk[key])) ||
        chunk.x0 >= chunk.x1 || chunk.z0 >= chunk.z1) throw new Error('Invalid chunk bounds');
    return chunk;
  });
  const [a, b] = bounds;
  const horizontal = (a.z1 === b.z0 || b.z1 === a.z0) && Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0);
  const vertical = (a.x1 === b.x0 || b.x1 === a.x0) && Math.min(a.z1, b.z1) > Math.max(a.z0, b.z0);
  if (horizontal === vertical) throw new Error('Chunks must share exactly one positive boundary');
  return horizontal
    ? { axis: 'z', coordinate: a.z1 === b.z0 ? a.z1 : b.z1, min: Math.max(a.x0, b.x0), max: Math.min(a.x1, b.x1) }
    : { axis: 'x', coordinate: a.x1 === b.x0 ? a.x1 : b.x1, min: Math.max(a.z0, b.z0), max: Math.min(a.z1, b.z1) };
}

function waterSegments(batch, boundary) {
  const positions = batch?.renderPositions, indices = batch?.indices, origin = batch?.positionOrigin;
  if (!isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite) ||
      !isArray(positions) || positions.length % 3 || !positions.every(Number.isFinite) ||
      !isArray(indices) || indices.length % 3 ||
      !indices.every(index => Number.isSafeInteger(index) && index >= 0 && index < positions.length / 3)) {
    throw new Error('Invalid water batch');
  }
  const across = boundary.axis === 'z' ? 2 : 0, along = across === 2 ? 0 : 2;
  const vertex = index => [0, 1, 2].map(axis => {
    const value = positions[index * 3 + axis] + origin[axis];
    if (!Number.isFinite(value)) throw new Error('Invalid water coordinates');
    return value;
  });
  const segments = [];
  for (let offset = 0; offset < indices.length; offset += 3) {
    const vertices = [vertex(indices[offset]), vertex(indices[offset + 1]), vertex(indices[offset + 2])];
    const area = (vertices[1][0] - vertices[0][0]) * (vertices[2][2] - vertices[0][2]) -
      (vertices[1][2] - vertices[0][2]) * (vertices[2][0] - vertices[0][0]);
    if (!Number.isFinite(area)) throw new Error('Invalid water triangle');
    if (area === 0) continue;
    const distances = vertices.map(point => point[across] - boundary.coordinate);
    if (!(Math.min(...distances) < 0 && Math.max(...distances) > 0)) continue;
    const points = [];
    for (let edge = 0; edge < 3; edge++) {
      const next = (edge + 1) % 3, start = vertices[edge], end = vertices[next];
      const first = distances[edge], second = distances[next];
      if (first === 0) points.push([start[along], start[1]]);
      if ((first < 0 && second > 0) || (first > 0 && second < 0)) {
        const ratio = first / (first - second);
        points.push([start[along] + ratio * (end[along] - start[along]), start[1] + ratio * (end[1] - start[1])]);
      }
    }
    points.sort((first, second) => first[0] - second[0]);
    if (points.length !== 2 || points[1][0] <= points[0][0]) continue;
    const min = Math.max(boundary.min, points[0][0]), max = Math.min(boundary.max, points[1][0]);
    if (max <= min) continue;
    const height = coordinate => points[0][1] + (points[1][1] - points[0][1]) *
      (coordinate - points[0][0]) / (points[1][0] - points[0][0]);
    segments.push({ min, max, yMin: height(min), yMax: height(max) });
  }
  return segments;
}

function terrainLevels(lod, boundary) {
  if (!lod?.position || !['x', 'y', 'z'].every(axis => Number.isFinite(lod.position[axis])) ||
      !Array.isArray(lod.levels) || !lod.levels.length) throw new Error('Invalid terrain LOD');
  const across = boundary.axis, along = across === 'z' ? 'x' : 'z';
  return lod.levels.map((level, levelIndex) => {
    const object = level?.object, geometry = object?.geometry;
    const position = geometry?.attributes?.position, index = geometry?.index;
    if (!Number.isFinite(level?.distance) || level.distance < 0 || !object?.position ||
        !['x', 'y', 'z'].every(axis => object.position[axis] === 0) ||
        !position || position.itemSize !== 3 || !Number.isSafeInteger(position.count) ||
        typeof position.getX !== 'function' || typeof position.getY !== 'function' || typeof position.getZ !== 'function' ||
        !index || index.itemSize !== 1 || !Number.isSafeInteger(index.count) || index.count % 3 || typeof index.getX !== 'function') {
      throw new Error(`Invalid terrain level ${levelIndex}`);
    }
    const vertices = Array.from({ length: position.count }, (_, vertex) => {
      const point = { x: position.getX(vertex) + lod.position.x, y: position.getY(vertex) + lod.position.y,
        z: position.getZ(vertex) + lod.position.z };
      if (!Object.values(point).every(Number.isFinite)) throw new Error(`Invalid terrain coordinates at level ${levelIndex}`);
      return point;
    });
    const edges = [], seen = new Set();
    for (let offset = 0; offset < index.count; offset += 3) {
      const ids = [index.getX(offset), index.getX(offset + 1), index.getX(offset + 2)];
      if (!ids.every(id => Number.isSafeInteger(id) && id >= 0 && id < vertices.length)) throw new Error(`Invalid terrain index at level ${levelIndex}`);
      const points = ids.map(id => vertices[id]);
      const area = (points[1].x - points[0].x) * (points[2].z - points[0].z) -
        (points[1].z - points[0].z) * (points[2].x - points[0].x);
      if (!Number.isFinite(area)) throw new Error(`Invalid terrain triangle at level ${levelIndex}`);
      if (area === 0) continue;
      for (let edge = 0; edge < 3; edge++) {
        const next = (edge + 1) % 3, start = points[edge], end = points[next];
        if (start[across] !== boundary.coordinate || end[across] !== boundary.coordinate ||
          start[along] === end[along]) continue;
        const key = [ids[edge], ids[next]].sort((first, second) => first - second).join(':');
        if (seen.has(key)) continue;
        seen.add(key);
        const first = start[along] < end[along] ? start : end, last = first === start ? end : start;
        edges.push({ min: first[along], max: last[along], yMin: first.y, yMax: last.y, triangle: offset / 3 });
      }
    }
    edges.sort((first, second) => first.triangle - second.triangle || first.min - second.min || first.max - second.max);
    return { levelIndex, distance: level.distance,
      step: edges.length ? edges.reduce((min, edge) => Math.min(min, edge.max - edge.min), Infinity) : null, edges };
  });
}

function heightAt(level, coordinate) {
  const matching = level.edges.filter(edge => coordinate >= edge.min && coordinate <= edge.max);
  if (!matching.length) throw new Error(`Incomplete terrain coverage at level ${level.levelIndex}, coordinate ${coordinate}`);
  const heights = matching.map(edge => edge.yMin + (edge.yMax - edge.yMin) *
    (coordinate - edge.min) / (edge.max - edge.min));
  if (heights.some(height => !Number.isFinite(height) || Math.abs(height - heights[0]) > HEIGHT_EPS)) {
    throw new Error(`Inconsistent terrain coverage at level ${level.levelIndex}, coordinate ${coordinate}`);
  }
  return heights[0];
}

export function probeWaterLodBoundary(batch, lodA, lodB) {
  const boundary = boundaryOf(lodA, lodB);
  const segments = waterSegments(batch, boundary);
  const levelsA = terrainLevels(lodA, boundary), levelsB = terrainLevels(lodB, boundary);
  const pairs = [];
  for (const levelA of levelsA) for (const levelB of levelsB) {
    const result = { levelA: levelA.levelIndex, levelB: levelB.levelIndex, distanceA: levelA.distance, distanceB: levelB.distance,
      stepA: levelA.step, stepB: levelB.step, segments: segments.length, points: 0,
      maxWaterErrorA: null, maxWaterErrorB: null, maxTerrainDifference: null };
    for (const segment of segments) {
      const breakpoints = [segment.min, segment.max];
      for (const level of [levelA, levelB]) for (const edge of level.edges) {
        if (edge.min > segment.min && edge.min < segment.max) breakpoints.push(edge.min);
        if (edge.max > segment.min && edge.max < segment.max) breakpoints.push(edge.max);
      }
      breakpoints.sort((first, second) => first - second);
      const coordinates = breakpoints.filter((coordinate, index) => !index || coordinate !== breakpoints[index - 1]);
      for (let index = 0; index < coordinates.length - 1; index++) {
        const midpoint = (coordinates[index] + coordinates[index + 1]) / 2;
        heightAt(levelA, midpoint); heightAt(levelB, midpoint);
      }
      for (const coordinate of coordinates) {
        const terrainA = heightAt(levelA, coordinate), terrainB = heightAt(levelB, coordinate);
        const water = segment.yMin + (segment.yMax - segment.yMin) * (coordinate - segment.min) / (segment.max - segment.min);
        const values = [Math.abs(water - terrainA - 0.1), Math.abs(water - terrainB - 0.1), Math.abs(terrainA - terrainB)];
        if (!values.every(Number.isFinite)) throw new Error('Invalid interpolated height');
        result.maxWaterErrorA = Math.max(result.maxWaterErrorA ?? 0, values[0]);
        result.maxWaterErrorB = Math.max(result.maxWaterErrorB ?? 0, values[1]);
        result.maxTerrainDifference = Math.max(result.maxTerrainDifference ?? 0, values[2]);
        result.points++;
      }
    }
    pairs.push(result);
  }
  const clip = segments.length ? segments.reduce((extent, segment) => ({
    min: Math.min(extent.min, segment.min), max: Math.max(extent.max, segment.max),
  }), { min: Infinity, max: -Infinity }) : null;
  return { status: segments.length ? 'ok' : 'no-crossings', boundary, clip, pairs };
}
