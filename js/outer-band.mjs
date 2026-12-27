const MAX_VERTICES = 1_000_000;
const MAX_BYTES = 64 * 1024 * 1024;
// Absolute m/m tolerance for the near-border comparison of float32 meshes.
const NEAR_TOLERANCE = 1e-6;

export function createOuterBand({ xe, ze, step, borderHeight, sample, width = 512,
  layerStep = 64, maxDelta = 30, maxCorrectionSlope = 0.35 } = {}) {
  const fail = (reason, diagnostics) => ({ ok: false, reason, ...(diagnostics && { diagnostics }) });
  try {
    if (![xe, ze, step, width, layerStep].every(value => Number.isFinite(value) && value > 0) ||
        !Number.isFinite(maxDelta) || maxDelta < 0 || maxDelta > 30 ||
        !Number.isFinite(maxCorrectionSlope) || maxCorrectionSlope < 0 || maxCorrectionSlope > 0.35 ||
        typeof borderHeight !== 'function' || typeof sample !== 'function') return fail('invalid parameters');
    const nx = 2 * xe / step, nz = 2 * ze / step, layers = width / layerStep;
    const window = 32 / step;
    if (![xe / step, ze / step, nx, nz, layers, 64 / layerStep, window].every(Number.isSafeInteger) ||
      width < 64 || window < 2 || window % 2 !== 0 ||
        ![xe + width, ze + width].every(value => Number.isFinite(Math.fround(value)))) return fail('invalid dimensions');
    const vertexCount = 2 * (nx + nz + 2) * (layers + 1) + 4 * (layers + 1) ** 2;
    const indexCount = 12 * (nx + nz) * layers + 24 * layers ** 2;
    const boundaryCount = 2 * (nx + nz + 2 + 4 * layers) * 3;
    const perimeter = 2 * (nx + nz);
    const bytes = vertexCount * 20 + indexCount * 4 + boundaryCount * 4 + (6 * perimeter + 1) * 8;
    if (!Number.isSafeInteger(vertexCount) || !Number.isSafeInteger(indexCount) ||
        vertexCount > MAX_VERTICES || bytes > MAX_BYTES) return fail('geometry exceeds allocation limit');

    const inner = new Float64Array(perimeter), outer = new Float64Array(perimeter);
    const delta = new Float64Array(perimeter), average = new Float64Array(perimeter);
    const prefix = new Float64Array(2 * perimeter + 1);
    const diagnostics = { maxDelta: 0, maxCorrectionNormalSlope: 0, maxCorrectionTangentialNear: 0,
      maxCorrectionTangentialFar: 0, maxBorderTangential: 0, maxResidual: 0,
      maxCornerSlopeX: 0, maxCornerSlopeZ: 0, affectedBorderLength: 0, affectedBandArea: 0 };
    for (let point = 0; point < perimeter; point++) {
      let x, z;
      if (point < nx) { x = -xe + point * step; z = -ze; }
      else if (point < nx + nz) { x = xe; z = -ze + (point - nx) * step; }
      else if (point < 2 * nx + nz) { x = xe - (point - nx - nz) * step; z = ze; }
      else { x = -xe; z = ze - (point - 2 * nx - nz) * step; }
      const innerValue = borderHeight(x, z), outerValue = sample(x, z);
      if (!Number.isFinite(innerValue) || !Number.isFinite(outerValue)) return fail('invalid border height or sample');
      inner[point] = innerValue;
      outer[point] = outerValue;
      delta[point] = inner[point] - outer[point];
      if (!Number.isFinite(delta[point])) return fail('invalid border correction');
      diagnostics.maxDelta = Math.max(diagnostics.maxDelta, Math.abs(delta[point]));
    }
    for (let point = 0; point < 2 * perimeter; point++) {
      prefix[point + 1] = prefix[point] + (delta[point % perimeter] + delta[(point + 1) % perimeter]) / 2;
    }
    const cycles = Math.floor(window / perimeter), remainder = window % perimeter;
    const half = (window / 2) % perimeter;
    for (let point = 0; point < perimeter; point++) {
      const start = (point - half + perimeter) % perimeter;
      average[point] = (cycles * prefix[perimeter] + prefix[start + remainder] - prefix[start]) / window;
      diagnostics.maxResidual = Math.max(diagnostics.maxResidual, Math.abs(delta[point] - average[point]));
    }
    if (width < 512 && average.some(value => value !== 0)) {
      return fail('width below 512 cannot reach IGN with nonzero mean correction', diagnostics);
    }

    const positions = new Float32Array(vertexCount * 3);
    const corrections = new Float64Array(vertexCount);
    const indices = new Uint32Array(indexCount);
    const boundary = {};
    const sideBases = [];
    let vertex = 0, index = 0;
    // North and south run west to east; east and west run north to south.
    const sides = [
      { name: 'north', count: nx, horizontal: true, sign: -1, forward: true },
      { name: 'east', count: nz, horizontal: false, sign: 1, forward: true },
      { name: 'south', count: nx, horizontal: true, sign: 1, forward: false },
      { name: 'west', count: nz, horizontal: false, sign: -1, forward: false },
    ];
    const weight = (distance, length) => {
      const time = Math.min(distance / length, 1);
      return 1 - time * time * (3 - 2 * time);
    };
    for (const [sideIndex, side] of sides.entries()) {
      const base = vertex, stride = side.count + 1;
      sideBases.push(base);
      for (let point = 0; point <= side.count; point++) {
        const edgeIndex = (sideIndex === 0 ? point : sideIndex === 1 ? nx + point :
          sideIndex === 2 ? 2 * nx + nz - point : perimeter - point) % perimeter;
        const tangent = side.horizontal ? -xe + point * step : -ze + point * step;
        const x0 = side.horizontal ? (point === side.count ? xe : tangent) : side.sign * xe;
        const z0 = side.horizontal ? side.sign * ze : (point === side.count ? ze : tangent);
        for (let layer = 0; layer <= layers; layer++) {
          const distance = layer * layerStep, expandedX = xe + distance, expandedZ = ze + distance;
          const x = Math.fround(side.horizontal ? x0 : side.sign * expandedX);
          const z = Math.fround(side.horizontal ? side.sign * expandedZ : z0);
          const correction = average[edgeIndex] * weight(distance, 512) +
            (delta[edgeIndex] - average[edgeIndex]) * weight(distance, 64);
          const sampled = layer === 0 ? outer[edgeIndex] : sample(x, z);
          if (!Number.isFinite(sampled)) return fail('invalid sample');
          const height = Math.fround(layer === 0 ? inner[edgeIndex] : sampled + correction);
          if (!Number.isFinite(height) || !Number.isFinite(correction)) return fail('invalid height or correction');
          const offset = (base + layer * stride + point) * 3;
          positions[offset] = x; positions[offset + 1] = height; positions[offset + 2] = z;
          if (![positions[offset], positions[offset + 1], positions[offset + 2]].every(Number.isFinite)) return fail('non-finite float32 position');
          corrections[base + layer * stride + point] = height - Math.fround(sampled);
        }
      }
      vertex += stride * (layers + 1);
      for (let point = 0; point < side.count; point++) {
        const first = base + point, second = first + 1;
        const length = Math.hypot(positions[second * 3] - positions[first * 3], positions[second * 3 + 2] - positions[first * 3 + 2]);
        const slope = Math.abs(corrections[second] - corrections[first]) / length;
        if (!Number.isFinite(slope)) return fail('invalid border slope');
        diagnostics.maxBorderTangential = Math.max(diagnostics.maxBorderTangential, slope);
        if (slope > 0.35) diagnostics.affectedBorderLength += length;
      }
      for (let layer = 0; layer < layers; layer++) for (let point = 0; point < side.count; point++) {
        const a = base + layer * stride + point, b = a + 1, c = a + stride, d = c + 1;
        const triangles = side.forward ? [a, b, c, b, d, c] : [a, c, b, b, c, d];
        for (let triangle = 0; triangle < 6; triangle += 3) {
          const first = triangles[triangle], second = triangles[triangle + 1], third = triangles[triangle + 2];
          const dx1 = positions[second * 3] - positions[first * 3], dz1 = positions[second * 3 + 2] - positions[first * 3 + 2];
          const dx2 = positions[third * 3] - positions[first * 3], dz2 = positions[third * 3 + 2] - positions[first * 3 + 2];
          const determinant = dx1 * dz2 - dx2 * dz1;
          if (!(determinant < 0) || !Number.isFinite(determinant)) return fail('degenerate float32 geometry');
          const dv1 = corrections[second] - corrections[first], dv2 = corrections[third] - corrections[first];
          const gx = (dv1 * dz2 - dv2 * dz1) / determinant;
          const gz = (dx1 * dv2 - dx2 * dv1) / determinant;
          const normal = Math.abs(side.horizontal ? gz : gx), tangent = Math.abs(side.horizontal ? gx : gz);
          if (!Number.isFinite(normal) || !Number.isFinite(tangent)) return fail('invalid correction slope');
          diagnostics.maxCorrectionNormalSlope = Math.max(diagnostics.maxCorrectionNormalSlope, normal);
          if (layer * layerStep < 64) {
            diagnostics.maxCorrectionTangentialNear = Math.max(diagnostics.maxCorrectionTangentialNear, tangent);
            if (tangent > 0.35) diagnostics.affectedBandArea += -determinant / 2;
          } else diagnostics.maxCorrectionTangentialFar = Math.max(diagnostics.maxCorrectionTangentialFar, tangent);
        }
        indices.set(triangles, index); index += 6;
      }
    }
    const cornerBases = new Map();
    for (const [signX, signZ, edgeIndex] of [[-1, -1, 0], [1, -1, nx],
      [1, 1, nx + nz], [-1, 1, 2 * nx + nz]]) {
      const base = vertex, stride = layers + 1;
      cornerBases.set(`${signX},${signZ}`, base);
      const horizontalSide = signZ < 0 ? 0 : 2, verticalSide = signX < 0 ? 3 : 1;
      for (let zLayer = 0; zLayer <= layers; zLayer++) for (let xLayer = 0; xLayer <= layers; xLayer++) {
        const target = base + zLayer * stride + xLayer;
        if (xLayer === 0 || zLayer === 0) {
          const source = xLayer === 0
            ? sideBases[horizontalSide] + zLayer * (nx + 1) + (signX < 0 ? 0 : nx)
            : sideBases[verticalSide] + xLayer * (nz + 1) + (signZ < 0 ? 0 : nz);
          positions.set(positions.subarray(source * 3, source * 3 + 3), target * 3);
          corrections[target] = corrections[source];
        } else {
          const x = Math.fround(signX * (xe + xLayer * layerStep));
          const z = Math.fround(signZ * (ze + zLayer * layerStep));
          const distance = Math.max(xLayer, zLayer) * layerStep;
          const correction = average[edgeIndex] * weight(distance, 512) +
            (delta[edgeIndex] - average[edgeIndex]) * weight(distance, 64);
          const sampled = sample(x, z), height = Math.fround(sampled + correction);
          if (![x, z, sampled, height, correction].every(Number.isFinite)) return fail('invalid corner sample or height');
          positions.set([x, height, z], target * 3);
          corrections[target] = height - Math.fround(sampled);
        }
      }
      vertex += stride * stride;
      for (let zLayer = 0; zLayer < layers; zLayer++) for (let xLayer = 0; xLayer < layers; xLayer++) {
        const a = base + zLayer * stride + xLayer, b = a + 1, c = a + stride, d = c + 1;
        const triangles = signX * signZ < 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d];
        for (let triangle = 0; triangle < 6; triangle += 3) {
          const first = triangles[triangle], second = triangles[triangle + 1], third = triangles[triangle + 2];
          const dx1 = positions[second * 3] - positions[first * 3], dz1 = positions[second * 3 + 2] - positions[first * 3 + 2];
          const dx2 = positions[third * 3] - positions[first * 3], dz2 = positions[third * 3 + 2] - positions[first * 3 + 2];
          const determinant = dx1 * dz2 - dx2 * dz1;
          if (!(determinant < 0) || !Number.isFinite(determinant)) return fail('degenerate float32 geometry');
          const dv1 = corrections[second] - corrections[first], dv2 = corrections[third] - corrections[first];
          const gx = Math.abs((dv1 * dz2 - dv2 * dz1) / determinant);
          const gz = Math.abs((dx1 * dv2 - dx2 * dv1) / determinant);
          if (!Number.isFinite(gx) || !Number.isFinite(gz)) return fail('invalid corner correction slope');
          diagnostics.maxCornerSlopeX = Math.max(diagnostics.maxCornerSlopeX, gx);
          diagnostics.maxCornerSlopeZ = Math.max(diagnostics.maxCornerSlopeZ, gz);
          if (Math.max(xLayer, zLayer) * layerStep < 64 && Math.max(gx, gz) > 0.35) diagnostics.affectedBandArea += -determinant / 2;
        }
        indices.set(triangles, index); index += 6;
      }
    }
    for (const [sideIndex, side] of sides.entries()) {
      const result = new Float32Array((side.count + 2 * layers + 1) * 3);
      const lowCorner = cornerBases.get(side.horizontal ? `-1,${side.sign}` : `${side.sign},-1`);
      const highCorner = cornerBases.get(side.horizontal ? `1,${side.sign}` : `${side.sign},1`);
      const cornerStride = layers + 1;
      let point = 0;
      const append = source => { result.set(positions.subarray(source * 3, source * 3 + 3), point++ * 3); };
      for (let layer = layers; layer > 0; layer--) append(lowCorner + (side.horizontal ? layers * cornerStride + layer : layer * cornerStride + layers));
      for (let tangent = 0; tangent <= side.count; tangent++) append(sideBases[sideIndex] + layers * (side.count + 1) + tangent);
      for (let layer = 1; layer <= layers; layer++) append(highCorner + (side.horizontal ? layers * cornerStride + layer : layer * cornerStride + layers));
      boundary[side.name] = result;
    }
    const failures = [];
    if (diagnostics.maxDelta > maxDelta) failures.push('maxDelta');
    if (diagnostics.maxCorrectionNormalSlope > maxCorrectionSlope) failures.push('maxCorrectionNormalSlope');
    if (diagnostics.maxCorrectionTangentialFar > maxCorrectionSlope) failures.push('maxCorrectionTangentialFar');
    if (diagnostics.maxCorrectionTangentialNear > diagnostics.maxBorderTangential + NEAR_TOLERANCE) failures.push('near amplification');
    if (diagnostics.maxCornerSlopeX > maxCorrectionSlope) failures.push('maxCornerSlopeX');
    if (diagnostics.maxCornerSlopeZ > maxCorrectionSlope) failures.push('maxCornerSlopeZ');
    if (failures.length) return fail(`gate exceeded: ${failures.join(', ')}`, diagnostics);
    return { ok: true, positions, indices, boundary, diagnostics };
  } catch (error) {
    return fail(`band unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}
