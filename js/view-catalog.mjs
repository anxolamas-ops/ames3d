// Catálogo pechado de vistas nomeadas V2 (Ames 3D v2).
// Só identificadores exactos desta lista son válidos. As poses E0 resólvense desde
// e0/manifest.json (a través de perf.loadManifest) coa conversión world.toXZ.
// Este módulo é puro: sen DOM, sen fetch, sen reloxo. Verificable en Node.
import { hamletProvenance, viewProvenance } from './view-provenance.mjs';

const view = spec => {
  const provenance = viewProvenance(spec.id);
  return Object.freeze({ ...spec, provenance, notice: provenance?.limit || '' });
};

export const VIEW_CATALOG = Object.freeze([
  view({ id: 'start', label: 'Inicio', manifestId: 'start' }),
  view({ id: 'forest-ground', label: 'Bosque (chan)', manifestId: 'forest-ground' }),
  view({ id: 'forest-aerial', label: 'Bosque (aéreo)', manifestId: 'forest-aerial' }),
  view({ id: 'vilar-xeral', label: 'Vilar — vista xeral', pose: Object.freeze({ x: 22.9, z: -778.4, h: 1.1, dist: 130, elev: 0.78 }) }),
  view({ id: 'barouta-xeral', label: 'Barouta — vista xeral', pose: Object.freeze({ x: -484.3, z: -986.9, h: 1.1, dist: 130, elev: 0.78 }) }),
  view({ id: 'igrexa-san-tome', label: 'Igrexa de San Tomé', pose: Object.freeze({ x: -638.11, z: -465.43, h: 0.75, dist: 42, elev: 0.42 }) }),
  view({ id: 'ceip-barouta', label: 'CEIP de Barouta — vista aproximada', pose: Object.freeze({ x: -563.5175, z: -1149.22, h: 0.85, dist: 58, elev: 0.48 }) }),
  view({ id: 'cruceiro-cornido', label: 'Cruceiro de Cornido', pose: Object.freeze({ x: -146.19, z: -795.7, h: 0.8, dist: 20, elev: 0.3 }) }),
  view({ id: 'horreo-pedrouzos', label: 'Hórreo de Pedrouzos', pose: Object.freeze({ x: -33.59, z: -988.93, h: 0.7, dist: 24, elev: 0.36 }) }),
  view({ id: 'fonte-acheiro', label: 'Fonte do Acheiro', pose: Object.freeze({ x: -210.36, z: 1150.53, h: 0.8, dist: 18, elev: 0.34 }) }),
  view({ id: 'fonte-supedrouzo', label: 'Fonte de Supedrouzo', pose: Object.freeze({ x: -231.24, z: -886.4, h: 0.8, dist: 18, elev: 0.34 }) }),
  view({ id: 'fonte-rio', label: 'Fonte do Río', pose: Object.freeze({ x: -657.5, z: 479.81, h: 0.8, dist: 18, elev: 0.34 }) }),
  view({ id: 'home-access', label: 'Acceso principal', pose: Object.freeze({ x: -177, z: 1731, h: 0.65, dist: 28, elev: 0.55 }) }),
  view({ id: 'pedrouzos-xeral', label: 'Pedrouzos — vista xeral', pose: Object.freeze({ x: -52, z: -950, h: 0.7, dist: 210, elev: 0.95 }) }),
  view({ id: 'pedrouzos-parra', label: 'Pedrouzos — parra piloto', pose: Object.freeze({ x: -35.5, z: -974.0, h: Math.PI / 2, dist: 23, elev: 0.23 }) }),
  view({ id: 'pedrouzos-photo-pilot', label: 'Pedrouzos — fachada piloto', pose: Object.freeze({ x: -158.59, z: -1026.6, h: -1.9813, dist: 32, elev: 0.72 }) }),
  view({ id: 'pedrouzos-isolated-house', label: 'Pedrouzos — casa branca piloto', pose: Object.freeze({ x: -81, z: -1176, h: 0.25, dist: 32, elev: 0.4 }) }),
  view({ id: 'pedrouzos-red-house', label: 'Pedrouzos — casa vermella con galería', pose: Object.freeze({ x: -132.21, z: -1127.76, h: -1.28, dist: 34, elev: 0.35 }) }),
  view({ id: 'pedrouzos-panoramica', label: 'Panorámica leste', fixedView: Object.freeze({ lat: 42.909066, lon: -8.650094, eyeHeight: 5, yaw: Math.PI / 2, pitch: 0.19359531272084554 }) }),
  view({ id: 'panoramica-oeste', label: 'Panorámica oeste', fixedView: Object.freeze({ lat: 42.907535, lon: -8.637478, eyeHeight: 30, yaw: -Math.PI / 2, pitch: -0.18 }) }),
  view({ id: 'sigpac-crop', label: 'Cultivo SIGPAC', manifestId: 'sigpac-crop' }),
  view({ id: 'stream-rego-dos-pasos', label: 'Rego dos Pasos', manifestId: 'stream-rego-dos-pasos' }),
  view({ id: 'singular-pazo-quintans', label: 'Pazo de Quintáns', manifestId: 'singular-pazo-quintans' }),
]);

