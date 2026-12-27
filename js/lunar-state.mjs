const RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6378.14;
const MOON_RADIUS_KM = 1737.4;
const AU_KM = 149597870.7;
const MIN_UTC = Date.parse('2025-12-31T23:00:00.000Z');
const MAX_UTC = Date.parse('2030-12-31T23:59:59.999Z');
const sin = degrees => Math.sin(degrees * RAD);
const cos = degrees => Math.cos(degrees * RAD);

function eccentricAnomaly(meanAnomaly, eccentricity) {
  const m = ((meanAnomaly % 360) + 360) % 360 * RAD;
  let e = m;
  for (let i = 0; i < 8; i++) {
    e -= (e - eccentricity * Math.sin(e) - m) / (1 - eccentricity * Math.cos(e));
  }
  return e;
}

function unit(vector) {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

/**
 * Aproximación visual: elementos orbitais medios e perturbacións dominantes
 * segundo Paul Schlyter, "Computing planetary positions" (seccións Sun e Moon):
 * https://www.stjarnhimlen.se/comp/ppcomp.html . Fórmulas implementadas aquí,
 * non código copiado. UTC≈UT1, Terra esférica; sen refracción, eclipses,
 * nutación nin precisión de efemérides. Coordenadas ecuatoriais da data,
 * sen aplicar de novo a precesión J2000. lonxitude positiva cara ao leste.
 * A elevación debe situar o observador fóra do centro terrestre e da Lúa.
 */
export function lunarState(date, latitudeDeg, longitudeDeg, elevationMetres = 0) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new TypeError('date debe ser unha Date válida');
  }
  const timestamp = date.getTime();
  if (timestamp < MIN_UTC || timestamp > MAX_UTC) {
    throw new RangeError('date fóra do intervalo UTC soportado');
  }
  if (!Number.isFinite(latitudeDeg) || latitudeDeg < -90 || latitudeDeg > 90) {
    throw new RangeError('latitudeDeg debe estar en [-90, 90]');
  }
  if (!Number.isFinite(longitudeDeg) || longitudeDeg < -180 || longitudeDeg > 180) {
    throw new RangeError('longitudeDeg debe estar en [-180, 180]');
  }
  if (!Number.isFinite(elevationMetres) || elevationMetres <= -EARTH_RADIUS_KM * 1000) {
    throw new RangeError('elevationMetres debe ser finita e estar sobre o centro terrestre');
  }

  const jd = timestamp / 86400000 + 2440587.5;
  const d = jd - 2451543.5; // días desde 2000-01-00 00:00 UTC
  const sunMeanAnomaly = 356.0470 + 0.9856002585 * d;
  const sunPerihelion = 282.9404 + 0.0000470935 * d;
  const sunEccentricity = 0.016709 - 0.000000001151 * d;
  const sunE = eccentricAnomaly(sunMeanAnomaly, sunEccentricity);
  const sunX = Math.cos(sunE) - sunEccentricity;
  const sunY = Math.sqrt(1 - sunEccentricity ** 2) * Math.sin(sunE);
  const sunDistance = Math.hypot(sunX, sunY) * AU_KM;
  const sunLongitude = Math.atan2(sunY, sunX) / RAD + sunPerihelion;

  const node = 125.1228 - 0.0529538083 * d;
  const inclination = 5.1454;
  const perihelion = 318.0634 + 0.1643573223 * d;
  const meanAnomaly = 115.3654 + 13.0649929509 * d;
  const moonE = eccentricAnomaly(meanAnomaly, 0.0549);
  const orbitalX = 60.2666 * (Math.cos(moonE) - 0.0549);
  const orbitalY = 60.2666 * Math.sqrt(1 - 0.0549 ** 2) * Math.sin(moonE);
  const trueAnomaly = Math.atan2(orbitalY, orbitalX) / RAD;
  const argument = trueAnomaly + perihelion;
  const x = cos(node) * cos(argument) - sin(node) * sin(argument) * cos(inclination);
  const y = sin(node) * cos(argument) + cos(node) * sin(argument) * cos(inclination);
  const z = sin(argument) * sin(inclination);
  let longitude = Math.atan2(y, x) / RAD;
  let latitude = Math.atan2(z, Math.hypot(x, y)) / RAD;
  let radius = Math.hypot(orbitalX, orbitalY);
  const meanLongitude = node + perihelion + meanAnomaly;
  const elongation = meanLongitude - (sunPerihelion + sunMeanAnomaly);
  const argumentLatitude = meanLongitude - node;

  longitude += -1.274 * sin(meanAnomaly - 2 * elongation) + 0.658 * sin(2 * elongation)
    - 0.186 * sin(sunMeanAnomaly) - 0.059 * sin(2 * meanAnomaly - 2 * elongation)
    - 0.057 * sin(meanAnomaly - 2 * elongation + sunMeanAnomaly)
    + 0.053 * sin(meanAnomaly + 2 * elongation) + 0.046 * sin(2 * elongation - sunMeanAnomaly)
    + 0.041 * sin(meanAnomaly - sunMeanAnomaly) - 0.035 * sin(elongation)
    - 0.031 * sin(meanAnomaly + sunMeanAnomaly) - 0.015 * sin(2 * argumentLatitude - 2 * elongation)
    + 0.011 * sin(meanAnomaly - 4 * elongation);
  latitude += -0.173 * sin(argumentLatitude - 2 * elongation)
    - 0.055 * sin(meanAnomaly - argumentLatitude - 2 * elongation)
    - 0.046 * sin(meanAnomaly + argumentLatitude - 2 * elongation)
    + 0.033 * sin(argumentLatitude + 2 * elongation) + 0.017 * sin(2 * meanAnomaly + argumentLatitude);
  radius += -0.58 * cos(meanAnomaly - 2 * elongation) - 0.46 * cos(2 * elongation);

  const obliquity = 23.4393 - 0.0000003563 * d;
  function equatorial(lon, lat, distance) {
    const ex = distance * cos(lon) * cos(lat);
    const ey = distance * sin(lon) * cos(lat);
    const ez = distance * sin(lat);
    return { x: ex, y: ey * cos(obliquity) - ez * sin(obliquity),
      z: ey * sin(obliquity) + ez * cos(obliquity) };
  }
  const moon = equatorial(longitude, latitude, radius * EARTH_RADIUS_KM);
  const sun = equatorial(sunLongitude, 0, sunDistance);
  const moonUnit = unit(moon);
  const sunUnit = unit(sun);
  const phaseCosine = moonUnit.x * sunUnit.x + moonUnit.y * sunUnit.y + moonUnit.z * sunUnit.z;
  const illumination = Math.max(0, Math.min(1, (1 - phaseCosine) / 2));

  const daysJ2000 = jd - 2451545;
  const t = daysJ2000 / 36525;
  const sidereal = (280.46061837 + 360.98564736629 * daysJ2000
    + 0.000387933 * t * t - t * t * t / 38710000 + longitudeDeg) % 360;
  const observerRadius = EARTH_RADIUS_KM + elevationMetres / 1000;
  const observer = {
    x: observerRadius * cos(latitudeDeg) * cos(sidereal),
    y: observerRadius * cos(latitudeDeg) * sin(sidereal),
    z: observerRadius * sin(latitudeDeg),
  };
  const topocentricMoon = { x: moon.x - observer.x, y: moon.y - observer.y, z: moon.z - observer.z };
  const distanceKm = Math.hypot(topocentricMoon.x, topocentricMoon.y, topocentricMoon.z);
  if (distanceKm <= MOON_RADIUS_KM) {
    throw new RangeError('observador dentro da Lúa');
  }
  function local(vector) {
    const v = unit(vector);
    const meridian = v.x * cos(sidereal) + v.y * sin(sidereal);
    return unit({
      x: -v.x * sin(sidereal) + v.y * cos(sidereal),
      y: meridian * cos(latitudeDeg) + v.z * sin(latitudeDeg),
      z: meridian * sin(latitudeDeg) - v.z * cos(latitudeDeg),
    });
  }
  const direction = local(topocentricMoon);
  const sunDirection = local({ x: sun.x - observer.x, y: sun.y - observer.y, z: sun.z - observer.z });
  const altitudeRad = Math.asin(Math.max(-1, Math.min(1, direction.y)));
  // Smoothstep entre o horizonte xeométrico e 5 graos de altitude.
  const horizon = Math.max(0, Math.min(1, altitudeRad / (5 * RAD)));
  const lightFactor = illumination ** 2 * horizon * horizon * (3 - 2 * horizon);
  return { direction, sunDirection, illumination, distanceKm,
    angularRadiusRad: Math.asin(MOON_RADIUS_KM / distanceKm), altitudeRad, lightFactor };
}
