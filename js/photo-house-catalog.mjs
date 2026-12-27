import {buildPhotoMarkers} from './photo-catalog.mjs';
import {validatePhotoObservations, compilePhotoBuildingParameters} from './photo-observations.mjs';
import {validatePhotoHouseFeatures, photoHouseFootprint} from './photo-house-features.mjs';

// "approved" means an explicit geometry record, not visual acceptance by the user.
const copy = value => structuredClone(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = (ref, reason) => { throw new Error(`${ref}: ${reason}`); };

function validateSpec(spec, building, entry) {
  const ref = spec.ref;
  if (!spec.source || spec.source.src !== entry.source.src || spec.source.sha256 !== entry.source.sha256)
    fail(ref, 'source changed');
  if (spec.source.placement !== 'approximate') fail(ref, 'invalid source placement');
  if (!equal(spec.footprint, building.p)) fail(ref, 'footprint changed');
  if (spec.base !== building.base || spec.eave !== building.eave
      || !finite(spec.base) || !finite(spec.eave) || spec.eave <= spec.base) fail(ref, 'elevations changed or invalid');
  const p = photoHouseFootprint(spec.footprint);
  const polygon = value => Array.isArray(value) && value.length >= 3
    && value.every(point => Array.isArray(point) && point.length === 2 && point.every(finite));
  if (!polygon(p) || (spec.parcel !== undefined && !polygon(spec.parcel))) fail(ref, 'invalid polygon');
  const area = p.reduce((sum, q, i) => sum + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0);
  if (!finite(area) || Math.abs(area) < 1e-8) fail(ref, 'invalid footprint area');
  const lengths = p.map((q, i) => Math.hypot(q[0] - p[(i + 1) % p.length][0], q[1] - p[(i + 1) % p.length][1]));
  if (lengths.some(n => !finite(n) || n <= 0)) fail(ref, 'invalid footprint edge');
  const edge = n => Number.isInteger(n) && n >= 0 && n < p.length;
  if ((spec.frontEdge !== undefined && !edge(spec.frontEdge)) || (spec.garageEdge !== undefined && !edge(spec.garageEdge))) fail(ref, 'invalid edge');
  if (spec.terraceLevel !== undefined && !finite(spec.terraceLevel)) fail(ref, 'invalid terrace');
  const roof = spec.roof;
  if (!Array.isArray(roof) || roof.length !== 7 || ![roof[0], roof[1], roof[2], roof[3], roof[4], roof[6]].every(finite)
    || roof[2] <= 0 || roof[3] <= 0 || !['h', 'g', 's', 'f'].includes(roof[5])
    || (roof[5] === 'f' ? roof[6] !== spec.eave : roof[6] <= spec.eave)) fail(ref, 'invalid roof');
  const chimneyBase = spec.chimneyBase === undefined ? spec.eave + .61 : spec.chimneyBase;
  if (!finite(chimneyBase) || (spec.chimney != null && (!Array.isArray(spec.chimney) || spec.chimney.length !== 3 || !spec.chimney.every(finite) || spec.chimney[2] <= chimneyBase))) fail(ref, 'invalid chimney');
  for (const key of ['facadeColor', 'roofColor']) if (spec[key] !== undefined && (typeof spec[key] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(spec[key]))) fail(ref, 'invalid color');
  if (!Array.isArray(spec.openings)) fail(ref, 'invalid openings');
  const openings = spec.openings.map(o => {
    if (!o || !edge(o.edge) || ![o.u, o.width, o.bottom, o.height].every(finite) || o.width <= .14 || o.height <= .14 || !['garage', 'shutter', 'door', 'window'].includes(o.kind)) fail(ref, 'invalid opening');
    const left = o.u * lengths[o.edge] - o.width / 2, right = o.u * lengths[o.edge] + o.width / 2, top = o.bottom + o.height;
    if (left < 0 || right > lengths[o.edge] || o.bottom < spec.base || top > spec.eave) fail(ref, 'opening outside wall');
    return {...o, left, right, top};
  });
  for (let i = 0; i < openings.length; i++) for (let j = 0; j < i; j++) {
    const a = openings[i], b = openings[j];
    if (a.edge === b.edge && a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom) fail(ref, 'overlapping openings');
  }
  validatePhotoHouseFeatures(spec);
  const panel = spec.stonePanel;
  if (panel != null && (!edge(panel.edge) || ![panel.u0, panel.u1, panel.bottom, panel.top].every(finite) || panel.u0 < 0 || panel.u1 > 1 || panel.u0 >= panel.u1 || panel.bottom < spec.base || panel.top > spec.eave || panel.bottom >= panel.top)) fail(ref, 'invalid stone panel');
}

export function preparePhotoHouseCatalog({buildings, photos, observations, places, approvedSpecs}) {
  if (!photos || photos.schemaVersion !== 1 || !Array.isArray(photos.photos) || Object.keys(photos).some(k => !['schemaVersion', 'photos'].includes(k))) throw new TypeError('Invalid photo catalog schema');
  for (const photo of photos.photos) if (!photo || Object.keys(photo).some(k => !['ref', 'src'].includes(k))) throw new TypeError('Invalid photo catalog entry');
  const markers = buildPhotoMarkers(buildings, photos);
  validatePhotoObservations(observations);
  const parameters = compilePhotoBuildingParameters(observations);
  const refs = new Set(markers.map(m => m.ref));
  if (Object.keys(observations.entries).length !== refs.size || Object.keys(observations.entries).some(ref => !refs.has(ref))) throw new Error('Photo and observation references differ');
  for (const marker of markers) if (observations.entries[marker.ref].source.src !== marker.src) fail(marker.ref, 'source changed');
  if (!Array.isArray(places) || !Array.isArray(approvedSpecs)) throw new TypeError('places and approvedSpecs must be arrays');
  const hamlets = places.filter(place => place?.sub === 'hamlet');
  if (hamlets.some(place => typeof place.n !== 'string' || !place.n || !Array.isArray(place.xz) || place.xz.length !== 2 || !place.xz.every(finite))) throw new TypeError('Invalid hamlet');
  const approvedMap = new Map();
  for (const spec of approvedSpecs) {
    if (!spec || typeof spec.ref !== 'string' || !refs.has(spec.ref)) throw new Error(`Unknown approved reference: ${spec?.ref}`);
    if (approvedMap.has(spec.ref)) fail(spec.ref, 'duplicate approved reference');
    const building = buildings.find(b => b.ref === spec.ref && b.main === true);
    validateSpec(spec, building, observations.entries[spec.ref]);
    approvedMap.set(spec.ref, spec);
  }
  const inventory = markers.map(marker => {
    const entry = observations.entries[marker.ref];
    const nearest = hamlets.map(p => ({name: p.n, distance: Math.hypot(marker.x - p.xz[0], marker.z - p.xz[1])}))
      .filter(p => p.distance <= 500).sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name))[0];
    const approved = approvedMap.has(marker.ref);
    const spec = approvedMap.get(marker.ref);
    return {ref: marker.ref, source: copy(entry.source),
      dateLabel: spec && Object.hasOwn(spec.source, 'dateLabel') ? spec.source.dateLabel : entry.dateLabel,
      position: {x: marker.x, z: marker.z}, hamlet: nearest?.name ?? null,
      hamletDistance: nearest ? Math.round(nearest.distance * 10) / 10 : null,
      status: approved ? 'approved' : 'needs-review', attributes: copy(entry.attributes),
      parameters: copy(parameters[marker.ref]),
      missingGeometry: approved ? [] : ['facadePlacement', 'openings', 'siteLayout'],
      reasons: approved ? [] : ['no-approved-geometry']};
  });
  const byHamlet = {};
  for (const item of inventory) {
    const key = item.hamlet ?? 'unassigned';
    if (!Object.hasOwn(byHamlet, key)) Object.defineProperty(byHamlet, key, {value: {photos: 0, approved: 0, needsReview: 0}, enumerable: true});
    const counts = byHamlet[key];
    counts.photos++;
    counts[item.status === 'approved' ? 'approved' : 'needsReview']++;
  }
  return {schemaVersion: 1, approved: [...approvedMap.values()].sort((a, b) => a.ref.localeCompare(b.ref)).map(copy),
    inventory, summary: {photos: inventory.length, approved: approvedMap.size, needsReview: inventory.length - approvedMap.size, byHamlet},
    limits: ['Approved means an explicit geometry record, not user visual acceptance.', 'Needs-review photos do not provide complete house geometry.']};
}
