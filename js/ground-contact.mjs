// Ancoraxe visual barato de vivendas e props: AO de contacto, franxa de herba/terra no pé do muro,
// musgo extra no tellado e AO de vértice nas pezas do contorno. Cada técnica ten interruptor propio.
export const GROUND_CONTACT_OPTIONS = Object.freeze(['contactAo', 'wallWeeds', 'roofMoss', 'surroundingsAo']);

// Activas por defecto; ?<opción>=off desactívaas e ?groundContact=off apaga todas.
export function groundContactOptions(search) {
  const q = new URLSearchParams(search);
  const all = q.get('groundContact') !== 'off';
  return Object.fromEntries(GROUND_CONTACT_OPTIONS.map(k => [k, all && q.get(k) !== 'off']));
}

const clamp01 = x => Math.min(1, Math.max(0, x));
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// `a` é a máscara de pegada esvaecida (0.5 no muro, ~0 a 1.5 m). Devolve o multiplicador de cor do chan.
export function contactAoFactor(a, strength = 0.35) {
  return 1 - strength * smoothstep(0.03, 0.55, a);
}

// Peso da franxa de maleza no pé do muro: só no exterior da pegada e nunca sobre pavimento.
export function wallStripWeight(a, pavement = 0) {
  const ring = smoothstep(0.04, 0.3, a) * (1 - smoothstep(0.45, 0.6, a));
  return ring * (1 - clamp01(pavement));
}

// Musgo extra do tellado (0..1). `north` = max(-normal.z,0); os tellados fotográficos só reciben unha fracción.
export const PHOTO_ROOF_MOSS_SCALE = 0.3;
export function roofMossAmount({ age, north, patchy = 1, photo = false, strength = 1 }) {
  const base = smoothstep(0.1, 0.7, north) * smoothstep(0.4, 0.9, age) * clamp01(patchy);
  return clamp01(base * strength * (photo ? PHOTO_ROOF_MOSS_SCALE : 1));
}

// AO de vértice na base das pezas: h = altura sobre o chan da peza.
export function bottomAoFactor(h, strength = 0.35, height = 0.5) {
  return 1 - strength * (1 - smoothstep(0, height, h));
}

// Pegadas de hórreos (rectángulo a×b rotado) e muros (cinta de 0.5 m) en metros de mundo.
export function propFootprints(props, wallWidth = 0.5) {
  const out = [];
  for (const [x, z, a, b, ang] of props?.horreos || []) {
    const c = Math.cos(ang), s = Math.sin(ang);
    out.push([[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => [x + u * c - v * s, z + u * s + v * c]));
  }
  for (const [x0, z0, x1, z1] of props?.walls || []) {
    const l = Math.hypot(x1 - x0, z1 - z0);
    if (!l) continue;
    const nx = -(z1 - z0) / l * wallWidth / 2, nz = (x1 - x0) / l * wallWidth / 2;
    out.push([[x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]]);
  }
  return out;
}
