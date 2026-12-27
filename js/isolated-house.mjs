import {ISOLATED_HOUSE} from './isolated-house-data.mjs';
import {buildPhotoHouse} from './photo-house-envelope.mjs';

export function buildIsolatedHouse(THREE, world, T, spec = ISOLATED_HOUSE) {
  return buildPhotoHouse(THREE, world, T, spec);
}
