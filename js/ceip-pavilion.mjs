import { polygonsOverlap } from './site-corrections.mjs';

export const CEIP_PAVILION_ID = 'ceip-barouta-pavilion-2009';
export const CEIP_PAVILION_FOOTPRINT = [
  [-588.44, -1165.63], [-542.81, -1170], [-538.13, -1132.5], [-584.69, -1128.75],
];
export const CEIP_PAVILION_SOURCE = {
  panorama: '30082009-IMG_pan_amesFin_rec.jpg',
  orthophoto: 'orto/o_-1_-2.jpg',
  note: 'Pegada aproximada dos bordos do tellado na ortofoto; altura e forma estimadas.',
};

export function isCeipPavilionWindowEdge(building, index) {
  return building.photoReconstruction === CEIP_PAVILION_ID && building.main === true && index === 1 &&
    building.p?.length === CEIP_PAVILION_FOOTPRINT.length &&
    CEIP_PAVILION_FOOTPRINT.every((point, vertex) =>
      point[0] === building.p[vertex]?.[0] && point[1] === building.p[vertex]?.[1]);
}

export function ceipPavilion(world) {
  if (world.buildings.filter(building => building.ref === '8211901NH2581S' && building.main).length !== 1) return null;
  if (world.buildings.some(building => building.p?.length >= 3 && polygonsOverlap(CEIP_PAVILION_FOOTPRINT, building.p))) return null;
  const heights = CEIP_PAVILION_FOOTPRINT.map(([x, z]) => world.heightAt(x, z));
  if (!heights.every(Number.isFinite) || Math.max(...heights) >= 85.5) return null;
  return {
    photoReconstruction: CEIP_PAVILION_ID,
    p: CEIP_PAVILION_FOOTPRINT.map(point => [...point]),
    f: 1, base: Math.min(...heights) - 0.3, eave: 85.5,
    st: { m: 'P', c: 'c9ccce', k: 'D', gal: 0 },
    main: true, y: 1988, u: '4', cond: 'f', door: -1,
    roofs: [[-563.29, -1149.22, 23.1, 18.9, -0.0955, 'g', 87]],
  };
}
