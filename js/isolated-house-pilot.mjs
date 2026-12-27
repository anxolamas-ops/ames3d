import { ISOLATED_HOUSE } from './isolated-house-data.mjs';
import { buildPhotoHouses } from './photo-house-engine.mjs';
import { photoHouseReviewedEdges } from './photo-house-features.mjs';
import { prepareObservedFacade, createObservedFacadeMesh } from './observed-facade.mjs';

export function createIsolatedPilot(THREE, world, T, buildBuildings, mergeGeometries, groundStep = 2, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('isolated house: invalid options');
  const {tileSize = 128} = options;
  const specs = world.photoHouseCatalog === undefined ? [ISOLATED_HOUSE] : world.photoHouseCatalog?.approved;
  if (!Array.isArray(specs)) throw new TypeError('photo house approved specs must be an array');
  const pilots = specs.filter(spec => spec?.ref === ISOLATED_HOUSE.ref);
  if (pilots.length !== 1) throw new Error('isolated house requires exactly one pilot specification');
  const refs = new Set(specs.map(spec => spec?.ref));
  const selected = world.buildings.filter(b => refs.has(b.ref) && b.main);
  if (selected.length !== refs.size) throw new Error('isolated house requires exactly one selected main building per reference');
  const projection = options.facadeProjection;
  let projectedSpec;
  if (projection !== undefined) {
    const matches = specs.filter(spec => spec?.ref === projection?.ref);
    if (matches.length !== 1) throw new Error('observed facade: invalid ref or missing approved target');
    projectedSpec = prepareObservedFacade(matches[0], projection);
  }
  const renderSpecs = projectedSpec ? specs.map(spec => spec.ref === projectedSpec.ref ? projectedSpec : spec) : specs;
  const house = buildPhotoHouses(THREE, world, T, renderSpecs, {includeSites: true, groundStep, preserveUnreviewedWalls: true, tileSize});
  const B = buildBuildings({ ...world, buildings: world.buildings.filter(b => !(refs.has(b.ref) && b.main)) }, T);
  const baseline = buildBuildings({ ...world, buildings: selected }, T);
  const specsByRef = new Map(specs.map(s => [s.ref, s]));
  const preservedBuildings = selected.map(b => {
    const spec = specsByRef.get(b.ref);
    return {...b, photoReplacedEdges: photoHouseReviewedEdges(spec),
      ...(spec.scope === 'facade' ? {} : {photoWallsOnly: true})};
  });
  const preserved = preservedBuildings.length ? buildBuildings({...world, buildings: preservedBuildings}, T) : null;
  B.footprints.push(...baseline.footprints.map(p => p.map(point => [...point])));
  const before = new THREE.Group(), after = new THREE.Group();
  before.add(baseline.group);
  after.add(house.group);
  if (preserved) after.add(preserved.group);
  if (projectedSpec) after.add(createObservedFacadeMesh(THREE, projectedSpec, projection));
  before.visible = false;
  after.visible = true;
  let attached = false;
  return {
    B, before, after, surfaces: house.surfaces,
    stats: { triangles: house.stats.triangles + (projectedSpec ? 2 : 0), batches: house.stats.batches + (projectedSpec ? 1 : 0) },
    ...(projectedSpec ? {facadeProjection: {count: 1, ref: projection.ref, edge: projection.edge, source: {...specsByRef.get(projection.ref).source}}} : {}),
    source: { ...pilots[0].source }, engineStats: house.stats, siteStats: house.siteStats, houseRefs: house.refs,
    preservedFacadeCount: specs.filter(s => s.scope === 'facade').length,
    preservedEnvelopeCount: specs.filter(s => s.scope !== 'facade').length,
    attachProps(mats) {
      if (attached) throw new Error('baseline props already attached');
      for (const [model, target] of [[baseline, before], ...(preserved ? [[preserved, after]] : [])]) {
        for (const key of ['stone', 'dark', 'wood', 'tiles', 'plaster', 'metal', 'rail', 'solar']) {
          if (!model[key].length) continue;
          const mesh = new THREE.Mesh(mergeGeometries(model[key]), mats[key]);
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          target.add(mesh);
        }
      }
      attached = true;
    },
    setAfter(value) {
      if (typeof value !== 'boolean') throw new TypeError('isAfter must be boolean');
      before.visible = !value;
      after.visible = value;
    },
    get isAfter() { return after.visible; },
  };
}
