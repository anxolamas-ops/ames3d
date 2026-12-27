export const ROAD_CACHE_INPUTS = [
  'world/meta.json', 'world/props.json', 'world/dem.bin', 'site-corrections.json',
  'js/road-topology.mjs', 'js/road-geometry.mjs', 'js/road-clearance.mjs', 'js/site-corrections.mjs', 'js/road-cache.mjs',
  'tools/prepare-roads.mjs',
  'vendor/three/build/three.module.js',
  'node_modules/polygon-clipping/dist/polygon-clipping.esm.js',
  'node_modules/poly2tri/dist/poly2tri.js', 'node_modules/robust-predicates/index.js',
  'node_modules/robust-predicates/esm/orient2d.js', 'node_modules/robust-predicates/esm/util.js',
];

export function validateRoadManifest(manifest, hashes, siteEnabled) {
  if (manifest?.schemaVersion !== 1 || manifest.siteEnabled !== siteEnabled ||
      ROAD_CACHE_INPUTS.some(name => manifest.inputs?.[name] !== hashes[name])) {
    throw new Error('Mallas viarias desactualizadas: executa npm run prepare:roads');
  }
}

export function unpackRoadGeometry(manifest, buffer) {
  const batches = {};
  for (const name of ['paved', 'dirt', 'water']) {
    const entry = manifest.batches?.[name];
    if (!entry && name === 'water') { batches[name] = null; continue; }
    if (!entry || entry.positionOrigin?.length !== 3 || !entry.positionOrigin.every(Number.isFinite)) throw new Error('Orixe viaria inválida');
    const arrays = {};
    for (const key of ['renderPositions', 'aRd', 'indices']) {
      const descriptor = entry[key];
      if (!descriptor || !Number.isInteger(descriptor.offset) || descriptor.offset < 0 || descriptor.offset % 4 ||
          !Number.isInteger(descriptor.length) || descriptor.length < 0 || descriptor.offset + descriptor.length * 4 > buffer.byteLength) {
        throw new Error('Buffer viario truncado ou inválido');
      }
      arrays[key] = new (key === 'indices' ? Uint32Array : Float32Array)(buffer, descriptor.offset, descriptor.length);
    }
    const count = arrays.renderPositions.length / 3;
    if (!Number.isInteger(count) || arrays.aRd.length !== count * 4 || arrays.indices.length % 3 ||
        !arrays.renderPositions.every(Number.isFinite) || !arrays.aRd.every(Number.isFinite) || arrays.indices.some(i => i >= count)) {
      throw new Error('Atributos viarios inválidos');
    }
    batches[name] = { ...arrays, positionOrigin: entry.positionOrigin, valid: true, complete: true };
  }
  return { batches, surfaceCorrections: manifest.surfaceCorrections, topology: { precomputed: true, stats: manifest.stats } };
}

const digest = async buffer => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');

export async function loadRoadGeometry(world, progress) {
  progress('Estradas preparadas...');
  const get = async name => {
    const response = await fetch(name, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Falta ${name}: executa npm run prepare:roads`);
    return response;
  };
  const siteEnabled = world.siteCorrections.enabled !== false;
  const manifest = await (await get(`world/roads-${siteEnabled ? 'on' : 'off'}.json`)).json();
  const hashes = Object.fromEntries(await Promise.all(ROAD_CACHE_INPUTS.map(async name =>
    [name, await digest(await (await get(name)).arrayBuffer())])));
  validateRoadManifest(manifest, hashes, siteEnabled);
  const buffer = await (await get(manifest.file)).arrayBuffer();
  if (await digest(buffer) !== manifest.sha256) throw new Error('Buffer viario danado: executa npm run prepare:roads');
  return unpackRoadGeometry(manifest, buffer);
}