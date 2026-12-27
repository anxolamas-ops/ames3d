// Estimated detail follows surveyed footprints and imagery, not photo reconstruction.
export function estimatedRoof(THREE, part, heightAt) {
  const rings = [part.p, ...part.holes], points = rings.flat();
  const top = Math.max(...points.map(([x, z]) => heightAt(x, z))) + part.height;
  const edges = part.p.map((p, i) => {
    const q = part.p[(i + 1) % part.p.length];
    return { length: Math.hypot(q[0] - p[0], q[1] - p[1]), angle: Math.atan2(q[1] - p[1], q[0] - p[0]) };
  });
  const angle = edges.sort((a, b) => b.length - a.length)[0].angle;
  const c = Math.cos(angle), s = Math.sin(angle), v = ([x, z]) => -x * s + z * c;
  const values = part.p.map(v), lo = Math.min(...values), hi = Math.max(...values);
  const mid = (lo + hi) / 2, half = Math.max(0.1, (hi - lo) / 2);
  const rise = Math.min(3.2, half * 0.42);
  const roofY = p => top + rise * (1 - Math.abs(v(p) - mid) / half);
  const faces = THREE.ShapeUtils.triangulateShape(
    part.p.map(p => new THREE.Vector2(...p)), part.holes.map(r => r.map(p => new THREE.Vector2(...p))));
  if (!faces.length) throw new Error(`Northern roof triangulation failed: ${part.id}`);
  const roofs = [], gables = [];
  const clip = (polygon, side) => {
    const out = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const da = (v(a) - mid) * side, db = (v(b) - mid) * side;
      if (da >= 0) out.push(a);
      if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  };
  for (const face of faces) for (const side of [-1, 1]) {
    const polygon = clip(face.map(i => points[i]), side);
    for (let i = 1; i < polygon.length - 1; i++) {
      const tri = [polygon[0], polygon[i], polygon[i + 1]];
      const cross = (tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) -
        (tri[1][1] - tri[0][1]) * (tri[2][0] - tri[0][0]);
      if (Math.abs(cross) < 1e-8) continue;
      if (cross > 0) tri.reverse();
      roofs.push(...tri.flatMap(p => [p[0], roofY(p), p[1]]));
    }
  }
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], cuts = [a];
    const da = v(a) - mid, db = v(b) - mid;
    if (da * db < 0) {
      const t = da / (da - db);
      cuts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    cuts.push(b);
    for (let k = 1; k < cuts.length; k++) {
      const p = cuts[k - 1], q = cuts[k];
      const a0 = [p[0], top, p[1]], b0 = [q[0], top, q[1]];
      const a1 = [p[0], roofY(p), p[1]], b1 = [q[0], roofY(q), q[1]];
      gables.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    }
  }
  return { roofs, gables, top, maxY: top + rise };
}

export function roadWidth(tags) {
  const width = Number(tags.width);
  if (Number.isFinite(width) && width >= 1 && width <= 12) return width;
  return ({ secondary: 6.5, tertiary: 5.5, unclassified: 4.5, residential: 4,
    living_street: 3.5, service: 3, track: 2.8, path: 1.2, footway: 1.2 })[tags.highway] ?? 2;
}

export function roadSegments(landscape, scene) {
  const mx = 111320 * Math.cos(scene.center[0] * Math.PI / 180);
  const convert = p => [(p.lon - scene.center[1]) * mx, (scene.center[0] - p.lat) * 110540];
  const result = [];
  for (const way of landscape.elements) {
    if (!way.tags?.highway) continue;
    if (!Array.isArray(way.geometry) || way.geometry.length < 2 ||
        !way.geometry.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)))
      throw new Error(`Invalid northern road geometry: ${way.id}`);
    const width = roadWidth(way.tags), margin = width / 2;
    for (let i = 1; i < way.geometry.length; i++) {
      const a = convert(way.geometry[i - 1]), b = convert(way.geometry[i]);
      const dx = b[0] - a[0], dz = b[1] - a[1];
      let t0 = 0, t1 = 1, outside = false;
      for (const [p, q] of [[-dx, a[0] - scene.xmin - margin],
        [dx, scene.xmax - margin - a[0]], [-dz, a[1] - scene.zmin - margin],
        [dz, scene.seamZ - margin - a[1]]]) {
        if (p === 0) { if (q < 0) outside = true; continue; }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
      }
      if (outside || t0 >= t1) continue;
      const start = [a[0] + dx * t0, a[1] + dz * t0];
      const end = [a[0] + dx * t1, a[1] + dz * t1];
      const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
      const steps = Math.ceil(length / 3);
      for (let j = 0; j < steps; j++) {
        const point = t => [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
        result.push({ a: point(j / steps), b: point((j + 1) / steps), width,
          track: ['track', 'path', 'footway'].includes(way.tags.highway) });
      }
    }
  }
  return result;
}

