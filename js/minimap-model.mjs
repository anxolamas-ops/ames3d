// [A3D] V4 · Matemáticas puras do minimapa (sen DOM, sen three.js).
// Reutilizable polos tests e polo HUD. Convención do proxecto: X = leste, Z = sur.

// Lonxitude en píxeles internos do canvas para unha barra métrica de `meters` metros.
// O mapa é un disco de radio RANGE metros centrado no usuario, así que o radio en
// píxeles é SZ/2; a escala é (SZ/2)/RANGE px/m.
export function metricBarPx(meters, range, size) {
  const m = Number(meters), r = Number(range), s = Number(size);
  if (!Number.isFinite(m) || !Number.isFinite(r) || !Number.isFinite(s) || r <= 0) return 0;
  return m * (s / (2 * r));
}

// Proxección dun punto mundo (x leste, z sur) a coordenadas de pantalla do minimapa,
// rotado coa dirección `heading` do usuario (mesma transformación que os lugares).
// Devolve {px, py, dx, dy}: posición no canvas e desprazamento relativo en px
// (dx = leste, dy = sur) medido desde o centro.
export function projectXZ(x, z, cx, cz, heading, scale, size) {
  const dx = (x - cx) * scale, dy = (z - cz) * scale;
  const c = Math.cos(heading), s = Math.sin(heading);
  return {
    px: size / 2 + dx * c - dy * s,
    py: size / 2 + dx * s + dy * c,
    dx, dy,
  };
}

// Distancia (en píxeles internos) dun punto xa proxectado ao centro do minimapa.
export function pxDistanceToCenter(px, py, size) {
  return Math.hypot(px - size / 2, py - size / 2);
}

// Distancia en metros entre dous puntos XZ.
export function distanceMeters(x0, z0, x1, z1) {
  return Math.hypot(x1 - x0, z1 - z0);
}

// Indicador de bordo: se o obxectivo cae fóra do disco visible, devolve un punto
// limitado ao bordo interior, na mesma dirección desde o centro.
// `maxRadius` é o radio útil en píxeles (SZ/2 menos marxe). Se o obxectivo está
// no centro (distancia 0) devolve null para evitar división por cero e un indicador
// sen dirección.
export function edgeIndicator(px, py, size, maxRadius = size / 2) {
  if (![px, py, size, maxRadius].every(Number.isFinite) || size <= 0 || maxRadius < 0) return null;
  const dx = px - size / 2, dy = py - size / 2;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return null;
  const r = Math.min(d, maxRadius);
  return { px: size / 2 + (dx / d) * r, py: size / 2 + (dy / d) * r, inside: d <= maxRadius };
}
