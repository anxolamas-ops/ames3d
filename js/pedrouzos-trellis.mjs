// Interpretación da vide espida na foto catastral de febreiro de 2015.
// A follaxe estival e a posición son aproximadas, non evidencia do estado actual.
export function buildPedrouzosTrellis(THREE, heightAt) {
  const bounds = { minX: -38.2, maxX: -36.9, minZ: -976.4, maxZ: -973.7 };
  const supports = [[-38.15, -976.28], [-38.15, -973.82]];
  const group = new THREE.Group();
  group.name = 'pedrouzos-trellis-8809404NH2580N';
  group.visible = false;
  group.userData = {
    id: 'A3D-PEDROUZOS-PARRA-20261029',
    parcelRef: '8809404NH2580N',
    bounds,
    approximation: 'Interpretación aproximada da foto de febreiro de 2015; follaxe estival suposta, sen afirmar posición exacta nin estado actual.',
    castShadow: false,
  };

  // A cuberta é plana; a mostraxe local dá marxe sobre o terreo irregular.
  let highestGround = -Infinity;
  for (let ix = 0; ix <= 4; ix++) for (let iz = 0; iz <= 6; iz++) {
    const x = bounds.minX + (bounds.maxX - bounds.minX) * ix / 4;
    const z = bounds.minZ + (bounds.maxZ - bounds.minZ) * iz / 6;
    highestGround = Math.max(highestGround, heightAt(x, z));
  }
  const roofY = highestGround + 2.23;
  const box = new THREE.BoxGeometry(1, 1, 1);
  const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x514333, roughness: 0.95 });
  const leafMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, side: THREE.DoubleSide });
  const addBox = (name, x, y, z, width, height, depth) => {
    const mesh = new THREE.Mesh(box, frameMaterial);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    mesh.castShadow = false;
    group.add(mesh);
  };

  for (const [x, z] of supports) {
    const ground = heightAt(x, z);
    const top = roofY + 0.0275;
    addBox('support', x, (ground + top) / 2, z, 0.06, top - ground, 0.06);
  }
  for (const x of [-38.15, -36.95]) {
    addBox('longitudinal', x, roofY, -975.05, 0.06, 0.055, 2.7);
  }
  for (const z of [-976.37, -975.70, -975.05, -974.40, -973.73]) {
    addBox('crossbar', -37.55, roofY, z, 1.3, 0.055, 0.06);
  }

  // Tronco xunto ao apoio e sarmentos finos sobre a cuberta, de trazado aproximado.
  const woodMaterial = new THREE.MeshStandardMaterial({ color: 0x705038, roughness: 0.97 });
  const addWood = (name, points, baseRadius) => {
    const origin = new THREE.Vector3(...points[0]);
    const curve = new THREE.CatmullRomCurve3(points.map(point =>
      new THREE.Vector3(...point).sub(origin)), false, 'centripetal');
    const segments = 32, sides = 8;
    const frames = curve.computeFrenetFrames(segments, false);
    const vertices = [], indices = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments, center = curve.getPointAt(t);
      const radius = baseRadius * (1 - 0.65 * t) * (1 + 0.12 * Math.sin(t * Math.PI * 4));
      for (let j = 0; j < sides; j++) {
        const angle = j * Math.PI * 2 / sides;
        const vertex = center.clone().addScaledVector(frames.normals[i], radius * Math.cos(angle))
          .addScaledVector(frames.binormals[i], radius * Math.sin(angle));
        vertices.push(vertex.x, vertex.y, vertex.z);
        if (i < segments) {
          const a = i * sides + j, b = i * sides + (j + 1) % sides;
          indices.push(a, b, a + sides, b, b + sides, a + sides);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, woodMaterial);
    mesh.name = name;
    mesh.position.copy(origin);
    mesh.castShadow = false;
    group.add(mesh);
  };
  const ground = heightAt(...supports[0]);
  addWood('vine-trunk', [
    [-38.10, ground, -976.28], [-38.10, ground + 0.25, -976.28],
    [-38.08, ground + 0.75, -976.30], [-38.11, ground + 1.4, -976.25],
    [-38.08, roofY + 0.045, -976.20],
  ], 0.024);
  const cane = points => addWood('vine-cane', points.map(([x, y, z]) => [x, roofY + y, z]), 0.018);
  cane([[-38.08, 0.045, -976.20], [-37.99, 0.052, -976.08], [-37.95, 0.055, -975.65],
    [-37.90, 0.052, -975.10], [-37.94, 0.057, -974.55], [-37.90, 0.05, -974.05]]);
  cane([[-37.99, 0.052, -976.08], [-37.75, 0.058, -975.98], [-37.50, 0.065, -975.95],
    [-37.20, 0.06, -975.92], [-37.03, 0.055, -975.83]]);
  cane([[-37.95, 0.055, -975.65], [-37.75, 0.06, -975.52], [-37.46, 0.054, -975.37],
    [-37.18, 0.06, -975.10], [-37.05, 0.055, -975.05]]);
  cane([[-37.20, 0.06, -975.92], [-37.16, 0.055, -975.50], [-37.20, 0.06, -975.00],
    [-37.15, 0.057, -974.53], [-37.19, 0.05, -974.13]]);
  cane([[-37.94, 0.057, -974.55], [-37.75, 0.06, -974.46], [-37.50, 0.055, -974.48],
    [-37.30, 0.06, -974.36], [-37.11, 0.055, -974.35]]);

  // Dous perfís lobulados con nervio elevado: follas separadas, non unha placa.
  const makeLeaf = wide => {
    const outline = [
      [0, -1], [0.42, -0.65], [wide, -0.32], [0.55, -0.08],
      [0.82, 0.17], [0.52, 0.52], [0, 1], [-0.48, 0.55],
      [-0.78, 0.18], [-0.5, -0.08], [-wide, -0.34], [-0.38, -0.67],
    ];
    const vertices = [0, 0.12, 0];
    for (const [x, z] of outline) vertices.push(x, 0, z);
    const indices = [];
    for (let i = 0; i < outline.length; i++) indices.push(0, i + 1, (i + 1) % outline.length + 1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  };
  const palette = [0x385d32, 0x49783b, 0x608c48, 0x779950, 0x527a35].map(color => new THREE.Color(color));
  let seed = 0x201502;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const transform = new THREE.Object3D();
  for (let layer = 0; layer < 2; layer++) {
    const foliage = new THREE.InstancedMesh(makeLeaf(layer ? 0.95 : 0.7), leafMaterial, 96);
    foliage.name = 'approximate-summer-foliage';
    foliage.castShadow = false;
    for (let index = 0; index < foliage.count; index++) {
      const column = index % 8, row = Math.floor(index / 8);
      transform.position.set(-37.96 + column * 0.12 + (random() - 0.5) * 0.032,
        roofY + 0.07 + layer * 0.06 + random() * 0.02,
        -976.17 + row * (2.24 / 11) + (random() - 0.5) * 0.044);
      transform.rotation.set((random() - 0.5) * 0.4, random() * Math.PI * 2, (random() - 0.5) * 0.4);
      transform.scale.set(0.065 + random() * 0.03, 1, 0.115 + random() * 0.035);
      transform.updateMatrix();
      foliage.setMatrixAt(index, transform.matrix);
      foliage.setColorAt(index, palette[Math.floor(random() * palette.length)]);
    }
    foliage.instanceMatrix.needsUpdate = true;
    foliage.instanceColor.needsUpdate = true;
    group.add(foliage);
  }
  return group;
}