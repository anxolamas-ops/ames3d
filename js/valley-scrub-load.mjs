const MANIFEST_PATH = 'work/A3D_VAL_SCRUB_02/manifest.json';
const CANDIDATES_PATH = 'work/A3D_VAL_SCRUB_02/candidates.json';
const CANDIDATES_HASH = '39100696ff52f405a43739500dc7d93e8c1fd165c6da1ec6cea036d5adc40e0c';
const SHA256 = /^[0-9a-f]{64}$/;
const SOURCES = ['world/meta.json', 'world/dem.bin', 'world/trees.bin',
  'world/bushes.bin', 'world/props.json', 'world/buildings.json', 'world/landuse.png'];

function hostIsLittleEndian() {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setUint32(0, 0x01020304, true);
  return new Uint32Array(buffer)[0] === 0x01020304;
}

function validateWorld(world) {
  const meta = world?.meta;
  if (!meta || meta.GS !== 2 || meta.I0 !== 639 || meta.J0 !== 903 || meta.hmin !== 43.08 ||
      typeof world.heightAt !== 'function' || !(world.dem instanceof Float32Array) ||
      world.dem.length !== (2 * meta.I0 + 1) * (2 * meta.J0 + 1) ||
      !(world.trees instanceof Float32Array) || world.trees.length % 8 !== 0 ||
      !(world.bushes instanceof Float32Array) || world.bushes.length % 6 !== 0) {
    throw new Error('Mundo ou metadatos invalidos');
  }
}

function validateManifest(manifest) {
  if (manifest?.id !== 'A3D-VAL-SCRUB-PILOT-02' || manifest.activated_in_viewer !== false ||
      !Array.isArray(manifest.bounds_world_xz_m) || manifest.bounds_world_xz_m.length !== 4 ||
      ![1024, -896, 1088, -832].every((value, index) => manifest.bounds_world_xz_m[index] === value) ||
      manifest.counts?.candidates !== 114 || manifest.sha256?.['candidates.json'] !== CANDIDATES_HASH ||
      !SOURCES.every(path => typeof manifest.sha256?.[path] === 'string' && SHA256.test(manifest.sha256[path]))) {
    throw new Error('Manifesto de mato invalido');
  }
}

async function hashBytes(cryptoImpl, bytes) {
  const digest = await cryptoImpl.subtle.digest('SHA-256', new Uint8Array(bytes));
  if (!(digest instanceof ArrayBuffer) || digest.byteLength !== 32) throw new Error('SHA-256 invalido');
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readBytes(fetchImpl, path, limit) {
  const response = await fetchImpl(path, { cache: 'no-store', redirect: 'error' });
  if (!response?.ok) throw new Error(`HTTP invalido: ${path}`);
  if (!response.body?.getReader) throw new Error(`Fluxo non disponible: ${path}`);
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || value.byteLength > limit - length) {
        Promise.resolve(reader.cancel()).catch(() => {});
        throw new Error(`Tamanho invalido: ${path}`);
      }
      chunks.push(value);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function parseJson(bytes) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function convertCandidates(candidates) {
  if (!Array.isArray(candidates) || candidates.length !== 114) throw new Error('Conta de candidatos invalida');
  const bushes = new Float32Array(candidates.length * 6);
  for (const [index, candidate] of candidates.entries()) {
    const { x, z, h, rgb, returns, p90, dem_discrepancy: discrepancy, clearance_m: clearance } = candidate ?? {};
    if (typeof candidate !== 'object' || Array.isArray(candidate) ||
        !Number.isFinite(x) || x < 1024 || x >= 1088 || !Number.isFinite(z) || z < -896 || z >= -832 ||
        !Number.isFinite(h) || h < 1.4 || h > 3 || !Array.isArray(rgb) || rgb.length !== 3 ||
        !rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255) ||
        !Number.isInteger(returns) || returns < 10 || !Number.isFinite(p90) || p90 > 3.5 ||
        !Number.isFinite(discrepancy) || discrepancy < 0 || discrepancy > 0.5 ||
        !Number.isFinite(clearance?.roads_water) || clearance.roads_water <= 1 ||
        !Number.isFinite(clearance?.tree_crowns) || clearance.tree_crowns <= 1 ||
        !Number.isFinite(clearance?.bushes) || clearance.bushes <= 2.5) {
      throw new Error('Candidato de mato invalido');
    }
    for (let previous = 0; previous < index; previous++) {
      const dx = x - candidates[previous].x;
      const dz = z - candidates[previous].z;
      if (dx * dx + dz * dz < 9) throw new Error('Espazamento de candidatos invalido');
    }
    bushes.set([x, z, h, ...rgb], index * 6);
  }
  if (!bushes.every(Number.isFinite)) throw new Error('Conversion de mato invalida');
  return bushes;
}

export async function loadValleyScrub(world, options = {}) {
  try {
    validateWorld(world);
    if (!hostIsLittleEndian()) throw new Error('Host non little-endian');
    const fetchImpl = options.fetchImpl === undefined ? globalThis.fetch : options.fetchImpl;
    const cryptoImpl = options.cryptoImpl === undefined ? globalThis.crypto : options.cryptoImpl;
    if (typeof fetchImpl !== 'function' || typeof cryptoImpl?.subtle?.digest !== 'function') {
      throw new Error('Fetch ou SHA-256 non disponible');
    }
    const manifest = parseJson(await readBytes(fetchImpl, MANIFEST_PATH, 128 * 1024));
    validateManifest(manifest);
    for (const [path, name] of [['world/dem.bin', 'dem'], ['world/trees.bin', 'trees'], ['world/bushes.bin', 'bushes']]) {
      const view = world[name];
      const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      if (await hashBytes(cryptoImpl, bytes) !== manifest.sha256[path]) throw new Error(`Fonte desactualizada: ${path}`);
    }
    for (const [path, name] of [['world/meta.json', 'meta'], ['world/props.json', 'props'], ['world/buildings.json', 'buildings']]) {
      const bytes = await readBytes(fetchImpl, path, 16 * 1024 * 1024);
      if (await hashBytes(cryptoImpl, bytes) !== manifest.sha256[path] ||
          JSON.stringify(parseJson(bytes)) !== JSON.stringify(world[name])) {
        throw new Error(`Fonte desactualizada: ${path}`);
      }
    }
    const landuse = await readBytes(fetchImpl, 'world/landuse.png', 16 * 1024 * 1024);
    if (await hashBytes(cryptoImpl, landuse) !== manifest.sha256['world/landuse.png']) {
      throw new Error('Fonte desactualizada: world/landuse.png');
    }
    const bytes = await readBytes(fetchImpl, CANDIDATES_PATH, 256 * 1024);
    if (await hashBytes(cryptoImpl, bytes) !== CANDIDATES_HASH) throw new Error('SHA-256 de candidatos invalido');
    return { ok: true, bushes: convertCandidates(parseJson(bytes)) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Erro ao cargar mato' };
  }
}
