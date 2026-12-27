import { isBaroutaPorticoRoof } from './barouta-roof.mjs';

const footprint = [
  [-645.83, -980.36], [-645.01, -981.02], [-636.78, -970.63], [-637.59, -969.97],
];

export function isBaroutaPortico(building) {
  return building?.ref === '8211903NH2581S' && building.main === false
    && building.base === 66.63 && building.eave === 70.52
    && Array.isArray(building.p) && building.p.length === footprint.length
    && footprint.every((point, index) => Array.isArray(building.p[index]) && building.p[index].length === 2
      && point.every((value, coordinate) => building.p[index][coordinate] === value))
    && Array.isArray(building.roofs)
    && building.roofs.filter(roof => isBaroutaPorticoRoof(building, roof)).length === 1;
}

export function baroutaPorticoLevel(building, world) {
  if (!isBaroutaPortico(building) || typeof world?.heightAt !== 'function') return null;
  const [p0, p1, p2, p3] = building.p;
  let highest = building.base;
  for (let row = 0; row <= 8; row++) {
    const v = row / 8;
    for (let column = 0; column <= 8; column++) {
      const u = column / 8;
      const x = (1 - v) * ((1 - u) * p0[0] + u * p1[0]) + v * ((1 - u) * p3[0] + u * p2[0]);
      const z = (1 - v) * ((1 - u) * p0[1] + u * p1[1]) + v * ((1 - u) * p3[1] + u * p2[1]);
      const height = world.heightAt(x, z);
      if (!Number.isFinite(height)) return null;
      highest = Math.max(highest, height);
    }
  }
  const level = highest + 0.05;
  return Number.isFinite(level) && level < building.eave - 1 ? level : null;
}

export function baroutaPorticoPillars(building, level) {
  if (!isBaroutaPortico(building) || !Number.isFinite(level) || level >= building.eave - 1) return [];
  const [start, end] = [building.p[1], building.p[2]];
  return [0.06, 0.5, 0.94].map(t => ({
    x: start[0] + (end[0] - start[0]) * t,
    z: start[1] + (end[1] - start[1]) * t,
    base: level, height: building.eave - level, width: 0.22,
  }));
}

export function baroutaPorticoFloor(building, level) {
  if (!isBaroutaPortico(building) || !Number.isFinite(level) || level >= building.eave - 1) return null;
  return [0, 3, 2, 1].map(index => [building.p[index][0], level, building.p[index][1]]);
}
