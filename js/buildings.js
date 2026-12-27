import * as THREE from 'three';
import { patch, GLSL_HASH, srgb, meanColor, box, place, placeM, segment, quad } from './util.js';
import { earlierPhotoChimney, photoChimney, pedrouzosRoofChimney, pedrouzosHippedChimney, pedrouzosGableChimney, pedrouzosCanopyHouseChimney, baroutaGableChimney, baroutaHousePhotoChimney, baroutaAnnexPhotoChimney } from './photo-chimney.mjs';
import { roofMaterial, isPhotoSpecificRoof } from './roof-material.mjs';
import { photoRoofParameters } from './photo-roof.mjs';
import { groundContactOptions } from './ground-contact.mjs';
import { ceipPavilion, isCeipPavilionWindowEdge } from './ceip-pavilion.mjs';
import { vilarRoof } from './vilar-roof.mjs';
import { valleyPhotoRoof } from './valley-photo-roofs.mjs';
import { pedrouzosGableTurnRoof, pedrouzosHippedRoof, pedrouzosPhotoRoof } from './pedrouzos-roof.mjs';
import { pedrouzosAtticWindows } from './pedrouzos-attic.mjs';
import { pedrouzosCanopy } from './pedrouzos-canopy.mjs';
import { ceipPillars, isCeipGlassEdge } from './ceip-glass.mjs';
import { ceipRoundedRoof } from './ceip-rounded-roof.mjs';
import { isVilarStone } from './vilar-stone.mjs';
import { selectFacade, blendFacadeColor, PHOTO_REFS } from './facade-select.mjs';
import { FACADE_WEATHER_GLSL } from './facade-weathering.mjs';
import { baroutaFlatPhotoRoof, baroutaFlatRoofTriangles, baroutaGableRoof, baroutaHippedRoof, isBaroutaFlatPhotoRoof } from './barouta-roof.mjs';
import { isBaroutaGableFrontEdge, isBaroutaPlasterFacade } from './barouta-roof.mjs';
import { baroutaPorticoFloor, baroutaPorticoLevel, baroutaPorticoPillars, isBaroutaPortico } from './barouta-portico.mjs';
import { baroutaHouseRenderParts } from './barouta-house.mjs';
import { BAROUTA_HOUSE_PHOTO_RECONSTRUCTION } from './barouta-house.mjs';
import { baroutaHousePortico } from './barouta-house.mjs';
import { photoFacadeCells } from './photo-facade.mjs';

const MAT = { G: 0, P: 1, M: 2, L: 3, N: 4, I: 5 };
const CARP = { B: 'e9e7e0', W: '5a3a22', V: '1e4a2c', D: '2a2a2c' };
const PHOTO_CARP = { white: 'B', wood: 'W', dark: 'D' };

