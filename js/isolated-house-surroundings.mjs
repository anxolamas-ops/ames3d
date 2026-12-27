import {ISOLATED_HOUSE} from './isolated-house-data.mjs';
import {pointInPolygon, polygonsOverlap} from './site-corrections.mjs';
import {renderedRoadQuads} from './road-clearance.mjs';

// Entry-garden profile: a terrace, garage and complete site layout are required.
export function buildIsolatedSurroundings(THREE, world, spec = ISOLATED_HOUSE, T = null, groundStep = 2) {
  const fail = message => { throw new Error(`isolated surroundings ref ${spec?.ref}: ${message}`); };
  if (typeof spec?.ref !== 'string' || !spec.ref || !Array.isArray(world?.buildings) || typeof world.heightAt !== 'function') fail('invalid reference or world');
  if (spec.source?.src !== `fotos_catastro/${spec.ref}.jpg` ||
      !/^[a-f0-9]{64}$/.test(spec.source?.sha256 ?? '') || spec.source?.placement !== 'approximate') fail('invalid source');
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const polygon = p => Array.isArray(p) && p.length >= 3 && p.every(point);
  if (!polygon(spec.footprint) || !polygon(spec.parcel)) fail('invalid footprint or parcel');
  const site = spec.site;
  if (!site || !point(site.palm) || !point(site.tree) || !Array.isArray(site.fence) ||
      site.fence.length !== 2 || !site.fence.every(point) ||
      (site.fence[0][0] === site.fence[1][0] && site.fence[0][1] === site.fence[1][1]) ||
      !polygon(site.lawn)) fail('invalid site');
  const {palm: PALM, tree: TREE, fence: FENCE, lawn: LAWN} = site;
  if (T !== null && !T?.Grass004?.c?.isTexture) fail('invalid grass texture');
  if (groundStep !== 2 && groundStep !== 4) fail('invalid ground step');
  const own = world.buildings.filter(b => b.ref === spec.ref && b.main === true);
  if (own.length !== 1 || JSON.stringify(own[0].p) !== JSON.stringify(spec.footprint)) fail('missing or mismatched building');
  if (!Array.isArray(spec.parcel) || !Number.isFinite(spec.terraceLevel)) fail('invalid parcel or terrace level');
  const bounds = poly => {
    if (!Array.isArray(poly) || poly.length < 3) fail('invalid polygon bounds');
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of poly) {
      if (!Array.isArray(p) || p.length !== 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) fail('invalid polygon bounds');
      minX = Math.min(minX, p[0]); minZ = Math.min(minZ, p[1]);
      maxX = Math.max(maxX, p[0]); maxZ = Math.max(maxZ, p[1]);
    }
    return {minX, minZ, maxX, maxZ};
  };
  const boundsOverlap = (a, b) => a.minX <= b.maxX + 1e-8 && a.maxX >= b.minX - 1e-8 &&
    a.minZ <= b.maxZ + 1e-8 && a.maxZ >= b.minZ - 1e-8;
  const parcelBounds = bounds(spec.parcel);
  const allRoads = (world.props?.roads || []).flatMap(renderedRoadQuads);
  const roads = allRoads.filter(r => boundsOverlap(bounds(r), parcelBounds));
  const nearBuildings = world.buildings.filter(b => b.p?.length >= 3 && boundsOverlap(bounds(b.p), parcelBounds));
  const height = p => {
    const h = world.heightAt(p[0], p[1]);
    if (!Number.isFinite(h)) fail('non-finite terrain height');
    return h;
  };
  const check = (poly, label, touchesOwn = false) => {
    if (poly.some(p => !p.every(Number.isFinite) || !pointInPolygon(p, spec.parcel))) fail(`${label} outside parcel`);
    if (roads.some(r => polygonsOverlap(poly, r))) fail(`${label} intersects rendered road`);
    // Shrink only to permit a shared facade edge; real penetration still fails.
    const centre = poly.reduce((a, p) => [a[0] + p[0] / poly.length, a[1] + p[1] / poly.length], [0, 0]);
    const probe = touchesOwn ? poly.map(p => [p[0] + (centre[0] - p[0]) * 1e-6, p[1] + (centre[1] - p[1]) * 1e-6]) : poly;
    for (const b of nearBuildings) {
      if (polygonsOverlap(b === own[0] ? probe : poly, b.p)) fail(`${label} intersects building ${b.ref || ''}`);
    }
    return poly;
  };
  const footprint = spec.footprint;
  const area = footprint.reduce((s, p, i) => s + p[0] * footprint[(i + 1) % footprint.length][1] - footprint[(i + 1) % footprint.length][0] * p[1], 0);
  const edge = index => {
    const a = footprint[index], b = footprint[(index + 1) % footprint.length];
    if (!a || !b) fail('invalid edge');
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 0)) fail('invalid edge length');
    const t = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], sign = area > 0 ? 1 : -1;
    return {a, len, t, n: [sign * t[1], -sign * t[0]]};
  };
  const at = (e, u, d) => [e.a[0] + e.t[0] * u + e.n[0] * d, e.a[1] + e.t[1] * u + e.n[1] * d];
  const rect = (e, l, r, near, far) => [at(e, l, near), at(e, r, near), at(e, r, far), at(e, l, far)];
  const disc = (p, r, count = 12) => Array.from({length: count}, (_, i) => [p[0] + r * Math.cos(i * 2 * Math.PI / count), p[1] + r * Math.sin(i * 2 * Math.PI / count)]);
  const buffers = Object.fromEntries(['stone', 'white', 'green', 'wire', 'wood'].map(k => [k, {p: [], c: []}]));
  const append = (key, geometry, color) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry, a = g.getAttribute('position'), c = new THREE.Color(color), dst = buffers[key];
    for (let i = 0; i < a.count; i++) {
      dst.p.push(a.getX(i), a.getY(i), a.getZ(i)); dst.c.push(c.r, c.g, c.b);
    }
    if (g !== geometry) g.dispose();
    geometry.dispose();
  };
  const triangle = (key, points, color) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    append(key, g, color);
  };
  const quad = (key, p, color) => {
    triangle(key, [p[0], p[1], p[2]], color); triangle(key, [p[0], p[2], p[3]], color);
  };
  const box = (key, centre, size, angle, color) => {
    const g = new THREE.BoxGeometry(...size); g.rotateY(angle); g.translate(...centre); append(key, g, color);
  };
  const cylinder = (key, a, b, radius, color) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), v = end.clone().sub(start);
    if (v.length() < 1e-8) return;
    const g = new THREE.CylinderGeometry(radius, radius, v.length(), 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize()));
    g.translate(...start.add(end).multiplyScalar(.5).toArray()); append(key, g, color);
  };
  const sphere = (key, p, scale, color) => {
    const g = new THREE.SphereGeometry(1, 8, 5); g.scale(...scale); g.translate(...p); append(key, g, color);
  };
  const front = edge(spec.frontEdge), garage = edge(spec.garageEdge), level = spec.terraceLevel;
  const angle = Math.atan2(-front.t[1], front.t[0]);
  if (spec.stonePanel?.edge !== spec.frontEdge || !Number.isFinite(spec.stonePanel.u0) ||
      spec.stonePanel.u0 < 0 || spec.stonePanel.u0 >= 1) fail('invalid terrace stone panel');
  const terraceStart = spec.stonePanel.u0 * front.len;
  const driveDoor = spec.openings?.find(o => o.edge === spec.garageEdge && o.kind === 'garage');
  if (!driveDoor || !Number.isFinite(driveDoor.u) || !Number.isFinite(driveDoor.width) || driveDoor.width <= 0 ||
      driveDoor.u * garage.len - driveDoor.width / 2 < 0 || driveDoor.u * garage.len + driveDoor.width / 2 > garage.len) fail('invalid garage door');
  if (spec.garageEdge === spec.frontEdge && terraceStart <= driveDoor.u * garage.len + driveDoor.width / 2 + .15) fail('terrace obstructs garage');
  const terrace = check(rect(front, terraceStart, front.len, 0, 2.4), 'terrace', true);
  const drive = check(rect(garage, driveDoor.u * garage.len - 2, driveDoor.u * garage.len + 2, 0, 4), 'driveway', true);
  if (polygonsOverlap(terrace, drive)) fail('terrace intersects driveway');
  const p3 = (p, y) => [p[0], y, p[1]];
  const driveY = drive.map(p => p3(p, height(p) + .05));
  // rect winding is clockwise in X/Z for this footprint, giving upward-facing normals.
  quad('stone', driveY, 0x92918a);
  const middle = at(front, (terraceStart + front.len) / 2, 1.2);
  box('stone', [middle[0], level - .08, middle[1]], [front.len - terraceStart, .16, 2.4], angle, 0xaaa79c);
  for (const i of [1, 2, 3]) {
    const a = terrace[i], b = terrace[(i + 1) % terrace.length], lowA = Math.min(level - .25, height(a)), lowB = Math.min(level - .25, height(b));
    quad('stone', [p3(a, lowA), p3(b, lowB), p3(b, level - .16), p3(a, level - .16)], 0x85837d);
  }
  const stairU = front.len - .65, openingL = stairU - .575, openingR = stairU + .575;
  if (terraceStart > openingL) fail('terrace misses stair opening');
  const railPoint = (u, y) => p3(at(front, u, 2.4), y);
  for (const [l, r] of [[terraceStart, openingL], [openingR, front.len]]) {
    if (r <= l) continue;
    cylinder('white', railPoint(l, level + 1), railPoint(r, level + 1), .035, 0xf6f6f1);
    const n = Math.ceil((r - l) / .28);
    for (let i = 0; i <= n; i++) {
      const u = l + (r - l) * i / n;
      cylinder('white', railPoint(u, level), railPoint(u, level + 1), i % 2 ? .016 : .026, 0xf6f6f1);
    }
  }
  const startGround = height(at(front, stairU, 2.4));
  if (startGround > level) fail('stairs terrain above terrace');
  let steps = 0, stairEndpoint = at(front, stairU, 2.4), stairGround = startGround, riser = 0;
  if (startGround < level - .1) {
    for (let n = 1; n <= 18; n++) {
      const endpoint = at(front, stairU, 2.4 + .3 * n), ground = height(endpoint);
      const candidate = (level - ground) / (n + 1);
      if (candidate >= .1 && candidate <= .22) {
        steps = n; stairEndpoint = endpoint; stairGround = ground; riser = candidate;
        break;
      }
    }
    if (!steps) fail('no feasible stair riser at terrain endpoint');
  }
  const stairs = steps ? check(rect(front, openingL, openingR, 2.4, 2.4 + .3 * steps), 'stairs') : null;
  const stairTops = [];
  for (let i = 0; i < steps; i++) {
    const top = level - riser * (i + 1), q = at(front, stairU, 2.4 + .3 * (i + .5));
    const corners = rect(front, openingL, openingR, 2.4 + .3 * i, 2.4 + .3 * (i + 1)).map(height);
    if (top - Math.max(...corners) < .08) fail('stairs terrain collides with step');
    const bottom = Math.min(...corners);
    stairTops.push(top);
    box('stone', [q[0], (top + bottom) / 2, q[1]], [1.15, top - bottom, .3], angle, 0x9a9890);
  }
  const palmBase = height(PALM);
  const palmPoints = Array.from({length: 7}, (_, i) => [PALM[0] + .25 * (i / 6) ** 2, palmBase + i, PALM[1] + .12 * (i / 6) ** 2]);
  check(disc([palmPoints[6][0], palmPoints[6][2]], 3.35), 'palm crown');
  const lawn = check(LAWN.map(p => [...p]), 'lawn');
  for (let i = 0; i < 6; i++) cylinder('wood', palmPoints[i], palmPoints[i + 1], .23 - i * .008, 0x806344);
  const crown = palmPoints[6];
  for (let i = 0; i < 20; i++) {
    const theta = i * 2 * Math.PI / 20, dx = Math.cos(theta), dz = Math.sin(theta), side = [-dz, dx];
    const point = t => [crown[0] + dx * 3 * t, crown[1] + .5 * Math.sin(Math.PI * t) - 1.8 * t * t, crown[2] + dz * 3 * t];
    for (let j = 0; j < 3; j++) {
      const a = point(j / 3), b = point((j + 1) / 3);
      cylinder('green', a, b, .018, 0x527b35);
      for (let k = 0; k < 6; k++) {
        const t = (j + (k + .5) / 6) / 3, q = point(t), tip = point(Math.min(1, t + .14)), width = .42 * (1 - t * .6);
        for (const sign of [-1, 1]) triangle('green', [q, [q[0] + side[0] * width * sign, q[1] - .12, q[2] + side[1] * width * sign], tip], i % 2 ? 0x467c32 : 0x5b893a);
      }
    }
  }
  const treeBase = height(TREE);
  check(disc(TREE, 2), 'tree crown');
  cylinder('wood', p3(TREE, treeBase), p3(TREE, treeBase + 3.5), .18, 0x6e5138);
  for (let i = 0; i < 8; i++) {
    const theta = i * Math.PI / 4;
    sphere('green', [TREE[0] + Math.cos(theta) * 1.05, treeBase + 3.6 + (i % 2) * .35, TREE[1] + Math.sin(theta) * 1.05], [.8, .8, .8], i % 2 ? 0x52733b : 0x658047);
  }
  const fenceLength = Math.hypot(FENCE[1][0] - FENCE[0][0], FENCE[1][1] - FENCE[0][1]);
  const fenceT = [(FENCE[1][0] - FENCE[0][0]) / fenceLength, (FENCE[1][1] - FENCE[0][1]) / fenceLength];
  const fence = {a: FENCE[0], t: fenceT, n: [-fenceT[1], fenceT[0]]};
  check(rect(fence, 0, fenceLength, -.15, .15), 'fence');
  const segments = Math.ceil(fenceLength / 2);
  for (let i = 0; i < segments; i++) {
    const a = at(fence, fenceLength * i / segments, 0), b = at(fence, fenceLength * (i + 1) / segments, 0), ha = height(a), hb = height(b);
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    box('stone', [m[0], (ha + hb) / 2 + .175, m[1]], [fenceLength / segments, .35, .25], Math.atan2(-fenceT[1], fenceT[0]), 0x85837a);
    cylinder('wood', p3(a, ha + .3), p3(a, ha + 1.25), .045, 0x786a53);
    for (const h of [.65, 1.1]) cylinder('wire', p3(a, ha + h), p3(b, hb + h), .012, 0x3f403a);
  }
  const last = FENCE[1], lastY = height(last);
  cylinder('wood', p3(last, lastY + .3), p3(last, lastY + 1.25), .045, 0x786a53);
  for (let i = 0; i < 6; i++) {
    const p = at(fence, fenceLength * (i + .5) / 6, 1);
    check(disc(p, .85), 'bush');
    sphere('green', p3(p, height(p) + .35), [.8, .45, .55], i % 2 ? 0x66784a : 0x576f3e);
  }
  const group = new THREE.Group(), stats = {triangles: 0, batches: 0, palmFronds: 20, stairs: steps, stairTops, stairEndpoint, stairGround, groundStep,
    spatial: {roadsTotal: allRoads.length, roadsCandidates: roads.length, buildingsTotal: world.buildings.length, buildingsCandidates: nearBuildings.length}};
  for (const [key, data] of Object.entries(buffers)) {
    if (!data.p.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(data.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(data.c, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({vertexColors: true, roughness: 1, side: THREE.DoubleSide}));
    mesh.name = `isolated-surroundings-${key}`; group.add(mesh);
    stats.triangles += data.p.length / 9; stats.batches++;
  }
  const shape = new THREE.Shape(lawn.map(([x, z]) => new THREE.Vector2(x, z)));
  const triangulated = new THREE.ShapeGeometry(shape);
  const source = triangulated.getAttribute('position'), index = triangulated.getIndex();
  const positions = [], uvs = [], colors = [], green = new THREE.Color(0x71845d);
  const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const lawnTriangles = [];
  for (let i = 0; i < index.count; i += 3) {
    const point = j => [source.getX(index.getX(j)), source.getY(index.getX(j))];
    lawnTriangles.push([point(i), point(i + 1), point(i + 2)]);
  }
  triangulated.dispose();
  // Clip each upward-wound terrain triangle against each convex lawn triangle.
  const clip = (subject, triangle) => {
    const sign = Math.sign(cross(...triangle));
    let polygon = subject;
    for (let i = 0; i < 3 && polygon.length; i++) {
      const a = triangle[i], b = triangle[(i + 1) % 3], next = [];
      let prev = polygon[polygon.length - 1], dp = sign * cross(a, b, prev);
      for (const curr of polygon) {
        const dc = sign * cross(a, b, curr);
        if ((dp >= 0) !== (dc >= 0)) {
          const t = dp / (dp - dc);
          next.push([prev[0] + t * (curr[0] - prev[0]), prev[1] + t * (curr[1] - prev[1])]);
        }
        if (dc >= 0) next.push(curr);
        prev = curr; dp = dc;
      }
      polygon = next;
    }
    return polygon;
  };
  const s = groundStep;
  const minX = Math.min(...lawn.map(p => p[0])), maxX = Math.max(...lawn.map(p => p[0]));
  const minZ = Math.min(...lawn.map(p => p[1])), maxZ = Math.max(...lawn.map(p => p[1]));
  for (let x = Math.floor(minX / s) * s; x < maxX; x += s) {
    for (let z = Math.floor(minZ / s) * s; z < maxZ; z += s) {
      const p00 = [x, z], p01 = [x, z + s], p10 = [x + s, z], p11 = [x + s, z + s];
      const h00 = height(p00), h01 = height(p01), h10 = height(p10), h11 = height(p11);
      const terrain = [
        {points: [p00, p01, p10], y: p => h00 + (h10 - h00) * (p[0] - x) / s + (h01 - h00) * (p[1] - z) / s},
        {points: [p10, p01, p11], y: p => h11 + (h01 - h11) * (x + s - p[0]) / s + (h10 - h11) * (z + s - p[1]) / s},
      ];
      for (const face of terrain) for (const lawnTriangle of lawnTriangles) {
        const polygon = clip(face.points, lawnTriangle);
        for (let i = 1; i + 1 < polygon.length; i++) {
          const points = [polygon[0], polygon[i], polygon[i + 1]];
          // Avoid faces that collapse when stored as Float32 coordinates.
          if (cross(...points.map(p => p.map(Math.fround))) >= -1e-8) continue;
          for (const p of points) {
            positions.push(p[0], face.y(p) + .025, p[1]); uvs.push(p[0] / 2, p[1] / 2);
            if (T === null) colors.push(green.r, green.g, green.b);
          }
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (T === null) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({map: T?.Grass004?.c || null, vertexColors: T === null, roughness: 1}));
  mesh.name = 'isolated-surroundings-lawn'; mesh.receiveShadow = true; mesh.castShadow = false; group.add(mesh);
  stats.triangles += positions.length / 9; stats.batches++;
  if (stats.triangles > 15000 || stats.batches > 6) fail('geometry budget exceeded');
  return {group, surfaces: [{polygon: terrace}, {polygon: drive}, {polygon: lawn}], colliders: [terrace, ...(stairs ? [stairs] : []), disc(TREE, .2, 4), disc(PALM, .2, 4)], stats};
}
