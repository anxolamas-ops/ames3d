const photoRoofs = [
  [-444.34, -978.38, 10.25, 3.25, -0.0054, 's', 72.44],
  [-436.83, -977.17, 2.75, 4.5, 6.2777, 's', 72.37],
];
const footprint = [
  [-454.52, -975.05], [-454.6, -981.57], [-434.3, -981.68],
  [-434.3, -972.84], [-439.68, -972.73], [-439.76, -975.16],
];

const sameRoof = (roof, expected) => Array.isArray(roof) && roof.length === expected.length
  && expected.every((value, index) => roof[index] === value);

export function isBaroutaGableRoof(building, roof) {
  return building?.ref === '8306906NH2580N' && building.main === true && building.eave === 57.54
    && sameRoof(roof, [-530.85, -675.16, 4.73, 4.34, -1.8958, 's', 59.65]);
}

export function isBaroutaGableFrontEdge(building, index) {
  return index === 2 && building?.door === 2 && Array.isArray(building.p)
    && sameRoof(building.p[2], [-528.24, -681.01]) && sameRoof(building.p[3], [-525.22, -672.06])
    && Array.isArray(building.roofs) && building.roofs.filter(roof => isBaroutaGableRoof(building, roof)).length === 1;
}

export function baroutaGableRoof(building, roof) {
  return isBaroutaGableRoof(building, roof) ? [...roof.slice(0, 5), 'g', roof[6]] : roof;
}

export function isBaroutaPorticoRoof(building, roof) {
  return building?.ref === '8211903NH2581S' && building.main === false && building.eave === 70.52
    && sameRoof(roof, [-641.3, -975.49, 6.64, 0.53, 0.9006, 'f', 70.52]);
}

export function isBaroutaHippedRoof(building, roof) {
  return building.ref === '8307619NH2580N' && building.main === true && building.eave === 69.57
    && sameRoof(roof, [-507.15, -961.37, 4.82, 4.25, -1.5115, 's', 71.23]);
}

export function isBaroutaPlasterFacade(building) {
  return building?.ref === '8307619NH2580N' && building.main === true && building.st?.m === 'G'
    && building.eave === 69.57 && Array.isArray(building.roofs)
    && building.roofs.filter(roof => isBaroutaHippedRoof(building, roof)).length === 1;
}

export function baroutaHippedRoof(building, roof) {
  return isBaroutaHippedRoof(building, roof) ? [...roof.slice(0, 5), 'h', roof[6]] : roof;
}

export function isBaroutaFlatPhotoRoof(building, roof) {
  return building.ref === '8409109NH2581S' && building.main === true && building.eave === 70.46
    && photoRoofs.some(expected => sameRoof(roof, expected));
}

export function baroutaFlatPhotoRoof(building, roof) {
  return isBaroutaFlatPhotoRoof(building, roof) ? [...roof.slice(0, 5), 'f', 70.46] : roof;
}

export function baroutaFlatRoofTriangles(building, THREE) {
  if (building.ref !== '8409109NH2581S' || building.main !== true || building.eave !== 70.46
    || !Number.isFinite(building.base) || !Array.isArray(building.p) || building.p.length !== footprint.length
    || !footprint.every((point, index) => Array.isArray(building.p[index]) && building.p[index].length === 2
      && point.every((value, coordinate) => building.p[index][coordinate] === value))
    || !Array.isArray(building.roofs) || !photoRoofs.every(expected => building.roofs.filter(roof => sameRoof(roof, expected)).length === 1)) return null;
  const y = Math.max(building.eave, building.base + 2.3) + 0.05;
  if (!Number.isFinite(y)) return null;
  const points = building.p.map(([x, z]) => new THREE.Vector2(x, z));
  const indices = THREE.ShapeUtils.triangulateShape(points, []);
  const area2 = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const polygonArea = Math.abs(points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + (point.x - points[0].x) * (next.y - points[0].y) - (next.x - points[0].x) * (point.y - points[0].y);
  }, 0));
  if (indices.length !== points.length - 2 || indices.some(triangle => triangle.length !== 3
    || triangle.some(index => !Number.isInteger(index) || index < 0 || index >= points.length)
    || Math.abs(area2(...triangle.map(index => points[index]))) < 1e-10)) return null;
  const triangleArea = indices.reduce((sum, triangle) => sum + Math.abs(area2(...triangle.map(index => points[index]))), 0);
  if (Math.abs(triangleArea - polygonArea) > 1e-8) return null;
  return indices.map(triangle => triangle.map(index => [points[index].x, y, points[index].y]));
}