export const CATALOG_IDS = Object.freeze(VIEW_CATALOG.map(v => v.id));

// Xerado exclusivamente dos puntos etiquetados no mundo; non admite IDs libres.
export function buildHamletCatalog(places) {
  if (!Array.isArray(places)) throw new TypeError('places debe ser unha lista');
  const ids = new Set(CATALOG_IDS);
  const result = [];
  for (const place of places) {
    if (place?.sub !== 'hamlet') continue;
    if (typeof place.n !== 'string' || !place.n.trim()
      || !Array.isArray(place.xz) || place.xz.length !== 2 || !place.xz.every(Number.isFinite)) {
      throw new TypeError('Rexistro hamlet mal formado');
    }
    const slug = place.n.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!slug) throw new TypeError('Nome hamlet sen slug válido');
    const id = `hamlet-${slug}`;
    if (ids.has(id)) throw new Error(`ID hamlet duplicado: ${id}`);
    ids.add(id);
    const provenance = hamletProvenance(place.n);
    result.push(Object.freeze({
      id, label: place.n, pose: Object.freeze({ x: place.xz[0], z: place.xz[1], h: 1.1, dist: 130, elev: 0.78 }),
      provenance, notice: provenance.limit,
    }));
  }
  result.sort((a, b) => a.label.localeCompare(b.label, 'gl'));
  return Object.freeze(result);
}

export function isCatalogView(id) {
  return typeof id === 'string' && CATALOG_IDS.includes(id);
}

export function catalogEntry(id) {
  return isCatalogView(id) ? VIEW_CATALOG.find(v => v.id === id) : null;
}

// Unha pose do manifesto é válida se ten un destino [lat, lon] e números finitos.
export function isFinitePose(view) {
  return !!view
    && Array.isArray(view.target) && view.target.length === 2
    && Number.isFinite(view.target[0]) && Number.isFinite(view.target[1])
    && Number.isFinite(view.heading)
    && Number.isFinite(view.distance)
    && Number.isFinite(view.elevation);
}

// Busca unha vista por identificador exacto nun manifesto cargado. Nunca lanza.
export function findManifestView(manifest, id) {
  if (!manifest || !Array.isArray(manifest.views) || typeof id !== 'string') return null;
  return manifest.views.find(v => v && v.id === id) || null;
}

// Resolve unha pose local [x, z] a partir da vista do manifesto. Devolve null se a pose
// non é finita ou se toXZ non produce números finitos (manifesto mal formado).
export function resolveLocalPose(view, toXZ) {
  if (!isFinitePose(view) || typeof toXZ !== 'function') return null;
  const [x, z] = toXZ(view.target[0], view.target[1]);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return { x, z, h: view.heading, dist: view.distance, elev: view.elevation };
}
