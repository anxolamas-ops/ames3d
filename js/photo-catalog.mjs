const PHOTO_REF = /^[A-Z0-9]+$/;

function polygonCentroid(points) {
  if (!Array.isArray(points) || points.length < 3
    || !points.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) {
    throw new TypeError('Photo building footprint must contain finite XZ points');
  }

  let twiceArea = 0, xSum = 0, zSum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, z0] = points[i], [x1, z1] = points[(i + 1) % points.length];
    const cross = x0 * z1 - x1 * z0;
    twiceArea += cross;
    xSum += (x0 + x1) * cross;
    zSum += (z0 + z1) * cross;
  }
  if (Math.abs(twiceArea) < 1e-8) {
    return {
      x: points.reduce((sum, point) => sum + point[0], 0) / points.length,
      z: points.reduce((sum, point) => sum + point[1], 0) / points.length,
    };
  }
  return { x: xSum / (3 * twiceArea), z: zSum / (3 * twiceArea) };
}

export function buildPhotoMarkers(buildings, catalog) {
  if (!Array.isArray(buildings)) throw new TypeError('buildings must be a list');
  if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.photos)) {
    throw new TypeError('Unsupported photo catalog');
  }

  const seen = new Set();
  const markers = catalog.photos.map(photo => {
    const ref = photo?.ref;
    if (typeof ref !== 'string' || !PHOTO_REF.test(ref)) throw new TypeError('Invalid photo reference');
    if (seen.has(ref)) throw new Error(`Duplicate photo reference: ${ref}`);
    seen.add(ref);
    if (photo.src !== `fotos_catastro/${ref}.jpg`) throw new Error(`Unsafe photo path for ${ref}`);

    const matches = buildings.filter(building => building?.ref === ref && building.main === true);
    if (matches.length !== 1) throw new Error(`Photo ${ref} must match exactly one main building`);
    const position = polygonCentroid(matches[0].p);
    return Object.freeze({ ref, src: photo.src, ...position });
  });
  return Object.freeze(markers.sort((a, b) => a.ref.localeCompare(b.ref)));
}

export function photoMarkerHits(projectedMarkers, x, y, radius) {
  if (!Array.isArray(projectedMarkers) || ![x, y, radius].every(Number.isFinite) || radius < 0) return [];
  return projectedMarkers
    .map(marker => ({ marker, distance: Math.hypot(marker.px - x, marker.py - y) }))
    .filter(hit => hit.distance <= radius)
    .sort((a, b) => a.distance - b.distance || a.marker.ref.localeCompare(b.marker.ref))
    .map(hit => hit.marker);
}
