const reference = '8307606NH2580N';
export const BAROUTA_HOUSE_PHOTO_RECONSTRUCTION = 'barouta-house-8307606-2015';
export const BAROUTA_HOUSE_ANNEX_RECONSTRUCTION = 'barouta-house-8307606-annex-2015';

const parts = [
  {
    main: true,
    eave: 57.56,
    p: [[-486.49, -805.04], [-486.81, -815.54], [-481.02, -815.76], [-480.7, -805.26]],
    roofs: [[-483.76, -810.4, 5.27, 2.9, 4.6813, 's', 59.48]],
  },
  {
    main: false,
    eave: 59.72,
    p: [[-481.02, -815.76], [-480.62, -815.76], [-477.44, -815.87], [-477.03, -805.37], [-480.29, -805.26], [-480.7, -805.26]],
    roofs: [[-479.03, -810.56, 5.26, 1.84, -1.6018, 'f', 59.72]],
  },
  {
    main: false,
    eave: 58.69,
    p: [[-477.44, -815.87], [-473.93, -815.98], [-473.77, -809.9], [-474.91, -809.9], [-474.74, -805.48], [-477.03, -805.37]],
    roofs: [[-475.98, -810.67, 5.25, 1.25, -1.6096, 'f', 58.69], [-475.57, -812.93, 3, 1.75, -1.6096, 'f', 58.69]],
  },
  {
    main: false,
    eave: 58.21,
    p: [[-474.74, -805.48], [-474.91, -809.9], [-473.77, -809.9], [-473.6, -805.48]],
    roofs: [[-474.26, -807.69, 2.23, 0.57, 1.5339, 'g', 58.46]],
  },
];

const footprint = [[-486.49, -805.04], [-486.81, -815.54], [-481.02, -815.76], [-480.62, -815.76], [-477.44, -815.87], [-473.93, -815.98], [-473.77, -809.9], [-473.6, -805.48], [-474.74, -805.48], [-477.03, -805.37], [-480.29, -805.26], [-480.7, -805.26]];
const visualRoof = [-480.23, -810.51, 6.45, 5.27, -0.0311, 'g', 59.48];
const porticoFootprint = [[-473.93, -815.98], [-470.83, -816.09], [-470.5, -805.59], [-473.6, -805.48], [-473.77, -809.9]];
const porticoRoof = [[-472.23, -810.79, 5.26, 1.56, 1.5397, 'f', 54.94]];
const annexFootprint = [[-486.49, -805.04], [-480.7, -805.26], [-480.29, -805.26], [-480.21, -802.28], [-486.32, -802.06]];
const annexRoof = [[-483.33, -803.66, 3.1, 1.5, 3.1055, 's', 57.25]];
const annexVisualRoof = [-483.33, -803.66, 3.1, 1.5, 3.1055, 'h', 54.47];

function equalArrays(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && expected.every((value, index) => Array.isArray(value)
      ? equalArrays(actual[index], value) : actual[index] === value);
}

export function baroutaHousePortico(buildings, world, reconstructed) {
  if (reconstructed !== true || !Array.isArray(buildings) || typeof world?.heightAt !== 'function') return null;
  const matches = buildings.filter(building => building?.ref === reference && building.main === false && building.eave === 54.94);
  if (matches.length !== 1) return null;
  const building = matches[0];
  if (building.base !== 49.22 || !equalArrays(building.p, porticoFootprint) || !equalArrays(building.roofs, porticoRoof)) return null;
  const [start, end] = [building.p[1], building.p[2]];
  try {
    const pillars = [0.06, 0.5, 0.94].map(t => {
      const x = start[0] + (end[0] - start[0]) * t, z = start[1] + (end[1] - start[1]) * t;
      const base = world.heightAt(x, z), height = building.eave - base;
      return { x, z, base, height, width: 0.22 };
    });
    if (!pillars.every(({ x, z, base, height }) => [x, z, base, height].every(Number.isFinite) && height >= 1)) return null;
    return { building, pillars };
  } catch {
    return null;
  }
}

export function baroutaHouseRenderParts(buildings) {
  const indices = parts.map(part => {
    const matches = buildings.flatMap((building, index) =>
      building?.ref === reference && building.main === part.main && building.eave === part.eave ? [index] : []);
    if (matches.length !== 1) return -1;
    const building = buildings[matches[0]];
    return equalArrays(building.p, part.p) && equalArrays(building.roofs, part.roofs) ? matches[0] : -1;
  });
  if (indices.includes(-1)) return buildings;

  const annexMatches = buildings.flatMap((building, index) =>
    building?.ref === reference && building.main === false && building.eave === 53.72 ? [index] : []);
  const annexIndex = annexMatches.length === 1 ? annexMatches[0] : -1;
  const annex = buildings[annexIndex];
  const exactAnnex = annex && annex.base === 50.1 && annex.st?.m === 'L'
    && equalArrays(annex.p, annexFootprint) && equalArrays(annex.roofs, annexRoof);
  const mainIndex = indices[0];
  const visual = {
    ...buildings[mainIndex],
    photoReconstruction: BAROUTA_HOUSE_PHOTO_RECONSTRUCTION,
    p: footprint.map(point => [...point]),
    f: 2,
    door: -1,
    roofs: [[...visualRoof]],
  };
  return buildings.flatMap((building, index) =>
    index === mainIndex ? [visual] : indices.includes(index) ? [] : index === annexIndex && exactAnnex
      ? [{ ...building, photoReconstruction: BAROUTA_HOUSE_ANNEX_RECONSTRUCTION,
        f: 1, st: { ...building.st, m: 'P', c: 'efefec' }, door: 3, roofs: [[...annexVisualRoof]] }]
      : [building]);
}
