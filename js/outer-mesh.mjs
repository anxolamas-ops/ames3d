const MAX_VERTICES = 1_000_000;
const MAX_BYTES = 64 * 1024 * 1024;
const BAND_WIDTH = 512;
const CORNER_STEP = 64;
const BORDER_STEP = 2;

export function createOuterMesh({ xe, ze, boundary, sample, extension = 5120,
  layerStep = 64, maxSpacing = 32 } = {}) {
  const fail = reason => ({ ok: false, reason });
  try {
    if (![xe, ze, extension, layerStep, maxSpacing].every(value => Number.isFinite(value) && value > 0) ||
        maxSpacing > 32 || typeof sample !== 'function' || !boundary) return fail('invalid parameters');
    const innerX = xe - BAND_WIDTH, innerZ = ze - BAND_WIDTH;
    const layers = extension / layerStep;
    if (![innerX / BORDER_STEP, innerZ / BORDER_STEP, layers].every(Number.isSafeInteger) ||
        innerX <= 0 || innerZ <= 0 || layers < 1 ||
        Math.fround(xe) !== xe || Math.fround(ze) !== ze ||
        ![xe + extension, ze + extension].every(value => Number.isFinite(Math.fround(value)))) {
      return fail('invalid dimensions');
    }
    const innerNX = innerX + 2 * BAND_WIDTH / CORNER_STEP;
    const innerNZ = innerZ + 2 * BAND_WIDTH / CORNER_STEP;
    const nx = Math.ceil(2 * (xe + extension) / maxSpacing);
    const nz = Math.ceil(2 * (ze + extension) / maxSpacing);
    const innerPerimeter = 2 * (innerNX + innerNZ), perimeter = 2 * (nx + nz);
    const vertexCount = innerPerimeter + layers * perimeter;
    const triangleCount = innerPerimeter + perimeter + 2 * (layers - 1) * perimeter;
    const indexCount = triangleCount * 3, bytes = vertexCount * 12 + indexCount * 4;
    if (![innerNX, innerNZ, nx, nz, innerPerimeter, perimeter, vertexCount, triangleCount, indexCount, bytes]
      .every(Number.isSafeInteger) || vertexCount > MAX_VERTICES || bytes > MAX_BYTES) {
      return fail('geometry exceeds allocation limit');
    }
    const sides = [
      { name: 'north', horizontal: true, sign: -1, forward: true, count: innerNX, extent: xe },
      { name: 'east', horizontal: false, sign: 1, forward: true, count: innerNZ, extent: ze },
      { name: 'south', horizontal: true, sign: 1, forward: false, count: innerNX, extent: xe },
      { name: 'west', horizontal: false, sign: -1, forward: false, count: innerNZ, extent: ze },
    ];
    for (const side of sides) {
      const points = boundary[side.name];
      if (!(points instanceof Float32Array) || points.length !== (side.count + 1) * 3) return fail('invalid boundary size');
      let previous = -Infinity;
      for (let point = 0; point <= side.count; point++) {
        const offset = point * 3, tangent = points[offset + (side.horizontal ? 0 : 2)];
        const fixed = points[offset + (side.horizontal ? 2 : 0)], height = points[offset + 1];
        const cornerIntervals = BAND_WIDTH / CORNER_STEP;
        const coreIntervals = side.count - 2 * cornerIntervals;
        const expected = point <= cornerIntervals ? -side.extent + point * CORNER_STEP :
          point <= cornerIntervals + coreIntervals ? -side.extent + BAND_WIDTH + (point - cornerIntervals) * BORDER_STEP :
            side.extent - BAND_WIDTH + (point - cornerIntervals - coreIntervals) * CORNER_STEP;
        if (![tangent, fixed, height].every(Number.isFinite) || !(tangent > previous) ||
            !Object.is(tangent, Math.fround(expected)) ||
            !Object.is(fixed, Math.fround(side.sign * (side.horizontal ? ze : xe)))) return fail('invalid boundary geometry');
        previous = tangent;
      }
    }
    const samePoint = (first, firstPoint, second, secondPoint) => {
      const firstBits = new Uint32Array(first.buffer, first.byteOffset + firstPoint * 12, 3);
      const secondBits = new Uint32Array(second.buffer, second.byteOffset + secondPoint * 12, 3);
      return firstBits.every((value, index) => value === secondBits[index]);
    };
    if (!samePoint(boundary.north, 0, boundary.west, 0) ||
        !samePoint(boundary.north, innerNX, boundary.east, 0) ||
        !samePoint(boundary.south, 0, boundary.west, innerNZ) ||
        !samePoint(boundary.south, innerNX, boundary.east, innerNZ)) return fail('boundary corners differ');
    for (const side of sides) {
      const points = boundary[side.name];
      for (let offset = 0; offset < points.length; offset += 3) {
        const height = sample(points[offset], points[offset + 2]);
        if (!Number.isFinite(height) || !Number.isFinite(Math.fround(height)) ||
            Math.abs(points[offset + 1] - height) > 0.001) return fail('invalid boundary sample or height');
      }
    }
    const positions = new Float32Array(vertexCount * 3), indices = new Uint32Array(indexCount);
    const sideIndex = (base, countX, countZ, side, point) => {
      const length = 2 * (countX + countZ);
      const offset = side === 0 ? point : side === 1 ? countX + point :
        side === 2 ? countX + countZ + countX - point : length - point;
      return base + offset % length;
    };
    for (const [sideNumber, side] of sides.entries()) {
      const points = boundary[side.name];
      for (let point = 0; point <= side.count; point++) {
        positions.set(points.subarray(point * 3, point * 3 + 3), sideIndex(0, innerNX, innerNZ, sideNumber, point) * 3);
      }
    }
    for (let layer = 1; layer <= layers; layer++) {
      const base = innerPerimeter + (layer - 1) * perimeter;
      const extentX = Math.fround(xe + layer * layerStep), extentZ = Math.fround(ze + layer * layerStep);
      if (!(extentX > (layer === 1 ? xe : Math.fround(xe + (layer - 1) * layerStep))) ||
          !(extentZ > (layer === 1 ? ze : Math.fround(ze + (layer - 1) * layerStep)))) return fail('degenerate float32 layers');
      for (const [sideNumber, side] of sides.entries()) {
        const count = side.horizontal ? nx : nz, extent = side.horizontal ? extentX : extentZ;
        let previous = -Infinity;
        for (let point = 0; point <= count; point++) {
          const tangent = point === 0 ? -extent : point === count ? extent : Math.fround(-extent + 2 * extent * point / count);
          if (point > 0 && (!(tangent > previous) || tangent - previous > maxSpacing)) return fail('invalid float32 spacing');
          previous = tangent;
          if ((sideNumber < 2 && point === count) || (sideNumber >= 2 && point === 0)) continue;
          const x = side.horizontal ? tangent : side.sign * extentX;
          const z = side.horizontal ? side.sign * extentZ : tangent;
          const sampled = sample(x, z), height = Math.fround(sampled);
          if (!Number.isFinite(sampled) || !Number.isFinite(height)) return fail('invalid sample or coverage');
          positions.set([x, height, z], sideIndex(base, nx, nz, sideNumber, point) * 3);
        }
      }
    }
    let index = 0;
    const triangle = (first, second, third, forward) => {
      if (!forward) [second, third] = [third, second];
      const firstOffset = first * 3, secondOffset = second * 3, thirdOffset = third * 3;
      const determinant = (positions[secondOffset] - positions[firstOffset]) * (positions[thirdOffset + 2] - positions[firstOffset + 2]) -
        (positions[secondOffset + 2] - positions[firstOffset + 2]) * (positions[thirdOffset] - positions[firstOffset]);
      if (!(determinant < 0) || !Number.isFinite(determinant)) throw new Error('degenerate or inverted geometry');
      indices[index++] = first; indices[index++] = second; indices[index++] = third;
    };
    for (const [sideNumber, side] of sides.entries()) {
      const count = side.horizontal ? nx : nz, points = boundary[side.name];
      let innerPoint = 0, outerPoint = 0;
      while (innerPoint < side.count || outerPoint < count) {
        const nextInner = innerPoint < side.count ?
          (points[(innerPoint + 1) * 3 + (side.horizontal ? 0 : 2)] + side.extent) / (2 * side.extent) : Infinity;
        const nextOuter = outerPoint < count ? (outerPoint + 1) / count : Infinity;
        const inner = sideIndex(0, innerNX, innerNZ, sideNumber, innerPoint);
        const outer = sideIndex(innerPerimeter, nx, nz, sideNumber, outerPoint);
        if (nextInner <= nextOuter) {
          const next = sideIndex(0, innerNX, innerNZ, sideNumber, innerPoint + 1);
          triangle(inner, next, outer, side.forward);
          innerPoint++;
        }
        if (nextOuter <= nextInner) {
          const next = sideIndex(innerPerimeter, nx, nz, sideNumber, outerPoint + 1);
          triangle(sideIndex(0, innerNX, innerNZ, sideNumber, innerPoint), next, outer, side.forward);
          outerPoint++;
        }
      }
      for (let layer = 1; layer < layers; layer++) {
        const innerBase = innerPerimeter + (layer - 1) * perimeter, outerBase = innerBase + perimeter;
        for (let point = 0; point < count; point++) {
          const first = sideIndex(innerBase, nx, nz, sideNumber, point);
          const second = sideIndex(innerBase, nx, nz, sideNumber, point + 1);
          const third = sideIndex(outerBase, nx, nz, sideNumber, point);
          const fourth = sideIndex(outerBase, nx, nz, sideNumber, point + 1);
          triangle(first, second, third, side.forward);
          triangle(second, fourth, third, side.forward);
        }
      }
    }
    if (index !== indexCount) return fail('invalid index count');
    return { ok: true, positions, indices, diagnostics: { vertexCount, triangleCount, bytes } };
  } catch (error) {
    return fail(`mesh unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}
