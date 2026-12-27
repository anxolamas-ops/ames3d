const EPS = 0.0002;
const isArray = value => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));

function triangleAreaInRect(points, x0, x1, z0, z1) {
  if (x0 >= x1 || z0 >= z1) return 0;
  let polygon = points;
  for (const [axis, boundary, sign] of [[0, x0, 1], [0, x1, -1], [1, z0, 1], [1, z1, -1]]) {
    const clipped = [];
    for (let index = 0; index < polygon.length; index++) {
      const current = polygon[index], previous = polygon[(index + polygon.length - 1) % polygon.length];
      const currentDistance = sign * (current[axis] - boundary), previousDistance = sign * (previous[axis] - boundary);
      if ((currentDistance < 0) !== (previousDistance < 0)) {
        const ratio = previousDistance / (previousDistance - currentDistance);
        clipped.push([previous[0] + ratio * (current[0] - previous[0]), previous[1] + ratio * (current[1] - previous[1])]);
      }
      if (currentDistance >= 0) clipped.push(current);
    }
    polygon = clipped;
  }
  let area = 0;
  for (let index = 0; index < polygon.length; index++) {
    const first = polygon[index], second = polygon[(index + 1) % polygon.length];
    area += (first[0] - points[0][0]) * (second[1] - points[0][1]) -
      (first[1] - points[0][1]) * (second[0] - points[0][0]);
  }
  return Math.abs(area) / 2;
}

function validateLevels(lod, step) {
  if (!Array.isArray(lod.levels) || !lod.levels.length) throw new Error('Niveis de terreo inválidos');
  for (const [levelIndex, level] of lod.levels.entries()) {
    const descriptor = Object.getOwnPropertyDescriptor(level, 'distance');
    const position = level?.object?.geometry?.attributes?.position, index = level?.object?.geometry?.index;
    if (!descriptor || !('value' in descriptor) || !descriptor.writable || !Number.isFinite(descriptor.value) ||
        descriptor.value < 0 || (levelIndex === 0 && descriptor.value !== 0) ||
        !position || position.itemSize !== 3 || !Number.isSafeInteger(position.count) || position.count < 3 ||
        !['getX', 'getY', 'getZ'].every(method => typeof position[method] === 'function') ||
        !index || index.itemSize !== 1 || !Number.isSafeInteger(index.count) || !index.count || index.count % 3 ||
        typeof index.getX !== 'function') throw new Error('Xeometría ou nivel de terreo inválido');
    for (let vertex = 0; vertex < position.count; vertex++) {
      if (![position.getX(vertex), position.getY(vertex), position.getZ(vertex)].every(Number.isFinite)) {
        throw new Error('Coordenadas de terreo inválidas');
      }
    }
    for (let offset = 0; offset < index.count; offset++) {
      const vertex = index.getX(offset);
      if (!Number.isSafeInteger(vertex) || vertex < 0 || vertex >= position.count) throw new Error('Índice de terreo inválido');
    }
    if (levelIndex === 0) {
      const dx = Math.abs(position.getX(1) - position.getX(0)), dz = Math.abs(position.getZ(1) - position.getZ(0));
      if (!((Math.abs(dx - step) < 1e-6 && dz < 1e-6) || (Math.abs(dz - step) < 1e-6 && dx < 1e-6))) {
        throw new Error('O primeiro nivel non ten paso 2 m; recoméndase q=high');
      }
    }
  }
}

