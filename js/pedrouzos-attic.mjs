import { isPedrouzosGableTurnRoof, pedrouzosGableTurnRoof } from './pedrouzos-roof.mjs';

export function pedrouzosAtticWindows(building) {
  const matches = (building.roofs || []).filter(roof => isPedrouzosGableTurnRoof(building, roof));
  if (matches.length !== 1) return [];

  const [rx, rz, a, bb, angle, , ridge] = pedrouzosGableTurnRoof(building, matches[0]);
  const eave = building.eave;
  if (![rx, rz, a, bb, angle, ridge, eave].every(Number.isFinite) || a <= 0 || bb <= 0 || ridge <= eave) return [];

  const normalX = Math.cos(angle), normalZ = Math.sin(angle), u = a + 0.04;
  const windows = [
    { v: 0, width: 1.0, height: 0.7, y: eave + 0.35 },
    { v: -2.5, width: 0.4, height: 0.4, y: eave + 0.20 },
    { v: 2.5, width: 0.4, height: 0.4, y: eave + 0.20 },
  ];
  if (windows.some(({ v, width, height, y }) => Math.abs(v) + width / 2 > bb
    || y + height >= eave + (ridge - eave) * (1 - (Math.abs(v) + width / 2) / bb))) return [];

  const result = windows.map(({ v, width, height, y }) => ({
    x: rx + u * normalX - v * normalZ,
    y,
    z: rz + u * normalZ + v * normalX,
    width, height, rotation: -angle + Math.PI / 2, normalX, normalZ,
  }));
  return result.every(window => Object.values(window).every(Number.isFinite)) ? result : [];
}