// Xeometría acumulada por atributos (sen índice)
class Acc {
  constructor(spec) { this.spec = spec; this.a = Object.fromEntries(Object.keys(spec).map(k => [k, []])); }
  push(v) { for (const k in this.spec) this.a[k].push(...v[k]); }
  geo() {
    const g = new THREE.BufferGeometry();
    for (const [k, n] of Object.entries(this.spec)) g.setAttribute(k, new THREE.Float32BufferAttribute(this.a[k], n));
    return g;
  }
  get empty() { return !this.a.position.length; }
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export function buildBuildings(world, T) {
  const photoFacadesOn = new URLSearchParams(globalThis.location?.search ?? '').get('photoFacades') !== 'off';
  const walls = new Map(), roofs = new Map(); // por anaco
  const stone = [], dark = [], wood = [], tiles = [], plaster = [], metal = [], rail = [], solar = [];
  const footprints = [];
  const fr = (s, k) => ((s * k) % 1 + 1) % 1; // aleatorio determinista por edificio
  // banda vertical (testeira/beiril) baixo o bordo T0-T1 dun tellado, mirando cara a fóra
  const band = (list, T0, T1, h, out) => {
    const B0 = [T0[0], T0[1] - h, T0[2]], B1 = [T1[0], T1[1] - h, T1[2]];
    list.push(dot(cross(sub(B0, T0), sub(B1, T0)), out) > 0 ? quad(T0, B0, B1, T1) : quad(T0, T1, B1, B0));
  };
  const CH = 256;
  const get = (m, k, spec) => { if (!m.has(k)) m.set(k, new Acc(spec)); return m.get(k); };
  const WSPEC = { position: 3, normal: 3, aF: 2, aE: 4, aS: 4, aK: 3, aC: 3, aT: 3, aO: 4, aOM: 1 };
  const RSPEC = { position: 3, normal: 3, aR: 3, aRC: 3, aT: 3, aB: 3, aH: 3 };
  const terracotta = new THREE.Color().setRGB(0.42, 0.16, 0.09);

  // área por referencia -> a igrexa é a parte "I" máis grande
  const areaOf = p => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2;
  const church = world.buildings.filter(b => b.st.m === 'I' && b.main).sort((a, b) => areaOf(b.p) - areaOf(a.p));

  const pavilion = ceipPavilion(world);
  const originals = pavilion ? [...world.buildings, pavilion] : world.buildings;
  for (const b of originals) {
    const p = b.p;
    if (p.length >= 3) footprints.push(p);
  }
  const renderParts = baroutaHouseRenderParts(originals);
  const housePortico = baroutaHousePortico(originals, world, renderParts !== originals);
  for (const b of renderParts) {
    const p = b.p, n = p.length;
    if (n < 3) continue;
    const cx = p.reduce((s, q) => s + q[0], 0) / n, cz = p.reduce((s, q) => s + q[1], 0) / n;
    const key = Math.floor(cx / CH) + ',' + Math.floor(cz / CH);
    const WA = get(walls, key, WSPEC), RA = get(roofs, key, RSPEC);
    const photoFixed = isVilarStone(b) || isBaroutaPlasterFacade(b);
    const reviewed = b.main === true && !photoFixed && !PHOTO_REFS.has(b.ref) && b.st.m !== 'N' && b.st.m !== 'I'
      ? world.photoParameters?.[b.ref] : undefined;
    const fsel = selectFacade(b, { fixed: photoFixed, reviewed });
    const m = fsel.mat;
    const buildingFacadeMaterial = isVilarStone(b) ? 7 : isBaroutaPlasterFacade(b) ? 9 : m;
    const facadeMaterial = buildingFacadeMaterial;
    const bot = b.base, top = Math.max(b.eave, bot + 2.3), g0 = bot + 0.3;
    const Hw = top - g0;
    let nf = Math.max(1, Math.min(reviewed?.floors ?? (b.f || 1), Math.round(Hw / 2.7)));
    if (m === 5) nf = 1;
    const fh = Hw / nf;
    const seed = ((cx * 12.9898 + cz * 78.233) % 1 + 1) % 1;
    const wc = m === 0 || m === 5 ? new THREE.Color(0.55, 0.52, 0.48) : srgb(blendFacadeColor('#' + (b.st.c || 'e8e2d4').replace('#', ''), fsel.color).slice(1));
    const kc = srgb(CARP[PHOTO_CARP[reviewed?.windowFrames] || b.st.k] || CARP.B);
    const sgn = p.reduce((s, q, i) => { const r = p[(i + 1) % n]; return s + q[0] * r[1] - r[0] * q[1]; }, 0) > 0 ? 1 : -1;
    // Atributos do Catastro: ano (1900 = antigo sen data), uso, estado (f funcional, d deteriorado, r ruína)
    const yr = b.y || 0;
    const oldB = (yr > 0 && yr < 1955) || b.st.m === 'G' || b.st.m === 'M' || fsel.type === 'granito' || fsel.type === 'mixto';
    const modern = !oldB && yr >= 1960 && (m === 1 || m === 3);
    const ruin = b.cond === 'r', decl = b.cond === 'd';
    const balc = modern && b.main && nf >= 2 && !b.st.gal && b.door >= 0 && !(b.ref === '8211901NH2581S' && b.main === true) && fr(seed, 7.31) < 0.6;
    const sflag = (modern ? 1 : 0) + (oldB ? 2 : 0) + (ruin ? 4 : 0) + (decl ? 8 : 0) + (balc ? 16 : 0) + (fsel.plinth ? 32 : 0) + (fsel.photo ? 64 : 0);
    const fib = m === 4 || b.u === '2' || b.u === '3' || (!b.main && fr(seed, 3.77) < (m === 0 ? 0.3 : 0.6));

    const wall = (A, C, yA0, yA1, yC0, yC1, L, flags, uA = 0, wallMaterial = facadeMaterial, cell = null) => {
      // cuadrilátero vertical A->C (base yA0/yC0, cima yA1/yC1)
      const ex = C[0] - A[0], ez = C[1] - A[1], l = Math.hypot(ex, ez) || 1;
      const nn = [ez / l * sgn, 0, -ex / l * sgn], tt = [ex / l, 0, ez / l];
      const P = [[A[0], yA0, A[1], uA], [C[0], yC0, C[1], uA + l], [C[0], yC1, C[1], uA + l], [A[0], yA1, A[1], uA]];
      let tris = [[0, 1, 2], [0, 2, 3]];
      const cr = cross(sub(P[1], P[0]), sub(P[2], P[0]));
      if (dot(cr, nn) < 0) tris = [[0, 2, 1], [0, 3, 2]];
      for (const tri of tris) for (const i of tri) {
        if (P[i][1] === undefined) continue;
        WA.push({
          position: [P[i][0], P[i][1], P[i][2]], normal: nn, aF: [P[i][3], P[i][1] - g0], aE: [L, nf, flags, seed],
          aS: [wallMaterial, Hw, fh, sflag], aK: [kc.r, kc.g, kc.b], aC: [wc.r, wc.g, wc.b], aT: tt,
          aO: cell?.opening ? [cell.opening.center, cell.opening.bottom - g0, cell.opening.width, cell.opening.height] : [0, 0, 0, 0],
          aOM: [{ legacy: -1, blank: 0, window: 1, door: 2 }[cell?.mode] ?? -1],
        });
      }
    };
    const tri3 = (A, B, C, nn, tt, us, L) => {
      let P = [A, B, C];
      if (dot(cross(sub(B, A), sub(C, A)), nn) < 0) { P = [A, C, B]; us = [us[0], us[2], us[1]]; }
      P.forEach((q, i) => WA.push({
        position: q, normal: nn, aF: [us[i], q[1] - g0], aE: [L, nf, 4, seed], aS: [facadeMaterial, Hw, fh, sflag],
          aK: [kc.r, kc.g, kc.b], aC: [wc.r, wc.g, wc.b], aT: tt, aO: [0, 0, 0, 0], aOM: [-1],
      }));
    };

    // Paredes da planta do Catastro
    for (let i = 0; i < n; i++) {
      if (b.photoReplacedEdges?.includes(i)) continue;
      if (isBaroutaPortico(b) || housePortico?.building === b) continue;
      const A = p[i], C = p[(i + 1) % n], L = Math.hypot(C[0] - A[0], C[1] - A[1]);
      if (L < 0.05) continue;
      const flags = (i === b.door ? 1 : 0) + (b.st.gal ? 2 : 0) + (b.main ? 4 : 0);
      const facadeMaterial = isCeipPavilionWindowEdge(b, i) ? 8 : isBaroutaGableFrontEdge(b, i) ? 10 : buildingFacadeMaterial;
      const wallMaterial = isCeipGlassEdge(b, i) ? 6 : facadeMaterial;
      const cells = photoFacadeCells(b, i, photoFacadesOn);
      if (!cells) {
        wall(A, C, bot, top, bot, top, L, flags, 0, isCeipGlassEdge(b, i) ? 6 : facadeMaterial);
      } else for (const cell of cells) {
        const point = u => [A[0] + (C[0] - A[0]) * u / L, A[1] + (C[1] - A[1]) * u / L];
        wall(point(cell.u0), point(cell.u1), cell.y0, cell.y1, cell.y0, cell.y1, L, flags, cell.u0, wallMaterial, cell);
      }
    }

    // Balcón na planta 1 da fachada principal (a fiestra central pasa a porta-balcón no shader)
    if (balc && !b.photoReplacedEdges?.includes(b.door)) {
      const A = p[b.door], C = p[(b.door + 1) % n], ex = C[0] - A[0], ez = C[1] - A[1], L = Math.hypot(ex, ez);
      if (L >= 5) {
        const nW = Math.max(1, Math.floor((L - 0.6) / 3.1)), sp = L / nW, uc = (Math.floor(L * 0.5 / sp + 0.25) + 0.5) * sp;
        const tx = ex / L, tz = ez / L, nx = tz * sgn, nz = -tx * sgn, rot = -Math.atan2(ez, ex), yb = g0 + fh;
        const at = (du, dn) => [A[0] + tx * (uc + du) + nx * dn, A[1] + tz * (uc + du) + nz * dn];
        const W = 2.5, D = 0.95;
        let [x, z] = at(0, D / 2);
        plaster.push(place(box(W, 0.14, D), x, yb - 0.14, z, rot));
        [x, z] = at(0, D - 0.03);
        rail.push(place(new THREE.PlaneGeometry(W - 0.06, 0.92).translate(0, 0.46, 0), x, yb, z, rot, 0.5));
        metal.push(place(box(W, 0.05, 0.06), x, yb + 0.92, z, rot));
        for (const sd of [-1, 1]) {
          [x, z] = at(sd * (W / 2 - 0.03), D / 2);
          rail.push(place(new THREE.PlaneGeometry(D - 0.06, 0.92).translate(0, 0.46, 0), x, yb, z, rot + Math.PI / 2, 0.5));
          metal.push(place(box(0.06, 0.05, D), x, yb + 0.92, z, rot));
        }
      }
    }

    if (b.photoWallsOnly) continue;
    for (const { x, z, y0, y1, radius } of ceipPillars(b)) {
      plaster.push(segment([x, y0, z], [x, y1, z], radius, 8));
    }

    const porticoLevel = baroutaPorticoLevel(b, world);
    for (const { x, z, base, height, width } of baroutaPorticoPillars(b, porticoLevel)) {
      plaster.push(place(box(width, height, width), x, base, z));
    }

    if (housePortico?.building === b) {
      for (const { x, z, base, height, width } of housePortico.pillars) {
        plaster.push(place(box(width, height, width), x, base, z));
      }
    }

    const porticoFloor = baroutaPorticoFloor(b, porticoLevel);
    if (porticoFloor) plaster.push(quad(...porticoFloor));

    const canopy = pedrouzosCanopy(b);
    if (canopy) {
      for (const face of canopy.faces) tiles.push(quad(...face));
      for (const [a, b] of canopy.supports) wood.push(segment(a, b, 0.06));
    }

    // Tellados (rectángulos axustados ao LiDAR) e pinches
    const OV = b.main ? 0.4 : 0.25;
    let pv = false;
    const rc = b.col ? new THREE.Color().setRGB(...b.col.map(v => v / 255), THREE.SRGBColorSpace).lerp(terracotta, 0.35) : terracotta.clone();
    // idade do tellado (0 tella nova laranxa, 1 vella escura con musgo) segundo ano/estado do Catastro
    const rAge = ruin || decl ? 1 : oldB ? 0.65 + 0.35 * fr(seed, 5.3) : modern ? 0.35 * fr(seed, 5.3) : 0.3 + 0.4 * fr(seed, 5.3);
    const baroutaTriangles = baroutaFlatRoofTriangles(b, THREE);
    let baroutaRendered = false;
    for (const sourceRoof of b.roofs || []) {
      const r = valleyPhotoRoof(b, baroutaGableRoof(b, baroutaHippedRoof(b, baroutaFlatPhotoRoof(b, pedrouzosGableTurnRoof(b, pedrouzosHippedRoof(b, pedrouzosPhotoRoof(b, vilarRoof(b, sourceRoof))))))));
      const roofReview = photoRoofParameters(b, sourceRoof, reviewed);
      const effectiveRoof = roofReview?.roof ?? r;
      const [rx, rz, a, bb, ang, t, ridge] = effectiveRoof;
      const roofType = housePortico?.building === b && sourceRoof === b.roofs[0] ? 0 : (roofReview?.material ?? roofMaterial(b, sourceRoof, fib));
      // +2 na idade (aH.y) marca tellados fotográficos: o musgo extra só lles chega atenuado
      const photoRoofFlag = isPhotoSpecificRoof(b, sourceRoof) || roofReview ? 2 : 0;
      const c = Math.cos(ang), s = Math.sin(ang);
      const W3 = (u, v, y) => [rx + u * c - v * s, y, rz + u * s + v * c];
      const e = top, dh = Math.max(0, ridge - e);
      const hf = {
        g: (u, v) => e + dh * (1 - Math.abs(v) / bb),
        h: (u, v) => e + dh * Math.min((a - Math.abs(u)) / bb, (bb - Math.abs(v)) / bb, 1),
        s: (u, v) => e + dh * (v + bb) / (2 * bb),
        f: () => e + 0.05,
      }[t] || (() => e + 0.05);
      const A = a + (t === 'f' ? 0.1 : OV * 0.8), B = bb + (t === 'f' ? 0.1 : OV);
      const P = (u, v) => W3(u, v, hf(u, v));
      const face = pts => {
        const nn0 = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
        let q = pts, nn = nn0;
        if (nn0[1] < 0) { q = [...pts].reverse(); nn = nn0.map(x => -x); }
        const tt = [c, 0, s];
        let bt = norm(cross(nn, tt)); if (bt[1] < 0) bt = bt.map(x => -x);
        if (Math.abs(nn[1]) > 0.999) bt = [-s, 0, c];
        const tv = [];
        for (let k = 1; k < q.length - 1; k++) tv.push(q[0], q[k], q[k + 1]);
        for (const v of tv) RA.push({ position: v, normal: nn, aR: [dot(v, tt), dot(v, bt), roofType], aRC: [rc.r, rc.g, rc.b], aT: tt, aB: bt,
          aH: [t === 'f' || dh < 0.01 ? 0.5 : (v[1] - e) / dh, rAge + photoRoofFlag, seed] });
      };
      if (baroutaTriangles && isBaroutaFlatPhotoRoof(b, sourceRoof)) {
        if (!baroutaRendered) {
          for (const triangle of baroutaTriangles) face(triangle);
          baroutaRendered = true;
        }
        continue;
      }
      const roundedRoof = ceipRoundedRoof(b, sourceRoof);
      if (roundedRoof) {
        for (const triangle of roundedRoof) face(triangle);
        continue;
      }
      if (t === 'g') {
        face([P(-A, -B), P(A, -B), P(A, 0), P(-A, 0)]);
        face([P(-A, 0), P(A, 0), P(A, B), P(-A, B)]);
        for (const u of [-a, a]) {
          const nn = [Math.sign(u) * c, 0, Math.sign(u) * s], tt = [-s, 0, c];
          tri3(W3(u, -bb, e), W3(u, bb, e), W3(u, 0, e + dh), nn, tt, [0, 2 * bb, bb], 2 * bb);
        }
      } else if (t === 'h') {
        const k = Math.max(0, a - bb), R1 = W3(-k, 0, e + dh), R2 = W3(k, 0, e + dh);
        face([P(-A, -B), P(A, -B), R2, R1]); face([P(A, B), P(-A, B), R1, R2]);
        face([P(-A, B), P(-A, -B), R1]); face([P(A, -B), P(A, B), R2]);
      } else if (t === 's') {
        face([P(-A, -B), P(A, -B), P(A, B), P(-A, B)]);
        if (effectiveRoof === sourceRoof || roofReview) {
          for (const u of [-a, a]) {
            const nn = [Math.sign(u) * c, 0, Math.sign(u) * s], tt = [-s, 0, c];
            tri3(W3(u, -bb, e), W3(u, bb, e), W3(u, bb, e + dh), nn, tt, [0, 2 * bb, 2 * bb], 2 * bb);
          }
          // parede alta
          const A0 = [rx - a * c - bb * s, rz - a * s + bb * c], C0 = [rx + a * c - bb * s, rz + a * s + bb * c];
          if (sgn === 1) wall(C0, A0, e - 0.05, e + dh, e - 0.05, e + dh, 2 * a, 4);
          else wall(A0, C0, e - 0.05, e + dh, e - 0.05, e + dh, 2 * a, 4);
        }
      } else {
        face([P(-A, -B), P(A, -B), P(A, B), P(-A, B)]);
      }
      if (t === 'f' || !b.main || ruin) continue;

      // Testeiras (beiril de pedra nas antigas), canalóns e baixantes, cumios, placas solares e antenas
      const E = t === 'g' ? [[-A, -B, A, -B, 1], [A, B, -A, B, 1], [A, -B, A, 0, 0], [A, 0, A, B, 0], [-A, B, -A, 0, 0], [-A, 0, -A, -B, 0]]
        : t === 'h' ? [[-A, -B, A, -B, 1], [A, B, -A, B, 1], [A, -B, A, B, 2], [-A, B, -A, -B, 2]]
          : [[-A, -B, A, -B, 1], [A, -B, A, B, 0], [-A, B, -A, -B, 0]];
      for (const [u0, v0, u1, v1, eave] of E) {
        const T0 = P(u0, v0), T1 = P(u1, v1);
        const out = [(T0[0] + T1[0]) / 2 - rx, 0, (T0[2] + T1[2]) / 2 - rz];
        band(oldB ? stone : plaster, T0, T1, oldB ? 0.24 : 0.2, out);
        if (!eave || oldB || fib) continue;
        // canalón e unha baixante (dúas se é longo) ata o chan, pegada á parede
        const L = Math.hypot(T1[0] - T0[0], T1[2] - T0[2]), ol = Math.hypot(out[0], out[2]) || 1, ox = out[0] / ol, oz = out[2] / ol;
        const yg = Math.min(T0[1], T1[1]) - 0.3, rot = -Math.atan2(T1[2] - T0[2], T1[0] - T0[0]);
        metal.push(place(box(L, 0.12, 0.13), (T0[0] + T1[0]) / 2 + ox * 0.08, yg, (T0[2] + T1[2]) / 2 + oz * 0.08, rot));
        const inset = (eave === 2 ? OV * 0.8 : OV) - 0.07, f0 = Math.min(0.3, (OV + 0.25) / L);
        for (const f of L > 9 ? [f0, 1 - f0] : [fr(seed, 5.3) < 0.5 ? f0 : 1 - f0]) {
          const x = T0[0] + (T1[0] - T0[0]) * f, z = T0[2] + (T1[2] - T0[2]) * f;
          const px = x - ox * inset, pz = z - oz * inset;
          metal.push(segment([px, bot, pz], [px, yg - 0.25, pz], 0.045, 6));
          metal.push(segment([px, yg - 0.25, pz], [x + ox * 0.08, yg + 0.02, z + oz * 0.08], 0.045, 6));
        }
      }
      if (fib || roofType === 3 || dh < 0.4) continue;
      if (t === 'g') tiles.push(segment(W3(-A, 0, e + dh + 0.04), W3(A, 0, e + dh + 0.04), 0.13, 5));
      else if (t === 'h') {
        const k = Math.max(0, a - bb), R1 = W3(-k, 0, e + dh + 0.04), R2 = W3(k, 0, e + dh + 0.04);
        if (k > 0.1) tiles.push(segment(R1, R2, 0.13, 5));
        for (const sv of [-1, 1]) {
          tiles.push(segment(R1, W3(-A, sv * B, hf(-A, sv * B) + 0.04), 0.12, 5));
          tiles.push(segment(R2, W3(A, sv * B, hf(A, sv * B) + 0.04), 0.12, 5));
        }
      }
      // placas solares na auga que mira ao sur (z cara ao sur), en parte das casas modernas
      const side = t === 's' ? (c < -0.35 ? -1 : 0) : (c > 0.35 ? 1 : (c < -0.35 ? -1 : 0));
      if (b.photoReconstruction !== BAROUTA_HOUSE_PHOTO_RECONSTRUCTION && roofType !== 3 && modern && side && !pv && yr >= 1980 && fr(seed, 11.9) < 0.45) {
        pv = true;
        const run = t === 's' ? 2 * bb : bb, th = Math.atan2(dh, run), slope = Math.hypot(run, dh);
        const span = t === 'h' ? 2 * a - bb - 0.6 : 2 * a - 1.4, nm = Math.min(8, Math.floor(span / 1.05));
        const rows = slope > 4.2 ? 2 : 1, vc = t === 's' ? 0 : side * bb * 0.5;
        for (let rI = 0; rI < rows && nm >= 2; rI++) for (let i = 0; i < nm; i++) {
          const u = (i - (nm - 1) / 2) * 1.05, v = vc + side * (rI - (rows - 1) / 2) * 1.78 * Math.cos(th);
          const M = new THREE.Matrix4().makeTranslation(...W3(u, v, hf(u, v) + 0.1))
            .multiply(new THREE.Matrix4().makeRotationY(-ang)).multiply(new THREE.Matrix4().makeRotationX(side * th));
          solar.push(placeM(new THREE.BoxGeometry(1.0, 0.04, 1.72), M, 1, true));
        }
      }
      // antena de TV no cumio
      if (t === 'g' && fr(seed, 17.3) < 0.4) {
        const u = (fr(seed, 23.1) < 0.5 ? -1 : 1) * a * 0.55, y0 = e + dh, [ax, , az] = W3(u, 0, y0);
        metal.push(segment([ax, y0 - 0.2, az], [ax, y0 + 2.1, az], 0.025, 4));
        const d = fr(seed, 29.7) * Math.PI * 2, bx = Math.cos(d), bz = Math.sin(d);
        metal.push(segment([ax - bx * 0.3, y0 + 1.95, az - bz * 0.3], [ax + bx * 1.1, y0 + 1.95, az + bz * 1.1], 0.015, 4));
        for (let k = 0; k < 5; k++) {
          const px = ax + bx * (k * 0.26 - 0.2), pz = az + bz * (k * 0.26 - 0.2), hl = 0.28 - k * 0.03;
          metal.push(segment([px + bz * hl, y0 + 1.95, pz - bx * hl], [px - bz * hl, y0 + 1.95, pz + bx * hl], 0.008, 3));
        }
      }
    }

    for (const window of pedrouzosAtticWindows(b)) {
      plaster.push(place(box(window.width, window.height, 0.06), window.x, window.y, window.z, window.rotation));
      dark.push(place(box(window.width - 0.12, window.height - 0.12, 0.07), window.x + window.normalX * 0.006, window.y + 0.06, window.z + window.normalZ * 0.006, window.rotation));
      if (window.width === 1.0) {
        plaster.push(place(box(window.width - 0.12, 0.35, 0.08), window.x + window.normalX * 0.016, window.y + 0.29, window.z + window.normalZ * 0.016, window.rotation));
      }
    }

    // Chemineas de granito
    const ang0 = b.roofs && b.roofs[0] ? b.roofs[0][4] : 0;
    for (const [x, z, h] of b.chim || []) {
      const hh = Math.max(1.2, h + 0.35 - (top - 0.3));
      stone.push(place(box(0.6, hh, 0.72), x, top - 0.3, z, -ang0));
      stone.push(place(box(0.85, 0.09, 0.95), x, top - 0.3 + hh, z, -ang0));
      dark.push(place(box(0.35, 0.02, 0.45), x, top - 0.3 + hh + 0.09, z, -ang0));
    }
    const earlierPhoto = earlierPhotoChimney(b);
    if (earlierPhoto) {
      plaster.push(place(box(0.9, earlierPhoto.height, 1.2), earlierPhoto.x, earlierPhoto.base, earlierPhoto.z, -earlierPhoto.angle));
      dark.push(place(box(0.98, 0.09, 1.28), earlierPhoto.x, earlierPhoto.base + earlierPhoto.height, earlierPhoto.z, -earlierPhoto.angle));
    }
    const photo = photoChimney(b);
    if (photo) {
      plaster.push(place(box(0.6, photo.height, 0.6), photo.x, photo.base, photo.z, -photo.angle));
      dark.push(place(box(0.66, 0.09, 0.66), photo.x, photo.base + photo.height, photo.z, -photo.angle));
    }
    const pedrouzosPhoto = pedrouzosRoofChimney(b);
    if (pedrouzosPhoto) {
      plaster.push(place(box(0.9, pedrouzosPhoto.height, 0.9), pedrouzosPhoto.x, pedrouzosPhoto.base, pedrouzosPhoto.z, -pedrouzosPhoto.angle));
      dark.push(place(box(1.0, 0.1, 1.0), pedrouzosPhoto.x, pedrouzosPhoto.base + pedrouzosPhoto.height, pedrouzosPhoto.z, -pedrouzosPhoto.angle));
    }
    const pedrouzosHipped = pedrouzosHippedChimney(b);
    if (pedrouzosHipped) {
      plaster.push(place(box(0.65, pedrouzosHipped.height, 0.65), pedrouzosHipped.x, pedrouzosHipped.base, pedrouzosHipped.z, -pedrouzosHipped.angle));
      dark.push(place(box(0.75, 0.1, 0.75), pedrouzosHipped.x, pedrouzosHipped.base + pedrouzosHipped.height, pedrouzosHipped.z, -pedrouzosHipped.angle));
    }
    const pedrouzosGable = pedrouzosGableChimney(b);
    if (pedrouzosGable) {
      dark.push(place(box(0.45, pedrouzosGable.height, 0.45), pedrouzosGable.x, pedrouzosGable.base, pedrouzosGable.z, -pedrouzosGable.angle));
      dark.push(place(box(0.55, 0.09, 0.55), pedrouzosGable.x, pedrouzosGable.base + pedrouzosGable.height, pedrouzosGable.z, -pedrouzosGable.angle));
    }
    const pedrouzosCanopyHouse = pedrouzosCanopyHouseChimney(b);
    if (pedrouzosCanopyHouse) {
      plaster.push(place(box(0.6, pedrouzosCanopyHouse.height, 0.6), pedrouzosCanopyHouse.x, pedrouzosCanopyHouse.base, pedrouzosCanopyHouse.z, -pedrouzosCanopyHouse.angle));
      dark.push(place(box(0.7, 0.1, 0.7), pedrouzosCanopyHouse.x, pedrouzosCanopyHouse.base + pedrouzosCanopyHouse.height, pedrouzosCanopyHouse.z, -pedrouzosCanopyHouse.angle));
    }
    const baroutaGable = baroutaGableChimney(b);
    if (baroutaGable) {
      plaster.push(place(box(0.6, baroutaGable.height, 0.6), baroutaGable.x, baroutaGable.base, baroutaGable.z, -baroutaGable.angle));
      dark.push(place(box(0.68, 0.1, 0.68), baroutaGable.x, baroutaGable.base + baroutaGable.height, baroutaGable.z, -baroutaGable.angle));
    }
    const baroutaHousePhoto = baroutaHousePhotoChimney(b);
    if (baroutaHousePhoto) {
      plaster.push(place(box(0.68, baroutaHousePhoto.height, 0.68), baroutaHousePhoto.x, baroutaHousePhoto.base, baroutaHousePhoto.z, -baroutaHousePhoto.angle));
      dark.push(place(box(0.78, 0.1, 0.78), baroutaHousePhoto.x, baroutaHousePhoto.base + baroutaHousePhoto.height, baroutaHousePhoto.z, -baroutaHousePhoto.angle));
    }
    const baroutaAnnexPhoto = baroutaAnnexPhotoChimney(b);
    if (baroutaAnnexPhoto) {
      plaster.push(place(box(0.6, baroutaAnnexPhoto.height, 0.6), baroutaAnnexPhoto.x, baroutaAnnexPhoto.base, baroutaAnnexPhoto.z, -baroutaAnnexPhoto.angle));
      dark.push(place(box(0.7, 0.1, 0.7), baroutaAnnexPhoto.x, baroutaAnnexPhoto.base + baroutaAnnexPhoto.height, baroutaAnnexPhoto.z, -baroutaAnnexPhoto.angle));
    }
  }

  // Igrexas (estilo "I"): torre-campanario na fachada con cúpula; capelas: espadana
  const byRef = new Map();
  for (const b of church) if (!byRef.has(b.ref)) byRef.set(b.ref, b);
  for (const b of byRef.values()) {
    const p = b.p, i = b.door >= 0 ? b.door : 0, A = p[i], C = p[(i + 1) % p.length];
    const ex = C[0] - A[0], ez = C[1] - A[1], L = Math.hypot(ex, ez);
    const sgn = p.reduce((s, q, k) => { const r = p[(k + 1) % p.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0) > 0 ? 1 : -1;
    const nx = ez / L * sgn, nz = -ex / L * sgn;
    const mx = (A[0] + C[0]) / 2, mz = (A[1] + C[1]) / 2;
    const rot = Math.atan2(nx, nz); // eixo local z = normal exterior da fachada
    const ridge = Math.max(b.eave, ...(b.roofs || []).map(r => r[6]));
    const big = areaOf(p) > 150;
    const at = (lx, lz) => [mx + nx * lz + (ex / L) * lx, mz + nz * lz + (ez / L) * lx];
    const put = (list, g, lx, y, lz) => { const [x, z] = at(lx, lz); list.push(place(g, x, y, z, rot)); };
    if (big) {
      const w = 3.6, cz = 0.35 - w / 2, hS = ridge + 2.2;
      put(stone, box(w, hS - b.base, w), 0, b.base, cz);
      put(stone, box(w + 0.3, 0.3, w + 0.3), 0, hS - 0.3, cz);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        put(stone, box(0.7, 3.0, 0.7), sx * (w / 2 - 0.35), hS, cz + sz * (w / 2 - 0.35));
        put(stone, new THREE.ConeGeometry(0.22, 1.1, 8).translate(0, 0.55, 0), sx * (w / 2 + 0.05), hS + 3.35, cz + sz * (w / 2 + 0.05));
      }
      put(stone, box(w + 0.4, 0.35, w + 0.4), 0, hS + 3.0, cz);
      const photoChurch = b.ref === '8104602NH2580S';
      if (photoChurch) {
        put(dark, new THREE.CylinderGeometry(0.23, 0.5, 0.8, 12), 0, hS + 1.6, cz);
        put(dark, new THREE.CylinderGeometry(0.06, 0.06, 0.28, 8), 0, hS + 2.14, cz);
      } else {
        put(dark, new THREE.SphereGeometry(0.55, 12, 8).scale(1, 1.1, 1), 0, hS + 1.6, cz);
      }
      const upperHeight = photoChurch ? 1.8 : 0;
      if (photoChurch) {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          put(stone, box(0.4, 1.6, 0.4), sx * 1.05, hS + 3.35, cz + sz * 1.05);
        }
        put(stone, box(2.7, 0.2, 2.7), 0, hS + 4.95, cz);
      }
      const dome = new THREE.SphereGeometry(photoChurch ? 1.2 : 1.75, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
      if (photoChurch) dome.scale(1, 1.45, 1);
      put(stone, dome, 0, hS + 3.35 + upperHeight, cz);
      put(stone, new THREE.CylinderGeometry(0.35, 0.4, 0.9, 10).translate(0, 0.45, 0), 0, hS + 5.05 + upperHeight, cz);
      put(stone, new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, hS + 5.95 + upperHeight, cz);
      put(dark, box(0.08, 1.3, 0.08), 0, hS + 6.3 + upperHeight, cz);
      put(dark, box(0.7, 0.08, 0.08), 0, hS + 7.15 + upperHeight, cz);
      // porta de entrada na base da torre
      put(wood, box(1.7, 3.2, 0.12), 0, b.base + 0.3, 0.35 + 0.02);
      put(stone, box(2.3, 0.4, 0.3), 0, b.base + 3.5, 0.4);
    } else {
      const hB = ridge - 0.6;
      for (const sx of [-1, 1]) put(stone, box(0.55, 2.2, 0.5), sx * 0.85, hB, 0);
      put(stone, box(2.3, 0.7, 0.5), 0, hB + 2.2, 0);
      put(stone, new THREE.ConeGeometry(0.9, 0.9, 4).rotateY(Math.PI / 4).scale(1.3, 1, 0.4).translate(0, 0.45, 0), 0, hB + 2.9, 0);
      put(dark, new THREE.SphereGeometry(0.35, 10, 8), 0, hB + 1.3, 0);
      put(dark, box(0.07, 0.9, 0.07), 0, hB + 3.7, 0);
      put(dark, box(0.5, 0.07, 0.07), 0, hB + 4.3, 0);
    }
  }

  // Materiais
  const facade = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  patch(facade, {
    uniforms: {
      tPlC: { value: T.Plaster001.c }, tPlN: { value: T.Plaster001.n }, tRuC: { value: T.Bricks089.c }, tRuN: { value: T.Bricks089.n },
      tAsC: { value: T.Bricks100.c }, tAsN: { value: T.Bricks100.n }, uPlM: { value: meanColor(T.Plaster001.c) },
    },
    vertHead: 'attribute vec2 aF; attribute vec4 aE, aS, aO; attribute float aOM; attribute vec3 aK, aC, aT; varying vec2 vF; varying vec4 vE, vS, vO; varying float vOM; varying vec3 vK, vC, vWT, vWN, vWP;',
    vertBody: 'vF = aF; vE = aE; vS = aS; vO = aO; vOM = aOM; vK = aK; vC = aC; vWT = aT; vWN = normal; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    fragHead: `varying vec2 vF; varying vec4 vE, vS, vO; varying float vOM; varying vec3 vK, vC, vWT, vWN, vWP;
      uniform sampler2D tPlC, tPlN, tRuC, tRuN, tAsC, tAsN; uniform vec3 uPlM;
      vec3 fxN; float fxR, fxM; ${GLSL_HASH}
      float sdOpen(float x, float y, float hw, float y0, float y1, float arch) {
        float sd = max(abs(x) - hw, max(y0 - y, y - y1));
        if (arch > 0.5 && y > y1 - hw) sd = max(length(vec2(x, y - (y1 - hw))) - hw, y0 - y);
        return sd;
      }`,
    frag: {
      map_fragment: FACADE,
      roughnessmap_fragment: '$\nroughnessFactor = fxR;',
      metalnessmap_fragment: '$\nmetalnessFactor = fxM;',
      normal_fragment_maps: '$\nnormal = normalize((viewMatrix * vec4(fxN, 0.0)).xyz);',
    },
  }, 'facade');

  const roofMossOn = groundContactOptions(globalThis.location?.search ?? '').roofMoss;
  const roofMat = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide });
  patch(roofMat, {
    uniforms: { uRoofMoss: { value: roofMossOn ? 1 : 0 }, tTC: { value: T.RoofingTiles006.c }, tTN: { value: T.RoofingTiles006.n }, tFC: { value: T.Plaster001.c }, uTM: { value: meanColor(T.RoofingTiles006.c) } },
    vertHead: 'attribute vec3 aR, aRC, aT, aB, aH; varying vec3 vR, vRC, vWT, vWB, vWN, vWP, vH;',
    vertBody: 'vR = aR; vRC = aRC; vWT = aT; vWB = aB; vH = aH; vWN = normal; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    fragHead: `varying vec3 vR, vRC, vWT, vWB, vWN, vWP, vH; uniform sampler2D tTC, tTN, tFC; uniform vec3 uTM; uniform float uRoofMoss; vec3 fxN; float fxR; ${GLSL_HASH}`,
    frag: {
      map_fragment: `
        vec2 ruv = vR.xy / 1.7;
        vec3 tc = texture2D(tTC, ruv).rgb, tn = texture2D(tTN, ruv).xyz * 2.0 - 1.0;
        vec3 col = mix(tc, tc / uTM * vRC, 0.7);
        float photoRoof = step(1.5, vH.y), rh = clamp(vH.x, 0.0, 1.0), age = vH.y - 2.0 * photoRoof;
        // tella nova: máis laranxa e clara; vella: escura e apagada
        col = mix(col * vec3(1.12, 1.0, 0.9), mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))), 0.35) * 0.8, age);
        // musgo: máis nas vellas, cara ao beirado e nas augas orientadas ao norte (-z)
        float mo = smoothstep(0.55, 0.85, vnoise(vWP.xz * 0.4) * 0.7 + vnoise(vWP.xz * 2.3) * 0.3
          + 0.18 * (age - 0.5) + 0.1 * (1.0 - rh) + 0.1 * max(-vWN.z, 0.0));
        col = mix(col, vec3(0.1, 0.12, 0.07), mo * 0.5);
        fxR = mix(0.6, 0.9, mo);
        // musgo extra (toggle roofMoss): augas ao norte de tellados vellos; atenuado nos tellados fotográficos
        if (uRoofMoss > 0.0 && vR.z < 0.5) {
          float patchy = smoothstep(0.35, 0.7, vnoise(vWP.xz * 0.9 + vH.z * 7.0) * 0.65 + vnoise(vWP.xz * 3.7) * 0.35);
          float mx = smoothstep(0.1, 0.7, max(-vWN.z, 0.0)) * smoothstep(0.4, 0.9, age) * patchy * uRoofMoss * (photoRoof > 0.5 ? 0.3 : 1.0);
          col = mix(col, vec3(0.1, 0.15, 0.06) * (0.8 + 0.4 * vnoise(vWP.xz * 5.0)), 0.55 * mx);
          fxR = mix(fxR, 0.92, mx);
        }
        // escorrentías na liña de máxima pendente e sucidade no beirado; cumio lixeiramente máis claro
        float stk = vnoise(vec2(vR.x * 3.1, vR.y * 0.25 + vH.z * 17.0));
        float runoff = (0.94 + 0.06 * stk) * (1.0 - (0.08 + 0.22 * age) * (1.0 - smoothstep(0.0, 0.3, rh)) * (0.4 + 0.6 * stk));
        runoff *= 1.0 + 0.07 * smoothstep(0.9, 1.0, rh);
        if (vR.z < 0.5) col *= runoff;
        if (vR.z > 2.5) {
          col = vec3(0.32, 0.055, 0.045);
          tn = vec3(0.0, 0.0, 1.0); fxR = 0.78;
        } else if (vR.z > 1.5) {
          // placas onduladas de fibrocemento: gris con liques e escorrentías
          float cr = sin(vR.x * 35.5) * (1.0 - smoothstep(0.03, 0.09, fwidth(vR.x)));
          col = vec3(0.5, 0.5, 0.47) * (0.85 + 0.15 * vnoise(vWP.xz * 1.3));
          col = mix(col, vec3(0.56, 0.47, 0.24), smoothstep(0.55, 0.8, vnoise(vWP.xz * 1.7 + 3.0)) * 0.45);
          col = mix(col, vec3(0.2, 0.2, 0.18), smoothstep(0.5, 0.9, vnoise(vec2(vR.x * 0.8, vR.y * 6.0))) * 0.35);
          col *= runoff;
          tn = vec3(cr * 0.55, 0.0, 1.0); fxR = 0.85;
        } else if (vR.z > 0.5) { col = vec3(0.32, 0.31, 0.3) * texture2D(tFC, vR.xy / 2.0).rgb * 1.4; tn = vec3(0.0, 0.0, 1.0); fxR = 0.92; }
        vec3 nw = normalize(vWN);
        if (!gl_FrontFacing) { col = vec3(0.2, 0.15, 0.1); tn = vec3(0.0, 0.0, 1.0); nw = -nw; }
        fxN = normalize(nw + (normalize(vWT) * tn.x + normalize(vWB) * tn.y) * 0.8);
        diffuseColor.rgb = col;`,
      roughnessmap_fragment: '$\nroughnessFactor = fxR;',
      normal_fragment_maps: '$\nnormal = normalize((viewMatrix * vec4(fxN, 0.0)).xyz);',
    },
  }, 'roof');

  const group = new THREE.Group();
  const exportMeshes = [];
  for (const [k, A] of walls) {
    if (A.empty) continue;
    const m = new THREE.Mesh(A.geo(), facade); m.castShadow = false; m.receiveShadow = true; group.add(m);
  }
  for (const [k, A] of roofs) {
    if (A.empty) continue;
    const m = new THREE.Mesh(A.geo(), roofMat); m.castShadow = false; m.receiveShadow = true; group.add(m);
  }
  return { group, footprints, stone, dark, wood, tiles, plaster, metal, rail, solar, materials: { facade, roofMat } };
}

const FACADE = /* glsl */`
  float u = vF.x, v = vF.y, L = vE.x, nf = vE.y, fl = vE.z, seed = vE.w;
  float Hw = vS.y, fh = vS.z; int m = int(vS.x + 0.5);
  bool dEdge = mod(fl, 2.0) > 0.5, gal = mod(floor(fl / 2.0), 2.0) > 0.5, mainB = fl >= 3.5;
  float sf = vS.w;
  bool modern = mod(sf, 2.0) > 0.5, oldB = mod(floor(sf / 2.0), 2.0) > 0.5, ruin = mod(floor(sf / 4.0), 2.0) > 0.5;
  bool decl = mod(floor(sf / 8.0), 2.0) > 0.5, balc = mod(floor(sf / 16.0), 2.0) > 0.5, plinth = mod(floor(sf / 32.0), 2.0) > 0.5;
  vec3 N = normalize(vWN), Tn = normalize(vWT), Bn = vec3(0.0, 1.0, 0.0);
  vec2 tuv = vec2(u, v) * 0.5 + seed * 7.0;
  vec3 plc = texture2D(tPlC, tuv * 0.6).rgb / uPlM;
  vec3 pln = texture2D(tPlN, tuv * 0.6).xyz * 2.0 - 1.0;
  float grime = mix(0.7, 1.0, smoothstep(0.0, 0.9, v + 0.35 * vnoise(vec2(u * 1.7, seed * 9.0))));
  grime *= 0.92 + 0.08 * vnoise(vec2(u * 0.6, v * 0.3) + seed * 5.0);
  if (decl || ruin) grime *= 0.78 - 0.18 * vnoise(vec2(u * 0.9, v * 1.6) + seed * 3.0);
  vec3 plaster = vC * mix(vec3(1.0), plc, 0.6) * grime;
  vec3 ruC = texture2D(tRuC, tuv * 0.9).rgb, ruN = texture2D(tRuN, tuv * 0.9).xyz * 2.0 - 1.0;
  vec3 asC = texture2D(tAsC, tuv * 0.8).rgb, asN = texture2D(tAsN, tuv * 0.8).xyz * 2.0 - 1.0;
  vec3 col, bn; float rough = 0.92, metal = 0.0;
  bool stoneB = m == 0 || m == 7;
  if (stoneB) { col = (m == 7 ? min(vec3(1.0), ruC * vec3(1.12, 1.10, 1.05) + vec3(0.06, 0.055, 0.045)) : ruC) * grime; bn = ruN; }
  else if (m == 5) { col = asC * grime; bn = asN; }
  else if (m == 3 || m == 4) {
    vec2 bq = vec2(u / 0.4 + 0.5 * mod(floor(v / 0.2), 2.0), v / 0.2);
    vec2 fb = fract(bq);
    float mortar = 1.0 - step(0.035, fb.x) * step(0.07, fb.y);
    col = mix(vC * plc * (0.9 + 0.2 * h21(floor(bq))), vC * 0.55, mortar) * grime;
    bn = pln * 0.3 + vec3(0.0, -0.5 * mortar, 0.0);
  } else { col = plaster; bn = pln * 0.35; }

