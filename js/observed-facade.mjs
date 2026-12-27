import {photoHouseFootprint, validatePhotoHouseFeatures} from './photo-house-features.mjs';

export const OBSERVED_FACADE = Object.freeze({
  ref: '8710104NH2580N', edge: 2,
  sha256: '8667b5063dec54e8d095f41f75659734ced889aa0844a7a9c971bcc9da329956',
  path: 'work/A3D_PEDROUZOS_HOUSE_01/facade-observed.png',
});

export function prepareObservedFacade(spec, projection) {
  const {ref, edge, texture} = projection || {};
  if (ref !== OBSERVED_FACADE.ref || spec?.ref !== ref) throw new Error('observed facade: invalid ref');
  if (edge !== OBSERVED_FACADE.edge || spec.scope !== 'facade'
    || !Array.isArray(spec.wallEdges) || !spec.wallEdges.includes(edge)) throw new Error('observed facade: invalid edge');
  if (spec.source?.src !== `fotos_catastro/${ref}.jpg`
    || spec.source.sha256 !== OBSERVED_FACADE.sha256 || spec.source.placement !== 'approximate')
    throw new Error('observed facade: invalid source');
  if (!texture?.isTexture) throw new Error('observed facade: invalid texture');
  if (spec.base !== 67.11 || spec.eave !== 73.56 ||
    JSON.stringify(spec.footprint) !== '[[-155.41,-957.7],[-150.52,-957.47],[-150.84,-948.85],[-163.57,-949.29],[-163.32,-957.92]]')
    throw new Error('observed facade: rectification geometry changed');
  if (!Array.isArray(spec.openings)) throw new Error('observed facade: invalid openings');
  const p = photoHouseFootprint(spec.footprint);
  for (const o of spec.openings) {
    const a = p[o.edge], b = p[(o.edge + 1) % p.length];
    if (!Number.isInteger(o.edge) || !a || !b ||
      ![o.u, o.width, o.height, o.bottom].every(Number.isFinite) ||
      o.width <= .14 || o.height <= .14 || !['garage', 'shutter', 'door', 'window'].includes(o.kind))
      throw new Error('observed facade: invalid opening');
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (o.u * length - o.width / 2 < 0 || o.u * length + o.width / 2 > length ||
      o.bottom < spec.base || o.bottom + o.height > spec.eave)
      throw new Error('observed facade: opening outside wall');
  }
  for (let i = 0; i < spec.openings.length; i++) for (let j = 0; j < i; j++) {
    const a = spec.openings[i], b = spec.openings[j], start = p[a.edge], end = p[(a.edge + 1) % p.length];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (a.edge === b.edge && Math.abs(a.u - b.u) * length < (a.width + b.width) / 2 &&
      a.bottom < b.bottom + b.height && b.bottom < a.bottom + a.height)
      throw new Error('observed facade: overlapping openings');
  }
  validatePhotoHouseFeatures(spec);
  const copy = structuredClone(spec), indices = new Map();
  copy.openings = spec.openings.filter((opening, index) => {
    if (opening.edge === edge) return false;
    indices.set(index, indices.size);
    return true;
  }).map(opening => structuredClone(opening));
  if (spec.photoDetails) copy.photoDetails = spec.photoDetails.flatMap(detail => {
    if (detail.kind === 'trim') {
      if (spec.openings[detail.opening].edge === edge) return [];
      return [{...detail, opening: indices.get(detail.opening)}];
    }
    return detail.edge === edge ? [] : [structuredClone(detail)];
  });
  if (copy.stonePanel?.edge === edge) delete copy.stonePanel;
  if (copy.stoneBands) copy.stoneBands = copy.stoneBands.filter(band => band.edge !== edge);
  copy.facadeColor = '#aaaaaa';
  return copy;
}

export function createObservedFacadeMesh(THREE, spec, projection) {
  const p = photoHouseFootprint(spec.footprint), a = p[projection.edge], b = p[(projection.edge + 1) % p.length];
  const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
  const area = p.reduce((sum, q, i) => sum + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0);
  if (!length || !Number.isFinite(area) || area === 0 || !Number.isFinite(spec.base)
    || !Number.isFinite(spec.eave) || spec.eave <= spec.base) throw new Error('observed facade: invalid geometry');
  const sign = Math.sign(area), ox = sign * dz / length * 0.02, oz = -sign * dx / length * 0.02;
  const points = [[a[0] + ox, spec.base, a[1] + oz], [b[0] + ox, spec.base, b[1] + oz],
    [b[0] + ox, spec.eave, b[1] + oz], [a[0] + ox, spec.eave, a[1] + oz]];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(i => points[i]), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1], 2));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({map: projection.texture, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, side: THREE.DoubleSide, roughness: 1, metalness: 0});
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'observed-facade-8710104NH2580N';
  mesh.receiveShadow = true;
  mesh.renderOrder = 5;
  return mesh;
}
