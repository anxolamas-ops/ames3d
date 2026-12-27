export function photoLegacyHorreoExclusions(world) {
  const available = new Set((world.props.horreos || []).map(h => JSON.stringify(h)));
  const excluded = new Set();
  for (const spec of world.photoHouseCatalog?.approved || []) {
    const entries = spec.site?.unconfirmedLegacyHorreos;
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) throw new TypeError(`${spec.ref}: invalid legacy granary exclusions`);
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 7 || !entry.every(Number.isFinite)) {
        throw new TypeError(`${spec.ref}: invalid legacy granary exclusion`);
      }
      const key = JSON.stringify(entry);
      if (!available.has(key) || excluded.has(key)) throw new Error(`${spec.ref}: missing or duplicate legacy granary`);
      excluded.add(key);
    }
  }
  return excluded;
}
