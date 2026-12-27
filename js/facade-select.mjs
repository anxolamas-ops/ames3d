import { FACADE_OVERRIDES } from './facade-overrides-data.mjs';

// Códigos MAT de buildings.js: G0 granito, P1 revoco, M2 mixto (cantarías+revoco), L3 ladrillo
export const FACADE_TYPES = ['granito', 'revoco_branco', 'revoco_cor', 'revoco_zocolo_pedra', 'ladrillo', 'bloque', 'mixto'];
const TYPE_MAT = { granito: 0, revoco_branco: 1, revoco_cor: 1, revoco_zocolo_pedra: 1, ladrillo: 3, bloque: 1, mixto: 2 };
const BASE_CODE = { G: 0, P: 1, M: 2, L: 3, N: 4, I: 5 };
const PLINTH = new Set(['revoco_zocolo_pedra', 'mixto']);

// Refs con módulos fotográficos propios: manteñen o seu aspecto
export const PHOTO_REFS = new Set(['8211901NH2581S', '8211903NH2581S', '8302501NH2580S', '8306906NH2580N', '8307606NH2580N', '8307619NH2580N', '8408103NH2580N', '8409109NH2581S', '8611710NH2581S', '8709110NH2580N', '8709111NH2580N', '8709112NH2580N', '8709113NH2580N', '8710101NH2581S', '8710104NH2580N', '8711810NH2581S', '8711812NH2581S', '8808620NH2580N', '8808621NH2580N', '8808622NH2580N', '8809404NH2580N', '8809405NH2580N']);

export function facadeOverrideFor(ref, table = FACADE_OVERRIDES) {
  const e = ref ? table[ref] : null;
  return e && TYPE_MAT[e[0]] !== undefined ? { type: e[0], color: e[1] || null } : null;
}

// Devolve { mat, type, plinth, color, photo }. `fixed` = material forzado por un módulo fotográfico.
export function selectFacade(b, { fixed = false, table = FACADE_OVERRIDES, reviewed } = {}) {
  const base = BASE_CODE[b?.st?.m] ?? 1;
  if (fixed || PHOTO_REFS.has(b?.ref) || base === 4 || base === 5)
    return { mat: base, type: null, plinth: false, color: null, photo: true };
  const o = facadeOverrideFor(b.ref, table);
  const type = reviewed?.facade ?? o?.type;
  const color = reviewed?.facadeColor ?? o?.color ?? null;
  if (type && TYPE_MAT[type] !== undefined) return { mat: TYPE_MAT[type], type, plinth: PLINTH.has(type), color, photo: false };
  // sen override: material do Catastro e ano
  const yr = b.y || 0;
  if (base === 0) return { mat: 0, type: 'granito', plinth: false, color, photo: false };
  if (base === 2) return { mat: 2, type: 'mixto', plinth: true, color, photo: false };
  if (base === 1 && yr > 0 && yr < 1955) return { mat: 1, type: 'revoco_zocolo_pedra', plinth: true, color, photo: false };
  return { mat: base, type: base === 3 ? 'ladrillo' : 'revoco_cor', plinth: false, color, photo: false };
}

const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);

// Mestura a cor de fachada da foto coa do Catastro sen saturar de máis (devolve hex)
export function blendFacadeColor(base, photo, w = 0.6, maxSat = 0.35) {
  if (!photo || !/^#?[0-9a-f]{6}$/i.test(photo)) return base;
  const norm = s => (s.startsWith('#') ? s : '#' + s);
  const a = hex(norm(base)), p = hex(norm(photo));
  let c = a.map((v, i) => v * (1 - w) + p[i] * w);
  const mx = Math.max(...c), mn = Math.min(...c);
  const sat = mx > 0 ? (mx - mn) / mx : 0;
  if (sat > maxSat) { const k = maxSat / sat; c = c.map(v => mx - (mx - v) * k); }
  return '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
}
