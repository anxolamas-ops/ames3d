const DEG_TO_RAD = Math.PI / 180;
const ARCSEC_TO_RAD = DEG_TO_RAD / 3600;
const TWO_PI = 2 * Math.PI;
const MIN_SUPPORTED_UTC = Date.parse('2025-12-31T23:00:00.000Z');
const MAX_SUPPORTED_UTC = Date.parse('2030-12-31T23:59:59.999Z');

/**
 * Vector unitario local {x: leste, y: arriba, z: sur} para coordenadas J2000.
 * O bordo inicial coincide con 2026-01-01 00:00 Madrid (UTC+01:00), convertido
 * a 2025-12-31T23:00:00.000Z; isto documenta o bordo civil, non unha precisión xeral.
 * Aproximación visual NON contrastada: UTC ≈ UT1; sen refracción, nutación,
 * aberración nin movemento propio. Non se garante unha precisión concreta.
 */
export function starDirectionFromJ2000(utc, rightAscensionRad, declinationRad, latitudeDeg, longitudeDeg) {
  if (!(utc instanceof Date) || !Number.isFinite(utc.getTime())) {
    throw new TypeError('utc debe ser unha Date válida');
  }
  const timestamp = utc.getTime();
  if (timestamp < MIN_SUPPORTED_UTC || timestamp > MAX_SUPPORTED_UTC) {
    throw new RangeError('utc debe estar entre 2025-12-31T23:00:00.000Z e 2030-12-31T23:59:59.999Z inclusive');
  }
  if (!Number.isFinite(rightAscensionRad) || rightAscensionRad < 0 || rightAscensionRad >= TWO_PI) {
    throw new RangeError('rightAscensionRad debe ser finita e estar en [0, 2π)');
  }
  if (!Number.isFinite(declinationRad) || declinationRad < -Math.PI / 2 || declinationRad > Math.PI / 2) {
    throw new RangeError('declinationRad debe ser finita e estar en [-π/2, π/2]');
  }
  if (!Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90) {
    throw new RangeError('latitudeDeg debe ser finita e estar en [-90, 90]');
  }
  if (!Number.isFinite(longitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180) {
    throw new RangeError('longitudeDeg debe ser finita e estar en [-180, 180]');
  }

  const jd = utc.getTime() / 86400000 + 2440587.5;
  const daysSinceJ2000 = jd - 2451545;
  const t = daysSinceJ2000 / 36525;
  const t2 = t * t;
  const t3 = t2 * t;

  // Precesión media aproximada IAU 1976: J2000 → data.
  const zeta = (2306.2181 * t + 0.30188 * t2 + 0.017998 * t3) * ARCSEC_TO_RAD;
  const z = (2306.2181 * t + 1.09468 * t2 + 0.018203 * t3) * ARCSEC_TO_RAD;
  const theta = (2004.3109 * t - 0.42665 * t2 - 0.041833 * t3) * ARCSEC_TO_RAD;
  const cosDec = Math.cos(declinationRad);
  const sinDec = Math.sin(declinationRad);
  const cosRaZeta = Math.cos(rightAscensionRad + zeta);
  const a = cosDec * Math.sin(rightAscensionRad + zeta);
  const b = Math.cos(theta) * cosDec * cosRaZeta - Math.sin(theta) * sinDec;
  const c = Math.sin(theta) * cosDec * cosRaZeta + Math.cos(theta) * sinDec;
  const raOfDate = Math.atan2(a, b) + z;
  const decOfDate = Math.asin(Math.max(-1, Math.min(1, c)));

  const gmstDeg = 280.46061837 + 360.98564736629 * daysSinceJ2000 +
    0.000387933 * t2 - t3 / 38710000;
  const hourAngle = ((gmstDeg % 360) + longitudeDeg) * DEG_TO_RAD - raOfDate;
  const latitude = latitudeDeg * DEG_TO_RAD;
  const cosDecOfDate = Math.cos(decOfDate);
  const sinDecOfDate = Math.sin(decOfDate);
  const cosHourAngle = Math.cos(hourAngle);
  const east = -cosDecOfDate * Math.sin(hourAngle);
  const north = Math.cos(latitude) * sinDecOfDate -
    Math.sin(latitude) * cosDecOfDate * cosHourAngle;
  const up = Math.sin(latitude) * sinDecOfDate +
    Math.cos(latitude) * cosDecOfDate * cosHourAngle;
  const length = Math.hypot(east, up, north);

  return { x: east / length, y: up / length, z: -north / length };
}
