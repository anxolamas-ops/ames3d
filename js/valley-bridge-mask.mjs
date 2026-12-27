const MAX_TOLERANCE = 0.1;
const MAX_SEGMENTS = 16;

function projectedOffset(x, z, start, end) {
  const dx = end[0] - start[0], dz = end[1] - start[1];
  const lengthSquared = dx * dx + dz * dz;
  const offsetX = x - start[0], offsetZ = z - start[1];
  let projection = 0;
  if (lengthSquared > 0) {
    const dot = offsetX * dx + offsetZ * dz;
    if (!Number.isFinite(dot)) throw new Error('Invalid bridge geometry: distance is not finite');
    projection = Math.max(0, Math.min(1, dot / lengthSquared));
  }
  const remainingX = offsetX - projection * dx, remainingZ = offsetZ - projection * dz;
  if (!Number.isFinite(lengthSquared) || !Number.isFinite(projection) ||
      !Number.isFinite(remainingX) || !Number.isFinite(remainingZ)) {
    throw new Error('Invalid bridge geometry: distance is not finite');
  }
  return [remainingX, remainingZ];
}

function distanceToSegment(x, z, start, end) {
  const [remainingX, remainingZ] = projectedOffset(x, z, start, end);
  const result = Math.hypot(remainingX, remainingZ);
  if (!Number.isFinite(result)) throw new Error('Invalid bridge geometry: distance is not finite');
  return result;
}

export function bridgeSegments(roads, options = {}) {
  if (!Array.isArray(roads) || !options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('Invalid bridge roads or options');
  }
  const tolerance = options.tolerance ?? MAX_TOLERANCE;
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > MAX_TOLERANCE) {
    throw new Error('Invalid bridge tolerance');
  }
  const bridges = roads.filter(road => road?.tags?.bridge === 'yes');
  for (const road of bridges) {
    if ((typeof road.osmId !== 'string' && !Number.isFinite(road.osmId)) ||
        !Number.isFinite(road.w) || road.w <= 0 || road.w / 2 <= 0 ||
        !Array.isArray(road.p) || road.p.length < 2) {
      throw new Error('Invalid bridge road');
    }
    for (let index = 0; index < road.p.length; index++) {
      const point = road.p[index];
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) {
        throw new Error('Invalid bridge point');
      }
      if (index > 0) {
        const previous = road.p[index - 1];
        if (point[0] === previous[0] && point[1] === previous[1]) {
          throw new Error('Invalid bridge: repeated consecutive point');
        }
        const lengthSquared = (point[0] - previous[0]) ** 2 + (point[1] - previous[1]) ** 2;
        if (!Number.isFinite(lengthSquared) || lengthSquared === 0) {
          throw new Error('Invalid bridge segment');
        }
      }
    }
  }

  const segments = [];
  for (const road of bridges) {
    const points = road.p, keep = new Set([0, points.length - 1]);
    const pending = [[0, points.length - 1]];
    while (pending.length) {
      const [first, last] = pending.pop();
      const start = points[first], end = points[last];
      const closed = (end[0] - start[0]) ** 2 + (end[1] - start[1]) ** 2 === 0;
      let farthest = -1, maxDistance = -1;
      for (let index = first + 1; index < last; index++) {
        const distance = distanceToSegment(points[index][0], points[index][1], start, end);
        if (distance > maxDistance) {
          maxDistance = distance;
          farthest = index;
        }
      }
      if (farthest !== -1 && (closed || maxDistance > tolerance)) {
        keep.add(farthest);
        pending.push([first, farthest], [farthest, last]);
      }
    }
    const indices = [...keep].sort((left, right) => left - right);
    for (let index = 1; index < indices.length; index++) {
      if (segments.length === MAX_SEGMENTS) throw new Error('Bridge segment capacity exceeded');
      const start = points[indices[index - 1]], end = points[indices[index]];
      distanceToSegment(start[0], start[1], start, end);
      segments.push({ id: road.osmId, start: [...start], end: [...end], radius: road.w / 2 });
    }
  }
  return segments;
}

export function isInsideBridge(x, z, segments) {
  return segments.some(segment => {
    const [offsetX, offsetZ] = projectedOffset(x, z, segment.start, segment.end);
    const scaledX = offsetX / segment.radius, scaledZ = offsetZ / segment.radius;
    return scaledX * scaledX + scaledZ * scaledZ <= 1;
  });
}
