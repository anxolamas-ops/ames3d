import * as THREE from 'three';

// Capa do Catastro: lindes das parcelas pegadas ao terreo, etiquetas próximas,
// selección con clic (ficha da parcela e dos seus edificios) e buscador.
const $ = id => document.getElementById(id);
const USE = { 1: 'Residencial', 2: 'Agrario', 3: 'Industrial', 4: 'Terciario', 5: 'Servizos públicos' };
const COND = { f: 'funcional', d: 'deteriorado', r: 'ruína' };
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rustic = r => /^\d{5}[A-Z]\d{8}$/.test(r);
const parse = r => rustic(r) ? { rus: true, pol: +r.slice(6, 9), par: +r.slice(9, 14) } : { rus: false };
// rústica: polígono/parcela; urbana: mazá + parcela (os 7 primeiros caracteres; o resto é a folla do plano)
const shortLabel = r => { const p = parse(r); return p.rus ? `${p.pol}/${p.par}` : r.slice(0, 7); };

// Liñas sobre o terreo: empúxanse cara á cámara uns cm (+0.3 % da distancia) para non
// afundirse nos LOD afastados do relevo; esvaen de lonxe
const LINE_VS = /* glsl */`
  uniform float uFar; varying float vA;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float d = length(mv.xyz);
    mv.xyz -= mv.xyz / max(d, 1e-3) * (0.25 + 0.003 * d);
    vA = 1.0 - smoothstep(uFar * 0.6, uFar, d);
    gl_Position = projectionMatrix * mv;
  }`;
const LINE_FS = /* glsl */`
  uniform vec3 uCol; uniform float uOp; varying float vA;
  void main() { gl_FragColor = vec4(uCol, uOp * vA); }`;
const lineMat = (col, op, far) => new THREE.ShaderMaterial({
  uniforms: { uCol: { value: new THREE.Color(...col) }, uOp: { value: op }, uFar: { value: far } },
  vertexShader: LINE_VS, fragmentShader: LINE_FS, transparent: true, depthWrite: false,
});

