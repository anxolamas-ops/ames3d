import {buildPhotoHouse} from './photo-house-envelope.mjs';
import {buildIsolatedSurroundings} from './isolated-house-surroundings.mjs';

const envelopeKeys = ['plaster', 'stone', 'facade-stone', 'roof', 'frames', 'glass', 'dark'];
const keys = [...envelopeKeys, 'site-stone', 'site-white', 'site-green', 'site-wire', 'site-wood', 'site-lawn'];
const attributesFor = key => key === 'site-lawn' ? {position: 3, normal: 3, uv: 2} :
  key.startsWith('site-') ? {position: 3, normal: 3, color: 3} : {position: 3, normal: 3, uv: 2, color: 3};

export function buildPhotoHouses(THREE, world, T, specs, options = {}) {
  if (!Array.isArray(specs)) throw new TypeError('photo houses: specs must be an array');
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('photo houses: invalid options');
  const {tileSize = 128, maxTrianglesPerHouse = 12000, includeSites = false, groundStep = 2, preserveUnreviewedWalls = false} = options;
  if (!Number.isSafeInteger(tileSize) || tileSize <= 0) throw new RangeError('photo houses: invalid tileSize');
  if (!Number.isSafeInteger(maxTrianglesPerHouse) || maxTrianglesPerHouse <= 0) throw new RangeError('photo houses: invalid maxTrianglesPerHouse');
  if (typeof includeSites !== 'boolean') throw new TypeError('photo houses: invalid includeSites');
  if (typeof preserveUnreviewedWalls !== 'boolean') throw new TypeError('photo houses: invalid preserveUnreviewedWalls');
  if (groundStep !== 2 && groundStep !== 4) throw new RangeError('photo houses: invalid groundStep');
  const sorted = [...specs];
  for (const spec of sorted) {
    if (!spec || typeof spec.ref !== 'string' || !spec.ref.trim()) throw new Error('photo houses: invalid ref');
  }
  sorted.sort((a, b) => a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].ref === sorted[i - 1].ref) throw new Error(`photo houses: duplicate ref ${sorted[i].ref}`);
  }

  const group = new THREE.Group(), geometries = new Set(), materials = new Set();
  const canonical = new Map(), tiles = new Map(), colliders = [], sources = [], surfaces = [];
  const siteStats = {houses: 0, triangles: 0};
  let triangles = 0, currentRef = '';
  const cleanup = () => {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    geometries.clear(); materials.clear();
    group.clear();
  };
  // Fixed render-property surface for the MeshStandardMaterials made by the
  // envelope and surroundings builders; texture identity, never image data.
  const signature = material => JSON.stringify({
    type: material.type, color: material.color.getHex(),
    roughness: material.roughness, metalness: material.metalness,
    vertexColors: material.vertexColors, side: material.side,
    transparent: material.transparent, opacity: material.opacity, alphaTest: material.alphaTest,
    depthTest: material.depthTest, depthWrite: material.depthWrite, flatShading: material.flatShading,
    emissive: material.emissive.getHex(), emissiveIntensity: material.emissiveIntensity,
    blending: material.blending, wireframe: material.wireframe,
    normalScale: material.normalScale?.toArray() ?? null,
    map: material.map?.uuid ?? null, normalMap: material.normalMap?.uuid ?? null,
    alphaMap: material.alphaMap?.uuid ?? null, envMap: material.envMap?.uuid ?? null,
    aoMap: material.aoMap?.uuid ?? null, lightMap: material.lightMap?.uuid ?? null,
    roughnessMap: material.roughnessMap?.uuid ?? null, metalnessMap: material.metalnessMap?.uuid ?? null,
    bumpMap: material.bumpMap?.uuid ?? null, displacementMap: material.displacementMap?.uuid ?? null,
    normalMapType: material.normalMap ? material.normalMapType : null,
    bumpScale: material.bumpMap ? material.bumpScale : null,
    displacementScale: material.displacementMap ? material.displacementScale : null,
    displacementBias: material.displacementMap ? material.displacementBias : null,
    aoMapIntensity: material.aoMap ? material.aoMapIntensity : null,
    lightMapIntensity: material.lightMap ? material.lightMapIntensity : null,
    envMapIntensity: material.envMap ? material.envMapIntensity : null,
  });
  try {
    for (const spec of sorted) {
      currentRef = spec.ref;
      const house = buildPhotoHouse(THREE, world, T, spec, {preserveUnreviewedWalls});
      for (const mesh of house.group.children) {
        geometries.add(mesh.geometry);
        materials.add(mesh.material);
      }
      const site = includeSites && spec.site !== undefined ? buildIsolatedSurroundings(THREE, world, spec, T, groundStep) : null;
      if (site) {
        for (const mesh of site.group.children) {
          geometries.add(mesh.geometry);
          materials.add(mesh.material);
        }
        siteStats.houses++;
        siteStats.triangles += site.stats.triangles;
        surfaces.push(...site.surfaces.map(surface => ({...surface, polygon: surface.polygon.map(point => [...point])})));
        colliders.push(...site.colliders.map(p => p.map(point => [...point])));
      }
      const houseTriangles = house.stats.triangles + (site?.stats.triangles ?? 0);
      if (houseTriangles > maxTrianglesPerHouse) throw new Error(`triangle budget exceeded (${houseTriangles} > ${maxTrianglesPerHouse})`);
      const centroid = spec.footprint.reduce((sum, p) => [sum[0] + p[0] / spec.footprint.length, sum[1] + p[1] / spec.footprint.length], [0, 0]);
      const x = Math.floor(centroid[0] / tileSize), z = Math.floor(centroid[1] / tileSize), key = `${x},${z}`;
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z)) throw new Error('invalid tile coordinates');
      if (!tiles.has(key)) tiles.set(key, {key, x, z, refs: [], triangles: 0, parts: new Map()});
      const tile = tiles.get(key);
      tile.refs.push(spec.ref);
      tile.triangles += houseTriangles;
      triangles += houseTriangles;
      colliders.push(...house.colliders.map(p => p.map(point => [...point])));
      sources.push({...house.source, ref: spec.ref});
      let actual = 0;
      for (const mesh of [...house.group.children, ...(site?.group.children ?? [])]) {
        const materialKey = mesh.name.startsWith('isolated-house-') ? mesh.name.slice('isolated-house-'.length) :
          mesh.name.startsWith('isolated-surroundings-') ? `site-${mesh.name.slice('isolated-surroundings-'.length)}` : '';
        if (!keys.includes(materialKey) || !mesh.isMesh || Array.isArray(mesh.material)) throw new Error(`invalid mesh material key ${materialKey}`);
        const geometry = mesh.geometry, attributes = attributesFor(materialKey);
        if (geometry.index || Object.keys(geometry.attributes).sort().join(',') !== Object.keys(attributes).sort().join(',')) throw new Error(`invalid attributes for ${materialKey}`);
        const count = geometry.attributes.position.count;
        if (count % 3) throw new Error(`invalid triangle count for ${materialKey}`);
        for (const [name, size] of Object.entries(attributes)) {
          const attr = geometry.attributes[name];
          if (attr.itemSize !== size || attr.count !== count || attr.isInterleavedBufferAttribute || !(attr.array instanceof Float32Array)) throw new Error(`invalid ${name} for ${materialKey}`);
        }
        actual += count / 3;
        const sig = signature(mesh.material), prior = canonical.get(materialKey);
        if (prior && prior.signature !== sig) throw new Error(`inconsistent material ${materialKey}`);
        if (!prior) canonical.set(materialKey, {material: mesh.material, signature: sig});
        if (!tile.parts.has(materialKey)) tile.parts.set(materialKey, []);
        tile.parts.get(materialKey).push(geometry);
      }
      if (actual !== houseTriangles) throw new Error('triangle count mismatch');
    }

    currentRef = 'merge';
    const tileStats = [];
    for (const tile of [...tiles.values()].sort((a, b) => a.x - b.x || a.z - b.z)) {
      const tileGroup = new THREE.Group();
      tileGroup.name = `photo-house-tile-${tile.key}`;
      group.add(tileGroup);
      for (const materialKey of keys) {
        const parts = tile.parts.get(materialKey);
        if (!parts) continue;
        const geometry = new THREE.BufferGeometry();
        geometries.add(geometry);
        for (const [name, size] of Object.entries(attributesFor(materialKey))) {
          const length = parts.reduce((sum, part) => sum + part.attributes[name].array.length, 0);
          const array = new Float32Array(length);
          let offset = 0;
          for (const part of parts) {
            array.set(part.attributes[name].array, offset);
            offset += part.attributes[name].array.length;
          }
          geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
        }
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        const mesh = new THREE.Mesh(geometry, canonical.get(materialKey).material);
        mesh.name = `photo-house-${tile.key}-${materialKey}`;
        if (materialKey === 'site-lawn') mesh.receiveShadow = true;
        tileGroup.add(mesh);
      }
      tileStats.push({key: tile.key, refs: [...tile.refs], triangles: tile.triangles, batches: tileGroup.children.length});
    }
    const retainedGeometry = new Set(group.children.flatMap(tile => tile.children.map(mesh => mesh.geometry)));
    for (const geometry of geometries) if (!retainedGeometry.has(geometry)) { geometry.dispose(); geometries.delete(geometry); }
    const retainedMaterials = new Set([...canonical.values()].map(item => item.material));
    for (const material of materials) if (!retainedMaterials.has(material)) { material.dispose(); materials.delete(material); }
    const batches = tileStats.reduce((sum, tile) => sum + tile.batches, 0);
    let disposed = false;
    return {
      group, surfaces, colliders, sources, refs: sorted.map(spec => spec.ref), tiles: tileStats, siteStats,
      stats: {houses: sorted.length, tiles: tileStats.length, triangles, batches, materials: canonical.size},
      dispose() { if (!disposed) { disposed = true; cleanup(); } },
    };
  } catch (error) {
    cleanup();
    throw new Error(`photo houses ref ${currentRef}: ${error.message}`, {cause: error});
  }
}
