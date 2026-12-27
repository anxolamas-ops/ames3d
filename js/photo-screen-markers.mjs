export function createPhotoScreenProjector(THREE, camera, world, markers) {
  const buildings = new Map(world.buildings.filter(b => b.main === true).map(b => [b.ref, b]));
  const points = markers.map(marker => {
    const building = buildings.get(marker.ref);
    if (!building || !Number.isFinite(building.eave)) throw new TypeError(`Invalid photo building height: ${marker.ref}`);
    const peaks = (building.roofs || []).map(roof => roof[6]).filter(Number.isFinite);
    return { marker, point: new THREE.Vector3(marker.x, Math.max(building.eave, ...peaks) + 1, marker.z) };
  });
  const direction = new THREE.Vector3(), origin = new THREE.Vector3(), projected = new THREE.Vector3();
  return viewport => {
    const { left, top, width, height } = viewport;
    if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw new RangeError('Invalid photo viewport');
    }
    camera.getWorldDirection(direction);
    camera.getWorldPosition(origin);
    const result = [];
    for (const { marker, point } of points) {
      if (projected.copy(point).sub(origin).dot(direction) <= 0) continue;
      projected.copy(point).project(camera);
      if (![projected.x, projected.y, projected.z].every(Number.isFinite)
        || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || Math.abs(projected.z) > 1) continue;
      result.push({ ...marker, px: left + (projected.x + 1) * width / 2,
        py: top + (1 - projected.y) * height / 2, depth: projected.z });
    }
    return result;
  };
}

export function projectPhotoScreenMarkers(THREE, camera, markers, world, viewport) {
  return createPhotoScreenProjector(THREE, camera, world, markers)(viewport);
}
