import { CEIP_PAVILION_ID } from './ceip-pavilion.mjs';
import { isVilarFlatTileRoof, isVilarRoof } from './vilar-roof.mjs';
import { isValleyPhotoRoof } from './valley-photo-roofs.mjs';
import { isPedrouzosHippedRoof, isPedrouzosPhotoRoof } from './pedrouzos-roof.mjs';
import { isBaroutaFlatPhotoRoof, isBaroutaGableRoof, isBaroutaHippedRoof, isBaroutaPorticoRoof } from './barouta-roof.mjs';
import { BAROUTA_HOUSE_ANNEX_RECONSTRUCTION } from './barouta-house.mjs';

export function isPhotoSpecificRoof(building, roof) {
  if (building.photoReconstruction === BAROUTA_HOUSE_ANNEX_RECONSTRUCTION && roof === building.roofs?.[0]) return true;
  return isValleyPhotoRoof(building, roof) || isVilarRoof(building, roof) || isVilarFlatTileRoof(building, roof) || isPedrouzosPhotoRoof(building, roof) || isPedrouzosHippedRoof(building, roof) || isBaroutaHippedRoof(building, roof) || isBaroutaGableRoof(building, roof) || isBaroutaPorticoRoof(building, roof);
}

export function roofMaterial(building, roof, fib) {
  if (isPhotoSpecificRoof(building, roof)) return 0;
  if (building.ref === '8211901NH2581S' && building.main === true && roof[0] === -571.44 && roof[1] === -1099.69) return 3;
  if (building.photoReconstruction === CEIP_PAVILION_ID && roof === building.roofs?.[0]) return 3;
  if (isBaroutaFlatPhotoRoof(building, roof)) return 1;
  return roof[5] === 'f' ? 1 : (fib ? 2 : 0);
}
