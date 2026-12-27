// Pátina procedural da fachada (sen texturas novas). `col` e `bn` son as variables do shader de buildings.js.
// Require: u, v, L, Hw, seed, N, m, granite, stoneB, dirt, vC, vS.w (sf) e h21/vnoise.
export const FACADE_WEATHER_GLSL = /* glsl */`
  bool wxOn = mod(floor(sf / 64.0), 2.0) < 0.5;
  if (wxOn && m != 6 && m != 8 && m != 5) {
    float edge = min(u, L - u);
    // variación macro por edificio (hash do seed) e en parches
    float macro = 0.93 + 0.14 * h21(vec2(seed * 91.0, 3.7)) + 0.06 * (vnoise(vec2(u * 0.25 + seed * 40.0, v * 0.25)) - 0.5);
    col *= macro;
    // humidade ascendente 0-0.5 m, bordo irregular
    float damp = 1.0 - smoothstep(0.1, 0.5 + 0.12 * vnoise(vec2(u * 3.1, seed * 5.0)), v);
    col *= 1.0 - 0.18 * damp * dirt;
    // chorreos baixo o beiril e nas esquinas
    float str = vnoise(vec2(u * 9.0 + seed * 23.0, v * 0.35));
    float eaveFall = smoothstep(0.0, 0.3, Hw - v) * (1.0 - smoothstep(0.1, 2.2, Hw - v));
    col *= 1.0 - 0.16 * dirt * eaveFall * smoothstep(0.45, 0.85, str);
    float corner = (1.0 - smoothstep(0.0, 0.45, edge)) * (0.6 + 0.4 * vnoise(vec2(v * 1.3, seed * 11.0 + u)));
    col *= 1.0 - 0.12 * dirt * corner;
    // liques/musgo en granito das paredes ao norte
    if (granite > 0.5 || stoneB) {
      float north = smoothstep(0.15, 0.75, -N.z);
      float patchy = smoothstep(0.5, 0.78, vnoise(vec2(u * 1.6 + seed * 17.0, v * 1.4)) * 0.7 + 0.5 * vnoise(vec2(u * 6.0, v * 5.0 + seed)));
      float lic = north * patchy * (0.35 + 0.65 * smoothstep(3.0, 0.3, v));
      col = mix(col, col * vec3(0.72, 0.86, 0.55) + vec3(0.0, 0.015, 0.0), 0.55 * lic * min(dirt, 1.2));
    }
  }`;
