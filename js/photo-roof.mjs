import { PHOTO_REFS } from './facade-select.mjs';
import { isPhotoSpecificRoof } from './roof-material.mjs';

const types = new Map([['gable', 'g'], ['hipped', 'h'], ['shed', 's'], ['flat', 'f']]);
const covers = new Map([['tile', 0], ['slate', 1], ['sheet', 2]]);

export function photoRoofParameters(building, sourceRoof, reviewed) {
  const type = reviewed && Object.hasOwn(reviewed, 'roofType') ? types.get(reviewed.roofType) : undefined;
  const material = reviewed && Object.hasOwn(reviewed, 'roofCover') ? covers.get(reviewed.roofCover) : undefined;
  if ((type === undefined && material === undefined) || building.main !== true
    || building.photoReconstruction !== undefined || PHOTO_REFS.has(building.ref)
    || building.st?.m === 'N' || building.st?.m === 'I'
    || !Array.isArray(building.roofs) || building.roofs.length !== 1
    || sourceRoof !== building.roofs[0] || isPhotoSpecificRoof(building, sourceRoof)) return null;

  if (!Array.isArray(sourceRoof) || sourceRoof.length !== 7
    || !sourceRoof.slice(0, 5).every(Number.isFinite) || !Number.isFinite(sourceRoof[6])
    || sourceRoof[2] <= 0 || sourceRoof[3] <= 0 || !['g', 'h', 's', 'f'].includes(sourceRoof[5])
    || !Number.isFinite(building.base) || !Number.isFinite(building.eave)) {
    throw new TypeError(`${building.ref}: invalid source roof tuple or building base/eave`);
  }
  const desired = type ?? sourceRoof[5];
  if (desired === sourceRoof[5]) return { roof: sourceRoof, material: material ?? null, estimatedRise: false };
  const eave = Math.max(building.eave, building.base + 2.3);
  let ridge = eave, estimatedRise = false;
  if (desired !== 'f') {
    if (sourceRoof[6] > eave + 0.05) ridge = sourceRoof[6];
    else {
      // The photo supplies shape, not pitch: this fallback is an estimate, not a measured ridge.
      ridge = eave + Math.max(0.6, Math.min(3, sourceRoof[3] * Math.tan(25 * Math.PI / 180)));
      estimatedRise = true;
    }
  }
  return { roof: [...sourceRoof.slice(0, 5), desired, ridge], material: material ?? null, estimatedRise };
}