  float granite = 0.0;
  if (m == 1 || m == 2 || m == 10) granite = step(v, 0.5);
  if (m == 2 || ((m == 1 || m == 10) && mainB && seed > 0.55)) {
    float qw = mod(floor(v / 0.32), 2.0) < 0.5 ? 0.55 : 0.33;
    if (min(u, L - u) < qw && v < Hw) granite = 1.0;
  }
  if (plinth && (m == 1 || m == 2)) granite = max(granite, step(v, 0.9) + step(0.9, v) * step(v, 0.98));
  if ((stoneB || m == 2 || m == 5) && v > Hw - 0.25 && v < Hw + 0.02) granite = 1.0;

  // Ocos: xanelas por planta, porta na fachada que mira á estrada, galería acristalada
  float spc = stoneB ? 3.6 : (m == 5 ? 5.0 : 3.1);
  float nW = L >= 2.4 ? max(1.0, floor((L - 0.6) / spc)) : 0.0;
  if (!mainB) nW = L >= 3.2 ? max(1.0, floor(L / 5.5)) : 0.0;
  if (m == 4) nW = L >= 6.0 ? floor(L / 6.0) : 0.0;
  if (m == 10) nW = 3.0;
  float sp = L / max(nW, 1.0);
  float ci = floor(u / sp);
  float du = u - (ci + 0.5) * sp;
  float k = floor(v / fh), dv = v - k * fh;
  float hw = stoneB ? 0.42 : 0.55, y0 = 0.95, y1 = min(2.15, fh - 0.45), arch = 0.0, depth = 0.2;
  bool open = nW > 0.5 && k >= 0.0 && k < nf;
  if (m == 5) { hw = 0.4; y0 = 2.8; y1 = min(Hw - 0.9, 5.8); arch = 1.0; open = open && k < 0.5; }
  if (m == 4) { hw = 0.6; y0 = fh - 1.1; y1 = fh - 0.4; }
  bool door = false, galM = false;
  if (dEdge && k < 0.5 && (mainB || L > 3.0)) {
    float dd = u - L * 0.5;
    float dhw = m == 5 ? 0.95 : (m == 4 ? 1.6 : 0.5);
    if (abs(dd) < dhw + 0.5) { du = dd; hw = dhw; y0 = 0.0; y1 = m == 5 ? 3.4 : (m == 4 ? 3.0 : 2.15); arch = m == 5 ? 1.0 : 0.0; door = true; open = true; depth = 0.15; }
    else if (abs((ci + 0.5) * sp - L * 0.5) < 1.3) open = false;
  }
  // porta de garaxe seccional no último oco da planta baixa (casas modernas)
  bool garage = false;
  if (modern && mainB && dEdge && k < 0.5 && nW > 2.5 && ci > nW - 1.5 && fract(seed * 13.7) < 0.7) {
    du = u - (nW - 0.5) * sp; hw = min(1.3, sp * 0.5 - 0.25); y0 = 0.0; y1 = 2.25; arch = 0.0; garage = true; open = true; depth = 0.12;
  }
  // porta-balcón sobre a porta (o balcón é xeometría)
  if (balc && dEdge && k > 0.5 && k < 1.5 && ci == floor(L * 0.5 / sp + 0.25)) { y0 = 0.05; y1 = min(2.25, fh - 0.3); }
  if (gal && dEdge && mainB && k >= 1.0 && k < nf && L > 3.0) { du = u - L * 0.5; hw = L * 0.5 - 0.45; y0 = 0.75; y1 = fh - 0.2; galM = true; open = true; depth = 0.05; }
  if (m == 6 || m == 8) open = false;

