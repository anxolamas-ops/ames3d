// A fotografía apoia o carácter do xardín, non estas posicións manuais.
const patches = [
  {
    id: 'pedrouzos-garden-8709113-a', parcelRef: '8709113NH2580N',
    photo: 'fotos_catastro/8709113NH2580N.jpg', photoDate: 'data non verificada', source: 'fotografía catastral local', type: 'arbustos ornamentais',
    approximation: 'Interpretación manual aproximada da fotografía local; posición e estado actual non verificados.',
    center: [-72, -918], bounds: { minX: -72.8, maxX: -71.2, minZ: -918.8, maxZ: -917.2 },
    plants: [[-0.42, -0.22, 0.31, 0.72, 0], [0.28, -0.38, 0.32, 0.85, 1], [0.03, 0.34, 0.36, 0.62, 2]],
  },
  {
    id: 'pedrouzos-garden-8809405-a', parcelRef: '8809405NH2580N',
    photo: 'fotos_catastro/8809405NH2580N.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos de xardín arborizado',
    approximation: 'Interpretación manual aproximada da fotografía local; posición e estado actual non verificados.',
    center: [-26, -957], bounds: { minX: -26.8, maxX: -25.2, minZ: -957.8, maxZ: -956.2 },
    plants: [[-0.39, -0.3, 0.34, 0.76, 3], [0.36, -0.26, 0.30, 0.65, 1], [-0.08, 0.36, 0.35, 0.96, 0]],
  },
  {
    id: 'pedrouzos-garden-8809405-b', parcelRef: '8809405NH2580N',
    photo: 'fotos_catastro/8809405NH2580N.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos de xardín arborizado',
    approximation: 'Interpretación manual aproximada da fotografía local; posición e estado actual non verificados.',
    center: [12, -955], bounds: { minX: 11.2, maxX: 12.8, minZ: -955.8, maxZ: -954.2 },
    plants: [[-0.43, -0.26, 0.29, 0.64, 2], [0.30, -0.36, 0.33, 0.82, 0], [-0.31, 0.37, 0.30, 0.57, 1], [0.37, 0.30, 0.32, 0.73, 3]],
  },
  {
    id: 'pedrouzos-garden-8709112-a', parcelRef: '8709112NH2580N',
    photo: 'fotos_catastro/8709112NH2580N.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos ornamentais',
    approximation: 'Interpretación manual aproximada da fotografía local; posición e estado actual non verificados.',
    center: [-74, -946], bounds: { minX: -74.8, maxX: -73.2, minZ: -946.8, maxZ: -945.2 },
    plants: [[-0.42, -0.22, 0.31, 0.72, 0], [0.28, -0.38, 0.32, 0.85, 1], [0.03, 0.34, 0.36, 0.62, 2]],
  },
  {
    id: 'pedrouzos-garden-8711812-a', parcelRef: '8711812NH2581S',
    photo: 'fotos_catastro/8711812NH2581S.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos de xardín',
    approximation: 'Interpretación manual aproximada do xardín da fotografía local; arbustos, posición e estado actual non verificados.',
    center: [-52, -974], bounds: { minX: -52.8, maxX: -51.2, minZ: -974.8, maxZ: -973.2 },
    plants: [[-0.39, -0.3, 0.34, 0.76, 3], [0.36, -0.26, 0.30, 0.65, 1], [-0.08, 0.36, 0.35, 0.96, 0]],
  },
  {
    id: 'pedrouzos-garden-8709110-a', parcelRef: '8709110NH2580N',
    photo: 'fotos_catastro/8709110NH2580N.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos de xardín',
    approximation: 'Interpretación manual aproximada do xardín da fotografía local; arbustos, posición e estado actual non verificados.',
    center: [-102, -910], bounds: { minX: -102.8, maxX: -101.2, minZ: -910.8, maxZ: -909.2 },
    plants: [[-0.43, -0.26, 0.29, 0.64, 2], [0.30, -0.36, 0.33, 0.82, 0], [-0.31, 0.37, 0.30, 0.57, 1], [0.37, 0.30, 0.32, 0.73, 3]],
  },
  {
    id: 'pedrouzos-garden-8711810-a', parcelRef: '8711810NH2581S',
    photo: 'fotos_catastro/8711810NH2581S.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos de vexetación próxima',
    approximation: 'Interpretación manual aproximada da vexetación próxima na fotografía local; arbustos, posición e estado actual non verificados.',
    center: [-110, -972], bounds: { minX: -110.8, maxX: -109.2, minZ: -972.8, maxZ: -971.2 },
    plants: [[-0.42, -0.22, 0.31, 0.72, 0], [0.28, -0.38, 0.32, 0.85, 1], [0.03, 0.34, 0.36, 0.62, 2]],
  },
  {
    id: 'pedrouzos-garden-8709111-a', parcelRef: '8709111NH2580N',
    photo: 'fotos_catastro/8709111NH2580N.jpg', photoDate: '2015-02', source: 'fotografía catastral local', type: 'arbustos ornamentais',
    approximation: 'Interpretación manual aproximada da fotografía local; posición e estado actual non verificados.',
    center: [-84, -932], bounds: { minX: -84.8, maxX: -83.2, minZ: -932.8, maxZ: -931.2 },
    plants: [[-0.39, -0.3, 0.34, 0.76, 3], [0.36, -0.26, 0.30, 0.65, 1], [-0.08, 0.36, 0.35, 0.96, 0]],
  },
];

export function buildPedrouzosGardens(THREE, heightAt) {
  const group = new THREE.Group();
  group.name = 'pedrouzos-gardens';
  // Copias para que os consumidores non poidan alterar o catálogo entre construcións.
  group.userData.patches = patches.map(patch => ({ ...patch, center: [...patch.center],
    bounds: { ...patch.bounds }, plants: patch.plants.map(plant => [...plant]) }));
  const geometry = new THREE.SphereGeometry(1, 10, 7);
  // Lóbulos contidos na esfera orixinal en planta; os polos conservan a altura e o apoio.
  // A mesma xeometría e triangulación serven para todas as instancias sen máis debuxos.
  const vertices = geometry.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
    const angle = Math.atan2(z, x);
    const radial = 0.82 + 0.10 * Math.cos(3 * angle + 0.7) + 0.06 * Math.cos(5 * angle - 3 * y);
    const lift = (1 - y * y) * (0.12 * Math.cos(2 * angle + 0.3) + 0.05 * Math.sin(5 * angle));
    vertices.setXYZ(i, x * radial, y + lift, z * radial);
  }
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
  const foliage = new THREE.InstancedMesh(geometry, material, patches.reduce((sum, p) => sum + p.plants.length, 0));
  foliage.name = 'ornamental-shrubs';
  foliage.castShadow = false;
  foliage.receiveShadow = false;
  const palette = [0x42673a, 0x617c40, 0x829156, 0x355e4b].map(color => new THREE.Color(color));
  const transform = new THREE.Object3D();
  let index = 0;
  for (const patch of patches) for (const [dx, dz, radius, height, color] of patch.plants) {
    const x = patch.center[0] + dx, z = patch.center[1] + dz;
    transform.position.set(x, heightAt(x, z) + height / 2, z);
    transform.scale.set(radius, height / 2, radius);
    transform.updateMatrix();
    foliage.setMatrixAt(index, transform.matrix);
    foliage.setColorAt(index, palette[color]);
    index++;
  }
  foliage.instanceMatrix.needsUpdate = true;
  foliage.instanceColor.needsUpdate = true;
  group.add(foliage);
  return group;
}