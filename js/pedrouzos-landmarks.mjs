import { catalogEntry } from './view-catalog.mjs';

const LANDMARKS = Object.freeze([
  Object.freeze({ id: 'horreo-pedrouzos', name: 'Hórreo de Pedrouzos', height: 4.7, width: 12, range: 38 }),
  Object.freeze({ id: 'pedrouzos-parra', name: 'Parra de Pedrouzos', height: 3.2, width: 10, range: 38 }),
]);

export function buildPedrouzosLandmarkLabels(THREE, world, makeTexture) {
  const group = new THREE.Group();
  group.name = 'pedrouzosLandmarkLabels';
  const labels = LANDMARKS.map(item => {
    const entry = catalogEntry(item.id);
    if (!entry?.pose) throw new Error(`Missing local pose for landmark ${item.id}`);
    const { x, z } = entry.pose;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: makeTexture(item.name),
      depthWrite: false,
      fog: false,
      transparent: true,
    }));
    sprite.name = `landmark-label:${item.id}`;
    sprite.position.set(x, world.heightAt(x, z) + item.height, z);
    sprite.scale.set(item.width, item.width * 0.1875, 1);
    sprite.renderOrder = 10;
    sprite.visible = false;
    group.add(sprite);
    return { sprite, rangeSquared: item.range ** 2 };
  });

  const update = cameraPosition => {
    if (![cameraPosition?.x, cameraPosition?.y, cameraPosition?.z].every(Number.isFinite)) {
      throw new TypeError('Expected a finite camera position');
    }
    for (const { sprite, rangeSquared } of labels) {
      sprite.visible = sprite.position.distanceToSquared(cameraPosition) <= rangeSquared;
    }
  };

  return { group, update };
}
