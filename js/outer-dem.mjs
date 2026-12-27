const BASE = 'work/A3D_EXT_IGN_01/outer-dem';
const MAX_BYTES = 4 * 1024 * 1024;
const COVERAGE_M = 5900;

export async function loadOuterDem(worldMeta, { fetchImpl = globalThis.fetch, cryptoImpl = globalThis.crypto } = {}) {
  try {
    const fail = reason => ({ ok: false, reason });
    if (typeof fetchImpl !== 'function') return fail('fetch unavailable');
    if (typeof cryptoImpl?.subtle?.digest !== 'function') return fail('SHA-256 unavailable');
    const worldCenter = worldMeta?.center;
    if (!Array.isArray(worldCenter) || worldCenter.length !== 2 ||
        !worldCenter.every(Number.isFinite) || Math.abs(worldCenter[0]) > 90 || Math.abs(worldCenter[1]) > 180 ||
        !Number.isFinite(worldMeta.hmin) || !Number.isFinite(worldMeta.GS) || worldMeta.GS <= 0 ||
        !Number.isSafeInteger(worldMeta.I0) || worldMeta.I0 < 1 ||
        !Number.isSafeInteger(worldMeta.J0) || worldMeta.J0 < 1) return fail('invalid world metadata');

    const response = await fetchImpl(`${BASE}.json`);
    if (!response?.ok) return fail('metadata HTTP failure');
    const metadata = await response.json();
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return fail('invalid metadata');
    const { width, height, step_m: step, x_min_m: xmin, x_max_m: xmax,
      z_min_m: zmin, z_max_m: zmax, center_lat_lon: center, world_hmin_m: hmin } = metadata;
    if (!Number.isSafeInteger(width) || width < 2 || !Number.isSafeInteger(height) || height < 2 ||
        width * height * 4 > MAX_BYTES || metadata.size_bytes !== width * height * 4) return fail('invalid dimensions or size');
    if (metadata.layout !== 'row-major, x west-to-east, z north-to-south' ||
        metadata.format !== 'float32 little-endian' || !Number.isFinite(step) || step <= 0) return fail('invalid format or step');
    if (![xmin, xmax, zmin, zmax].every(Number.isFinite) ||
        Math.abs((xmax - xmin) - (width - 1) * step) > 1e-6 ||
        Math.abs((zmax - zmin) - (height - 1) * step) > 1e-6 ||
        xmin > -worldMeta.GS * worldMeta.I0 - COVERAGE_M || xmax < worldMeta.GS * worldMeta.I0 + COVERAGE_M ||
        zmin > -worldMeta.GS * worldMeta.J0 - COVERAGE_M || zmax < worldMeta.GS * worldMeta.J0 + COVERAGE_M) return fail('invalid geometry or coverage');
    if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) ||
        Math.abs(center[0]) > 90 || Math.abs(center[1]) > 180 ||
        Math.abs(center[0] - worldCenter[0]) > 1e-7 || Math.abs(center[1] - worldCenter[1]) > 1e-7 ||
        !Number.isFinite(hmin) || Math.abs(hmin - worldMeta.hmin) > 0.01) return fail('world center or hmin mismatch');
    if (!['source', 'source_url', 'attribution', 'warning'].every(key => typeof metadata[key] === 'string' && metadata[key].trim()) ||
        typeof metadata.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(metadata.sha256)) return fail('invalid provenance or hash');

    const binaryResponse = await fetchImpl(`${BASE}.bin`);
    if (!binaryResponse?.ok) return fail('binary HTTP failure');
    const original = await binaryResponse.arrayBuffer();
    if (!(original instanceof ArrayBuffer) || original.byteLength !== metadata.size_bytes) return fail('binary size mismatch');
    const buffer = original.slice(0);
    const digest = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', buffer));
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== metadata.sha256.toLowerCase()) return fail('SHA-256 mismatch');
    const view = new DataView(buffer);
    for (let offset = 0; offset < buffer.byteLength; offset += 4) {
      const value = view.getFloat32(offset, true);
      if (!Number.isFinite(value) || value < -1000 || value > 9000) return fail('invalid elevation');
    }
    const sample = (x, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z) || x < xmin || x > xmax || z < zmin || z > zmax) return null;
      const fx = Math.min(width - 1, (x - xmin) / step);
      const fz = Math.min(height - 1, (z - zmin) / step);
      const column = Math.min(width - 2, Math.floor(fx));
      const row = Math.min(height - 2, Math.floor(fz));
      const ax = fx - column, az = fz - row;
      const get = (col, rowIndex) => view.getFloat32((rowIndex * width + col) * 4, true);
      const north = get(column, row) * (1 - ax) + get(column + 1, row) * ax;
      const south = get(column, row + 1) * (1 - ax) + get(column + 1, row + 1) * ax;
      return north * (1 - az) + south * az - hmin;
    };
    return { ok: true, sample, metadata };
  } catch (error) {
    return { ok: false, reason: `outer DEM unavailable: ${error instanceof Error ? error.message : String(error)}` };
  }
}
