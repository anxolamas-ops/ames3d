const MANIFEST_PATH = 'work/A3D_VAL_WATER_01/manifest.json';
const BINARY_PATH = 'work/A3D_VAL_WATER_01/valley-water.bin';
const ROADS_PATH = 'world/roads-on.json';
const DEM_PATH = 'world/dem.bin';
const MAX_BYTES = 12 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/;

function hostIsLittleEndian() {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setUint32(0, 0x01020304, true);
  return new Uint32Array(buffer)[0] === 0x01020304;
}

function validateWorld(world) {
  const meta = world?.meta;
  if (world?.siteCorrections?.enabled !== true || !meta ||
      !Number.isFinite(meta.GS) || meta.GS <= 0 || !Number.isFinite(meta.hmin) ||
      !Number.isSafeInteger(meta.I0) || meta.I0 <= 0 ||
      !Number.isSafeInteger(meta.J0) || meta.J0 <= 0) {
    throw new Error('Mundo ou metadatos DEM invalidos');
  }
  const size = (2 * meta.I0 + 1) * (2 * meta.J0 + 1);
  if (!Number.isSafeInteger(size) || !(world.dem instanceof Float32Array) || world.dem.length !== size) {
    throw new Error('DEM invalido');
  }
}

function validateManifest(manifest, meta) {
  if (manifest?.schemaVersion !== 1 || manifest.file !== 'valley-water.bin' ||
      manifest.byteOrder !== 'little-endian' || !Number.isSafeInteger(manifest.byteLength) ||
      manifest.byteLength <= 0 || manifest.byteLength > MAX_BYTES ||
      typeof manifest.sha256 !== 'string' || !SHA256.test(manifest.sha256) ||
      !['GS', 'I0', 'J0', 'hmin'].every(key => manifest.dem?.[key] === meta[key]) ||
      ![DEM_PATH, ROADS_PATH].every(key => typeof manifest.inputs?.[key] === 'string' && SHA256.test(manifest.inputs[key])) ||
      !Array.isArray(manifest.positionOrigin) || manifest.positionOrigin.length !== 3 ||
      !manifest.positionOrigin.every(Number.isFinite)) {
    throw new Error('Manifesto de regatos invalido');
  }

  let offset = 0;
  for (const [name, type] of [['renderPositions', 'float32'], ['positions', 'float32'],
    ['aRd', 'float32'], ['indices', 'uint32']]) {
    const entry = manifest.layout?.[name];
    if (!entry || entry.type !== type || entry.offset !== offset ||
        !Number.isSafeInteger(entry.length) || entry.length < 0 ||
        !Number.isSafeInteger(entry.byteLength) || entry.byteLength !== entry.length * 4 ||
        !Number.isSafeInteger(offset + entry.byteLength) || offset + entry.byteLength > manifest.byteLength) {
      throw new Error('Layout de regatos invalido');
    }
    offset += entry.byteLength;
  }
  const { renderPositions, positions, aRd, indices } = manifest.layout;
  if (offset !== manifest.byteLength || renderPositions.length === 0 || indices.length === 0 || renderPositions.length % 3 ||
      positions.length !== renderPositions.length || aRd.length !== renderPositions.length / 3 * 4 ||
      indices.length % 3) {
    throw new Error('Atributos de regatos invalidos');
  }
}

async function hashBytes(cryptoImpl, bytes) {
  const result = await cryptoImpl.subtle.digest('SHA-256', bytes);
  if (!(result instanceof ArrayBuffer) || result.byteLength !== 32) throw new Error('SHA-256 invalido');
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadValleyWater(world, options = {}) {
  try {
    validateWorld(world);
    if (!hostIsLittleEndian()) throw new Error('Host non little-endian');
    const fetchImpl = options.fetchImpl === undefined ? globalThis.fetch : options.fetchImpl;
    const cryptoImpl = options.cryptoImpl === undefined ? globalThis.crypto : options.cryptoImpl;
    if (typeof fetchImpl !== 'function' || typeof cryptoImpl?.subtle?.digest !== 'function') {
      throw new Error('Fetch ou SHA-256 non disponible');
    }
    const get = async path => {
      const response = await fetchImpl(path, { cache: 'no-store', redirect: 'error' });
      if (!response?.ok) throw new Error(`HTTP invalido: ${path}`);
      return response;
    };

    const manifest = await (await get(MANIFEST_PATH)).json();
    validateManifest(manifest, world.meta);
    const demBytes = new Uint8Array(world.dem.buffer, world.dem.byteOffset, world.dem.byteLength);
    if (await hashBytes(cryptoImpl, demBytes) !== manifest.inputs[DEM_PATH]) throw new Error('DEM desactualizado');
    const roads = await (await get(ROADS_PATH)).arrayBuffer();
    if (await hashBytes(cryptoImpl, roads) !== manifest.inputs[ROADS_PATH]) throw new Error('Estradas desactualizadas');
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(roads));
    const buffer = await (await get(BINARY_PATH)).arrayBuffer();
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== manifest.byteLength ||
        await hashBytes(cryptoImpl, buffer) !== manifest.sha256) throw new Error('Binario de regatos invalido');

    const arrays = {};
    for (const name of ['renderPositions', 'positions', 'aRd', 'indices']) {
      const { offset, length } = manifest.layout[name];
      arrays[name] = new (name === 'indices' ? Uint32Array : Float32Array)(buffer, offset, length);
    }
    const count = arrays.renderPositions.length / 3;
    if (!arrays.renderPositions.every(Number.isFinite) || !arrays.positions.every(Number.isFinite) ||
        !arrays.aRd.every(Number.isFinite) || arrays.indices.some(index => index >= count)) {
      throw new Error('Contido de regatos invalido');
    }
    return { ok: true, batch: { renderPositions: arrays.renderPositions, aRd: arrays.aRd,
      indices: arrays.indices, positionOrigin: [...manifest.positionOrigin], valid: true, complete: true } };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Erro ao cargar regatos' };
  }
}
