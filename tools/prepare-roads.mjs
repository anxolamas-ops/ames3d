import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as THREE from '../vendor/three/build/three.module.js';
import { prepareRoadGeometry } from '../js/road-geometry.mjs';
import { ROAD_CACHE_INPUTS } from '../js/road-cache.mjs';

const root = new URL('../', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const json = name => JSON.parse(read(name));
const hash = value => createHash('sha256').update(value).digest('hex');
const inputs = Object.fromEntries(ROAD_CACHE_INPUTS.map(name => [name, hash(read(name))]));
const meta = json('world/meta.json'), props = json('world/props.json');
const bytes = read('world/dem.bin'), dem = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
const GW = 2 * meta.I0 + 1, GH = 2 * meta.J0 + 1;
if (dem.length !== GW * GH) throw new Error('DEM incompatible');
function heightAt(x, z) {
  const fx = Math.max(0, Math.min(GW - 1.001, x / meta.GS + meta.I0));
  const fz = Math.max(0, Math.min(GH - 1.001, z / meta.GS + meta.J0));
  const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
  const h = (a, b) => dem[b * GW + a];
  if (ax + az <= 1) return h(i, j) + (h(i + 1, j) - h(i, j)) * ax + (h(i, j + 1) - h(i, j)) * az;
  return h(i + 1, j + 1) + (h(i, j + 1) - h(i + 1, j + 1)) * (1 - ax) + (h(i + 1, j) - h(i + 1, j + 1)) * (1 - az);
}
const triangulateShape = (contour, holes = []) => THREE.ShapeUtils.triangulateShape(
  contour.map(([x, z]) => new THREE.Vector2(x, z)), holes.map(h => h.map(([x, z]) => new THREE.Vector2(x, z))));
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
for (const siteEnabled of [false, true].filter(value => !only || only === (value ? 'on' : 'off'))) {
  const start = performance.now();
  console.log(`Preparando estradas site=${siteEnabled ? 'on' : 'off'}...`);
  const geometry = prepareRoadGeometry({ ...meta, props, heightAt, siteCorrections: { ...json('site-corrections.json'), enabled: siteEnabled } }, triangulateShape);
  const chunks = [], batches = {};
  let offset = 0;
  for (const [name, mesh] of Object.entries(geometry.batches)) {
    if (!mesh) { batches[name] = null; continue; }
    const entry = { positionOrigin: mesh.positionOrigin };
    for (const key of ['renderPositions', 'aRd', 'indices']) {
      const array = mesh[key];
      entry[key] = { offset, length: array.length };
      const chunk = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
      chunks.push(chunk); offset += chunk.length;
    }
    batches[name] = entry;
  }
  const buffer = Buffer.concat(chunks), mode = siteEnabled ? 'on' : 'off';
  const file = `world/roads-${mode}.bin`;
  writeFileSync(new URL(file, root), buffer);
  writeFileSync(new URL(`world/roads-${mode}.json`, root), JSON.stringify({ schemaVersion: 1, siteEnabled, inputs,
    file, sha256: hash(buffer), batches, surfaceCorrections: geometry.surfaceCorrections, stats: geometry.topology.stats }, null, 2) + '\n');
  console.log(`${fileURLToPath(new URL(file, root))}: ${(buffer.length / 1048576).toFixed(1)} MiB, ${((performance.now() - start) / 1000).toFixed(1)} s`);
}