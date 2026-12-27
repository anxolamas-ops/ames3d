export function photoHouseFootprint(points) {
  const first = points[0], last = points.at(-1);
  return points.length > 3 && first[0] === last[0] && first[1] === last[1] ? points.slice(0, -1) : points;
}

// Specifications have already been validated before this helper is used.
export function photoHouseReviewedEdges(spec) {
  if (spec.scope === 'facade') return [...spec.wallEdges];
  return [...new Set([
    ...spec.openings.map(opening => opening.edge),
    ...(spec.stonePanel ? [spec.stonePanel.edge] : []),
    ...(spec.stoneBands || []).map(band => band.edge),
  ])];
}

// Called only after the existing footprint, elevations and openings are validated.
export function validatePhotoHouseFeatures(spec) {
  const fail = message => { throw new Error(`invalid ${message}`); };
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const supplied = (object, key) => Object.hasOwn(object, key);
  const footprint = photoHouseFootprint(spec.footprint);
  if (spec.stonePanel?.maxSeeds !== undefined && (!Number.isInteger(spec.stonePanel.maxSeeds)
    || spec.stonePanel.maxSeeds < 8 || spec.stonePanel.maxSeeds > 100)) fail('stone panel seed budget');
  if (spec.scope !== undefined && !['envelope', 'facade'].includes(spec.scope)) fail('scope');
  if (spec.scope === 'facade') {
    if (!Array.isArray(spec.wallEdges) || !spec.wallEdges.length
      || new Set(spec.wallEdges).size !== spec.wallEdges.length
      || spec.wallEdges.some(i => !Number.isInteger(i) || i < 0 || i >= footprint.length)) fail('wallEdges');
    if (spec.site !== undefined || spec.chimney != null || spec.chimneys !== undefined) fail('facade-only site or chimney');
    for (const item of [...spec.openings, ...(spec.stonePanel ? [spec.stonePanel] : []), ...(spec.stoneBands || [])]) {
      if (!spec.wallEdges.includes(item.edge)) fail('feature outside reviewed wall');
    }
  } else if (spec.wallEdges !== undefined) fail('wallEdges without facade scope');
  const color = (object, key) => {
    if (supplied(object, key) && (typeof object[key] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(object[key]))) fail(key);
  };
  if (supplied(spec, 'photoDetails')) {
    if (spec.scope !== 'facade' || !Array.isArray(spec.photoDetails) || spec.photoDetails.length > 24) fail('photoDetails');
    const seen = new Set();
    for (const detail of spec.photoDetails) {
      if (!detail || typeof detail !== 'object' || Array.isArray(detail)) fail('photoDetails item');
      const keys = detail.kind === 'trim' ? ['kind', 'opening', 'color', 'evidence']
        : detail.kind === 'downpipe' ? ['kind', 'edge', 'u', 'color', 'evidence']
        : detail.kind === 'fence' ? ['kind', 'edge', 'u0', 'u1', 'offset', 'height', 'style', 'color', 'evidence']
        : detail.kind === 'trellis' ? ['kind', 'edge', 'u0', 'u1', 'depth', 'height', 'color', 'evidence']
        : detail.kind === 'planter' ? ['kind', 'edge', 'u', 'offset', 'radius', 'height', 'color', 'plantColor', 'evidence'] : null;
      const bad = () => fail(`photoDetails ref ${spec.ref} ${detail.kind}`);
      if (!keys || Object.keys(detail).length !== keys.length || keys.some(k => !supplied(detail, k))
        || typeof detail.evidence !== 'string' || !detail.evidence.trim()
        || typeof detail.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(detail.color)) bad();
      if (detail.kind === 'trim') {
        if (!Number.isInteger(detail.opening) || detail.opening < 0 || detail.opening >= spec.openings.length) fail('photoDetails trim opening');
      } else {
        if (!Number.isInteger(detail.edge) || !spec.wallEdges.includes(detail.edge)) bad();
        if (detail.kind === 'downpipe') {
          if (!finite(detail.u) || detail.u < 0 || detail.u > 1) bad();
        } else if (detail.kind === 'planter') {
          const a = footprint[detail.edge], b = footprint[(detail.edge + 1) % footprint.length];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (![detail.u, detail.offset, detail.radius, detail.height].every(finite)
            || detail.u < 0 || detail.u > 1 || detail.offset < .3 || detail.offset > 3
            || detail.radius < .12 || detail.radius > .35 || detail.height < .2 || detail.height > .7
            || detail.u * len - detail.radius < 0 || detail.u * len + detail.radius > len
            || detail.offset - detail.radius < .05
            || typeof detail.plantColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(detail.plantColor)) bad();
        } else {
          if (![detail.u0, detail.u1, detail.height].every(finite)
            || detail.u0 < 0 || detail.u1 > 1 || detail.u0 >= detail.u1) bad();
          if (detail.kind === 'fence') {
            const a = footprint[detail.edge], b = footprint[(detail.edge + 1) % footprint.length];
            if (!finite(detail.offset) || detail.offset < .25 || detail.offset > 6
              || detail.height < .4 || detail.height > 2.5 || !['rail', 'solid'].includes(detail.style)
              || (detail.u1 - detail.u0) * Math.hypot(b[0] - a[0], b[1] - a[1]) > 20) bad();
          } else if (!finite(detail.depth) || detail.depth < .3 || detail.depth > 3
            || detail.height < 1.6 || detail.height > 3) bad();
        }
      }
      const identity = JSON.stringify(keys.map(k => detail[k]));
      if (seen.has(identity)) fail(`duplicate photoDetails ref ${spec.ref} ${detail.kind}`);
      seen.add(identity);
    }
  }
  const grid = (value, label) => {
    if (!value || typeof value !== 'object' || !Number.isInteger(value.columns) || value.columns < 1 || value.columns > 8
      || !Number.isInteger(value.rows) || value.rows < 1 || value.rows > 6) fail(label);
  };
  for (const opening of spec.openings) {
    color(opening, 'frameColor'); color(opening, 'fillColor');
    if (supplied(opening, 'gallery')) {
      grid(opening.gallery, 'gallery');
      if (opening.kind !== 'window' || !finite(opening.gallery.depth) || opening.gallery.depth < .05 || opening.gallery.depth > .8) fail('gallery');
    }
    if (supplied(opening, 'mullions')) {
      grid(opening.mullions, 'mullions');
      if (!['window', 'door'].includes(opening.kind)) fail('mullions');
    }
  }
  if (supplied(spec, 'chimneys')) {
    if (!Array.isArray(spec.chimneys) || spec.chimneys.length > 8 || spec.chimney != null) fail('chimneys');
    for (const chimney of spec.chimneys) {
      if (!chimney || !Array.isArray(chimney.position) || chimney.position.length !== 3 || !chimney.position.every(finite)
        || !finite(chimney.base) || chimney.base < spec.eave || chimney.position[2] <= chimney.base) fail('chimneys');
      color(chimney, 'color');
    }
  }
  if (supplied(spec, 'stoneBands')) {
    if (!Array.isArray(spec.stoneBands) || spec.stoneBands.length > 16) fail('stoneBands');
    const intersects = (a, b) => a.edge === b.edge && a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom;
    const bands = [];
    for (const band of spec.stoneBands) {
      if (!band || !Number.isInteger(band.edge) || band.edge < 0 || band.edge >= footprint.length
        || ![band.u0, band.u1, band.bottom, band.top].every(finite) || band.u0 < 0 || band.u1 > 1 || band.u0 >= band.u1
        || band.bottom < spec.base || band.top > spec.eave || band.bottom >= band.top) fail('stoneBands');
      color(band, 'color');
      const a = footprint[band.edge], b = footprint[(band.edge + 1) % footprint.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const rect = {...band, left: band.u0 * len, right: band.u1 * len};
      if (bands.some(other => intersects(rect, other)) || spec.openings.some(o => intersects(rect, {
        edge: o.edge, left: o.u * len - o.width / 2, right: o.u * len + o.width / 2, bottom: o.bottom, top: o.bottom + o.height,
      }))) fail('stoneBands overlap');
      bands.push(rect);
    }
  }
}
