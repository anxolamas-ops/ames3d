// HUD, minimapa e axuda
import { metricBarPx, projectXZ, pxDistanceToCenter, distanceMeters, edgeIndicator } from './minimap-model.mjs';
import { buildPhotoMarkers, photoMarkerHits } from './photo-catalog.mjs';

const $ = id => document.getElementById(id);

export function createUI(world, roadsList, places, { projectPhotos = () => [] } = {}) {
  const mini = $('minimap'), g = mini.getContext('2d');
  const img = new Image(); img.src = 'orto.jpg';
  const imagery = world.north?.imagery;
  let northImg = null;
  if (imagery) {
    northImg = new Image();
    northImg.onerror = () => {
      const message = 'Minimapa norte non dispoñible';
      console.warn(message);
      const status = [...document.querySelectorAll('aside[role="status"]')]
        .find(node => node.textContent.startsWith('Franxa norte:'));
      if (status && !status.textContent.includes(message)) status.textContent += ` ${message}`;
    };
    northImg.src = imagery.src;
  }
  const photoLayerToggle = $('photoLayerToggle'), photoOverlay = $('photoMarkersOverlay');
  const photoDialog = $('photoDialog'), photoImage = $('photoImage'), photoTitle = $('photoTitle');
  const photoCaption = $('photoCaption'), photoError = $('photoError'), photoPosition = $('photoPosition');
  const photoPrevBtn = $('photoPrevBtn'), photoNextBtn = $('photoNextBtn');
  const photoMarkers = buildPhotoMarkers(world.buildings, world.photoCatalog);
  const named = roadsList.filter(r => r.n);
  const SZ = mini.width, RANGE = 260; // metros do centro ao bordo

  // [A3D] V4-02 · descrición accesible actualizada sen anuncios por frame e unha rexión
  // separada que só anuncia cambios de selección. Os datos insírense sempre con textContent.
  const srOnly = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;';
  const srText = document.createElement('div');
  srText.id = 'mapA11y';
  srText.style.cssText = srOnly;
  const srAnnounce = document.createElement('div');
  srAnnounce.setAttribute('aria-live', 'polite');
  srAnnounce.setAttribute('aria-atomic', 'true');
  srAnnounce.style.cssText = srOnly;
  mini.setAttribute('aria-label', 'Minimapa');
  mini.setAttribute('aria-describedby', srText.id);
  (mini.parentElement || document.body).append(srText, srAnnounce);

  function nearestStreet(x, z) {
    let best = '', bd = 18 * 18;
    for (const r of named) for (const q of r.p) {
      const d = (q[0] - x) ** 2 + (q[1] - z) ** 2;
      if (d < bd) { bd = d; best = r.n; }
    }
    return best;
  }
  function nearestPlace(x, z) {
    let best = null, bd = 1e12;
    for (const p of places) { const d = (p.xz[0] - x) ** 2 + (p.xz[1] - z) ** 2; if (d < bd) { bd = d; best = p; } }
    return best && bd < 700 * 700 ? best : null;
  }

  let tS = 1, tM = 1, street = '', place = null;
  let displayedPhotoMarkers = [], selectedPhotos = [], selectedPhotoIndex = 0, lastOpener = null, tP = 1;
  const approved = new Set((world.photoHouseCatalog?.approved || []).map(item => item.ref));
  const specs = new Map((world.photoHouseCatalog?.approved || []).map(item => [item.ref, item]));
  const inventory = new Map((world.photoHouseCatalog?.inventory || []).map(item => [item.ref, item]));
  const markerButtons = new Map();
  const fragment = document.createDocumentFragment ? document.createDocumentFragment() : photoOverlay;
  for (const photo of photoMarkers) {
    const button = document.createElement('button');
    button.type = 'button';
    button.classList.add('photoScreenMarker');
    button.classList.toggle('reconstructed', approved.has(photo.ref));
    const partial = approved.has(photo.ref) && specs.get(photo.ref)?.scope === 'facade';
    button.classList.toggle('partial', partial);
    const status = partial ? 'fachada parcial reconstruída'
      : approved.has(photo.ref) ? 'envolvente reconstruída' : 'sen reconstrución fotográfica';
    button.setAttribute('aria-label', `Abrir foto ${photo.ref} — ${status}`);
    button.title = `${photo.ref} — ${status}`;
    button.hidden = true;
    for (const type of ['pointerdown', 'dblclick', 'wheel', 'keydown', 'keypress', 'keyup']) {
      button.addEventListener(type, event => event.stopPropagation());
    }
    button.addEventListener('click', event => {
      event.stopPropagation();
      const marker = displayedPhotoMarkers.find(item => item.ref === photo.ref);
      if (!photoLayerToggle.checked || !marker) return;
      selectedPhotos = photoMarkerHits(displayedPhotoMarkers, marker.px, marker.py, 16);
      selectedPhotoIndex = 0;
      lastOpener = button;
      showSelectedPhoto();
    });
    markerButtons.set(photo.ref, button);
    fragment.append(button);
  }
  if (fragment !== photoOverlay) photoOverlay.append(fragment);
  photoOverlay.hidden = !photoLayerToggle.checked;
  // [A3D] V4-02 · obxectivo de parcela seleccionada (copia defensiva {x,z,label}).
  let parcelTarget = null, lastA11y = '';
  const setTxt = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };

  function showSelectedPhoto() {
    const photo = selectedPhotos[selectedPhotoIndex];
    if (!photo) return;
    photoTitle.textContent = `Referencia catastral ${photo.ref}`;
    const date = inventory.get(photo.ref)?.dateLabel;
    const reconstruction = specs.get(photo.ref)?.scope === 'facade'
      ? 'Fachada parcial reconstruída: orientación e proporcións estimadas; cuberta, partes ocultas e contorno anteriores conservados. '
      : approved.has(photo.ref)
        ? 'Envolvente reconstruída con partes estimadas; non todas as caras son visibles ou están verificadas. '
        : '';
    const details = specs.get(photo.ref)?.photoDetails ?? [];
    const labels = {trim: 'remates', downpipe: 'baixantes', fence: 'segmentos de valo', trellis: 'parras', planter: 'macetas con plantas'};
    const added = Object.entries(labels).flatMap(([kind, label]) => {
      const count = details.filter(detail => detail.kind === kind).length;
      return count ? [`${label}: ${count}`] : [];
    });
    const detailCaption = added.length ? `Detalles documentados (${added.join(', ')}); posicións aproximadas. ` : '';
    photoCaption.textContent = `${date != null ? `Data rexistrada: ${date}. ` : ''}${reconstruction}${detailCaption}Fotografía local de referencia aproximada. O estado actual do inmoble non está verificado.`;
    for (const [ref, button] of markerButtons) button.classList.toggle('selected', ref === photo.ref);
    photoPosition.textContent = selectedPhotos.length > 1 ? `${selectedPhotoIndex + 1} de ${selectedPhotos.length} fotos próximas` : '';
    photoPrevBtn.classList.toggle('hidden', selectedPhotos.length < 2);
    photoNextBtn.classList.toggle('hidden', selectedPhotos.length < 2);
    photoError.classList.add('hidden');
    photoImage.alt = `Fotografía asociada á referencia catastral ${photo.ref}`;
    photoImage.src = photo.src;
    if (!photoDialog.open) photoDialog.show();
  }

  photoLayerToggle.addEventListener('change', () => {
    photoOverlay.hidden = !photoLayerToggle.checked;
    displayedPhotoMarkers = [];
    for (const button of markerButtons.values()) button.hidden = true;
    tP = 1;
    if (!photoLayerToggle.checked && photoDialog.open) photoDialog.close();
  });
  for (const type of ['keydown', 'keypress', 'keyup']) {
    photoLayerToggle.addEventListener(type, event => event.stopPropagation());
    photoDialog.addEventListener(type, event => {
      event.stopPropagation();
      if (type === 'keydown' && event.key === 'Escape') photoDialog.close();
    });
  }
  photoDialog.addEventListener('close', () => {
    for (const button of markerButtons.values()) button.classList.remove('selected');
    (photoLayerToggle.checked ? lastOpener : photoLayerToggle)?.focus();
  });
  photoImage.addEventListener('error', () => photoError.classList.remove('hidden'));
  photoImage.addEventListener('load', () => photoError.classList.add('hidden'));
  photoPrevBtn.addEventListener('click', () => {
    selectedPhotoIndex = (selectedPhotoIndex + selectedPhotos.length - 1) % selectedPhotos.length;
    showSelectedPhoto();
  });
  photoNextBtn.addEventListener('click', () => {
    selectedPhotoIndex = (selectedPhotoIndex + 1) % selectedPhotos.length;
    showSelectedPhoto();
  });
  $('photoCloseBtn').addEventListener('click', () => photoDialog.close());

  // Copia defensiva e validación: só acepta {x,z} finitos; o resto limpa o obxectivo.
  function setParcelTarget(target) {
    let next = null;
    if (target && typeof target === 'object'
      && typeof target.x === 'number' && Number.isFinite(target.x)
      && typeof target.z === 'number' && Number.isFinite(target.z)) {
      next = { x: target.x, z: target.z, label: target.label == null ? '' : String(target.label) };
    }
    const changed = parcelTarget?.x !== next?.x || parcelTarget?.z !== next?.z || parcelTarget?.label !== next?.label;
    parcelTarget = next;
    if (changed) srAnnounce.textContent = next
      ? (next.label ? `Parcela ${next.label} seleccionada.` : 'Parcela seleccionada.')
      : '';
    if (!next) { lastA11y = ''; srText.textContent = ''; }
  }

  // Barra métrica de 100 m en coordenadas de pantalla (non rota coa ortofoto).
  const BAR_M = 100, BAR_PX = metricBarPx(BAR_M, RANGE, SZ);
  function drawScaleBar() {
    const x0 = 28, y = SZ - 36, x1 = x0 + BAR_PX;
    g.save();
    g.fillStyle = 'rgba(0,0,0,.55)';
    g.fillRect(x0 - 6, y - 20, BAR_PX + 12, 28);
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x0, y - 4); g.lineTo(x0, y + 2);
    g.moveTo(x1, y - 4); g.lineTo(x1, y + 2);
    g.moveTo(x0, y - 1); g.lineTo(x1, y - 1);
    g.stroke();
    g.fillStyle = '#fff'; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('100 m', (x0 + x1) / 2, y - 7);
    g.restore();
  }

  function update(dt, st) {
    tP += dt;
    if (photoLayerToggle.checked && tP >= 0.05) {
      tP = 0;
      displayedPhotoMarkers = projectPhotos();
      for (const button of markerButtons.values()) button.hidden = true;
      for (const photo of displayedPhotoMarkers) {
        const button = markerButtons.get(photo.ref);
        if (!button) continue;
        button.style.left = `${photo.px}px`;
        button.style.top = `${photo.py}px`;
        button.hidden = false;
      }
    }
    setTxt('speed', String(Math.round(Math.abs(st.v) * 3.6)));
    tS += dt;
    if (tS > 0.5) {
      tS = 0;
      street = nearestStreet(st.x, st.z); place = nearestPlace(st.x, st.z);
      $('street').textContent = street || '';
      const b = imagery?.bounds;
      const inNorth = b && st.x >= b.xmin && st.x <= b.xmax && st.z >= b.zmin && st.z <= b.zmax;
      $('place').textContent = place ? place.n : (inNorth ? 'Franxa norte' : (world.meta.name || ''));
    }

    // minimapa rotado coa dirección do coche (a ~20 Hz abonda)
    tM += dt;
    if (tM < 0.05) return;
    tM = 0;
    const a11y = parcelTarget
      ? `${parcelTarget.label ? `Parcela ${parcelTarget.label}` : 'Parcela seleccionada'}, a ${Math.round(distanceMeters(parcelTarget.x, parcelTarget.z, st.x, st.z))} m.`
      : '';
    if (a11y !== lastA11y) { lastA11y = a11y; srText.textContent = a11y; }
    if (!img.complete || !img.naturalWidth) return;
    const sx = img.naturalWidth / world.W, sy = img.naturalHeight / world.H;
    const k = SZ / 2 / RANGE;
    const th = Math.PI - st.h;
    g.save();
    g.fillStyle = '#223'; g.fillRect(0, 0, SZ, SZ);
    g.beginPath(); g.arc(SZ / 2, SZ / 2, SZ / 2 - 2, 0, Math.PI * 2); g.clip();
    g.translate(SZ / 2, SZ / 2); g.rotate(th); g.scale(k / sx, k / sy);
    g.drawImage(img, -(st.x + world.W / 2) * sx, -(st.z + world.H / 2) * sy);
    if (northImg?.complete && northImg.naturalWidth) {
      const b = imagery.bounds;
      g.drawImage(northImg, (b.xmin - st.x) * sx, (b.zmin - st.z) * sy,
        (b.xmax - b.xmin) * sx, (b.zmax - b.zmin) * sy);
    }
    g.restore();
    g.save();
    g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center';
    const c = Math.cos(th), s = Math.sin(th);
    for (const p of places) {
      const { px, py } = projectXZ(p.xz[0], p.xz[1], st.x, st.z, th, k, SZ);
      if ((px - SZ / 2) ** 2 + (py - SZ / 2) ** 2 > (SZ / 2 - 12) ** 2) continue;
      g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(p.n, px, py); g.fillStyle = '#fff'; g.fillText(p.n, px, py);
    }

    // [A3D] V4-02 · marcador da parcela seleccionada, coa mesma transformación que os lugares.
    if (parcelTarget) {
      const proj = projectXZ(parcelTarget.x, parcelTarget.z, st.x, st.z, th, k, SZ);
      const maxR = SZ / 2 - 12;
      const inside = pxDistanceToCenter(proj.px, proj.py, SZ) <= maxR;
      if (inside) {
        // marcador interior distinto do triángulo vermello do usuario: rombo ciano con etiqueta
        g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.85)'; g.fillStyle = '#39d7ff';
        g.beginPath();
        g.moveTo(proj.px, proj.py - 11); g.lineTo(proj.px + 11, proj.py);
        g.lineTo(proj.px, proj.py + 11); g.lineTo(proj.px - 11, proj.py);
        g.closePath(); g.fill(); g.stroke();
        if (parcelTarget.label) {
          g.font = '700 11px system-ui, sans-serif';
          g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.85)'; g.fillStyle = '#eaf9ff';
          g.strokeText(parcelTarget.label, proj.px, proj.py - 15);
          g.fillText(parcelTarget.label, proj.px, proj.py - 15);
        }
      } else {
        // indicador de bordo orientado ao obxectivo, limitado ao interior do disco.
        const e = edgeIndicator(proj.px, proj.py, SZ, maxR);
        if (e) {
          const ang = Math.atan2(proj.py - SZ / 2, proj.px - SZ / 2);
          g.save(); g.translate(e.px, e.py); g.rotate(ang);
          g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.85)'; g.fillStyle = '#39d7ff';
          // punta no bordo interior, corpo cara ao centro: nada sobresae do disco.
          g.beginPath(); g.moveTo(0, 0); g.lineTo(-13, -6); g.lineTo(-13, 6); g.closePath();
          g.fill(); g.stroke();
          g.restore();
        }
      }
    }

    // norte
    const nx = SZ / 2 + (-(SZ / 2 - 12)) * -s, ny = SZ / 2 + (-(SZ / 2 - 12)) * c;
    g.fillStyle = '#ffd24a'; g.font = '700 12px system-ui'; g.fillText('N', nx, ny + 4);
    g.fillStyle = '#ff3b3b';
    g.beginPath(); g.moveTo(SZ / 2, SZ / 2 - 8); g.lineTo(SZ / 2 - 5, SZ / 2 + 6); g.lineTo(SZ / 2 + 5, SZ / 2 + 6); g.closePath(); g.fill();
    drawScaleBar();
    g.restore();
  }

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.style.opacity = 1;
    clearTimeout(toast._t); toast._t = setTimeout(() => t.style.opacity = 0, 1600);
  }
  return { update, toast, nearestPlace, setParcelTarget };
}
