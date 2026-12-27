const BASE = 'work/A3D_VAL_2010_01/ortho2010';
const MAX_BYTES = 32 * 1024 * 1024;
const FETCH_OPTIONS = { mode: 'same-origin', credentials: 'same-origin', redirect: 'error' };

async function decodePng(bytes) {
  const blob = new Blob([bytes], { type: 'image/png' });
  if (typeof globalThis.createImageBitmap === 'function') {
    return globalThis.createImageBitmap(blob, {
      imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    });
  }
  if (typeof globalThis.Image !== 'function' || typeof globalThis.URL?.createObjectURL !== 'function') {
    throw new Error('PNG decoder unavailable');
  }
  const url = globalThis.URL.createObjectURL(blob);
  try {
    const image = new globalThis.Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('PNG decode failed'));
      image.src = url;
    });
    return image;
  } finally {
    globalThis.URL.revokeObjectURL(url);
  }
}

export function valleyOrthoUV(x, z, bounds) {
  const [xmin, zmin, xmax, zmax] = bounds;
  return [(x - xmin) / (xmax - xmin), (z - zmin) / (zmax - zmin)];
}

export async function loadValleyOrtho(worldMeta, options = {}) {
  let image;
  let texture;
  let succeeded = false;
  try {
    const { THREE, fetchImpl = globalThis.fetch, cryptoImpl = globalThis.crypto, decodeImage = decodePng } = options ?? {};
    const fail = reason => ({ ok: false, reason });
    const center = worldMeta?.center;
    if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) ||
        Math.abs(center[0]) > 90 || Math.abs(center[1]) > 180 ||
        !Number.isFinite(worldMeta.GS) || worldMeta.GS <= 0 ||
        !Number.isSafeInteger(worldMeta.I0) || worldMeta.I0 < 1 ||
        !Number.isSafeInteger(worldMeta.J0) || worldMeta.J0 < 1) return fail('invalid world metadata');
    if (typeof fetchImpl !== 'function' || typeof cryptoImpl?.subtle?.digest !== 'function' ||
        typeof decodeImage !== 'function' || typeof THREE?.Texture !== 'function' ||
        THREE.SRGBColorSpace == null || THREE.LinearFilter == null ||
        THREE.LinearMipmapLinearFilter == null || THREE.ClampToEdgeWrapping == null) return fail('required capability unavailable');

    const metadataResponse = await fetchImpl(`${BASE}.json`, FETCH_OPTIONS);
    if (!metadataResponse?.ok) return fail('metadata HTTP failure');
    const metadata = await metadataResponse.json();
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return fail('invalid metadata');
    const { x_min_m: xmin, z_min_m: zmin, x_max_m: xmax, z_max_m: zmax,
      center_lat_lon: imageCenter, width, height, size_bytes: size, sha256 } = metadata;
    if (metadata.unit !== 'A3D-VAL-2010-01' || metadata.source !== 'IGN PNOA historico, PNOA2010' ||
        typeof metadata.attribution !== 'string' || !metadata.attribution.trim() ||
        metadata.crs !== 'EPSG:4326' ||
        metadata.layout !== 'row 0 north; columns west to east; rows north to south') return fail('invalid provenance or layout');
    if (width !== 2048 || height !== 3072 || !Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES ||
        typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) return fail('invalid dimensions, size or hash');
    if (![xmin, zmin, xmax, zmax].every(Number.isFinite) ||
        xmin !== -worldMeta.I0 * worldMeta.GS || xmax !== worldMeta.I0 * worldMeta.GS ||
        zmin !== -worldMeta.J0 * worldMeta.GS || zmax !== worldMeta.J0 * worldMeta.GS ||
        !Array.isArray(imageCenter) || imageCenter.length !== 2 || !imageCenter.every(Number.isFinite) ||
        Math.abs(imageCenter[0] - center[0]) > 1e-7 || Math.abs(imageCenter[1] - center[1]) > 1e-7) return fail('world geometry mismatch');

    const imageResponse = await fetchImpl(`${BASE}.png`, FETCH_OPTIONS);
    if (!imageResponse?.ok) return fail('image HTTP failure');
    const bytes = await imageResponse.arrayBuffer();
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== size) return fail('image size mismatch');
    const digest = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== sha256.toLowerCase()) return fail('SHA-256 mismatch');
    image = await decodeImage(bytes);
    if (!image || image.width !== width || image.height !== height) return fail('decoded dimensions mismatch');

    texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    succeeded = true;
    return { ok: true, texture, bounds: [xmin, zmin, xmax, zmax], metadata };
  } catch (error) {
    return { ok: false, reason: `valley ortho unavailable: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    if (!succeeded) {
      try { texture?.dispose?.(); } catch {}
      try { image?.close?.(); } catch {}
    }
  }
}
