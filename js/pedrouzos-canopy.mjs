export function pedrouzosCanopy(building) {
  if (!building || building.ref !== '8710101NH2581S' || building.main !== true ||
    building.base !== 65.95 || building.eave !== 70.76 || building.door !== 1 ||
    !Array.isArray(building.p) || building.p.length < 3 ||
    !building.p.every(point => Array.isArray(point) && point.length >= 2 && point.slice(0, 2).every(Number.isFinite))) return null;

  const p = building.p, a = p[1], b = p[2];
  if (a[0] !== -162.34 || a[1] !== -983.67 || b[0] !== -161.53 || b[1] !== -992.41) return null;
  const orientation = p.reduce((sum, point, index) => {
    const next = p[(index + 1) % p.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!Number.isFinite(orientation) || orientation === 0 || !Number.isFinite(length) || !length) return null;
  const sign = orientation > 0 ? 1 : -1;
  const tx = (b[0] - a[0]) / length, tz = (b[1] - a[1]) / length;
  const nx = tz * sign, nz = -tx * sign;
  const cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
  const point = (along, distance, height) => [cx + tx * along + nx * distance, height, cz + tz * along + nz * distance];
  const eave = building.base + 2.45, ridge = building.base + 2.85;
  const face = (start, end) => {
    const vertices = [point(start, 0.04, start ? eave : ridge), point(end, 0.04, end ? eave : ridge),
      point(end, 0.94, end ? eave : ridge), point(start, 0.94, start ? eave : ridge)];
    return sign > 0 ? vertices : vertices.reverse();
  };
  const faces = [face(-1.1, 0), face(0, 1.1)];
  const supports = [-1.1, 1.1].map(along => [point(along, 0.94, eave), point(along, 0, eave - 0.65)]);
  const polygon = [[-1.1, 0.04], [1.1, 0.04], [1.1, 0.94], [-1.1, 0.94]]
    .map(([along, distance]) => { const vertex = point(along, distance, eave); return [vertex[0], vertex[2]]; });
  return { faces, supports, polygon };
}
