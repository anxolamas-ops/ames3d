import {validatePhotoHouseFeatures} from './photo-house-features.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const color = value => typeof value === 'string' && /^#[a-fA-F0-9]{6}$/.test(value);

export function compilePhotoHouseBatches({batch, observationsSha256, buildings, observations, inventory, seedSpecs}) {
  const fail = message => {throw new Error(`photo house batch: ${message}`);};
  if (!batch || batch.schemaVersion !== 1 || typeof batch.hamlet !== 'string' || !batch.hamlet
    || !/^[a-f0-9]{64}$/.test(batch.sourceObservationsSha256 || '')
    || batch.sourceObservationsSha256 !== observationsSha256
    || !Array.isArray(batch.batches) || !Array.isArray(batch.limits)) fail('invalid schema or changed observation source');
  const expected = new Set(inventory.filter(item => item.hamlet === batch.hamlet).map(item => item.ref));
  const mains = new Map(buildings.filter(b => b.main === true).map(b => [b.ref, b]));
  const seeds = new Map(seedSpecs.map(s => [s.ref, s]));
  if (seeds.size !== seedSpecs.length) fail('duplicate seed');
  const detailReviews = batch.detailReviews;
  if (detailReviews !== undefined && (!detailReviews || typeof detailReviews !== 'object' || Array.isArray(detailReviews))) fail('invalid detail reviews');
  const ids = new Set(), seen = new Set(), specs = seedSpecs.map(s => structuredClone(s)), retained = [];
  for (const group of batch.batches) {
    if (!group || typeof group.id !== 'string' || !group.id || ids.has(group.id)
      || !Array.isArray(group.entries) || !group.entries.length || group.entries.length > 6) fail('invalid or duplicate batch');
    ids.add(group.id);
    for (const record of group.entries) {
      const ref = record?.ref, where = `${group.id}/${ref}`;
      if (!expected.has(ref) || seen.has(ref) || !mains.has(ref) || !observations.entries[ref]) fail(`${where}: unknown, misplaced or duplicate reference`);
      seen.add(ref);
      if (record.action !== 'facade' && Object.hasOwn(record, 'visibleBase')) fail(`${where}: visibleBase requires facade`);
      if (record.action === 'existing') {
        if (!seeds.has(ref)) fail(`${where}: missing existing specification`);
        continue;
      }
      if (record.action === 'retain') {
        if (typeof record.reason !== 'string' || !record.reason.trim() || seeds.has(ref)) fail(`${where}: invalid retention`);
        retained.push({ref, batchId: group.id, reason: record.reason});
        continue;
      }
      if (record.action !== 'facade' || seeds.has(ref) || !color(record.color)
        || (record.frames !== undefined && !color(record.frames))
        || (record.glass !== undefined && !color(record.glass))
        || (record.stone !== undefined && typeof record.stone !== 'boolean')
        || (record.dateLabel !== undefined && record.dateLabel !== null && typeof record.dateLabel !== 'string')
        || !Array.isArray(record.facades) || !record.facades.length) fail(`${where}: invalid facade record`);
      const b = mains.get(ref), height = b.eave - b.base;
      const hasVisibleBase = Object.hasOwn(record, 'visibleBase');
      if (hasVisibleBase && (!finite(record.visibleBase) || record.visibleBase < b.base
        || record.visibleBase >= b.eave || b.eave - record.visibleBase < 1)) fail(`${where}: invalid visibleBase`);
      const openingBase = hasVisibleBase ? record.visibleBase : b.base;
      const openingBand = hasVisibleBase ? b.eave - openingBase : height;
      const edgeLength = i => {
        if (!Number.isInteger(i) || i < 0 || i >= b.p.length) fail(`${where}: invalid edge`);
        const a = b.p[i], c = b.p[(i + 1) % b.p.length], length = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (!finite(length) || length <= 0) fail(`${where}: invalid edge length`);
        return length;
      };
      edgeLength(record.frontEdge);
      const edges = [], openings = [];
      for (const facade of record.facades) {
        const length = edgeLength(facade.edge);
        if (edges.includes(facade.edge) || !Array.isArray(facade.openings)) fail(`${where}: duplicate or invalid facade`);
        edges.push(facade.edge);
        for (const tuple of facade.openings) {
          if (!Array.isArray(tuple) || ![5, 7, 8].includes(tuple.length)
            || !tuple.slice(0, 4).every(finite) || !['window', 'shutter', 'garage', 'door'].includes(tuple[4])
            || tuple[0] < 0 || tuple[0] > 1 || tuple[1] < 0 || tuple[1] > 1
            || tuple[2] <= 0 || tuple[2] > 1 || tuple[3] <= 0 || tuple[1] + tuple[3] > 1) fail(`${where}: invalid opening tuple`);
          const [u, bottom, width, openingHeight, kind, columns, rows, depth] = tuple;
          const opening = {edge: facade.edge, u, bottom: openingBase + bottom * openingBand,
            width: width * length, height: openingHeight * openingBand, kind};
          if (hasVisibleBase && ['door', 'garage'].includes(kind) && opening.height < 1.6) fail(`${where}: door or garage below minimum height`);
          if (record.frames !== undefined) opening.frameColor = record.frames;
          if (record.glass !== undefined && kind === 'window') opening.fillColor = record.glass;
          if (columns !== undefined) {
            if (!Number.isInteger(columns) || columns < 1 || columns > 8 || !Number.isInteger(rows) || rows < 1 || rows > 6
              || !['window', 'door'].includes(kind)) fail(`${where}: invalid opening grid`);
            if (depth === undefined) opening.mullions = {columns, rows};
            else {
              if (kind !== 'window' || !finite(depth) || depth < .05 || depth > .8) fail(`${where}: invalid gallery`);
              opening.gallery = {columns, rows, depth};
            }
          }
          openings.push(opening);
        }
      }
      if (!edges.includes(record.frontEdge) || !finite(height) || height <= 0) fail(`${where}: unreviewed front or invalid height`);
      const entry = observations.entries[ref];
      const spec = {ref, source: {...entry.source, placement: 'approximate',
        dateLabel: Object.hasOwn(record, 'dateLabel') ? record.dateLabel : 'FEBRERO 2015'},
        footprint: structuredClone(b.p), base: b.base, eave: b.eave, roof: structuredClone(b.roofs?.[0]),
        scope: 'facade', wallEdges: edges, frontEdge: record.frontEdge, facadeColor: record.color, openings,
        review: {batchId: group.id, scope: 'visible-facades-only', orientation: 'estimated-not-calibrated'},
        notes: [...batch.limits, ...(record.notes ? [record.notes] : [])]};
      if (hasVisibleBase) spec.review.visibleBase = record.visibleBase;
      if (record.stone) spec.stonePanel = {edge: record.frontEdge, u0: 0, u1: 1, bottom: b.base, top: b.eave, maxSeeds: 8};
      if (detailReviews !== undefined) {
        const review = detailReviews[ref];
        if (!review || !Array.isArray(review.details)
          || Object.keys(review).some(k => !['details', 'grids', 'notes'].includes(k))
          || (review.notes !== undefined && (typeof review.notes !== 'string' || !review.notes.trim()))
          || (review.grids !== undefined && !Array.isArray(review.grids))) fail(`${where}: invalid or missing detail review`);
        if (record.photoDetails !== undefined) fail(`${where}: ambiguous detail authoring`);
        spec.photoDetails = structuredClone(review.details);
        const gridIndices = new Set();
        for (const tuple of review.grids ?? []) {
          if (!Array.isArray(tuple) || tuple.length !== 3 || !tuple.every(Number.isInteger)) fail(`${where}: invalid reviewed grid`);
          const [index, columns, rows] = tuple, opening = openings[index];
          if (!opening || gridIndices.has(index) || opening.gallery || opening.mullions
            || !['window', 'door'].includes(opening.kind) || columns < 1 || columns > 8 || rows < 1 || rows > 6) fail(`${where}: invalid reviewed grid`);
          opening.mullions = {columns, rows};
          gridIndices.add(index);
        }
        if (review.notes !== undefined) spec.notes.push(review.notes);
      }
      if (Object.hasOwn(record, 'photoDetails')) {
        if (!Array.isArray(record.photoDetails)) fail(`${where}: invalid photoDetails`);
        spec.photoDetails = structuredClone(record.photoDetails);
        try { validatePhotoHouseFeatures(spec); } catch (error) { fail(`${where}: ${error.message}`); }
      }
      specs.push(spec);
    }
  }
  if (seen.size !== expected.size || [...expected].some(ref => !seen.has(ref))) fail('incomplete hamlet photo coverage');
  if (detailReviews !== undefined) {
    const refs = specs.filter(s => s.scope === 'facade' && !seeds.has(s.ref)).map(s => s.ref);
    if (Object.keys(detailReviews).length !== refs.length || Object.keys(detailReviews).some(ref => !refs.includes(ref))) fail('incomplete or misplaced detail review coverage');
  }
  return {specs: specs.sort((a, b) => a.ref.localeCompare(b.ref)), retained,
    summary: {hamlet: batch.hamlet, batches: ids.size, reviewed: seen.size,
      generated: specs.length - seedSpecs.length, existing: seedSpecs.filter(s => expected.has(s.ref)).length, retained: retained.length}};
}
