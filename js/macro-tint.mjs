// Variación cromática de baixa frecuencia (~120 m) para romper a repetición de copas e herba.
// Devolve un multiplicador RGB arredor de 1 (ruído de valor determinista en x,z).
import { hash2 } from './edge-vegetation.mjs';

const vn = (x, z, salt) => {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const h = (a, b) => hash2(a * 4, b * 4, salt);
  return (h(i, j) * (1 - sx) + h(i + 1, j) * sx) * (1 - sz) + (h(i, j + 1) * (1 - sx) + h(i + 1, j + 1) * sx) * sz;
};

export function macroTint(x, z, amount = 0.14) {
  const n = vn(x / 120, z / 120, 31) - 0.5, m = vn(x / 55 + 7, z / 55 - 3, 47) - 0.5;
  const k = n * 2 * amount + m * amount * 0.6;
  return [1 + k * 0.9, 1 + k * 0.5 + m * 0.08, 1 - k * 0.7];
}
