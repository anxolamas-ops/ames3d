export function resolutionBudget({ width, height, native, high, igpu, nativeStill = false }) {
  for (const [name, value] of Object.entries({ width, height, native })) {
    if (!Number.isFinite(value) || value <= 0) throw new TypeError(`${name} must be finite and positive`);
  }
  for (const [name, value] of Object.entries({ high, igpu, nativeStill })) {
    if (typeof value !== 'boolean') throw new TypeError(`${name} must be boolean`);
  }
  const max = igpu || !high
    ? Math.min(native, Math.sqrt((high ? 1.9e6 : 1.4e6) / (width * height)))
    : native;
  return { max, min: max * 0.7, still: igpu && !nativeStill ? max : native };
}
