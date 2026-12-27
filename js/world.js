import * as THREE from 'three';
import { validateSiteCorrections } from './site-corrections.mjs';
import { compilePhotoBuildingParameters } from './photo-observations.mjs';
import { preparePhotoHouseCatalog } from './photo-house-catalog.mjs';

// Mundo xerado por lidar_prep.py en world/. Todo en metros no marco local:
// x cara ao leste, z cara ao sur, y = altura sobre a cota mínima (meta.hmin).
export async function loadWorld(progress) {
  const get = async (f, kind = 'json') => {
    const r = await fetch('world/' + f);
    if (!r.ok) throw new Error('Falta world/' + f + (f === 'photo-observations.json' ? ' (executa node tools/build-photo-observations.mjs)' : ' (executa lidar_prep.py)'));
    return kind === 'json' ? r.json() : r.arrayBuffer();
  };
  progress('Relevo LiDAR...');
  const meta = await get('meta.json');
  const [demBuf, buildings, props, treesBuf, bushesBuf, siteCorrections, photoCatalog, photoObservations, photoHouseCatalog] = await Promise.all([
    get('dem.bin', 'bin'), get('buildings.json'), get('props.json'), get('trees.bin', 'bin'), get('bushes.bin', 'bin'),
    fetch('site-corrections.json', { cache: 'no-store' }).then(response => {
      if (!response.ok) throw new Error(`Falta site-corrections.json (${response.status})`);
      return response.json();
    }), get('photo-catalog.json'), get('photo-observations.json'), get('photo-house-catalog.json')]);
  const photoParameters = compilePhotoBuildingParameters(photoObservations);
  const photoRefs = new Set(photoCatalog.photos.map(photo => photo.ref));
  if (photoRefs.size !== photoCatalog.photos.length || photoRefs.size !== Object.keys(photoParameters).length
    || Object.keys(photoParameters).some(ref => !photoRefs.has(ref)))
    throw new Error('photo-catalog.json e photo-observations.json teñen referencias diferentes');
  if (!photoHouseCatalog || photoHouseCatalog.schemaVersion !== 1 ||
      !Array.isArray(photoHouseCatalog.approved) || !Array.isArray(photoHouseCatalog.inventory))
    throw new Error('Invalid photo-house-catalog.json schema');
  const preparedCatalog = preparePhotoHouseCatalog({
    buildings, photos: photoCatalog, observations: photoObservations,
    places: props.places, approvedSpecs: photoHouseCatalog.approved,
  });
  if (JSON.stringify(preparedCatalog) !== JSON.stringify(photoHouseCatalog))
    throw new Error('photo-house-catalog.json does not match its inputs');
    // As correccións validadas forman parte da escena normal; parámetros antigos non as apagan.
    siteCorrections.enabled = true;
    validateSiteCorrections(siteCorrections, props.roads);
  // vexetación de bordo precalculada (tools/prepare-edge-vegetation.mjs); opcional
  const edgeVeg = await fetch('world/edge-veg.bin').then(r => r.ok ? r.arrayBuffer() : new ArrayBuffer(0)).catch(() => new ArrayBuffer(0));
  const { GS, I0, J0, W, H } = meta;
  const GW = 2 * I0 + 1, GH = 2 * J0 + 1;
  const dem = new Float32Array(demBuf);
  if (dem.length !== GW * GH) throw new Error('dem.bin non coincide con meta.json');

  // Mesma triangulación ca a malla do terreo (LOD 0)
  function heightAt(x, z) {
    const fx = Math.max(0, Math.min(GW - 1.001, x / GS + I0)), fz = Math.max(0, Math.min(GH - 1.001, z / GS + J0));
    const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
    const h = (a, b) => dem[b * GW + a];
    if (ax + az <= 1) return h(i, j) + (h(i + 1, j) - h(i, j)) * ax + (h(i, j + 1) - h(i, j)) * az;
    return h(i + 1, j + 1) + (h(i, j + 1) - h(i + 1, j + 1)) * (1 - ax) + (h(i + 1, j) - h(i + 1, j + 1)) * (1 - az);
  }

  const [LAT0, LON0, LAT1, LON1] = meta.bbox;
  const [LATC, LONC] = meta.center;
  const MX = 111320 * Math.cos(LATC * Math.PI / 180), MZ = 110540;
  const toXZ = (lat, lon) => [(lon - LONC) * MX, -(lat - LATC) * MZ];

  const demTex = new THREE.DataTexture(dem, GW, GH, THREE.RedFormat, THREE.FloatType);
  demTex.minFilter = demTex.magFilter = THREE.NearestFilter;
  demTex.needsUpdate = true;

  return {
    meta, W, H, GS, I0, J0, GW, GH, dem, demTex, heightAt, toXZ, LATC, LONC, bbox: [LAT0, LON0, LAT1, LON1],
    buildings, props, siteCorrections, photoCatalog, photoParameters, photoHouseCatalog,
    trees: new Float32Array(treesBuf), bushes: new Float32Array(bushesBuf), edgeVeg: new Float32Array(edgeVeg),
    // Anacos: a arquitectura está pensada para engadir máis zonas (world/ por anacos) no futuro
    CHUNK: 128,
  };
}

// Itera anacos aliñados á orixe que cobren o rectángulo [x0,x1]x[z0,z1]
export function* chunksOver(x0, x1, z0, z1, size) {
  for (let i = Math.floor(x0 / size); i * size < x1; i++)
    for (let j = Math.floor(z0 / size); j * size < z1; j++)
      yield { i, j, x0: Math.max(x0, i * size), x1: Math.min(x1, (i + 1) * size), z0: Math.max(z0, j * size), z1: Math.min(z1, (j + 1) * size) };
}
