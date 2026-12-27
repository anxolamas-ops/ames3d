import { clipSurfaceMeshToTerrainGrid } from './road-topology.mjs';

const isArray = value => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));

export function fitValleyWater(batch, terrain) {
  const origin = batch?.positionOrigin, positions = batch?.renderPositions;
  const attributes = batch?.aRd, indices = batch?.indices;
  if (batch?.valid !== true || batch?.complete !== true || !isArray(origin) || origin.length !== 3 ||
      !origin.every(Number.isFinite) || !isArray(positions) || !positions.length || positions.length % 3 ||
      !positions.every(Number.isFinite) || !isArray(attributes) || attributes.length !== positions.length / 3 * 4 ||
      !attributes.every(Number.isFinite) || !isArray(indices) || !indices.length || indices.length % 3 ||
      !indices.every(index => Number.isInteger(index) && index >= 0 && index < positions.length / 3) ||
      !Number.isFinite(terrain?.GS) || terrain.GS <= 0 || !Number.isInteger(terrain?.I0) || terrain.I0 < 1 ||
      !Number.isInteger(terrain?.J0) || terrain.J0 < 1 || typeof terrain?.heightAt !== 'function') {
    throw new Error('Invalid water batch or terrain grid');
  }
  const absolutePositions = Float64Array.from(positions, (value, index) => value + origin[index % 3]);
  const result = clipSurfaceMeshToTerrainGrid(
    { positions: absolutePositions, aRd: attributes, indices },
    { GS: terrain.GS, I0: terrain.I0, J0: terrain.J0, heightAt: terrain.heightAt, lift: 0.1 },
  );
  if (!result.valid) throw new Error(`Water terrain fit failed: ${result.reason} ${JSON.stringify(result.details)}`);
  if (!result.indices.length) throw new Error('Water terrain fit produced an empty mesh');
  return result;
}
