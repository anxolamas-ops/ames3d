// The extension can add northern ground, but never changes the old sides or south.
export function resolveNavigationBounds(world, margin = 0) {
  const W = world?.W, H = world?.H;
  const fail = () => { throw new Error('Límites de navegación inválidos'); };
  if (!Number.isFinite(W) || W <= 0 || !Number.isFinite(H) || H <= 0 ||
      !Number.isFinite(margin) || margin < 0 || margin * 2 >= W || margin * 2 >= H) fail();
  const extension = world.navigationBounds;
  if (extension !== undefined) {
    if (!extension || ![extension.xmin, extension.xmax, extension.zmin, extension.zmax].every(Number.isFinite) ||
        extension.xmin >= extension.xmax || extension.zmin >= extension.zmax ||
        extension.xmin > -W / 2 || extension.xmax < W / 2 ||
        extension.zmin > -H / 2 || extension.zmax < H / 2) fail();
  }

    return {
      xmin: -W / 2 + margin, xmax: W / 2 - margin,
      zmin: extension ? extension.zmin + margin : -H / 2 + margin,
      zmax: H / 2 - margin,
    };
  }

  // Clip a forward ray to the horizontal navigation rectangle.
  export function rayBoundsInterval(origin, direction, bounds, maxDistance = 5000) {
    if (!bounds || ![bounds.xmin, bounds.xmax, bounds.zmin, bounds.zmax].every(Number.isFinite) ||
        bounds.xmin >= bounds.xmax || bounds.zmin >= bounds.zmax) {
      throw new Error('Límites de navegación inválidos');
    }
    if (!origin || !direction || ![origin.x, origin.z, direction.x, direction.z, maxDistance].every(Number.isFinite) ||
        maxDistance < 0) return null;
    let entry = 0, exit = maxDistance;
    for (const [axis, min, max] of [['x', bounds.xmin, bounds.xmax], ['z', bounds.zmin, bounds.zmax]]) {
      const o = origin[axis], d = direction[axis];
      if (d === 0) {
        if (o < min || o > max) return null;
        continue;
      }
      const a = (min - o) / d, b = (max - o) / d;
      entry = Math.max(entry, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (entry > exit) return null;
    }
    return { entry, exit };
  }
