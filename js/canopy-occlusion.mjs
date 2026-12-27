// One byte per world-space cell; overlapping crowns take the strongest value.
export function bakeCanopyOcclusion(trees, widthMetres, heightMetres) {
  if (!Number.isFinite(widthMetres) || widthMetres <= 0 ||
      !Number.isFinite(heightMetres) || heightMetres <= 0) {
    throw new RangeError('World bounds must be finite and positive');
  }
  if ((!Array.isArray(trees) && !(ArrayBuffer.isView(trees) && !(trees instanceof DataView))) ||
      trees.length % 8 !== 0) {
    throw new TypeError('Trees must be a flat array with stride 8');
  }
  const width = Math.max(1, Math.min(1024, Math.ceil(widthMetres / 4)));
  const height = Math.max(1, Math.min(1024, Math.ceil(heightMetres / 4)));
  const data = new Uint8Array(width * height);
  const cellX = widthMetres / width, cellZ = heightMetres / height;
  for (let i = 0; i < trees.length; i += 8) {
    const x = trees[i], z = trees[i + 1], treeHeight = trees[i + 2], treeRadius = trees[i + 3];
    if (!Number.isFinite(x) || !Number.isFinite(z) ||
        !Number.isFinite(treeHeight) || treeHeight <= 0 ||
        !Number.isFinite(treeRadius) || treeRadius <= 0) {
      throw new RangeError('Tree coordinates must be finite and height and radius finite and positive');
    }
    if (x < -widthMetres / 2 || x > widthMetres / 2 ||
        z < -heightMetres / 2 || z > heightMetres / 2) continue;
    const radius = Math.max(1.2, Math.min(12, 0.8 * treeRadius));
    const cx = x + widthMetres / 2, cz = z + heightMetres / 2;
    const x0 = Math.max(0, Math.ceil((cx - radius) / cellX - 0.5));
    const x1 = Math.min(width - 1, Math.floor((cx + radius) / cellX - 0.5));
    const z0 = Math.max(0, Math.ceil((cz - radius) / cellZ - 0.5));
    const z1 = Math.min(height - 1, Math.floor((cz + radius) / cellZ - 0.5));
    for (let iz = z0; iz <= z1; iz++) {
      const dz = (iz + 0.5) * cellZ - cz;
      for (let ix = x0; ix <= x1; ix++) {
        const dx = (ix + 0.5) * cellX - cx;
        const falloff = 1 - (dx * dx + dz * dz) / (radius * radius);
        if (falloff <= 0) continue;
        const value = Math.round(255 * falloff * falloff);
        const index = iz * width + ix;
        if (value > data[index]) data[index] = value;
      }
    }
  }
  return { data, width, height };
}
