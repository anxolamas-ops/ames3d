import { isPedrouzosPhotoRoof, pedrouzosPhotoRoof, isPedrouzosHippedRoof, pedrouzosHippedRoof, isPedrouzosGableTurnRoof, pedrouzosGableTurnRoof } from './pedrouzos-roof.mjs';
import { isBaroutaGableRoof, baroutaGableRoof } from './barouta-roof.mjs';
import { BAROUTA_HOUSE_PHOTO_RECONSTRUCTION, BAROUTA_HOUSE_ANNEX_RECONSTRUCTION } from './barouta-house.mjs';

export function earlierPhotoChimney(building) {
  if (building.ref !== '8709110NH2580N' || Math.abs(building.eave - 66.49) > 0.01) return null;
  const roof = (building.roofs || []).find(item =>
    Math.abs(item[0] + 102.98) < 0.01 && Math.abs(item[1] + 943.82) < 0.01 && item[5] === 's');
  if (!roof) return null;

  const [rx, rz, , halfWidth, angle, , ridge] = roof;
  const x = -104.6, z = -943.82;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const v = -(x - rx) * sine + (z - rz) * cosine;
  const eave = Math.max(building.eave, building.base + 2.3);
  const slope = Math.max(0, ridge - eave) / (2 * halfWidth);
  const roofHeight = eave + slope * (v + halfWidth);
  const base = roofHeight - slope * 0.6 - 0.1;
  const height = roofHeight + 1 - base;
  if (![halfWidth, angle, ridge, eave, roofHeight, base, height].every(Number.isFinite) || halfWidth <= 0) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const u = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(u) < (0.98 + 0.85) / 2 && Math.abs(otherV) < (1.28 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function photoChimney(building) {
  if (building.ref !== '8711810NH2581S' || Math.abs(building.eave - 67.22) > 0.01) return null;
  const roof = (building.roofs || []).find(item =>
    Math.abs(item[0] + 110.32) < 0.01 && Math.abs(item[1] + 977.7) < 0.01 && item[5] === 'g');
  if (!roof) return null;

  const [rx, rz, halfLength, halfWidth, angle, , ridge] = roof;
  const x = -111.8, z = -975.3;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const dx = x - rx, dz = z - rz;
  const u = dx * cosine + dz * sine, v = -dx * sine + dz * cosine;
  const eave = Math.max(building.eave, building.base + 2.3);
  const dh = Math.max(0, ridge - eave);
  const roofHeight = eave + dh * (1 - Math.abs(v) / halfWidth);
  const base = roofHeight - 0.3;
  const height = 1.3;
  if (![rx, rz, halfLength, halfWidth, angle, ridge, x, z, eave, u, v, roofHeight, base, height].every(Number.isFinite)
    || halfLength <= 0 || halfWidth <= 0 || Math.abs(u) + 0.3 > halfLength || Math.abs(v) + 0.3 > halfWidth) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= 1.6 && Math.abs(otherV) <= 1.66;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function pedrouzosRoofChimney(building) {
  const roofs = (building.roofs || []).filter(roof => isPedrouzosPhotoRoof(building, roof));
  if (roofs.length !== 1) return null;

  const [rx, rz, halfLength, halfWidth, angle, type, ridge] = pedrouzosPhotoRoof(building, roofs[0]);
  const eave = building.eave, u = -3.0, v = -0.45;
  if (type !== 'g' || ![rx, rz, halfLength, halfWidth, angle, ridge, eave, u, v].every(Number.isFinite)
    || halfLength <= 0 || halfWidth <= 0 || Math.abs(u) + 0.45 > halfLength || Math.abs(v) + 0.45 > halfWidth) return null;

  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * (1 - Math.abs(v) / halfWidth);
  const base = roofHeight - 0.4, height = 1.9;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (1.0 + 0.85) / 2 && Math.abs(otherV) <= (1.0 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function pedrouzosHippedChimney(building) {
  const roofs = (building.roofs || []).filter(roof => isPedrouzosHippedRoof(building, roof));
  if (roofs.length !== 1) return null;

  const [rx, rz, a, bb, angle, type, ridge] = pedrouzosHippedRoof(building, roofs[0]);
  const eave = building.eave, u = -2.5, v = -1.4;
  if (type !== 'h' || ![rx, rz, a, bb, angle, ridge, eave, u, v].every(Number.isFinite)
    || eave >= ridge || a <= 0 || bb <= 0 || Math.abs(u) + 0.375 > a || Math.abs(v) + 0.375 > bb) return null;

  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * Math.min((a - Math.abs(u)) / bb, (bb - Math.abs(v)) / bb, 1);
  const base = roofHeight - 0.45, height = 2.05;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (0.75 + 0.85) / 2 && Math.abs(otherV) <= (0.75 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function pedrouzosGableChimney(building) {
  const roofs = (building.roofs || []).filter(roof => isPedrouzosGableTurnRoof(building, roof));
  if (roofs.length !== 1) return null;

  const [rx, rz, a, bb, angle, type, ridge] = pedrouzosGableTurnRoof(building, roofs[0]);
  const eave = building.eave, u = 1.6, v = -2.0;
  if (type !== 'g' || ![rx, rz, a, bb, angle, ridge, eave, u, v].every(Number.isFinite)
    || eave >= ridge || a <= 0 || bb <= 0 || Math.abs(u) + 0.275 > a || Math.abs(v) + 0.275 > bb) return null;

  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * (1 - Math.abs(v) / bb);
  const base = roofHeight - 0.35, height = 1.85;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (0.55 + 0.85) / 2 && Math.abs(otherV) <= (0.55 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function pedrouzosCanopyHouseChimney(building) {
  if (building.ref !== '8710101NH2581S' || building.main !== true || building.eave !== 70.76) return null;
  const expected = [-156.65, -991.1, 5.39, 7.66, 0.0411, 's', 73.48];
  const roofs = (building.roofs || []).filter(roof => roof.length === expected.length && expected.every((value, index) => roof[index] === value));
  if (roofs.length !== 1) return null;

  const [rx, rz, a, bb, angle, , ridge] = roofs[0];
  const eave = building.eave, u = 3.0, v = 5.5;
  if (![rx, rz, a, bb, angle, ridge, eave, u, v].every(Number.isFinite)
    || eave >= ridge || a <= 0 || bb <= 0 || Math.abs(u) + 0.35 > a || Math.abs(v) + 0.35 > bb) return null;

  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * (v + bb) / (2 * bb);
  const base = roofHeight - 0.4, height = 1.5;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (0.7 + 0.85) / 2 && Math.abs(otherV) <= (0.7 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function baroutaGableChimney(building) {
  const roofs = (building.roofs || []).filter(roof => isBaroutaGableRoof(building, roof));
  if (roofs.length !== 1) return null;

  const [rx, rz, a, bb, angle, type, ridge] = baroutaGableRoof(building, roofs[0]);
  const eave = Math.max(building.eave, building.base + 2.3), u = -3.8, v = 0;
  if (type !== 'g' || ![rx, rz, a, bb, angle, ridge, building.eave, building.base, eave, u, v].every(Number.isFinite)
    || eave >= ridge || a <= 0 || bb <= 0 || Math.abs(u) + 0.35 > a || Math.abs(v) + 0.35 > bb) return null;

  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * (1 - Math.abs(v) / bb);
  const base = roofHeight - 0.4, height = 1.65;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;

  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (0.68 + 0.85) / 2 && Math.abs(otherV) <= (0.68 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function baroutaHousePhotoChimney(building) {
  if (building?.ref !== '8307606NH2580N' || building.main !== true
    || building.photoReconstruction !== BAROUTA_HOUSE_PHOTO_RECONSTRUCTION || building.eave !== 57.56
    || !Number.isFinite(building.base) || building.base >= building.eave) return null;
  const expected = [-480.23, -810.51, 6.45, 5.27, -0.0311, 'g', 59.48];
  if (!Array.isArray(building.roofs) || building.roofs.length !== 1 || !Array.isArray(building.roofs[0])
    || building.roofs[0].length !== expected.length || !expected.every((value, index) => building.roofs[0][index] === value)) return null;

  const [rx, rz, a, bb, angle, , ridge] = building.roofs[0];
  const eave = Math.max(building.eave, building.base + 2.3), u = 3.8, v = 0;
  if (![rx, rz, a, bb, angle, ridge, eave, u, v].every(Number.isFinite)
    || eave >= ridge || a <= 0 || bb <= 0 || Math.abs(u) + 0.39 > a || Math.abs(v) + 0.39 > bb) return null;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * (1 - Math.abs(v) / bb);
  const base = roofHeight - 0.4, height = 1.65;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;
  if (building.chim != null && (!Array.isArray(building.chim) || building.chim.some(chimney =>
    !Array.isArray(chimney) || !Number.isFinite(chimney[0]) || !Number.isFinite(chimney[1])))) return null;
  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (0.78 + 0.85) / 2 && Math.abs(otherV) <= (0.78 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}

export function baroutaAnnexPhotoChimney(building) {
  if (building?.ref !== '8307606NH2580N' || building.main !== false
    || building.photoReconstruction !== BAROUTA_HOUSE_ANNEX_RECONSTRUCTION
    || building.base !== 50.1 || building.eave !== 53.72) return null;
  const expected = [-483.33, -803.66, 3.1, 1.5, 3.1055, 'h', 54.47];
  if (!Array.isArray(building.roofs) || building.roofs.length !== 1 || !Array.isArray(building.roofs[0])
    || building.roofs[0].length !== expected.length || !expected.every((value, index) => building.roofs[0][index] === value)) return null;

  const [rx, rz, a, bb, angle, , ridge] = building.roofs[0];
  const eave = Math.max(building.eave, building.base + 2.3), u = 2.0, v = 0;
  if (![rx, rz, a, bb, angle, ridge, eave, u, v].every(Number.isFinite)
    || eave >= ridge || a <= 0 || bb <= 0 || Math.abs(u) + 0.35 > a || Math.abs(v) + 0.35 > bb) return null;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const x = rx + u * cosine - v * sine, z = rz + u * sine + v * cosine;
  const roofHeight = eave + (ridge - eave) * Math.min((a - Math.abs(u)) / bb, (bb - Math.abs(v)) / bb, 1);
  const base = roofHeight - 0.35, height = 1.9;
  if (![x, z, roofHeight, base, height].every(Number.isFinite)) return null;
  if (building.chim != null && (!Array.isArray(building.chim) || building.chim.some(chimney =>
    !Array.isArray(chimney) || ![chimney[0], chimney[1], chimney[2]].every(Number.isFinite)))) return null;
  const overlaps = (building.chim || []).some(([otherX, otherZ]) => {
    const dx = otherX - x, dz = otherZ - z;
    const otherU = dx * cosine + dz * sine, otherV = -dx * sine + dz * cosine;
    return Math.abs(otherU) <= (0.7 + 0.85) / 2 && Math.abs(otherV) <= (0.7 + 0.95) / 2;
  });
  return overlaps ? null : { x, z, base, height, angle, roofHeight };
}
