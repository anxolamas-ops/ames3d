// Detached north extension. The caller owns integration and world mutation.
const fail = message => { throw new Error(`north-strip: ${message}`); };
const finite = Number.isFinite;

export async function loadNorthStrip(THREE, world, {
  fetchImpl = fetch,
  loadTexture = url => new THREE.TextureLoader().loadAsync(url),
  cryptoImpl = crypto,
  root = 'work/A3D_NORTH_01/',
} = {}) {
  if (!['work/A3D_NORTH_01/', 'work/A3D_NORTH_02/'].includes(root)) fail('invalid dataset');
  const ROOT = root, detailed = root === 'work/A3D_NORTH_02/';
  const pathIs = (path, name) => path === ROOT + name;
  const get = async path => {
    const response = await fetchImpl(path);
    if (!response.ok) fail(`cannot fetch ${path}`);
    return response.arrayBuffer();
  };
  const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));
  const hash = async bytes => Array.from(new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const checked = async (path, expected) => {
    if (!/^[a-f0-9]{64}$/.test(expected || '')) fail('invalid hash');
    const bytes = await get(path);
    if (await hash(bytes) !== expected) fail(`hash mismatch: ${path}`);
    return bytes;
  };
  const scene = decode(await get(ROOT + 'scene.json'));
  const meta = world?.meta, oldHeight = world?.heightAt;
  if (!meta || typeof oldHeight !== 'function' || !finite(meta.GS) || meta.GS <= 0 ||
      !Number.isInteger(meta.I0) || meta.I0 < 1 || !Number.isInteger(meta.J0) || meta.J0 < 1 ||
      scene.schemaVersion !== 1 || scene.id !== 'north-strip' ||
      !Array.isArray(meta.center) || !Array.isArray(scene.center) || scene.center.length !== 2 ||
      !scene.center.every((v, i) => finite(v) && v === meta.center[i]) ||
      !finite(meta.hmin) || scene.hmin !== meta.hmin ||
      ![scene.xmin, scene.xmax, scene.zmin, scene.seamZ].every(finite)) fail('invalid scene or world');
  const edge = meta.I0 * meta.GS, seam = -meta.J0 * meta.GS;
  if (scene.seamZ !== seam || scene.zmin >= seam || scene.xmin >= scene.xmax ||
      scene.xmin > -edge || scene.xmax < edge) {
    // Imagery is narrower than the world by approximately 1.4 m on each side.
    if (scene.seamZ !== seam || scene.zmin >= seam || scene.xmin >= scene.xmax ||
        scene.xmin > -edge + 2 || scene.xmax < edge - 2) fail('invalid coverage');
  }
  const d = scene.dem, o = scene.ortho;
  if (!d || !o || !pathIs(d.path, 'north-dem.bin') || !pathIs(d.metadataPath, 'dem-source.json') ||
      !pathIs(o.path, 'north-ortho.jpg') || !pathIs(o.metadataPath, 'ortho-source.json') ||
      !Number.isInteger(d.width) || !Number.isInteger(d.height) || d.width < 2 || d.height < 2 ||
      ![d.step_m, d.x_min_m, d.x_max_m, d.z_min_m, d.z_max_m].every(finite) || d.step_m <= 0 ||
      d.x_min_m + (d.width - 1) * d.step_m !== d.x_max_m ||
      d.z_min_m + (d.height - 1) * d.step_m !== d.z_max_m ||
      d.x_min_m > -edge || d.x_max_m < edge || d.z_min_m > scene.zmin || d.z_max_m < seam ||
      d.format !== 'float32 little-endian row-major north to south' ||
      !Number.isInteger(o.width) || !Number.isInteger(o.height) ||
      o.width < 2 || o.height < 2 || o.width > 8192 || o.height > 8192 ||
      (detailed && d.step_m !== 5)) fail('invalid DEM or ortho schema');
  const [demBytes, demMetaBytes, orthoBytes, orthoMetaBytes] = await Promise.all([
    checked(d.path, d.sha256), checked(d.metadataPath, d.metadataSha256),
    checked(o.path, o.sha256), checked(o.metadataPath, o.metadataSha256),
  ]);
  const dm = decode(demMetaBytes), om = decode(orthoMetaBytes);
  if (demBytes.byteLength !== d.width * d.height * 4 || dm.bytes !== demBytes.byteLength ||
      om.bytes !== orthoBytes.byteLength || dm.sha256 !== d.sha256 || om.sha256 !== o.sha256 ||
      !['width', 'height', 'step_m', 'x_min_m', 'x_max_m', 'z_min_m', 'z_max_m', 'format']
        .every(k => dm[k] === d[k]) || om.width !== o.width || om.height !== o.height ||
      !Array.isArray(scene.geobounds) || scene.geobounds.length !== 4 ||
      !scene.geobounds.every((v, i) => finite(v) && v === om.bounds_south_west_north_east?.[i]))
    fail('metadata mismatch');
  const data = new DataView(demBytes);
  const samples = new Float64Array(d.width * d.height);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = data.getFloat32(i * 4, true);
    if (!finite(samples[i])) fail('non-finite DEM');
  }
  const sample = (x, z) => {
    const fx = (x - d.x_min_m) / d.step_m, fz = (z - d.z_min_m) / d.step_m;
    const i = Math.min(d.width - 2, Math.floor(fx)), j = Math.min(d.height - 2, Math.floor(fz));
    const a = fx - i, b = fz - j, at = (col, row) => samples[row * d.width + col];
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) +
      (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b - scene.hmin;
  };
  const rawHeight = (x, z) => {
    if (x < -edge || x > edge || z < scene.zmin || z > seam) return oldHeight(x, z);
    const t = Math.min(1, Math.max(0, (seam - z) / 128));
    const h = sample(x, z) + (oldHeight(x, seam) - sample(x, seam)) * (1 - t * t * (3 - 2 * t));
    if (!finite(h)) fail('non-finite terrain');
    return h;
  };
  const rowStep = detailed ? 10 : 64;
  const cols = 2 * meta.I0 + 1, rows = Math.ceil((seam - scene.zmin) / rowStep) + 1;
  const surfaceRows = Array.from({ length: rows }, (_, row) => {
    const z = row === rows - 1 ? scene.zmin : seam - row * rowStep;
    const count = detailed && row ? Math.ceil(2 * edge / 10) + 1 : cols;
    return Array.from({ length: count }, (_, col) => {
      const x = col === count - 1 ? edge : -edge + col * (detailed && row ? 10 : meta.GS);
      return [x, rawHeight(x, z), z];
    });
  });
  const triangleHeight = (x, z, a, b, c) => {
    const den = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / den;
    const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / den;
    if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) return null;
    return u * a[1] + v * b[1] + (1 - u - v) * c[1];
  };
  const seamTriangles = [];
  if (detailed) {
    const a = surfaceRows[0], b = surfaceRows[1];
    let i = 0, j = 0;
    while (i < a.length - 1 || j < b.length - 1) {
      if (j === b.length - 1 || (i < a.length - 1 && a[i + 1][0] <= b[j + 1][0])) {
        seamTriangles.push([a[i], a[i + 1], b[j]]); i++;
      } else {
        seamTriangles.push([a[i], b[j + 1], b[j]]); j++;
      }
    }
  }
  const heightAt = detailed ? (x, z) => {
    if (x < -edge || x > edge || z < scene.zmin || z > seam) return oldHeight(x, z);
    const row = Math.min(rows - 2, Math.floor((seam - z) / rowStep));
    if (!row) {
      for (const tri of seamTriangles) {
        if (x < Math.min(...tri.map(v => v[0])) || x > Math.max(...tri.map(v => v[0]))) continue;
        const h = triangleHeight(x, z, ...tri);
        if (h !== null) return h;
      }
      fail('terrain seam sampling failed');
    }
    const a = surfaceRows[row], b = surfaceRows[row + 1];
    const i = Math.min(a.length - 2, Math.floor((x + edge) / 10));
    const h = triangleHeight(x, z, a[i], a[i + 1], b[i]) ??
      triangleHeight(x, z, a[i + 1], b[i + 1], b[i]);
    if (h === null) fail('terrain sampling failed');
    return h;
  } : rawHeight;
  if (!Array.isArray(scene.parts) || !Array.isArray(scene.photos)) fail('invalid building schema');
  const refs = new Set(), mains = new Set(), ids = new Set();
  const validRing = ring => Array.isArray(ring) && ring.length >= 3 && ring.every(p =>
    Array.isArray(p) && p.length === 2 && p.every(finite) &&
    p[0] >= scene.xmin && p[0] <= scene.xmax && p[1] >= scene.zmin && p[1] <= seam);
  for (const p of scene.parts) {
    if (typeof p.id !== 'string' || ids.has(p.id) || !/^[A-Za-z0-9]+$/.test(p.ref || '') ||
        !validRing(p.p) || !Array.isArray(p.holes) || !p.holes.every(validRing) ||
        !Number.isInteger(p.floors) || p.floors < 1 || p.floors > 8 ||
        !finite(p.height) || Math.abs(p.height - p.floors * 3.1) > 1e-9 ||
        typeof p.main !== 'boolean') fail('invalid building part');
    ids.add(p.id); refs.add(p.ref);
    if (p.main) { if (mains.has(p.ref)) fail('duplicate main'); mains.add(p.ref); }
  }
  if (refs.size !== mains.size) fail('missing main');
  const photoRefs = new Set();
  for (const p of scene.photos) {
    if (!refs.has(p.ref) || photoRefs.has(p.ref) || p.src !== `fotos_catastro/${p.ref}.jpg`)
      fail('invalid photo');
    photoRefs.add(p.ref);
  }
  let landscape = null, trees = null;
  if (detailed) {
    if (!pathIs(scene.landscape?.path, 'osm.json') || !pathIs(scene.trees?.path, 'trees.json'))
      fail('invalid landscape paths');
    [landscape, trees] = await Promise.all([
      checked(scene.landscape.path, scene.landscape.sha256).then(decode),
      checked(scene.trees.path, scene.trees.sha256).then(decode),
    ]);
    if (!Array.isArray(landscape.elements) || !landscape.elements.length ||
        !Array.isArray(trees) || trees.length % 8 || !trees.every(finite) ||
        trees.length / 8 !== scene.trees.count || !scene.trees.count || scene.trees.count > 12000)
      fail('invalid landscape records');
    for (let i = 0; i < trees.length; i += 8) {
      const [x, z, h, radius, species, r, g, b] = trees.slice(i, i + 8);
      if (x <= -edge || x >= edge || z <= scene.zmin || z >= seam || h < 3 || h > 40 ||
          radius < 1 || radius > 10 || !Number.isInteger(species) || species < 0 || species > 2 ||
          ![r, g, b].every(v => v >= 0 && v <= 255)) fail('invalid tree record');
    }
  }
  // Validate all input before creating any Three.js objects or modifying a texture.
  const texture = await loadTexture(o.path);
  if (!texture?.image || texture.image.width !== o.width || texture.image.height !== o.height)
    fail('invalid ortho image');
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = true;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  const positions = [], uvs = [], indices = [];
  const rowIndices = [];
  let seamError = 0;
  const uv = (x, z) => [Math.max(0, Math.min(1, (x - scene.xmin) / (scene.xmax - scene.xmin))),
    Math.max(0, Math.min(1, (seam - z) / (seam - scene.zmin)))];
  for (let row = 0; row < rows; row++) {
    const current = [];
    for (const [x, y, z] of surfaceRows[row]) {
      current.push(positions.length / 3);
      positions.push(x, y, z); uvs.push(...uv(x, z));
      if (!row) seamError = Math.max(seamError, Math.abs(Math.fround(y) - oldHeight(x, seam)));
    }
    if (row) {
      const previous = rowIndices[row - 1];
      let a = 0, b = 0;
      while (a < previous.length - 1 || b < current.length - 1) {
        if (b === current.length - 1 || (a < previous.length - 1 &&
            positions[previous[a + 1] * 3] <= positions[current[b + 1] * 3])) {
          indices.push(previous[a], previous[a + 1], current[b]); a++;
        } else {
          indices.push(previous[a], current[b + 1], current[b]); b++;
        }
      }
    }
    rowIndices.push(current);
  }
  // Only north, west and east skirts, using the existing boundary vertices.
  const skirt = sequence => {
    for (let k = 0; k < sequence.length; k++) {
      const top = sequence[k], bottom = positions.length / 3;
      positions.push(positions[3 * top], positions[3 * top + 1] - 3, positions[3 * top + 2]);
      uvs.push(uvs[2 * top], uvs[2 * top + 1]);
      if (k) indices.push(sequence[k - 1], top, bottom, sequence[k - 1], bottom, bottom - 1);
    }
  };
  skirt(rowIndices.at(-1));
  skirt(rowIndices.map(r => r[0]));
  skirt(rowIndices.map(r => r.at(-1)).reverse());
  const terrainGeometry = new THREE.BufferGeometry();
  terrainGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  terrainGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  terrainGeometry.setIndex(indices); terrainGeometry.computeVertexNormals();
  const terrain = new THREE.Mesh(terrainGeometry, new THREE.MeshStandardMaterial({
    map: texture, roughness: 0.95, side: THREE.DoubleSide,
  }));
  terrain.name = 'north-terrain'; terrain.castShadow = terrain.receiveShadow = false;
  const roofPositions = [], wallPositions = [], markerBuildings = [];
  let degenerateRoofTriangles = 0;
  const triangle = (out, a, b, c) => out.push(...a, ...b, ...c);
  for (const part of scene.parts) {
    const rings = [part.p, ...part.holes], all = rings.flat();
    const ground = all.map(([x, z]) => heightAt(x, z));
    const roof = Math.max(...ground) + part.height;
    if (part.main) markerBuildings.push({ ref: part.ref, p: part.p, main: true, eave: roof });
    const contour = part.p.map(([x, z]) => new THREE.Vector2(x, z));
    const holes = part.holes.map(r => r.map(([x, z]) => new THREE.Vector2(x, z)));
    const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
    if (!faces.length) fail('building triangulation failed');
    let acceptedFaces = 0;
    for (const [a, b, c] of faces) {
      const v = i => [all[i][0], roof, all[i][1]];
      // Winding must be decided after the same Float32 conversion as the GPU.
      const [ax, az] = all[a].map(Math.fround), [bx, bz] = all[b].map(Math.fround);
      const [cx, cz] = all[c].map(Math.fround);
      const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (cross === 0) { degenerateRoofTriangles++; continue; }
      acceptedFaces++;
      if (cross > 0) triangle(roofPositions, v(a), v(c), v(b));
      else triangle(roofPositions, v(a), v(b), v(c));
    }
    if (!acceptedFaces) fail('building roof degenerates at Float32 precision');
    let offset = 0;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length, [x, z] = ring[i], [xx, zz] = ring[j];
        const a = [x, ground[offset + i] - 0.15, z], b = [xx, ground[offset + j] - 0.15, zz];
        const c = [xx, roof, zz], e = [x, roof, z];
        triangle(wallPositions, a, b, c); triangle(wallPositions, a, c, e);
      }
      offset += ring.length;
    }
  }
  const group = new THREE.Group(); group.name = 'north-strip'; group.add(terrain);
  const makeBuildings = (name, data, color) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color, roughness: 0.95, side: THREE.DoubleSide,
    }));
    mesh.name = name; group.add(mesh);
  };
  makeBuildings('north-walls', wallPositions, 0xaaa79c);
  makeBuildings('north-roofs', roofPositions, 0x81766d);
  const terrainTriangles = indices.length / 3, buildingTriangles = (wallPositions.length + roofPositions.length) / 9;
  if (terrainTriangles > (detailed ? 70000 : 50000) || buildingTriangles >= 20000 || seamError > 1e-4) fail('geometry budget or seam');
  const [south, west, north, east] = scene.geobounds;
  const [lat, lon] = meta.center;
  const mx = 111320 * Math.cos(lat * Math.PI / 180);
  return {
    group, heightAt, bounds: { xmin: -edge, xmax: edge, zmin: scene.zmin, zmax: -seam },
    imagery: { src: o.path, bounds: {
      xmin: (west - lon) * mx, xmax: (east - lon) * mx,
      zmin: (lat - north) * 110540, zmax: (lat - south) * 110540,
    } },
    markerBuildings,
    // Conservative collision/street guard uses the outer ring, including courtyards.
    footprints: scene.parts.map(p => p.p),
    photos: scene.photos,
    detail: detailed ? { scene, landscape, trees } : null,
    diagnostics: { terrainTriangles, buildingTriangles, materials: 3, seamErrorMax: seamError,
      imageryEdgeClampMetres: Math.max(scene.xmin + edge, edge - scene.xmax, 0),
      degenerateRoofTriangles },
    view: { id: 'north-strip', label: detailed ? 'Norte ampliado (MDT5)' : 'Franxa norte (MDT 32 m)',
      pose: { x: -800, z: -2320, h: 0.9, dist: 220, elev: 0.9 },
      notice: detailed ? 'MDT5 e PNOA; casas, vías e arborado estimados a partir de fontes reais, sen LiDAR.' : 'Terreo MDT 32 m; alturas dos edificios estimadas.',
      provenance: { source: 'IGN MDT e PNOA; Catastro', reference: 'Franxa norte', known: 'Pegadas catastrais',
        limit: detailed ? 'MDT5; cubertas, fachadas e arborado estimados, non reconstruídos de fotografías nin medidos con LiDAR.' :
          'MDT 32 m e alturas estimadas; fotografías non reconstruídas.', date: om.retrievedAt } },
  };
}
