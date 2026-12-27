const center = [-468.75, -806.25];
const targetRoof = [-483.76, -810.4, 5.27, 2.9, 4.6813, 's', 59.48];

export function buildBaroutaOrnamental(THREE, world, T) {
  const group = new THREE.Group();
  group.name = 'barouta-ornamental';
  if (!T?.LeafSet019?.c || !T.LeafSet019.o || !world || !Array.isArray(world.buildings) || !(Array.isArray(world.trees) || world.trees instanceof Float32Array) ||
    !Number.isInteger(world.trees.length) || world.trees.length % 8 !== 0 || typeof world.heightAt !== 'function') return group;
  const buildings = world.buildings.filter(building => building?.ref === '8307606NH2580N' && building.main === true);
  if (buildings.length !== 1) return group;
  const building = buildings[0];
  if (![building.base, building.eave].every(Number.isFinite) || !Array.isArray(building.roofs) ||
    building.roofs.filter(roof => Array.isArray(roof) && roof.length === targetRoof.length &&
      targetRoof.every((value, index) => roof[index] === value)).length !== 1) return group;
  for (let index = 0; index < world.trees.length; index += 8) {
    const x = world.trees[index], z = world.trees[index + 1], height = world.trees[index + 2];
    if (![x, z, height].every(Number.isFinite) || Math.hypot(x - center[0], z - center[1]) < 3) return group;
  }
  let ground;
  try { ground = world.heightAt(...center); } catch { return group; }
  if (!Number.isFinite(ground) || !Number.isFinite(ground + 8)) return group;
  group.position.set(center[0], ground, center[1]);
  group.userData = {
    parcelRef: '8307606NH2580N', photo: 'fotos_catastro/8307606NH2580N.jpg', photoDate: '2015',
    orthophoto: 'orto/o_-1_-2.jpg', orthophotoPixel: [548, 1516], position: [...center], height: 8, crownRadius: 1.1,
    approximation: 'Posicion e altura aproximadas; especie e estado actual non verificados.',
  };
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.18, 2, 8),
    new THREE.MeshStandardMaterial({ color: 0x66513b, roughness: 1 }));
  trunk.position.y = 1;
  group.add(trunk);
  const foliage = new THREE.MeshStandardMaterial({ color: 0x83a678, map: T.LeafSet019.c,
    alphaMap: T.LeafSet019.o, alphaTest: 0.4, transparent: true, side: THREE.DoubleSide, roughness: 1 });
  const layers = [[1.4, 2.2, 0.35, 1.4], [2.4, 2.2, 0.32, 1.25], [3.4, 2.1, 0.28, 1.1],
    [4.4, 2, 0.22, 0.9], [5.4, 1.8, 0.16, 0.7], [6.8, 1.2, 0.08, 0.48]];
  for (const [layerIndex, [bottom, height, radius, width]] of layers.entries()) {
    const geometry = new THREE.PlaneGeometry(width, height);
    for (let index = 0; index < 6; index++) {
      const angle = index * Math.PI / 3 + layerIndex * 0.31;
      const card = new THREE.Mesh(geometry, foliage);
      card.position.set(Math.cos(angle) * radius, bottom + height / 2, Math.sin(angle) * radius);
      card.rotation.y = -angle;
      group.add(card);
    }
  }
  return group;
}