export function decorateNorth(THREE, north, T, buildBuildings) {
  if (!north.detail) throw new Error('Northern detail dataset is required');
  const { scene, landscape } = north.detail;
  const buildings = [], roofs = [], gables = [];
  const palette = ['e8e2d4', 'd4cfc3', 'eeece4', 'bdb9ac'];
  for (const [index, part] of scene.parts.entries()) {
    const shape = estimatedRoof(THREE, part, north.heightAt);
    roofs.push(...shape.roofs); gables.push(...shape.gables);
    const marker = part.main && north.markerBuildings.find(b => b.ref === part.ref);
    if (marker) marker.eave = shape.maxY;
    for (const ring of [part.p, ...part.holes]) buildings.push({
      ref: part.ref, p: ring, main: ring === part.p && part.main, f: part.floors,
      base: Math.min(...ring.map(([x, z]) => north.heightAt(x, z))) - 0.15,
      eave: shape.top, roofs: [], st: { m: 'P', c: palette[index % palette.length], k: 'B', gal: 0 },
      y: 0, cond: 'f', door: -1,
    });
  }
  const B = buildBuildings({ buildings, heightAt: north.heightAt }, T);
  B.group.name = 'north-detailed-houses';
  const geometry = (positions, uv) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals(); return g;
  };
  const roofUV = [], gableUV = [];
  for (let i = 0; i < roofs.length; i += 3) roofUV.push(roofs[i] / 1.7, roofs[i + 2] / 1.7);
  for (let i = 0; i < gables.length; i += 3) gableUV.push((gables[i] + gables[i + 2]) / 4, gables[i + 1] / 4);
  const addMesh = (name, positions, uv, options) => {
    const mesh = new THREE.Mesh(geometry(positions, uv),
      new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, ...options }));
    mesh.name = name; mesh.receiveShadow = true; north.group.add(mesh);
    return mesh;
  };
  addMesh('north-pitched-roofs', roofs, roofUV, { map: T.RoofingTiles006.c, normalMap: T.RoofingTiles006.n, color: 0xc5aea3 });
  addMesh('north-gables', gables, gableUV, { map: T.Plaster001.c, color: 0xd8d3c7 });
  north.group.add(B.group);
  for (const name of ['north-walls', 'north-roofs']) {
    const old = north.group.getObjectByName(name);
    old.removeFromParent(); old.geometry.dispose(); old.material.dispose();
  }
  const roadData = [[], []], roadUV = [[], []];
  const segments = roadSegments(landscape, scene);
  if (!segments.length) throw new Error('No clipped northern roads');
  for (const { a, b, width, track } of segments) {
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
    const ox = -dz / length * width / 2, oz = dx / length * width / 2;
    const points = [[a[0] + ox, a[1] + oz], [a[0] - ox, a[1] - oz],
      [b[0] - ox, b[1] - oz], [b[0] + ox, b[1] + oz]];
    for (const i of [0, 2, 1, 0, 3, 2]) {
      const [x, z] = points[i];
      roadData[+track].push(x, north.heightAt(x, z) + 0.12, z);
      roadUV[+track].push(x / 4, z / 4);
    }
  }
  for (const track of [false, true]) {
    addMesh(track ? 'north-tracks' : 'north-roads', roadData[+track], roadUV[+track],
      { map: track ? T.Ground037.c : T.Asphalt025C.c,
        color: track ? 0xd8cbb4 : 0xf0f0f0,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  }
  const materials = new Set();
  let buildingTriangles = (roofs.length + gables.length) / 9;
  north.group.traverse(object => {
    if (!object.isMesh) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
  });
  B.group.traverse(object => {
    if (object.isMesh) buildingTriangles += (object.geometry.index?.count ??
      object.geometry.attributes.position.count) / 3;
  });
  if (buildingTriangles > 20000) throw new Error('Northern building geometry budget exceeded');
  north.diagnostics.buildingTriangles = buildingTriangles;
  north.diagnostics.materials = materials.size;
  north.diagnostics.detail = {
    houses: scene.parts.length, roofTriangles: roofs.length / 9,
    gableTriangles: gables.length / 9, roadSegments: segments.length,
    estimatedTrees: north.detail.trees.length / 8,
  };
  return north;
}