  if (vOM >= 0.0) {
    open = vOM > 0.5; du = u - vO.x; dv = v; hw = vO.z * 0.5;
    y0 = vO.y; y1 = y0 + vO.w; arch = 0.0; door = vOM > 1.5;
    galM = false; garage = false; depth = 0.2;
  }

  bool inside = false;
  if (open) {
    float sd = sdOpen(du, dv, hw, y0, y1, arch);
    bool surr = m != 3 && m != 4 && !galM;
    if (sd > 0.0 && sd < 0.14 && surr) granite = 1.0;
    if (!door && !galM && surr && dv < y0 && dv > y0 - 0.12 && abs(du) < hw + 0.22) granite = 1.0;
    if (sd < 0.0) {
      inside = true;
      vec3 vd = normalize(cameraPosition - vWP);
      float nv = max(dot(vd, N), 0.08);
      float gu = du - depth * dot(vd, Tn) / nv, gv = dv - depth * dot(vd, Bn) / nv;
      float gsd = sdOpen(gu, gv, hw, y0, y1, arch);
      if (gsd > 0.0) {
        col = (stoneB || m == 5 ? asC : plaster) * 0.5; bn = vec3(0.0); rough = 0.9;
      } else if (ruin) {
        col = vec3(0.02, 0.019, 0.017) * (0.6 + 0.8 * smoothstep(y0, y1, gv)); bn = vec3(0.0); rough = 1.0;
      } else if (garage) {
        float r = fract(gv / 0.53), fw = 1.0 - smoothstep(0.2, 0.8, fwidth(gv) * 40.0);
        col = vK * (0.92 + 0.08 * vnoise(vec2(gu * 2.0, gv * 8.0))) * (r < 0.05 ? 0.72 : 1.0);
        bn = vec3(0.0, (sin(gv * 60.0) * 0.12 + (r < 0.05 ? 0.6 : 0.0)) * fw, 0.0); rough = 0.45; metal = 0.25;
      } else if (door) {
        vec2 pp = vec2(gu / hw, vOM > 1.5 ? (gv - y0) / (y1 - y0) : gv / y1);
        float panel = step(0.1, fract(pp.y * 3.0 + 0.05)) * step(0.14, abs(fract(pp.x * 0.5 + 0.5) - 0.5) * 2.0);
        col = vK * (0.8 + 0.2 * panel) * (0.85 + 0.15 * vnoise(vec2(gu * 3.0, gv * 30.0)));
        bn = vec3(0.0, (1.0 - panel) * 0.3, 0.0); rough = 0.55;
        if (m == 4) { bn = vec3(sin(gu * 26.0) * 0.5, 0.0, 0.0); col = vK * 0.9; metal = 0.4; }
        if (-gsd < 0.05) { col *= 0.7; }
      } else {
        float fd = -gsd, glass = fd < 0.06 ? 0.0 : 1.0;
        if (galM) { if (abs(fract(gu / 0.62) - 0.5) > 0.45 || abs(gv - (y0 + (y1 - y0) * 0.72)) < 0.03) glass = 0.0; }
        else if (m != 5) { if (abs(gu) < 0.03 || abs(gv - (y0 + (y1 - y0) * 0.68)) < 0.03) glass = 0.0; }
        if (glass < 0.5) { col = vK; rough = 0.45; bn = vec3(0.0); }
        else {
          float wid = h21(vec2(ci * 1.37 + seed * 17.0, k * 3.1 + fl));
          bool curtain = wid > 0.45 && abs(gu) / hw > 0.35 - 0.2 * wid;
          col = vec3(0.012, 0.014, 0.018); rough = 0.04; metal = 0.85; bn = vec3(0.0);
          if (m == 5) { col = vec3(0.05, 0.06, 0.09); metal = 0.5; }
          float r2 = h21(vec2(ci * 2.71 + seed * 13.0, k * 5.3 + fl + 1.0));
          if (modern && !galM && m != 5) {
            // persiana de enrolar medio baixada
            float bf = floor(r2 * 4.0) / 4.0 * 0.85;
            if (gv > y1 - bf * (y1 - y0)) {
              float sl = sin(gv * 140.0) * (1.0 - smoothstep(0.3, 1.0, fwidth(gv) * 40.0));
              col = mix(vec3(0.78, 0.76, 0.7), vec3(0.6, 0.58, 0.53), step(0.5, fract(seed * 5.1))) * (0.92 + 0.08 * sl);
              bn = vec3(0.0, sl * 0.35, 0.0); rough = 0.55; metal = 0.0; curtain = false;
            }
          } else if (oldB && !galM && m != 5 && r2 < 0.55) {
            // contras interiores de madeira detrás do vidro (unha ou as dúas follas)
            if (r2 < 0.3 || gu * (r2 < 0.42 ? 1.0 : -1.0) > 0.0) {
              vec2 pp = vec2(abs(gu) / hw, (gv - y0) / (y1 - y0));
              float pnl = step(0.1, fract(pp.y * 2.0)) * step(0.12, fract(pp.x));
              col = (m == 7 ? vK : vec3(0.2, 0.12, 0.07)) * (0.65 + 0.35 * pnl); rough = 0.22; metal = 0.3; curtain = false;
            }
          }
          if (curtain) { col = vec3(0.6, 0.55, 0.46) * (0.82 + 0.18 * sin(gu * 45.0)); rough = 0.9; metal = 0.0; }
        }
      }
    }
  }
  if (!inside && granite > 0.5) { col = asC * 1.08; bn = asN; rough = 0.8; }
  if (!inside) {
    float dirt = modern ? 0.45 : ((oldB || decl || ruin) ? 1.3 : 0.9);
    // chorreos baixo o peitoril das fiestras
    if (open && !door && !galM && !garage && m != 4 && dv < y0 - 0.1 && dv > y0 - 1.4 && abs(du) < hw * 0.85) {
      float st = smoothstep(0.35, 0.8, vnoise(vec2(du * 7.0 + seed * 31.0 + ci * 3.7, k * 5.0)));
      col *= 1.0 - 0.2 * dirt * st * (1.0 - (y0 - 0.1 - dv) / 1.3);
    }
    // salpicaduras e humidade no arranque; verdín nas paredes ao norte (-z)
    float gnd = 1.0 - smoothstep(0.0, 0.4 + 0.3 * vnoise(vec2(u * 2.3, seed * 7.0)), v);
    col *= 1.0 - 0.22 * dirt * gnd;
    float alg = smoothstep(0.2, 0.8, -N.z) * (1.0 - smoothstep(0.2, 1.4 + 0.6 * vnoise(vec2(u * 0.9, seed)), v));
    col = mix(col, col * vec3(0.78, 0.9, 0.68), 0.6 * min(dirt, 1.0) * alg);
    ${FACADE_WEATHER_GLSL}
  }
  if (m == 6) {
    col = plaster * 0.7; bn = pln * 0.35; rough = 0.92; metal = 0.0;
    float h = clamp(v / max(Hw, 0.01), 0.0, 1.0);
    bool window = ((h >= 0.27 && h <= 0.33) || (h >= 0.75 && h <= 0.81)) && u >= 0.3 * L && u <= 0.7 * L;
    if (window) col = vec3(0.08, 0.095, 0.11);
    float support = 1.0 - step(0.18, min(u, L - u));
    col = mix(col, plaster, support);
  }
  if (m == 8) {
    col = plaster; bn = pln * 0.35; rough = 0.92; metal = 0.0;
    float h = clamp(v / max(Hw, 0.01), 0.0, 1.0);
    if (h >= 0.72 && h <= 0.87 && mod(u, 2.4) >= 0.08) col = vec3(0.08, 0.095, 0.11);
  }
  fxN = normalize(N + (Tn * bn.x + Bn * bn.y) * 0.6);
  fxR = rough; fxM = metal;
  diffuseColor.rgb = col;`;
