// A intensidade orixinal gárdase unha soa vez, mesmo con materiais compartidos.
export function createBuildingNightLight(group) {
  const found = [];
  group.traverse(object => {
    if (!object.isMesh) return;
    found.push(...(Array.isArray(object.material) ? object.material : [object.material]));
  });
  return createMaterialNightLight(found);
}

export function createMaterialNightLight(list) {
  const materials = new Map();
  for (const material of list) {
    if (material && (material.isMeshStandardMaterial || material.isMeshPhysicalMaterial) && !materials.has(material)) {
      materials.set(material, material.envMapIntensity);
    }
  }
  return {
    setDayFactor(day) {
      if (typeof day !== 'number' || !Number.isFinite(day) || day < 0 || day > 1) {
        throw new RangeError('O factor de día debe estar entre 0 e 1');
      }
      const factor = 0.06 + 0.94 * day;
      for (const [material, base] of materials) material.envMapIntensity = base * factor;
    },
  };
}