export async function createCadastre({ world, scene, camera, dom, explore, B, ui, ensureVoo }) {
  let parcels;
  try {
    const r = await fetch('world/parcels.json');
    if (!r.ok) throw new Error(r.status);
    parcels = await r.json();
  } catch {
    $('cadBtn').classList.add('hidden'); $('searchBox').classList.add('hidden');
    return { update() {} };
  }
  const H = world.heightAt;
  const XL = world.W / 2, ZL = world.H / 2;

  // --- índice espacial (celas de 64 m) e edificios por referencia ---
  const CELL = 64, grid = new Map();
  for (const P of parcels) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const r of P.p) for (const [x, z] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    P.bb = [x0, x1, z0, z1];
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = i + ',' + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(P);
      }
  }
  const bByRef = new Map();
  for (const b of world.buildings) if (b.ref) { if (!bByRef.has(b.ref)) bByRef.set(b.ref, []); bByRef.get(b.ref).push(b); }
  const byRef = new Map(parcels.map(P => [P.r, P]));

  const inRings = (P, x, z) => {
    let c = false;
    for (const r of P.p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, zi] = r[i], [xj, zj] = r[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  const parcelAt = (x, z) => {
    let best = null;
    for (const P of grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) || []) {
      const [x0, x1, z0, z1] = P.bb;
      if (x < x0 || x > x1 || z < z0 || z > z1 || !inRings(P, x, z)) continue;
      if (!best || P.a < best.a) best = P; // parcelas dentro doutras: a máis pequena
    }
    return best;
  };

  // --- lindes (cada tramo compartido debúxase unha vez) ---
  const seg = (a, b, step, dy, out) => {
    if (Math.abs(a[0]) > XL && Math.abs(b[0]) > XL || Math.abs(a[1]) > ZL && Math.abs(b[1]) > ZL) return;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) {
      const x0 = a[0] + (b[0] - a[0]) * k / n, z0 = a[1] + (b[1] - a[1]) * k / n;
      const x1 = a[0] + (b[0] - a[0]) * (k + 1) / n, z1 = a[1] + (b[1] - a[1]) * (k + 1) / n;
      out.push(x0, H(x0, z0) + dy, z0, x1, H(x1, z1) + dy, z1);
    }
  };
  const drape = (rings, step, dy, out) => {
    for (const r of rings) for (let i = 0; i < r.length; i++) seg(r[i], r[(i + 1) % r.length], step, dy, out);
    return out;
  };
  const seen = new Set(), pos = [];
  for (const P of parcels) for (const r of P.p) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const k = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(k)) continue;
    seen.add(k); seg(a, b, 4, 0.15, pos);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(lg, lineMat([2.2, 1.9, 0.5], 0.8, 1500));
  lines.frustumCulled = false; lines.visible = false; lines.renderOrder = 5;
  scene.add(lines);

  // --- resalte da parcela seleccionada: cortina translúcida e liña brillante ---
  const hl = new THREE.Group(); hl.visible = false; scene.add(hl);
  const curtainMat = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(2.6, 1.6, 0.3) } },
    vertexShader: 'attribute float aV; varying float vV; void main() { vV = aV; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 uCol; varying float vV; void main() { gl_FragColor = vec4(uCol, 0.5 * (1.0 - vV) * (1.0 - vV)); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const hlLineMat = lineMat([3.5, 2.2, 0.4], 1, 4000);
  const setHighlight = P => {
    for (const c of hl.children) c.geometry.dispose();
    hl.clear();
    if (!P) { hl.visible = false; return; }
    const sg = drape(P.p, 1.5, 0.2, []);
    const lgH = new THREE.BufferGeometry();
    lgH.setAttribute('position', new THREE.Float32BufferAttribute(sg, 3));
    const cp = [], cv = [], HT = 2.5;
    for (let i = 0; i < sg.length; i += 6) {
      const [ax, ay, az, bx, by, bz] = sg.slice(i, i + 6);
      cp.push(ax, ay, az, bx, by, bz, bx, by + HT, bz, ax, ay, az, bx, by + HT, bz, ax, ay + HT, az);
      cv.push(0, 0, 1, 0, 1, 1);
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    cg.setAttribute('aV', new THREE.Float32BufferAttribute(cv, 1));
    const l = new THREE.LineSegments(lgH, hlLineMat), c = new THREE.Mesh(cg, curtainMat);
    l.frustumCulled = c.frustumCulled = false; l.renderOrder = 6; c.renderOrder = 7;
    hl.add(c, l); hl.visible = true;
  };

  // --- ficha ---
  let sel = null;
  const panel = $('cadPanel');
  const fmtArea = a => a >= 10000 ? `${(a / 10000).toLocaleString('gl', { maximumFractionDigits: 2 })} ha` : `${Math.round(a).toLocaleString('gl')} m²`;
  const select = P => {
    sel = P; setHighlight(P);
    // [A3D] V4-02 · fonte única de verdade: a selección catastral sincroniza o minimapa.
    // P.l é o punto de etiquetaxe xa dispoñible (non un centroide de bbox).
    ui?.setParcelTarget?.(P ? { x: P.l[0], z: P.l[1], label: shortLabel(P.r) } : null);
    if (!P) { panel.classList.add('hidden'); return; }
    const p = parse(P.r), bs = bByRef.get(P.r) || [];
    const rows = bs.filter(b => b.main).concat(bs.filter(b => !b.main)).slice(0, 6).map(b => {
      const y = b.y === 1900 ? 'sen data (antigo)' : b.y ? String(b.y) : '—';
      return `<li>${b.main ? 'Principal' : 'Anexo'} · ${b.f} planta${b.f > 1 ? 's' : ''} · ${esc(y)}${b.u ? ' · ' + esc(USE[b.u] || 'uso ' + b.u) : ''}${b.cond && b.cond !== 'f' ? ' · ' + esc(COND[b.cond] || b.cond) : ''}</li>`;
    }).join('');
    const rc1 = P.r.slice(0, 7), rc2 = P.r.slice(7, 14);
    panel.innerHTML = `
      <button class="x" title="Pechar (Esc)">×</button>
      <div class="ref">${esc(P.r)} <button class="copy" title="Copiar referencia">⧉</button></div>
      <div>${p.rus ? `Rústica · polígono <b>${p.pol}</b> · parcela <b>${p.par}</b>` : 'Urbana'}</div>
      <div>Superficie: <b>${fmtArea(P.a)}</b></div>
      <div>Edificios: <b>${bs.length}</b></div>${rows ? `<ul>${rows}</ul>` : ''}
      <a href="https://www1.sedecatastro.gob.es/CYCBienInmueble/OVCListaBienes.aspx?rc1=${encodeURIComponent(rc1)}&rc2=${encodeURIComponent(rc2)}" target="_blank" rel="noopener noreferrer">Ficha na Sede do Catastro ↗</a>`;
    panel.querySelector('.x').onclick = () => select(null);
    panel.querySelector('.copy').onclick = () => { navigator.clipboard?.writeText(P.r); ui.toast('Referencia copiada'); };
    panel.classList.remove('hidden');
  };

  // --- activar/desactivar capa ---
  let on = false;
  const labelsBox = $('cadLabels');
  const setOn = v => {
    on = v; lines.visible = v; labelsBox.classList.toggle('hidden', !v);
    $('cadBtn').classList.toggle('on', v);
    if (!v) select(null);
  };
  $('cadBtn').onclick = e => { e.currentTarget.blur(); setOn(!on); ui.toast(on ? 'Parcelas: si (clic nunha para ver a ficha)' : 'Parcelas: non'); };

  // --- clic para seleccionar (só coa capa activa; non conta se se arrastrou) ---
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null;
  dom.addEventListener('pointerdown', e => { down = e.button === 0 ? [e.clientX, e.clientY, performance.now()] : null; });
  dom.addEventListener('pointerup', e => {
    if (!on || !down || !explore.enabled) return;
    const [x, y, t] = down; down = null;
    if (Math.hypot(e.clientX - x, e.clientY - y) > 5 || performance.now() - t > 500) return;
    const g = explore.pick(e);
    // se o raio bate nun edificio antes ca no chan, vale o punto do edificio
    const r = dom.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    ray.far = g ? camera.position.distanceTo(g) : 3000;
    const hit = ray.intersectObjects(B.group.children, false)[0];
    const p = hit ? hit.point : g;
    if (!p) return;
    select(parcelAt(p.x, p.z));
  });
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'KeyP') { setOn(!on); ui.toast(on ? 'Parcelas: si' : 'Parcelas: non'); }
    if (e.code === 'Escape') select(null);
  });

  // --- buscador: parcelas (referencia ou polígono/parcela), lugares e rúas ---
  const input = $('search'), list = $('searchRes');
  const places = world.props.places || [];
  const streets = new Map();
  for (const r of world.props.roads) if (r.n) {
    const s = streets.get(r.n) || { n: r.n, pts: [] };
    s.pts.push(...r.p); streets.set(r.n, s);
  }
  const find = q => {
    q = q.trim(); if (q.length < 2) return [];
    const res = [];
    const pp = q.match(/^(\d{1,3})\s*[/\-\s,.]\s*(\d{1,5})$/);
    if (pp) for (const P of parcels) { const p = parse(P.r); if (p.rus && p.pol === +pp[1] && p.par === +pp[2]) res.push({ k: 'p', P, t: `Pol. ${p.pol} · parc. ${p.par}`, s: P.r }); }
    const Q = q.toUpperCase().replace(/\s+/g, '');
    if (Q.length >= 3 && /^[0-9A-Z]+$/.test(Q)) for (const P of parcels) if (P.r.includes(Q) && res.length < 30) res.push({ k: 'p', P, t: P.r, s: shortLabel(P.r) + ' · ' + fmtArea(P.a) });
    const nq = norm(q);
    if (nq.length >= 3) {
      for (const pl of places) if (norm(pl.n).includes(nq)) res.push({ k: 'l', xz: pl.xz, t: pl.n, s: 'lugar', d: 260 });
      for (const s of streets.values()) if (norm(s.n).includes(nq)) res.push({ k: 'l', xz: s.pts[s.pts.length >> 1], t: s.n, s: 'rúa / estrada', d: 160 });
    }
    return res.slice(0, 10);
  };
  const go = it => {
    ensureVoo();
    list.classList.add('hidden'); input.blur();
    if (it.k === 'p') {
      if (!on) setOn(true);
      select(it.P);
      const [x0, x1, z0, z1] = it.P.bb;
      explore.flyTo(it.P.l[0], it.P.l[1], THREE.MathUtils.clamp(Math.max(x1 - x0, z1 - z0) * 2.2, 85, 600));
    } else {
      // [A3D] V4-02 · buscar un lugar/rúa limpa a selección catastral antes de voar,
      // para non deixar unha referencia antiga enganosa (non crea marcador xenérico).
      select(null);
      explore.flyTo(it.xz[0], it.xz[1], it.d);
    }
  };
  let found = [];
  const render = () => {
    list.innerHTML = found.map((it, i) => `<div data-i="${i}"><b>${esc(it.t)}</b><small>${esc(it.s)}</small></div>`).join('')
      || (input.value.trim().length >= 2 ? '<div class="none">Sen resultados</div>' : '');
    list.classList.toggle('hidden', !list.innerHTML);
  };
  input.addEventListener('input', () => { found = find(input.value); render(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && found.length) go(found[0]);
    if (e.key === 'Escape') { list.classList.add('hidden'); input.blur(); select(null); }
    e.stopPropagation();
  });
  list.addEventListener('mousedown', e => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); go(found[+d.dataset.i]); } });
  input.addEventListener('blur', () => setTimeout(() => list.classList.add('hidden'), 150));
  input.addEventListener('focus', () => { if (found.length) render(); });

  // --- etiquetas (HTML) das parcelas máis próximas ao punto de mira ---
  const MAXL = 40, pool = [];
  for (let i = 0; i < MAXL; i++) { const d = document.createElement('div'); d.className = 'cadL'; labelsBox.appendChild(d); pool.push(d); }
  let cand = [], tC = 1;
  const v = new THREE.Vector3();
  function update(dt) {
    if (!on) return;
    const tg = explore.enabled ? explore.controls.target : camera.position;
    const dist = camera.position.distanceTo(tg);
    tC += dt;
    if (tC > 0.3) {
      tC = 0;
      const R = THREE.MathUtils.clamp(dist * 1.3, 60, 450);
      cand = dist > 900 ? [] : parcels.filter(P => Math.abs(P.l[0] - tg.x) < R && Math.abs(P.l[1] - tg.z) < R)
        .map(P => [P, (P.l[0] - tg.x) ** 2 + (P.l[1] - tg.z) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, MAXL).map(a => a[0]);
    }
    const w = innerWidth / 2, h = innerHeight / 2;
    for (let i = 0; i < MAXL; i++) {
      const d = pool[i], P = cand[i];
      if (!P) { if (d.style.display !== 'none') d.style.display = 'none'; continue; }
      v.set(P.l[0], H(P.l[0], P.l[1]) + 1.5, P.l[1]).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { d.style.display = 'none'; continue; }
      const t = shortLabel(P.r);
      if (d.textContent !== t) d.textContent = t;
      d.classList.toggle('sel', P === sel);
      d.style.display = '';
      d.style.transform = `translate(${(v.x * w + w).toFixed(1)}px, ${(-v.y * h + h).toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  return { update, select, setOn, parcelAt, byRef };
}
