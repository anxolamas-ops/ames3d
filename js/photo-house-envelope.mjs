import {validatePhotoHouseFeatures, photoHouseFootprint, photoHouseReviewedEdges} from './photo-house-features.mjs';
import {polygonsOverlap} from './site-corrections.mjs';
import {applyRoadClearances, renderedRoadQuads} from './road-clearance.mjs';

// All geometry is accumulated locally, so the caller owns neither temporary geometry
// nor any of its textures. Coordinates remain in the world X/Z frame.
export function buildPhotoHouse(THREE, world, T, spec, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || (options.preserveUnreviewedWalls !== undefined && typeof options.preserveUnreviewedWalls !== 'boolean'))
    throw new TypeError('isolated house: invalid preserveUnreviewedWalls options');
  const fail = message => { throw new Error(`isolated house: ${message}`); };
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const polygon = (p, label) => {
    if (!Array.isArray(p) || p.length < 3 || p.some(v => !Array.isArray(v) || v.length !== 2 || !v.every(finite))) fail(`invalid ${label}`);
  };
  if (!spec || typeof spec.ref !== 'string' || !spec.ref) fail('invalid ref');
  if (spec.source?.src !== `fotos_catastro/${spec.ref}.jpg`
    || !/^[a-f0-9]{64}$/.test(spec.source?.sha256 ?? '')
    || spec.source?.placement !== 'approximate') fail(`ref ${spec.ref}: invalid source`);
  if (!T?.RoofingTiles006?.c?.isTexture) fail('missing roof texture');
  polygon(spec.footprint, 'footprint');
  if (spec.parcel !== undefined) polygon(spec.parcel, 'parcel');
  const matches = (world?.buildings || []).filter(b => b.ref === spec.ref && b.main === true);
  if (matches.length !== 1 || JSON.stringify(matches[0].p) !== JSON.stringify(spec.footprint)) fail(`ref ${spec.ref}: missing, ambiguous or footprint mismatch`);
  if (![spec.base, spec.eave].every(finite) || spec.eave <= spec.base
    || (spec.terraceLevel !== undefined && !finite(spec.terraceLevel))) fail('invalid elevations');
  const [rx, rz, a, b, angle, type, peak] = spec.roof || [];
  if (![rx, rz, a, b, angle, peak].every(finite) || a <= 0 || b <= 0
    || !['h', 'g', 's', 'f'].includes(type) || (type === 'f' ? peak !== spec.eave : peak <= spec.eave)) fail('invalid roof');
  const chimneyBase = spec.chimneyBase === undefined ? spec.eave + .61 : spec.chimneyBase;
  if (!finite(chimneyBase) || (spec.chimney != null
    && (!Array.isArray(spec.chimney) || spec.chimney.length !== 3 || !spec.chimney.every(finite) || spec.chimney[2] <= chimneyBase))) fail('invalid chimney');
  const colorValue = (value, fallback) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) fail('invalid color');
    return value;
  };
  const facadeColor = colorValue(spec.facadeColor, 0xf1f0e9);
  const roofColor = new THREE.Color(colorValue(spec.roofColor, 0x656968));
  const p = photoHouseFootprint(spec.footprint);
  const edge = i => {
    if (!Number.isInteger(i) || i < 0 || i >= p.length) fail('invalid edge');
    const A = p[i], B = p[(i + 1) % p.length], dx = B[0] - A[0], dz = B[1] - A[1], len = Math.hypot(dx, dz);
    if (!(len > 0)) fail('zero length edge');
    return {A, dx: dx / len, dz: dz / len, len};
  };
  p.forEach((_, i) => edge(i));
  if (spec.frontEdge !== undefined) edge(spec.frontEdge);
  if (spec.garageEdge !== undefined) edge(spec.garageEdge);
  if (!Array.isArray(spec.openings)) fail('invalid openings');
  const openings = spec.openings.map(o => {
    const e = edge(o.edge);
    if (![o.u, o.width, o.bottom, o.height].every(finite) || o.width <= .14 || o.height <= .14 || !['garage', 'shutter', 'door', 'window'].includes(o.kind)) fail('invalid opening');
    const left = o.u * e.len - o.width / 2, right = o.u * e.len + o.width / 2, top = o.bottom + o.height;
    if (left < 0 || right > e.len || o.bottom < spec.base || top > spec.eave) fail('opening outside wall');
    return {...o, left, right, top};
  });
  for (let i = 0; i < openings.length; i++) for (let j = 0; j < i; j++) {
    const x = openings[i], y = openings[j];
    if (x.edge === y.edge && x.left < y.right && x.right > y.left && x.bottom < y.top && x.top > y.bottom) fail('overlapping openings');
  }
  validatePhotoHouseFeatures(spec);
  const panel = spec.stonePanel;
  const texturedFacadeStone = spec.scope === 'facade' && panel != null;
  if (texturedFacadeStone && !T?.Bricks089?.c?.isTexture) fail('missing facade stone color texture');
  if (texturedFacadeStone && !T?.Bricks089?.n?.isTexture) fail('missing facade stone normal texture');
  if (panel != null) {
    edge(panel.edge);
    if (![panel.u0, panel.u1, panel.bottom, panel.top].every(finite) || panel.u0 < 0 || panel.u1 > 1 || panel.u0 >= panel.u1 || panel.bottom < spec.base || panel.top > spec.eave || panel.bottom >= panel.top) fail('invalid stone panel');
  }
  const area = p.reduce ( (sum, q, i) => sum + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0);
  if (!finite(area) || Math.abs(area) < 1e-8) fail('invalid footprint area');
  const buffers = Object.fromEntries(['plaster', 'stone', 'facade-stone', 'roof', 'frames', 'glass', 'dark'].map(k => [k, {positions: [], uvs: [], colors: []}]));
  const append = (key, geometry, color = 0xffffff) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv'), c = new THREE.Color(color);
    if (key === 'roof') c.multiply(roofColor);
    const dst = buffers[key];
    for (let i = 0; i < pos.count; i++) {
      dst.positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      dst.uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      dst.colors.push(c.r, c.g, c.b);
    }
    if (g !== geometry) g.dispose();
    geometry.dispose();
  };
  const triangle = (key, pts, uvs, color) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs.flat(), 2));
    append(key, g, color);
  };
  const face = (key, pts, color, reverse = false, uv = [[0, 0], [1, 0], [1, 1], [0, 1]]) => {
    const order = reverse ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < 6; i += 3) triangle(key, order.slice(i, i + 3).map(n => pts[n]), order.slice(i, i + 3).map(n => uv[n]), color);
  };
  const outward = area > 0 ? 1 : -1;
  const point = (e, u, y, depth = 0) => [e.A[0] + e.dx * u + outward * e.dz * depth, y, e.A[1] + e.dz * u - outward * e.dx * depth];
  const wallFace = (key, e, l, r, bottom, top, depth, color) => face(key, [point(e, l, bottom, depth), point(e, r, bottom, depth), point(e, r, top, depth), point(e, l, top, depth)], color, area > 0,
    key === 'facade-stone' ? [[l / 2, bottom / 2], [r / 2, bottom / 2], [r / 2, top / 2], [l / 2, top / 2]] : undefined);
  const box = (key, x, y, z, w, h, d, rotation, color) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.rotateY(rotation); g.translate(x, y, z); append(key, g, color);
  };
  const wallBox = (key, e, u, y, w, h, d, depth, color) => {
    const [x, yy, z] = point(e, u, y, depth);
    box(key, x, yy, z, w, h, d, Math.atan2(-e.dz, e.dx), color);
  };
  const reviewedEdges = spec.scope === 'facade' || options.preserveUnreviewedWalls ? photoHouseReviewedEdges(spec) : null;
  for (let i = 0; i < p.length; i++) {
    if (reviewedEdges && !reviewedEdges.includes(i)) continue;
    const e = edge(i), os = openings.filter(o => o.edge === i);
    const xs = [...new Set([0, e.len, ...os.flatMap(o => [o.left, o.right])])].sort((x, y) => x - y);
    const ys = [...new Set([spec.base, spec.eave, ...os.flatMap(o => [o.bottom, o.top])])].sort((x, y) => x - y);
    for (let xi = 0; xi < xs.length - 1; xi++) for (let yi = 0; yi < ys.length - 1; yi++) {
      const u = (xs[xi] + xs[xi + 1]) / 2, y = (ys[yi] + ys[yi + 1]) / 2;
      if (!os.some(o => u > o.left && u < o.right && y > o.bottom && y < o.top)) wallFace('plaster', e, xs[xi], xs[xi + 1], ys[yi], ys[yi + 1], 0, facadeColor);
    }
    for (const o of os) {
      const middle = (o.left + o.right) / 2, cy = (o.bottom + o.top) / 2, t = .07;
      const depth = o.gallery?.depth ?? 0, frameColor = o.frameColor ?? 0xffffff;
      wallBox('frames', e, middle, o.bottom + t / 2, o.width, t, .07, depth + .025, frameColor);
      wallBox('frames', e, middle, o.top - t / 2, o.width, t, .07, depth + .025, frameColor);
      for (const u of [o.left + t / 2, o.right - t / 2]) wallBox('frames', e, u, cy, t, o.height, .07, depth + .025, frameColor);
      const fill = o.kind === 'garage' ? 'frames' : o.kind === 'shutter' ? 'frames' : o.kind === 'door' ? 'dark' : 'glass';
      const color = o.kind === 'garage' ? 0xeeeeeb : o.kind === 'shutter' ? 0xc9cbc8 : o.kind === 'door' ? 0x49372c : 0x6a8993;
      wallBox(fill, e, middle, cy, o.width - 2 * t, o.height - 2 * t, .025, o.gallery ? depth + .025 : -.025, o.fillColor ?? color);
      if (o.kind === 'door') wallBox('glass', e, middle, o.bottom + o.height * .72, o.width * .55, o.height * .32, .03, -.005, o.fillColor ?? 0x6a8993);
      const grid = o.gallery ?? o.mullions;
      if (grid) {
        for (let k = 1; k < grid.columns; k++) wallBox('frames', e, o.left + o.width * k / grid.columns, cy, .05, o.height - 2 * t, .07, depth + .025, frameColor);
        for (let k = 1; k < grid.rows; k++) wallBox('frames', e, middle, o.bottom + o.height * k / grid.rows, o.width - 2 * t, .05, .07, depth + .025, frameColor);
      }
      if (o.gallery) {
        for (const [u, reverse] of [[o.left + t, area > 0], [o.right - t, area < 0]]) {
          face('glass', [point(e, u, o.bottom + t, -.025), point(e, u, o.bottom + t, depth + .025), point(e, u, o.top - t, depth + .025), point(e, u, o.top - t, -.025)], o.fillColor ?? color, reverse);
        }
        for (const y of [o.bottom + t / 2, o.top - t / 2]) wallBox('frames', e, middle, y, o.width, .05, depth + .05, depth / 2, frameColor);
        for (const u of [o.left + t / 2, o.right - t / 2]) wallBox('frames', e, u, cy, .05, o.height, depth + .05, depth / 2, frameColor);
      }
      if (o.kind === 'garage' || o.kind === 'shutter') {
        const n = o.kind === 'garage' ? 9 : 12;
        for (let k = 1; k < n; k++) wallBox('dark', e, middle, o.bottom + o.height * k / n, o.width - 2 * t, .014, .012, -.006, 0xb5b7b4);
      }
    }
  }
  let stones = 0;
  for (const band of spec.stoneBands ?? []) {
    const e = edge(band.edge), l = band.u0 * e.len, r = band.u1 * e.len;
    wallFace('stone', e, l, r, band.bottom, band.top, .018, band.color ?? 0x98968d);
    for (let y = band.bottom + .38; y + .0065 < band.top; y += .38)
      wallBox('dark', e, (l + r) / 2, y, r - l, .013, .01, .025, 0xc9c4b8);
  }
  // Pale mortar remains visible between irregular individual stones.
  if (panel != null) {
    const e = edge(panel.edge), l = panel.u0 * e.len, r = panel.u1 * e.len;
    const os = openings.filter(o => o.edge === panel.edge);
    const xs = [...new Set([l, r, ...os.flatMap(o => [Math.max(l, Math.min(r, o.left)), Math.max(l, Math.min(r, o.right))])])].sort((x, y) => x - y);
    const ys = [...new Set([panel.bottom, panel.top, ...os.flatMap(o => [Math.max(panel.bottom, Math.min(panel.top, o.bottom)), Math.max(panel.bottom, Math.min(panel.top, o.top))])])].sort((x, y) => x - y);
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
      const L = xs[i], R = xs[i + 1], B = ys[j], H = ys[j + 1];
      if (os.some(o => (L + R) / 2 > o.left && (L + R) / 2 < o.right && (B + H) / 2 > o.bottom && (B + H) / 2 < o.top)) continue;
      if (texturedFacadeStone) {
        wallFace('facade-stone', e, L, R, B, H, .008, 0xffffff);
        continue;
      }
      wallFace('stone', e, L, R, B, H, .008, 0xe9e8e2);
      if (R - L < .05 || H - B < .05) continue;
      let nx = Math.max(1, Math.ceil((R - L) / .44)), ny = Math.max(1, Math.ceil((H - B) / .44));
      while (nx * ny > (panel.maxSeeds ?? 100)) {
        if (nx >= ny) nx--; else ny--;
      }
      const random = n => {
        const v = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
        return v - Math.floor(v);
      };
      const seeds = [];
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const id = (i + 1) * 100003 + (j + 1) * 1009 + y * nx + x;
        seeds.push([L + (x + .5 + (y % 2 ? .12 : -.12) + (random(id) - .5) * .32) * (R - L) / nx,
          B + (y + .5 + (random(id + 7919) - .5) * .4) * (H - B) / ny]);
      }
      const colors = [0x88857e, 0x777770, 0x98958b, 0x696b68, 0xaba79b];
      for (let index = 0; index < seeds.length; index++) {
        const seed = seeds[index];
        let pts = [[L, B], [R, B], [R, H], [L, H]];
        for (let other = 0; other < seeds.length && pts.length; other++) {
          if (other === index) continue;
          const q = seeds[other], dx = q[0] - seed[0], dy = q[1] - seed[1];
          const limit = (q[0] ** 2 + q[1] ** 2 - seed[0] ** 2 - seed[1] ** 2) / 2;
          const distance = v => v[0] * dx + v[1] * dy - limit;
          const clipped = [];
          for (let k = 0; k < pts.length; k++) {
            const a = pts[k], b = pts[(k + 1) % pts.length], da = distance(a), db = distance(b);
            if (da <= 0) clipped.push(a);
            if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
              const t = da / (da - db);
              clipped.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
            }
          }
          pts = clipped;
        }
        if (pts.length < 3) continue;
        const centroid = pts.reduce((sum, v) => [sum[0] + v[0] / pts.length, sum[1] + v[1] / pts.length], [0, 0]);
        pts = pts.map(v => [centroid[0] + (v[0] - centroid[0]) * .93, centroid[1] + (v[1] - centroid[1]) * .93]);
        const center = point(e, ...centroid, .014);
        stones++;
        for (let k = 0; k < pts.length; k++) {
          const q = point(e, ...pts[k], .014), next = point(e, ...pts[(k + 1) % pts.length], .014);
          triangle('stone', area > 0 ? [center, next, q] : [center, q, next], [[.5, .5], [0, 0], [1, 1]], colors[index % colors.length]);
        }
      }
    }
  }
  const detailColliders = [];
  let detailRoads;
  for (const detail of spec.photoDetails ?? []) {
    if (detail.kind === 'trim') {
      const o = openings[detail.opening], e = edge(o.edge);
      const middle = (o.left + o.right) / 2, cy = (o.bottom + o.top) / 2;
      for (const y of [o.bottom - .05, o.top + .05])
        wallBox('stone', e, middle, y, o.width + .2, .1, .09, .1, detail.color);
      for (const u of [o.left - .05, o.right + .05])
        wallBox('stone', e, u, cy, .1, o.height, .09, .1, detail.color);
    } else if (detail.kind === 'downpipe') {
      const e = edge(detail.edge);
      wallBox('frames', e, detail.u * e.len, (spec.base + spec.eave) / 2, .055, spec.eave - spec.base, .055, .1, detail.color);
    } else {
      const bad = message => fail(`ref ${spec.ref} ${detail.kind}: ${message}`);
      const e = edge(detail.edge);
      const l = detail.kind === 'planter' ? detail.u * e.len - detail.radius : detail.u0 * e.len;
      const r = detail.kind === 'planter' ? detail.u * e.len + detail.radius : detail.u1 * e.len;
      const at = (u, depth) => {const [x, , z] = point(e, u, 0, depth); return [x, z];};
      const rect = (left, right, near, far) => [at(left, near), at(right, near), at(right, far), at(left, far)];
      const near = detail.kind === 'planter' ? detail.offset - detail.radius : detail.kind === 'fence' ? detail.offset - .08 : .05;
      const far = detail.kind === 'planter' ? detail.offset + detail.radius : detail.kind === 'fence' ? detail.offset + .08 : detail.depth;
      const footprint = rect(l, r, near, far);
      const bounds = pts => ({
        minX: Math.min(...pts.map(v => v[0])), maxX: Math.max(...pts.map(v => v[0])),
        minZ: Math.min(...pts.map(v => v[1])), maxZ: Math.max(...pts.map(v => v[1])),
      });
      const overlaps = (a, b, margin = 0) => a.minX <= b.maxX + margin && a.maxX >= b.minX - margin
        && a.minZ <= b.maxZ + margin && a.maxZ >= b.minZ - margin;
      const guardBounds = bounds(footprint);
      const center = footprint.reduce((sum, v) => [sum[0] + v[0] / 4, sum[1] + v[1] / 4], [0, 0]);
      const ownProbe = footprint.map(v => [v[0] + (center[0] - v[0]) * 1e-6, v[1] + (center[1] - v[1]) * 1e-6]);
      for (const building of world.buildings) {
        if (building.p?.length >= 3 && overlaps(guardBounds, bounds(building.p))
          && polygonsOverlap(building === matches[0] ? ownProbe : footprint, building.p))
          bad(`intersects building ${building.ref ?? ''}`);
      }
      if (detailRoads === undefined) {
        if (world.props?.roads !== undefined && !Array.isArray(world.props.roads)) bad('invalid roads');
        detailRoads = applyRoadClearances(world.props?.roads ?? [], world.siteCorrections);
      }
      const candidates = detailRoads.filter(road => {
        if (!Array.isArray(road.p) || road.p.length < 2 || road.p.some(v => !Array.isArray(v) || v.length !== 2 || !v.every(finite)))
          bad('invalid road points');
        const width = Math.max(finite(road.w) && road.w > 0 ? road.w : 4,
          ...(road.renderHalfWidths ?? []).map(w => finite(w) && w >= 0 ? w : Infinity));
        return overlaps(guardBounds, bounds(road.p), width);
      });
      if (candidates.flatMap(renderedRoadQuads).some(quad => polygonsOverlap(footprint, quad))) bad('intersects rendered road');
      const ground = (u, depth) => {
        if (typeof world.heightAt !== 'function') bad('missing terrain heightAt');
        const [x, z] = at(u, depth);
        let y;
        try { y = world.heightAt(x, z); } catch { bad('terrain heightAt failed'); }
        if (!finite(y)) bad('non-finite terrain height');
        return [x, y, z];
      };
      const beam = (key, a, b, thickness, depth, color) => {
        const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
        const geometry = new THREE.BoxGeometry(delta.length(), thickness, depth);
        geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), delta.normalize()));
        geometry.translate(...start.add(end).multiplyScalar(.5).toArray());
        append(key, geometry, color);
      };
      const raised = (p, h) => [p[0], p[1] + h, p[2]];
      if (detail.kind === 'planter') {
        const [x, y, z] = ground(detail.u * e.len, detail.offset);
        const pot = new THREE.CylinderGeometry(detail.radius, detail.radius * .8, detail.height, 8, 1);
        pot.translate(x, y + detail.height / 2, z);
        append('frames', pot, detail.color);
        for (const shift of [-.35, 0, .35]) {
          const foliage = new THREE.IcosahedronGeometry(detail.radius * .6, 0);
          foliage.translate(x + shift * detail.radius, y + detail.height + .1, z);
          append('frames', foliage, detail.plantColor);
        }
        detailColliders.push(footprint);
      } else if (detail.kind === 'fence') {
        const count = Math.ceil((r - l) / 1.2), supports = [];
        for (let i = 0; i <= count + 1; i++) {
          const u = l + (r - l) * i / (count + 1), base = ground(u, detail.offset);
          supports.push(base);
          wallBox('frames', e, u, base[1] + detail.height / 2, .06, detail.height, .06, detail.offset, detail.color);
        }
        const first = supports[0], last = supports.at(-1);
        for (const h of [detail.height * .35, detail.height * .75])
          beam('frames', raised(first, h), raised(last, h), .06, .06, detail.color);
        if (detail.style === 'solid')
          beam('frames', raised(first, detail.height / 2), raised(last, detail.height / 2), detail.height, .05, detail.color);
        detailColliders.push(footprint);
      } else {
        const inner = [ground(l, .05), ground(r, .05)], outer = [ground(l, detail.depth), ground(r, detail.depth)];
        for (let i = 0; i < 2; i++) {
          const u = i ? r : l, base = outer[i];
          wallBox('dark', e, u, base[1] + detail.height / 2, .06, detail.height, .06, detail.depth, detail.color);
          detailColliders.push(rect(u - .03, u + .03, detail.depth - .03, detail.depth + .03));
        }
        for (const pair of [inner, outer]) beam('dark', raised(pair[0], detail.height), raised(pair[1], detail.height), .06, .06, detail.color);
        for (let i = 0; i < 5; i++) {
          const u = l + (r - l) * i / 4;
          const interpolate = pair => pair[0][1] + (pair[1][1] - pair[0][1]) * i / 4;
          const a = at(u, .05), b = at(u, detail.depth);
          beam('dark', [a[0], interpolate(inner) + detail.height, a[1]], [b[0], interpolate(outer) + detail.height, b[1]], .04, .04, detail.color);
        }
        const vineBase = outer[0], vineTop = raised(vineBase, detail.height * .9);
        beam('dark', vineBase, vineTop, .05, .05, detail.color);
        beam('dark', vineTop, raised(outer[1], detail.height * .95), .035, .035, detail.color);
        beam('dark', raised(vineBase, detail.height * .55), raised(inner[0], detail.height * .95), .03, .03, detail.color);
      }
    }
  }
  if (spec.scope !== 'facade') {
  const c = Math.cos(angle), s = Math.sin(angle), ridgeHalf = Math.max(0, a - b);
  const roofPoint = (u, v, y) => [rx + u * c - v * s, y, rz + u * s + v * c];
  const corners = [[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => roofPoint(u, v, spec.eave));
  const r0 = roofPoint(-ridgeHalf, 0, peak), r1 = roofPoint(ridgeHalf, 0, peak);
  const roofTri = (x, y, z, color) => {
    const v1 = new THREE.Vector3(...y).sub(new THREE.Vector3(...x)), v2 = new THREE.Vector3(...z).sub(new THREE.Vector3(...x));
    const pts = v1.cross(v2).y < 0 ? [x, z, y] : [x, y, z];
    triangle('roof', pts, pts.map(v => [v[0] / 2, v[2] / 2]), color);
  };
  const roofWallTri = (x, y, z, nx, nz) => {
    const normal = new THREE.Vector3(...y).sub(new THREE.Vector3(...x))
      .cross(new THREE.Vector3(...z).sub(new THREE.Vector3(...x)));
    const pts = normal.x * nx + normal.z * nz < 0 ? [x, z, y] : [x, y, z];
    triangle('plaster', pts, pts.map(v => [v[0] / 2, v[1] / 2]), facadeColor);
  };
  let gutter = corners;
  if (type === 'h') {
    roofTri(corners[0], corners[1], r1, 0xf0f0f0); roofTri(corners[0], r1, r0, 0xf0f0f0);
    roofTri(corners[1], corners[2], r1, 0xdedede);
    roofTri(corners[2], corners[3], r0, 0xe7e7e7); roofTri(corners[2], r0, r1, 0xe7e7e7);
    roofTri(corners[3], corners[0], r0, 0xd6d6d6);
    box('dark', rx, peak + .035, rz, Math.max(.12, ridgeHalf * 2), .09, .12, -angle, 0x514b43);
  } else if (type === 'g') {
    const left = roofPoint(-a, 0, peak), right = roofPoint(a, 0, peak);
    roofTri(corners[0], corners[1], right, 0xf0f0f0); roofTri(corners[0], right, left, 0xf0f0f0);
    roofTri(corners[2], corners[3], left, 0xe7e7e7); roofTri(corners[2], left, right, 0xe7e7e7);
    roofWallTri(corners[3], corners[0], left, -c, -s);
    roofWallTri(corners[1], corners[2], right, c, s);
    box('dark', rx, peak + .035, rz, 2 * a, .09, .12, -angle, 0x514b43);
  } else if (type === 's') {
    const highRight = roofPoint(a, b, peak), highLeft = roofPoint(-a, b, peak);
    roofTri(corners[0], corners[1], highRight, 0xf0f0f0); roofTri(corners[0], highRight, highLeft, 0xf0f0f0);
    roofWallTri(corners[3], corners[2], highRight, -s, c);
    roofWallTri(corners[3], highRight, highLeft, -s, c);
    roofWallTri(corners[0], corners[3], highLeft, -c, -s);
    roofWallTri(corners[2], corners[1], highRight, c, s);
    gutter = [corners[0], corners[1], highRight, highLeft];
  } else {
    const shape = new THREE.Shape(p.map(([x, z]) => new THREE.Vector2(x, z)));
    const geometry = new THREE.ShapeGeometry(shape);
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const positions = g.getAttribute('position');
    for (let i = 0; i < positions.count; i += 3) {
      const pts = [i, i + 1, i + 2].map(n => [positions.getX(n), spec.eave, positions.getY(n)]);
      roofTri(...pts, 0xf0f0f0);
    }
    if (g !== geometry) g.dispose();
    geometry.dispose();
    gutter = p.map(([x, z]) => [x, spec.eave, z]);
  }
  for (let i = 0; i < gutter.length; i++) {
    const A = gutter[i], B = gutter[(i + 1) % gutter.length], length = Math.hypot(B[0] - A[0], B[2] - A[2]);
    box('dark', (A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - .035, (A[2] + B[2]) / 2, length, .09, .09, Math.atan2(-(B[2] - A[2]), B[0] - A[0]), 0x514b43);
  }
  if (spec.chimney != null) {
    const [cx, cz, ct] = spec.chimney;
    box('stone', cx, (chimneyBase + ct) / 2, cz, .6, ct - chimneyBase, .65, -angle, 0x89877e);
    box('dark', cx, ct + .045, cz, .78, .09, .83, -angle, 0x514b43);
  }
  for (const chimney of spec.chimneys ?? []) {
    const [cx, cz, ct] = chimney.position;
    box('stone', cx, (chimney.base + ct) / 2, cz, .6, ct - chimney.base, .65, -angle, chimney.color ?? 0x89877e);
    box('dark', cx, ct + .045, cz, .78, .09, .83, -angle, 0x514b43);
  }
  }
  const materials = {
    plaster: new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: .95}),
    stone: new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: 1}),
    roof: new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: .9, map: T.RoofingTiles006.c}),
    frames: new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: .8}),
    glass: new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: .4}),
    dark: new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: .9}),
  };
  if (buffers['facade-stone'].positions.length) {
    materials['facade-stone'] = new THREE.MeshStandardMaterial({color: 0xffffff, vertexColors: true, roughness: 1,
      map: T.Bricks089.c, normalMap: T.Bricks089.n});
  }
  const group = new THREE.Group();
  let triangles = 0;
  for (const [key, data] of Object.entries(buffers)) {
    if (!data.positions.length) { materials[key]?.dispose(); continue; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(data.uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(data.colors, 3));
    g.computeVertexNormals();
    triangles += data.positions.length / 9;
    const mesh = new THREE.Mesh(g, materials[key]); mesh.name = `isolated-house-${key}`; group.add(mesh);
  }
  const stats = {triangles, batches: group.children.length, openings: openings.length, stones};
  if (spec.photoDetails !== undefined) stats.photoDetails = spec.photoDetails.length;
  return {group, surfaces: [], colliders: [p.map(q => [...q]), ...detailColliders], stats, source: {...spec.source}};
}