export function lockValleyWaterLod(world, lods, batch) {
  try {
    if (world?.GS !== 2 || world?.CHUNK !== 128 || !Array.isArray(lods) || !lods.length) throw new Error('Terreo inválido');
    const positions = batch?.renderPositions, indices = batch?.indices, origin = batch?.positionOrigin;
    if (batch?.valid !== true || batch?.complete !== true || !isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite) ||
        !isArray(positions) || !positions.length || positions.length % 3 || !positions.every(Number.isFinite) ||
        !isArray(indices) || !indices.length || indices.length % 3 ||
        !indices.every(index => Number.isSafeInteger(index) && index >= 0 && index < positions.length / 3)) {
      throw new Error('Lote de auga inválido');
    }
    const chunks = new Map(), extent = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const lod of lods) {
      const chunk = lod?.userData?.chunk;
        if (!chunk || !Number.isSafeInteger(chunk.i) || !Number.isSafeInteger(chunk.j) ||
          !Number.isSafeInteger(chunk.i + 1) || !Number.isSafeInteger(chunk.j + 1) ||
          !Number.isSafeInteger(chunk.i * world.CHUNK) || !Number.isSafeInteger(chunk.j * world.CHUNK) ||
          !Number.isSafeInteger((chunk.i + 1) * world.CHUNK) || !Number.isSafeInteger((chunk.j + 1) * world.CHUNK) ||
          !['x0', 'x1', 'z0', 'z1'].every(key => Number.isFinite(chunk[key])) ||
          chunk.x0 >= chunk.x1 || chunk.z0 >= chunk.z1 || chunk.x0 < chunk.i * world.CHUNK ||
          chunk.x1 > (chunk.i + 1) * world.CHUNK || chunk.z0 < chunk.j * world.CHUNK || chunk.z1 > (chunk.j + 1) * world.CHUNK) {
        throw new Error('Límites de anaco inválidos');
      }
      const key = `${chunk.i},${chunk.j}`;
      if (chunks.has(key)) throw new Error('Anaco duplicado');
      chunks.set(key, lod);
      extent.x0 = Math.min(extent.x0, chunk.x0); extent.x1 = Math.max(extent.x1, chunk.x1);
      extent.z0 = Math.min(extent.z0, chunk.z0); extent.z1 = Math.max(extent.z1, chunk.z1);
    }
    const selected = new Set();
    for (let offset = 0; offset < indices.length; offset += 3) {
      const points = [indices[offset], indices[offset + 1], indices[offset + 2]].map(index => {
        const xyz = [0, 1, 2].map(axis => positions[index * 3 + axis] + origin[axis]);
        if (!xyz.every(Number.isFinite)) throw new Error('Coordenadas de auga inválidas');
        return [xyz[0], xyz[2]];
      });
      const x0 = Math.min(...points.map(point => point[0])), x1 = Math.max(...points.map(point => point[0]));
      const z0 = Math.min(...points.map(point => point[1])), z1 = Math.max(...points.map(point => point[1]));
      if (x0 < extent.x0 - EPS || x1 > extent.x1 + EPS || z0 < extent.z0 - EPS || z1 > extent.z1 + EPS) {
        throw new Error('Auga fóra dos límites do terreo');
      }
      const firstI = Math.floor((x0 - EPS) / world.CHUNK), lastI = Math.floor((x1 + EPS) / world.CHUNK);
      const firstJ = Math.floor((z0 - EPS) / world.CHUNK), lastJ = Math.floor((z1 + EPS) / world.CHUNK);
      if (![firstI, lastI, firstJ, lastJ].every(Number.isSafeInteger) ||
          (lastI - firstI + 1) * (lastJ - firstJ + 1) > 4 * (chunks.size + 4)) {
        throw new Error('Extensión de triángulo inválida');
      }
      for (let i = firstI; i <= lastI; i++) {
        for (let j = firstJ; j <= lastJ; j++) {
          const lod = chunks.get(`${i},${j}`), tileX0 = i * world.CHUNK, tileZ0 = j * world.CHUNK;
          const tileX1 = tileX0 + world.CHUNK, tileZ1 = tileZ0 + world.CHUNK;
          if (!lod) {
            if (triangleAreaInRect(points, tileX0, tileX1, tileZ0, tileZ1) > 0) {
              throw new Error('Falta un anaco baixo a auga');
            }
            continue;
          }
          const chunk = lod.userData.chunk;
          if (triangleAreaInRect(points, tileX0, chunk.x0, tileZ0, tileZ1) > 0 ||
              triangleAreaInRect(points, chunk.x1, tileX1, tileZ0, tileZ1) > 0 ||
              triangleAreaInRect(points, tileX0, tileX1, tileZ0, chunk.z0) > 0 ||
              triangleAreaInRect(points, tileX0, tileX1, chunk.z1, tileZ1) > 0) {
            throw new Error('Falta cobertura no anaco truncado');
          }
          if (x0 <= chunk.x1 + EPS && x1 >= chunk.x0 - EPS && z0 <= chunk.z1 + EPS && z1 >= chunk.z0 - EPS) selected.add(lod);
        }
      }
    }
    if (!selected.size) throw new Error('A auga non intersecta ningún anaco');
    for (const lod of selected) validateLevels(lod, world.GS);
    const changes = [];
    for (const lod of selected) for (const level of lod.levels.slice(1)) changes.push([level, level.distance]);
    try {
      for (const [level] of changes) level.distance = Number.MAX_VALUE;
    } catch (error) {
      for (const [level, distance] of changes) level.distance = distance;
      throw error;
    }
    return { ok: true, lockedChunks: selected.size };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Erro ao fixar LOD da auga' };
  }
}
