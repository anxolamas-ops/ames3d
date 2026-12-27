import { loadOuterDem } from './outer-dem.mjs';
import { createOuterBand } from './outer-band.mjs';
import { createOuterMesh } from './outer-mesh.mjs';

const active = new WeakSet();
const EPS = 0.001;

export async function activateOuterTerrain({ THREE, world, group, lods, outer, load = loadOuterDem,
  buildBand = createOuterBand, buildMesh = createOuterMesh } = {}) {
  const fail = reason => ({ ok: false, reason });
  if (!group || typeof group !== 'object') return fail('invalid group');
  if (active.has(group)) return fail('outer terrain already active or activating');
  active.add(group);
  const resources = [], meshes = [], changes = [];
  let committed = false;
  const visible = outer?.visible;
  try {
    const { GS, I0, J0, GW, dem, meta } = world || {};
    if (!THREE || GS !== 2 || !Number.isSafeInteger(I0) || I0 < 1 ||
        !Number.isSafeInteger(J0) || J0 < 1 || GW !== 2 * I0 + 1 ||
        !(dem instanceof Float32Array) || dem.length !== GW * (2 * J0 + 1) ||
        !meta || meta.GS !== GS || meta.I0 !== I0 || meta.J0 !== J0 ||
        !outer || outer.parent !== group || !Array.isArray(lods)) throw new Error('invalid world or scene');
    const xe = I0 * GS, ze = J0 * GS;
    const height = (x, z) => {
      const column = x / GS + I0, row = z / GS + J0;
      if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || column >= GW ||
          row < 0 || row > 2 * J0) return NaN;
      return dem[row * GW + column];
    };
    const loaded = await load(meta);
    if (!loaded?.ok || typeof loaded.sample !== 'function') throw new Error(`load: ${loaded?.reason || 'invalid result'}`);
    const covered = new Set(), segments = new Set(), geometries = new Set();
    for (const lod of lods) {
      const chunk = lod?.userData?.chunk;
      if (!chunk || ![chunk.x0, chunk.x1, chunk.z0, chunk.z1].every(Number.isFinite) ||
          chunk.x0 < -xe || chunk.x1 > xe || chunk.z0 < -ze || chunk.z1 > ze ||
          chunk.x0 >= chunk.x1 || chunk.z0 >= chunk.z1 ||
          ![chunk.x0, chunk.x1, chunk.z0, chunk.z1].every(value => Number.isInteger(value / GS)) ||
          !Array.isArray(lod.levels) || !lod.levels.length || lod.parent !== group) throw new Error('invalid LOD chunk');
      const perimeter = chunk.x0 === -xe || chunk.x1 === xe || chunk.z0 === -ze || chunk.z1 === ze;
      if (!perimeter) continue;
      if (lod.position.x !== (chunk.x0 + chunk.x1) / 2 || lod.position.z !== (chunk.z0 + chunk.z1) / 2 ||
          lod.position.y !== 0 || lod.rotation.x || lod.rotation.y || lod.rotation.z ||
          lod.scale.x !== 1 || lod.scale.y !== 1 || lod.scale.z !== 1) throw new Error('invalid LOD transform');
      const nx = Math.round((chunk.x1 - chunk.x0) / GS), nz = Math.round((chunk.z1 - chunk.z0) / GS);
      const gridCount = (nx + 1) * (nz + 1);
      for (const level of lod.levels) {
        const mesh = level?.object, geometry = mesh?.geometry, position = geometry?.getAttribute('position');
        const original = geometry?.getIndex();
        if (!mesh || mesh.parent !== lod || mesh.position.x || mesh.position.y || mesh.position.z ||
            mesh.rotation.x || mesh.rotation.y || mesh.rotation.z ||
            mesh.scale.x !== 1 || mesh.scale.y !== 1 || mesh.scale.z !== 1 ||
            !position || position.itemSize !== 3 || position.count !== gridCount + 2 * nx + 2 * nz + 1 ||
            !original || original.itemSize !== 1 || original.count % 3 ||
            !(original.array instanceof Uint16Array || original.array instanceof Uint32Array) || geometries.has(geometry)) {
          throw new Error('invalid perimeter LOD geometry or step');
        }
        geometries.add(geometry);
        for (let point = 0; point < position.count; point++) {
          if (![position.getX(point), position.getY(point), position.getZ(point)].every(Number.isFinite)) {
            throw new Error('non-finite LOD position');
          }
        }
        for (let column = 0; column <= nx; column++) for (let row = 0; row <= nz; row++) {
          const point = column * (nz + 1) + row;
          const x = chunk.x0 + column * GS, z = chunk.z0 + row * GS;
          if (Math.abs(position.getX(point) + lod.position.x - x) > EPS ||
              Math.abs(position.getZ(point) + lod.position.z - z) > EPS) throw new Error('invalid perimeter grid coordinates');
          if (Math.abs(x) === xe || Math.abs(z) === ze) {
            const expected = height(x, z), actual = position.getY(point) + lod.position.y;
            if (!Number.isFinite(expected) || !Number.isFinite(actual) || Math.abs(actual - expected) > 0.01) {
              throw new Error('perimeter height mismatch');
            }
            covered.add(`${x},${z}`);
            if (column < nx && Math.abs(z) === ze) segments.add(`x,${x},${z}`);
            if (row < nz && Math.abs(x) === xe) segments.add(`z,${x},${z}`);
          }
        }
        const kept = [];
        for (let offset = 0; offset < original.count; offset += 3) {
          const triangle = [original.getX(offset), original.getX(offset + 1), original.getX(offset + 2)];
          if (triangle.some(index => !Number.isInteger(index) || index < 0 || index >= position.count)) throw new Error('invalid LOD index');
          const onPlane = (axis, coordinate) => triangle.every(index =>
            Math.abs((axis === 'x' ? position.getX(index) + lod.position.x : position.getZ(index) + lod.position.z) - coordinate) <= EPS);
          const skirt = triangle.some(index => index >= gridCount) &&
            (onPlane('x', -xe) || onPlane('x', xe) || onPlane('z', -ze) || onPlane('z', ze));
          if (!skirt) kept.push(...triangle);
        }
        changes.push({ geometry, original, replacement: new THREE.BufferAttribute(new original.array.constructor(kept), 1) });
      }
    }
    const expectedCoverage = 2 * (2 * I0 + 2 * J0);
    if (covered.size !== expectedCoverage || segments.size !== expectedCoverage) throw new Error('incomplete perimeter coverage');
    const band = await buildBand({ xe, ze, step: GS, borderHeight: height, sample: loaded.sample });
    if (!band?.ok) throw new Error(`band: ${band?.reason || 'invalid result'}`);
    const exterior = await buildMesh({ xe: xe + 512, ze: ze + 512, boundary: band.boundary, sample: loaded.sample });
    if (!exterior?.ok) throw new Error(`mesh: ${exterior?.reason || 'invalid result'}`);
    for (const result of [band, exterior]) {
      if (!(result.positions instanceof Float32Array) || result.positions.length < 9 || result.positions.length % 3 ||
          !(result.indices instanceof Uint16Array || result.indices instanceof Uint32Array) ||
          !result.indices.length || result.indices.length % 3 || !result.positions.every(Number.isFinite) ||
          !result.indices.every(index => index < result.positions.length / 3)) throw new Error('invalid produced geometry');
      const geometry = new THREE.BufferGeometry(); resources.push(geometry);
      geometry.setAttribute('position', new THREE.BufferAttribute(result.positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(result.indices, 1));
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ color: 0x3a4a2c, roughness: 1, side: THREE.DoubleSide });
      resources.push(material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = false; mesh.receiveShadow = false;
      meshes.push(mesh);
    }
    for (const change of changes) change.geometry.setIndex(change.replacement);
    group.add(...meshes);
    outer.visible = false;
    committed = true;
    return { ok: true, meshes, diagnostics: { perimeterPoints: covered.size, levels: changes.length,
      band: band.diagnostics, mesh: exterior.diagnostics } };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  } finally {
    if (!committed) {
      for (const change of changes) change.geometry.index = change.original;
      for (const mesh of meshes) if (mesh.parent === group) group.remove(mesh);
      if (outer) outer.visible = visible;
      for (const resource of resources) resource.dispose();
      active.delete(group);
    }
  }
}
