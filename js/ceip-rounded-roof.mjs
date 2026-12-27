const footprint = [
  [-600.24, -1081.61], [-602.12, -1081.17], [-605.22, -1081.28], [-608.24, -1082.94],
  [-610.6, -1085.81], [-611.99, -1088.57], [-612.56, -1091.67], [-612.23, -1094.21],
  [-610.76, -1097.2], [-608.64, -1099.41], [-606.03, -1101.18], [-589.24, -1105.05],
  [-589.15, -1106.04], [-588.18, -1107.26], [-587.12, -1107.59], [-585.4, -1107.7],
  [-584.59, -1106.04], [-561.75, -1111.35], [-561.75, -1111.68], [-561.75, -1112.67],
  [-560.69, -1113.56], [-559.47, -1113.89], [-558.49, -1113.78], [-557.6, -1113.11],
  [-557.19, -1112.34], [-542.43, -1115.77], [-539.74, -1116.32], [-537.21, -1115.88],
  [-534.68, -1114.77], [-532.56, -1113.34], [-531.01, -1111.01], [-530.28, -1108.14],
  [-529.79, -1105.49], [-530.44, -1102.17], [-531.91, -1099.63], [-533.78, -1097.42],
  [-537.45, -1095.98],
];
const targetRoof = [-571.44, -1099.69, 42.01, 11.2, 2.9164, 'h', 87.24];
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

export function ceipRoundedRoof(building, roof) {
  if (building?.ref !== '8211901NH2581S' || building.main !== true || building.eave !== 84.09
    || !Array.isArray(roof) || roof.length !== targetRoof.length || !roof.every((value, index) => value === targetRoof[index])
    || !Array.isArray(building.p) || building.p.length !== footprint.length
    || !building.p.every((point, index) => Array.isArray(point) && point.length === 2
      && point[0] === footprint[index][0] && point[1] === footprint[index][1])) return null;

  const points = building.p.map(point => [...point]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = list => {
    const result = [];
    for (const point of list) {
      while (result.length >= 2 && turn(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop();
      result.push(point);
    }
    return result;
  };
  const lower = half(points), upper = half([...points].reverse());
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  const [centerX, centerZ, a, bb, angle, , ridge] = roof;
  const cosine = Math.cos(angle), sine = Math.sin(angle), k = a - bb;
  const project = point => {
    const along = Math.max(-k, Math.min(k, (point[0] - centerX) * cosine + (point[1] - centerZ) * sine));
    return [centerX + along * cosine, ridge, centerZ + along * sine];
  };
  const triangles = [];
  let twiceArea = 0;
  for (let index = 0; index < hull.length; index++) {
    const first = hull[index], second = hull[(index + 1) % hull.length];
    const outerFirst = [first[0], building.eave, first[1]], outerSecond = [second[0], building.eave, second[1]];
    const innerFirst = project(first), innerSecond = project(second);
    const add = triangle => {
      const area = turn(...triangle.map(vertex => [vertex[0], vertex[2]]));
      if (!Number.isFinite(area) || area <= 0 || !triangle.flat().every(Number.isFinite)) throw new Error('Invalid CEIP rounded roof sector');
      twiceArea += area;
      triangles.push(triangle);
    };
    add([outerFirst, outerSecond, innerSecond]);
    if (Math.hypot(innerFirst[0] - innerSecond[0], innerFirst[2] - innerSecond[2]) > 1e-9) add([outerFirst, innerSecond, innerFirst]);
  }
  const hullArea = hull.reduce((sum, point, index) => {
    const next = hull[(index + 1) % hull.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0);
  if (hull.length < 3 || Math.abs(twiceArea - hullArea) > 1e-6 * hullArea) throw new Error('Invalid CEIP rounded roof coverage');
  return triangles;
}
