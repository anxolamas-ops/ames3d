const FRONT = [
  [-539.74, -1116.32], [-537.21, -1115.88], [-534.68, -1114.77],
  [-532.56, -1113.34], [-531.01, -1111.01], [-530.28, -1108.14],
  [-529.79, -1105.49], [-530.44, -1102.17], [-531.91, -1099.63],
  [-533.78, -1097.42], [-537.45, -1095.98],
];

export function isCeipGlassEdge(building, index) {
  return building.ref === '8211901NH2581S' && building.main === true &&
    building.base === 74.59 && building.eave === 84.09 && building.p?.length === 37 &&
    Number.isInteger(index) && index >= 26 && index <= 35 &&
    FRONT.every((point, offset) => point[0] === building.p[26 + offset]?.[0] && point[1] === building.p[26 + offset]?.[1]);
}

export function ceipPillars(building) {
  const y0 = building.base + 2.0, y1 = building.eave;
  if (!Number.isFinite(building.base) || !Number.isFinite(y0) || !Number.isFinite(y1) || y1 <= y0 || !isCeipGlassEdge(building, 26)) return [];
  return [26, 28, 30, 32, 34, 36].map(index => ({
    x: building.p[index][0], z: building.p[index][1], y0, y1, radius: 0.16,
  }));
}
