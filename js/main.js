import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { loadTex, initKTX2 } from './util.js';
import { loadWorld } from './world.js';
import { loadNorthStrip } from './north-strip.mjs';
import { decorateNorth } from './north-detail.mjs';
import { SkySystem, localToUTC } from './sky.js';
import { createPost } from './post.js';
import { buildTerrain } from './terrain.js';
import { buildRoads } from './roads.js';
import { loadRoadGeometry } from './road-cache.mjs';
import { loadValleyWater } from './valley-water-load.mjs';
import { bridgeSegments } from './valley-bridge-mask.mjs';
import { buildBuildings } from './buildings.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createIsolatedPilot } from './isolated-house-pilot.mjs';
import { OBSERVED_FACADE } from './observed-facade.mjs';
import { createBuildingNightLight } from './building-night-light.mjs';
import { buildPedrouzosTrellis } from './pedrouzos-trellis.mjs';
import { buildPedrouzosGardens } from './pedrouzos-gardens.mjs';
import { buildBaroutaOrnamental } from './barouta-ornamental.mjs';
import { buildProps } from './props.js';
import { buildVegetation } from './vegetation.js';
import { buildCrops } from './crops.js';
import { buildCar } from './car.js';
import { createUI } from './ui.js';
import { buildPhotoMarkers } from './photo-catalog.mjs';
import { createPhotoScreenProjector } from './photo-screen-markers.mjs';
import { createExplore } from './explore.js';
import { createCadastre } from './cadastre.js';
import { createPerf } from './perf.js';
import { createVillageBenchmark } from './village-benchmark.mjs';
import { createBenchmarkRuntimeSnapshot, assertEdgeBenchmarkReady } from './benchmark-runtime.mjs';
import { updateViewerParam, goToView, houseSurroundingsEnabled, groundContactOptions } from './viewer-options.mjs';
import { propFootprints } from './ground-contact.mjs';
import { photoLegacyHorreoExclusions } from './photo-legacy-props.mjs';
import { buildHamletCatalog, catalogEntry, findManifestView, resolveLocalPose } from './view-catalog.mjs';
import { viewProvenance } from './view-provenance.mjs';
import { createTimeControls } from './time-controls.mjs';
import { bindConstellationsControl, bindPollutionControl, isStarPreview, loadStarPreview } from './star-preview.mjs';
import { resolutionBudget } from './resolution-policy.mjs';

const $ = id => document.getElementById(id);
const progress = t => { $('loadMsg').textContent = t; };
const qParam = new URLSearchParams(location.search).get('q');
const nativeStill = new URLSearchParams(location.search).get('nativeStill') === 'on';
const QNAME = qParam || localStorage.getItem('ames-q') || 'high';
const quality = { high: QNAME !== 'low', name: QNAME };
let renderer = null, criticalFailure = false, inAnimationFrame = false;

const stopRenderer = () => {
  try { renderer?.setAnimationLoop(null); }
  catch (error) { console.error('Non se puido deter o bucle gráfico', error); }
};
const failCritical = (message, error) => {
  console.error(message, error);
  if (criticalFailure) return;
  criticalFailure = true;
  // Three programa o seguinte frame ao volver do callback; cancelalo despois dese retorno.
  if (inAnimationFrame) queueMicrotask(stopRenderer);
  else stopRenderer();
  const dialog = $('criticalError');
  for (const child of document.body.children) if (child !== dialog) child.inert = true;
  dialog.classList.remove('hidden');
  $('criticalReload').focus();
};
const ensureOperational = () => {
  if (criticalFailure) return false;
  if (renderer && renderer.getContext().isContextLost()) {
    failCritical('Perdeuse o contexto gráfico');
    return false;
  }
  return true;
};
for (const type of ['keydown', 'keypress', 'keyup']) {
  $('criticalError').addEventListener(type, event => event.stopPropagation());
}
$('criticalReload').addEventListener('click', () => location.reload());

// GPU integrada (Intel UHD/Iris...): post-procesado máis lixeiro e orzamento de píxeles.
function detectIGPU(renderer) {
  const p = new URLSearchParams(location.search).get('gpu');
  if (p) return p === 'igpu';
  const gl = renderer.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info');
  const s = d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return /intel|uhd|iris|swiftshader|llvmpipe/i.test(s || '');
}

async function main() {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.domElement.addEventListener('webglcontextlost', event => failCritical('Perdeuse o contexto gráfico', event));
  // Inclúe os renders de preparación, anteriores ao primeiro frame.
  const render = renderer.render.bind(renderer);
  renderer.render = (...args) => {
    if (!ensureOperational()) throw new Error('Render bloqueado por fallo gráfico crítico');
    try { return render(...args); }
    catch (error) { failCritical('Erro no render', error); throw error; }
  };
  renderer.info.autoReset = false;
  quality.igpu = detectIGPU(renderer);
  // lenzo sempre a resolución nativa (nítido en 2K/4K); a escena réndese a unha resolución interna (ver bucle)
  const NATIVE = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(NATIVE);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = quality.high ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 4000);

  const world = await loadWorld(progress);
  if (!ensureOperational()) return;
  const params = new URLSearchParams(location.search);
  let northNotice = '';
  if (params.get('outerDem') === '1') {
    northNotice = 'Franxa norte desactivada: outerDem é unha alternativa experimental non probada con ela.';
  } else if (params.get('north') === '0') {
    northNotice = 'Franxa norte desactivada explicitamente (north=0).';
  } else {
    try {
      const north = await loadNorthStrip(THREE, world, { root: 'work/A3D_NORTH_02/' });
      const b = north.bounds;
      if (!b || ![b.xmin, b.xmax, b.zmin, b.zmax].every(Number.isFinite)
        || b.xmin >= b.xmax || b.zmin >= b.zmax || b.zmin > -(world.H / 2 - 5)) {
        throw new Error('Límites de navegación norte inválidos');
      }
      buildPhotoMarkers([...world.buildings, ...north.markerBuildings], {
        ...world.photoCatalog, photos: [...world.photoCatalog.photos, ...north.photos],
      });
      world.north = north;
      world.heightAt = north.heightAt;
      world.navigationBounds = north.bounds;
      northNotice = north.view.notice;
    } catch (error) {
      console.error('Non se puido cargar a franxa norte', error);
      northNotice = 'Non se puido cargar a franxa norte; mantense o mundo orixinal.';
    }
  }
  if (!ensureOperational()) return;
  if (northNotice) {
    const notice = document.createElement('aside');
    notice.setAttribute('role', 'status');
    notice.style.cssText = 'position:fixed;bottom:0;right:0;z-index:10;max-width:32em;padding:.35em .6em;background:#172016;color:white;font:12px sans-serif';
    notice.textContent = northNotice;
    document.body.appendChild(notice);
  }
  world.uSeason = { value: new THREE.Vector4(0, 1, 0, 0) };
  // calendario do millo (dobre cultivo raigrás + millo): x terra aberta, y crecemento, z restroll, w raigrás
  world.uCrop = { value: new THREE.Vector4(0, 1, 0, 0) };
  world.uMaize = { value: new THREE.Vector2(1, 0) };  // altura relativa, madurez (amarelo)

  progress('Texturas...');
  await initKTX2(renderer);
  if (!ensureOperational()) return;
  const IDS = ['RoofingTiles006', 'Bricks089', 'Bricks100', 'Plaster001', 'Asphalt025C', 'Grass004', 'Ground037', 'Ground067', 'Ground079S', 'Bark014', 'Granite002A'];
  const T = {};
  await Promise.all([
    ...IDS.map(async id => {
      const [c, n] = await Promise.all([loadTex(id + '_Color'), loadTex(id + '_NormalGL', { srgb: false })]);
      T[id] = { c, n };
    }),
    ...['LeafSet024', 'LeafSet019'].map(async id => {
      const [c, o] = await Promise.all([loadTex(id + '_Color'), loadTex(id + '_Opacity', { srgb: false })]);
      T[id] = { c, o };
    }),
  ]);
  if (!ensureOperational()) return;

  if (world.north?.detail) {
    decorateNorth(THREE, world.north, T, buildBuildings);
    const trees = new Float32Array(world.trees.length + world.north.detail.trees.length);
    trees.set(world.trees); trees.set(world.north.detail.trees, world.trees.length);
    world.trees = trees;
  }
  progress('Terreo...');
  const terrain = await buildTerrain(world, T, quality);
  if (!ensureOperational()) return;
  if (world.north) terrain.group.add(world.north.group);
  scene.add(terrain.group);
  if (terrain.valleyOrtho?.ok) {
    document.body.classList.add('valley-ortho-active');
    $('valleyOrthoCredit').classList.remove('hidden');
  }
  if (terrain.outerDem?.ok) {
    camera.far = 8500;
    camera.updateProjectionMatrix();
    document.body.classList.add('outer-dem-active');
    $('outerDemCredit').classList.remove('hidden');
  }
  progress('Estradas...');
  const preparedRoads = await loadRoadGeometry(world, progress);
  if (!ensureOperational()) return;
  let valleyWater, waterOptions;
  try {
    valleyWater = await loadValleyWater(world);
    if (valleyWater.ok) {
      const segments = bridgeSegments(world.props.roads);
      if (!segments.length) throw new Error('Non hai segmentos de ponte');
      waterOptions = { waterBatch: valleyWater.batch, bridgeSegments: segments };
    }
  } catch (error) {
    valleyWater = { ok: false, reason: error instanceof Error ? error.message : 'Erro ao preparar regatos' };
  }
  if (!ensureOperational()) return;
  let roads;
  try {
    roads = buildRoads(world, T, preparedRoads, waterOptions);
  } catch (error) {
    if (!waterOptions) throw error;
    valleyWater = { ok: false, reason: error instanceof Error ? error.message : 'Erro ao construír regatos' };
    waterOptions = undefined;
    roads = buildRoads(world, T, preparedRoads);
  }
  if (!waterOptions) roads.valleyWater = valleyWater;
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('waterLOD') === 'precise') {
    if (roads.valleyWater.ok) {
      try {
        const { lockValleyWaterLod } = await import('./valley-water-lod-lock.mjs');
        roads.valleyWater.preciseLOD = lockValleyWaterLod(world, terrain.lods, waterOptions?.waterBatch);
      } catch (error) {
        roads.valleyWater.preciseLOD = { ok: false, reason: error instanceof Error ? error.message : 'Erro ao cargar LOD da auga' };
      }
    } else roads.valleyWater.preciseLOD = { ok: false, reason: 'A auga do val non está dispoñible' };
  }
  scene.add(roads.group);
  progress('Edificios...');
  const approved = world.photoHouseCatalog?.approved;
  const hasObservedFacade = Array.isArray(approved) && approved.some(spec => spec?.ref === OBSERVED_FACADE.ref);
  let facadeProjection;
  if (hasObservedFacade) {
    const texture = await new THREE.TextureLoader().loadAsync(OBSERVED_FACADE.path);
    texture.colorSpace = THREE.SRGBColorSpace;
    facadeProjection = {texture, ref: OBSERVED_FACADE.ref, edge: OBSERVED_FACADE.edge};
  }
  const pilot = createIsolatedPilot(THREE, world, T, buildBuildings, mergeGeometries, quality.high ? 2 : 4, {tileSize: quality.igpu ? 256 : 128, ...(facadeProjection ? {facadeProjection} : {})});
  const B = pilot.B;
  scene.add(B.group, pilot.before, pilot.after);
  const pilotCanvas = document.createElement('canvas');
  pilotCanvas.width = 512; pilotCanvas.height = 80;
  const pilotContext = pilotCanvas.getContext('2d');
  if (!pilotContext) throw new Error('Canvas context unavailable for pilot label');
  pilotContext.fillStyle = '#101820'; pilotContext.fillRect(0, 0, 512, 80);
  pilotContext.fillStyle = '#ffffff'; pilotContext.font = 'bold 32px sans-serif';
  pilotContext.textAlign = 'center'; pilotContext.textBaseline = 'middle';
  pilotContext.fillText('CASA PILOTO · Foto 2015', 256, 40);
  const pilotLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(pilotCanvas), depthWrite: false, depthTest: true }));
  pilotLabel.position.set(-82.12, 81, -1174.03); pilotLabel.scale.set(15, 2.4, 1);
  scene.add(pilotLabel);
  const pedrouzosTrellis = buildPedrouzosTrellis(THREE, world.heightAt);
  pedrouzosTrellis.visible = true;
  const pedrouzosGardens = buildPedrouzosGardens(THREE, world.heightAt);
  const pedrouzosDecor = new THREE.Group();
  pedrouzosDecor.name = 'pedrouzosDecor';
  pedrouzosDecor.visible = new URLSearchParams(location.search).get('pedrouzosDecor') !== 'off';
  pedrouzosDecor.add(pedrouzosTrellis, pedrouzosGardens);
  scene.add(pedrouzosDecor);
  const baroutaOrnamental = buildBaroutaOrnamental(THREE, world, T);
  scene.add(baroutaOrnamental);
  const excludedHorreos = photoLegacyHorreoExclusions(world);
  const photoAfterProps = {...world.props, horreos: (world.props.horreos || []).filter(h => !excludedHorreos.has(JSON.stringify(h)))};
  const nearMask = makeNearMask(world, B.footprints,
    world.siteCorrections.enabled ? world.siteCorrections.surfaces : [], groundContactOptions(location.search).contactAo ? propFootprints(world.props) : []);
  const afterMask = makeNearMask(world, B.footprints,
    [...(world.siteCorrections.enabled ? world.siteCorrections.surfaces : []), ...pilot.surfaces], groundContactOptions(location.search).contactAo ? propFootprints(photoAfterProps) : []);
  const gc = groundContactOptions(location.search);
  terrain.uniforms.tNear.value = afterMask;
  terrain.uniforms.uContactAo.value = gc.contactAo ? 1 : 0;
  terrain.uniforms.uWallWeeds.value = gc.wallWeeds ? 1 : 0;
  if (houseSurroundingsEnabled(location.search)) {
    try {
      const [{ buildZoneSurroundings }, parcels, overrides] = await Promise.all([
        import('./house-surroundings.mjs'),
        fetch('world/parcels.json').then(r => r.json()),
        fetch('world/house-overrides.json').then(r => (r.ok ? r.json() : {})).catch(() => ({}))]);
      scene.add(buildZoneSurroundings(THREE, { ...world, parcels }, overrides, 'pedrouzos', { bottomAo: gc.surroundingsAo }));
    } catch (error) { console.warn('Contorno de vivendas non dispoñible', error); }
  }
  progress('Hórreos, cruceiros, muros e farolas...');
  const props = buildProps(world, T, B, quality, excludedHorreos);
  pilot.attachProps(props.mats);
  pilot.before.add(props.photoBaseline);
  scene.add(props.group, props.labels, props.landmarkLabels);
  progress('Vexetación...');
  await new Promise(r => setTimeout(r, 0));
  if (!ensureOperational()) return;
  let veg;
  if (new URLSearchParams(location.search).get('scrubPilot') === '1') {
    let scrubPilot;
    try {
      const { loadValleyScrub } = await import('./valley-scrub-load.mjs');
      if (!ensureOperational()) return;
      const result = await loadValleyScrub(world);
      if (!ensureOperational()) return;
      if (result.ok) {
        const combined = new Float32Array(world.bushes.length + result.bushes.length);
        combined.set(world.bushes);
        combined.set(result.bushes, world.bushes.length);
        veg = buildVegetation({ ...world, bushes: combined }, T, quality, renderer);
        scrubPilot = { ok: true, count: result.bushes.length / 6 };
      } else {
        scrubPilot = { ok: false, reason: result.reason };
      }
    } catch (error) {
      scrubPilot = { ok: false, reason: error instanceof Error ? error.message : 'Erro ao preparar mato' };
    }
    if (!ensureOperational()) return;
    if (!veg) veg = buildVegetation(world, T, quality, renderer);
    veg.scrubPilot = scrubPilot;
  } else {
    veg = buildVegetation(world, T, quality, renderer);
  }
  veg.setCover(terrain.uniforms.tCover.value, terrain.uniforms.tLand.value);
  veg.setNear(afterMask);
  scene.add(veg.group);
  let crops = null;
  if (quality.high) {
    progress('Millo...');
    await new Promise(r => setTimeout(r, 0));
    if (!ensureOperational()) return;
    crops = buildCrops(world, terrain.uniforms.tLand.value, { polys: B.footprints, circles: veg.trunks.map(([x, z]) => [x, z, 2.2]) });
    scene.add(crops.group);
  }

  // Coche: na estrada asfaltada máis próxima ao punto de saída
  const nearestRoad = (sx, sz) => {
    let best = null, bd = 1e12;
    for (const r of roads.paved) for (let i = 0; i + 1 < r.p.length; i++) {
      const q = r.p[i], d = (q[0] - sx) ** 2 + (q[1] - sz) ** 2;
      if (d < bd) { bd = d; best = [q[0], q[1], Math.atan2(r.p[i + 1][0] - q[0], r.p[i + 1][1] - q[1])]; }
    }
    return best;
  };
  // Saída: punto da zona (meta.start = [lat, lon]) ou o centro
  const S0 = world.meta.start ? world.toXZ(...world.meta.start) : [0, 0];
  const START = nearestRoad(...S0) || [0, 0, 0];
  const car = buildCar(world, [...B.footprints, ...props.colliders], veg.trunks, START, quality);
  scene.add(car.group);

  const sky = new SkySystem(renderer, scene, world, quality);
  if (terrain.outerDem?.ok) sky.fogDensityScale = 0.2;
  const buildingNightLight = createBuildingNightLight(B.group);
  const terrainNightLight = createBuildingNightLight(terrain.group);
  const decorNightLight = createBuildingNightLight(pedrouzosDecor);
  const setSceneTime = date => {
    sky.setTime(date);
    post.setNight(1 - sky.dayF);
    buildingNightLight.setDayFactor(sky.dayF);
    terrainNightLight.setDayFactor(sky.dayF);
    decorNightLight.setDayFactor(sky.dayF);
    veg.nightLight.setDayFactor(sky.dayF);
    crops?.nightLight.setDayFactor(sky.dayF);
  };
  // Orzamento interno segundo pantalla, calidade e GPU; a excepción A/B só afecta ao repouso da iGPU.
  const budgetPR = () => resolutionBudget({
    width: innerWidth, height: innerHeight, native: NATIVE,
    high: quality.high, igpu: quality.igpu, nativeStill
  });
  const post = createPost(renderer, scene, camera, quality, budgetPR().max);
  const photoWorld = world.north ? {
    ...world, buildings: [...world.buildings, ...world.north.markerBuildings],
    photoCatalog: { ...world.photoCatalog, photos: [...world.photoCatalog.photos, ...world.north.photos] },
  } : world;
  const projectPhotos = createPhotoScreenProjector(THREE, camera, photoWorld, buildPhotoMarkers(photoWorld.buildings, photoWorld.photoCatalog));
  const ui = createUI(photoWorld, world.props.roads, world.props.places || [], {
    projectPhotos: () => projectPhotos(renderer.domElement.getBoundingClientRect()),
  });
  if (northNotice) ui.toast(northNotice);
  if (world.meta.name) document.title = 'Ames 3D — ' + world.meta.name;

  // --- Escena fixa: sen ciclo horario nin estacións. Data e hora da zona (meta.scene) -----
  const SC = { date: '2026-08-05', hour: 11, ...(world.meta.scene || {}) };
  const [sy, sm, sd] = SC.date.split('-').map(Number);
  {
    const doy = (Date.UTC(sy, sm - 1, sd) - Date.UTC(sy, 0, 0)) / 864e5;
    const bump = (c, hw) => { let d = Math.abs(doy - c); d = Math.min(d, 365 - d); return Math.max(0, 1 - (d / hw) ** 2); };
    world.uSeason.value.set(bump(110, 60), bump(205, 75), bump(318, 42), bump(20, 55));
    const ramp = (a, b) => Math.min(1, Math.max(0, (doy - a) / (b - a)));
    const grow = ramp(140, 215) * (1 - ramp(266, 272));
    world.uCrop.value.set(ramp(105, 122) * (1 - ramp(266, 272)), grow,
      ramp(266, 272) * (1 - ramp(292, 315)), doy < 200 ? 1 - ramp(100, 118) : ramp(295, 325));
    world.uMaize.value.set(grow * grow * (3 - 2 * grow), ramp(235, 265));
  }
  setSceneTime(localToUTC(sy, sm, sd, SC.hour));
  const timeControls = createTimeControls({ document, initialDate: SC.date, initialHour: SC.hour, setTime: setSceneTime });
  let starPreview = null;
  if (isStarPreview(location.search)) {
    progress('Cargando estrelas experimentais...');
    try {
      starPreview = await loadStarPreview({ search: location.search, THREE });
      if (!ensureOperational()) return;
      starPreview.group.visible = true;
      scene.add(starPreview.group);
    } catch (error) {
      if (!ensureOperational()) return;
      console.error('Capa de estrelas non dispoñible', error);
      if (starPreview?.group.parent === scene) scene.remove(starPreview.group);
      starPreview = null;
      $('starStatus').textContent = 'Capa de estrelas non dispoñible. O visor continúa sen estrelas.';
    }
    if (!ensureOperational()) return;
    if (starPreview) {
      $('starStatus').textContent = starPreview.bandError
        ? 'Estrelas ata magnitude 6 (PSF e cor B−V); fotografía ESO non dispoñible, banda analítica aproximada. Resplandor artificial aproximado, non medición.'
        : 'Estrelas ata magnitude 6 (PSF e cor B−V); Vía Láctea ESO e atmosfera sensibles á luz lunar. Lúa con fase e posición aproximadas; non efemérides de precisión.';
      if (starPreview.bandError) {
        $('skyPhotoWarning').textContent = 'Fotografía do ceo non dispoñible; amósase unha banda analítica.';
        $('skyPhotoWarning').classList.remove('hidden');
        console.warn('Fotografía galáctica non dispoñible', starPreview.bandError);
      } else {
        $('skyPhotoCredit').classList.remove('hidden');
      }
      $('starPreviewCredit').classList.remove('hidden');
      bindPollutionControl($('pollutionIntensity'), $('pollutionOutput'), starPreview);
      $('pollutionControl').classList.remove('hidden');
      bindConstellationsControl($('constellationsToggle'), $('constellationsStatus'), starPreview);
      if (starPreview.constellationsError) console.error('Constelacións non dispoñibles', starPreview.constellationsError);
      $('constellationsControl').classList.remove('hidden');
    }
  }
  car.setLights(false);

  // --- Modo de navegación: 'voo' (rato, tipo Google Earth) ou 'coche' -----------------
  const streetBtn = $('streetBtn'), returnFlightBtn = $('returnFlightBtn');
  const syncStreetControls = mode => {
    streetBtn.disabled = mode === 'street';
    streetBtn.classList.toggle('on', mode === 'selecting');
    streetBtn.setAttribute('aria-pressed', String(mode === 'selecting'));
    streetBtn.textContent = mode === 'selecting' ? 'Escolle punto…' : mode === 'street' ? 'Cámara situada' : 'Situar cámara';
    returnFlightBtn.classList.toggle('hidden', mode === 'flight');
    returnFlightBtn.textContent = mode === 'street' ? 'Volver ao voo' : 'Cancelar selección';
    document.body.classList.toggle('street-selecting', mode === 'selecting');
    document.body.classList.toggle('street-camera', mode === 'street');
  };
  const explore = createExplore(camera, renderer.domElement, world, scene, B.footprints, syncStreetControls, message => ui.toast(message));
  let navMode = 'voo';
  let benchmark = null;
  const benchmarkLocked = () => {
    if (!benchmark?.active) return false;
    ui.toast('A navegación está bloqueada durante a proba FPS.');
    return true;
  };
  let first = true, lunarLabel = '';
  const setNav = m => {
    if (benchmarkLocked()) return;
    if (explore.streetMode !== 'flight') explore.returnToFlight();
    navMode = m;
    explore.enable(m === 'voo');
    $('hud').classList.toggle('hidden', m === 'voo');
    $('navBtn').textContent = m === 'voo' ? 'Conducir (M)' : 'Voar (M)';
    document.body.classList.toggle('voo', m === 'voo');
    if (m === 'coche') {
      // o coche aparece na estrada máis próxima ao punto que se estaba a mirar
      const t = explore.controls.target, r = nearestRoad(t.x, t.z);
      if (r) car.teleport(...r);
      first = true;
    } else {
      const st = car.state;
      explore.controls.target.set(st.x, car.group.position.y, st.z);
      explore.controls.update();
    }
    ui.toast(m === 'voo' ? 'Modo voo: arrastra co rato' : 'Modo coche');
  };
  syncStreetControls(explore.streetMode);
  const viewSel = $('viewSel');
  const hamletCatalog = [...buildHamletCatalog(world.props.places), ...(world.north ? [world.north.view] : [])];
  const lookupView = id => catalogEntry(id) || hamletCatalog.find(v => v.id === id) || null;
  let manifest = null;
  let manifestPromise = null;
  let committedView = '';
  let selectionRequest = 0;
  let appliedViewId = 'startup';
  let infoOpen = localStorage.getItem('ames-view-info') === '1';
  let helpWasVisible = false;
  const viewInfoPanel = $('viewInfoPanel');
  const viewInfoBtn = $('viewInfoBtn');
  const setAppliedView = id => {
    const resolvedId = lookupView(id) || viewProvenance(id) ? id : 'startup';
    const data = lookupView(resolvedId)?.provenance || viewProvenance(resolvedId);
    appliedViewId = resolvedId;
    const entry = lookupView(resolvedId);
    const label = entry?.label || 'Inicio seguro';
    $('viewInfoHeading').textContent = `Sobre esta vista — ${label}`;
    $('viewInfoSource').textContent = data.source;
    $('viewInfoId').textContent = data.reference;
    $('viewInfoKnown').textContent = data.known;
    $('viewInfoLimit').textContent = data.limit;
    $('viewInfoDate').textContent = data.date || 'Non consta nos metadatos locais.';
  };
  const setInfoOpen = (open, restoreHelp = true, captureHelpState = true) => {
    infoOpen = !!open;
    viewInfoPanel.classList.toggle('hidden', !infoOpen);
    viewInfoBtn.classList.toggle('on', infoOpen);
    viewInfoBtn.setAttribute('aria-expanded', String(infoOpen));
    localStorage.setItem('ames-view-info', infoOpen ? '1' : '0');
    if (infoOpen) {
      if (captureHelpState) helpWasVisible = !$('help').classList.contains('hidden');
      $('help').classList.add('hidden');
      $('helpBtn').classList.remove('on');
    } else if (restoreHelp && helpWasVisible) {
      $('help').classList.remove('hidden');
      $('helpBtn').classList.add('on');
      helpWasVisible = false;
    }
  };
  viewInfoBtn.onclick = () => setInfoOpen(!infoOpen);
  $('viewInfoClose').onclick = () => {
    setInfoOpen(false);
    ($('moreMenu').open ? viewInfoBtn : $('moreSummary')).focus();
  };
  setAppliedView('startup');
  if (viewSel) viewSel.disabled = true;
  $('navBtn').onclick = () => setNav(navMode === 'voo' ? 'coche' : 'voo');
  streetBtn.onclick = () => {
    if (benchmarkLocked()) return;
    if (explore.streetMode === 'selecting') {
      explore.cancelStreetSelection();
      ui.toast('Selección cancelada; vista aérea restaurada.');
      return;
    }
    if (navMode !== 'voo') setNav('voo');
    if (explore.beginStreetSelection()) ui.toast('Move o cursor sobre terreo ou vía e fai clic. Esc cancela.');
  };
  returnFlightBtn.onclick = () => {
    if (benchmarkLocked()) return;
    if (explore.streetMode === 'selecting') {
      explore.cancelStreetSelection();
      ui.toast('Selección cancelada; vista aérea restaurada.');
    } else if (explore.returnToFlight()) ui.toast('Vista aérea anterior restaurada.');
  };
  // --- Selector de vistas nomeadas (Ames 3D v2, catálogo pechado) --------------------
  // Un id válido do catálogo resólvese a unha pose exacta do manifesto e reflíctese na URL
  // sen recargar. Id descoñecido, ausente ou fallo de carga: inicio seguro, sen promesas
  // rexeitadas sen tratar. Non se chama perf.setView (ocultaría os paneis do Catastro sen
  // sincronizar o botón de parcelas): reutilízase a resolución de poses vía perf.loadManifest.
  const placeFixedView = fixedView => {
    const [x, z] = world.toXZ(fixedView.lat, fixedView.lon);
    return explore.placeKnownView({ x, z, eyeHeight: fixedView.eyeHeight, yaw: fixedView.yaw, pitch: fixedView.pitch });
  };
  const selectView = id => {
    if (benchmarkLocked()) { if (viewSel) viewSel.value = committedView; return; }
    if (!lookupView(id)) { if (viewSel) viewSel.value = committedView; return; }
    const request = ++selectionRequest;
    if (navMode !== 'voo') setNav('voo'); // desde coche: só cambia de modo, non teletransporta o coche
    const entry = lookupView(id);
    if (!entry) { if (viewSel) viewSel.value = committedView; return; }
    cad?.select?.(null); // pecha a ficha de parcela sen tocar o estado da capa/etiquetas
    const applyPose = pose => {
      if (request !== selectionRequest) return; // descarta respostas atrasadas dunha selección anterior
      if (!pose) { // manifesto ausente/mal formado: inicio seguro + aviso + revertir
        explore.lookAt(START[0], START[1], START[2] + Math.PI * 0.15, 260, 0.6);
        setAppliedView('startup');
        if (viewSel) viewSel.value = committedView;
        ui.toast('Vista non dispoñible: mantense o inicio seguro');
        return;
      }
      explore.lookAt(pose.x, pose.z, pose.h, pose.dist, pose.elev);
      setAppliedView(id);
      committedView = id;
      if (viewSel) viewSel.value = id;
      history.replaceState(history.state, '', updateViewerParam(location.href, 'view', id));
    };
    if (entry.fixedView) {
      const result = placeFixedView(entry.fixedView);
      if (!result.placed) {
        if (viewSel) viewSel.value = committedView;
        ui.toast('Vista non dispoñible: mantense a vista anterior');
        return;
      }
      setAppliedView(id);
      committedView = id;
      if (viewSel) viewSel.value = id;
      history.replaceState(history.state, '', updateViewerParam(location.href, 'view', id));
      return;
    }
    if (entry.pose) { applyPose(entry.pose); return; }
    loadManifest()
      .then(m => { manifest = m; })
      .catch(e => { console.warn('E0 manifest non dispoñible:', e); })
      .then(() => {
        applyPose(resolveLocalPose(findManifestView(manifest, entry.manifestId), world.toXZ));
      });
  };
  const setPhotoComparison = value => {
    pilot.setAfter(value);
    const mask = pilot.isAfter ? afterMask : nearMask;
    terrain.uniforms.tNear.value = mask;
    veg.setNear(mask);
  };
  if (viewSel) {
    for (const v of hamletCatalog) {
      const opt = document.createElement('option');
      opt.value = v.id; opt.textContent = v.label;
      viewSel.appendChild(opt);
    }
    viewSel.addEventListener('change', () => selectView(viewSel.value));
    viewSel.addEventListener('keydown', e => {
      if (e.code === 'Escape') { viewSel.blur(); }
    });
  }

  const toggleQuality = () => {
    if (benchmarkLocked()) return;
    const next = quality.high ? 'low' : 'high';
    localStorage.setItem('ames-q', next);
    ui.toast('Cambiando a calidade ' + (next === 'low' ? 'baixa' : 'alta') + '...');
    setTimeout(() => { if (ensureOperational()) location.href = updateViewerParam(location.href, 'q', next); }, 50);
  };
  $('qualBtn').textContent = 'Calidade: ' + (quality.high ? 'alta' : 'baixa');
  $('qualBtn').onclick = e => { e.currentTarget.blur(); toggleQuality(); };

  // --- Teclado ---------------------------------------------------------------------
  const K = {};
  addEventListener('keydown', e => {
    if (criticalFailure) return;
    if (benchmark?.active) {
      if (['KeyM', 'KeyR', 'KeyQ', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      return;
    }
    if (e.code === 'Escape' && explore.streetMode === 'selecting') {
      explore.cancelStreetSelection();
      ui.toast('Selección cancelada; vista aérea restaurada.');
      e.preventDefault();
      return;
    }
    if (e.isComposing || e.target.closest?.('input, select, textarea, button, summary, a, [contenteditable="true"]')) return;
    K[e.code] = true;
    if (e.code === 'KeyM') setNav(navMode === 'voo' ? 'coche' : 'voo');
    if (e.code === 'KeyC' && navMode === 'coche') car.cycleCamera();
    if (e.code === 'KeyT') $('timePanel').classList.toggle('hidden');
    if (e.code === 'KeyH') $('helpBtn').click();
    if (e.code === 'KeyL') { props.labels.visible = !props.labels.visible; ui.toast(props.labels.visible ? 'Etiquetas: si' : 'Etiquetas: non'); }
    if (e.code === 'KeyR') {
      car.teleport(...START);
      if (navMode === 'voo') explore.lookAt(START[0], START[1], START[2]);
      ui.toast('Volta ao inicio');
    }
    if (e.code === 'KeyQ') toggleQuality();
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  });
  addEventListener('keyup', e => { if (!criticalFailure) K[e.code] = false; });
  $('qualTxt').textContent = quality.high ? 'alta' : 'baixa';

  addEventListener('resize', () => {
    if (!ensureOperational()) return;
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight); post.setSize(innerWidth, innerHeight);
  });

  // --- Exportación glTF da contorna do coche -------------------------------------
  const view = () => navMode === 'voo' ? explore.state() : car.state;
  $('exportBtn').onclick = () => exportGLB(scene, view(), 400, { terrain, B, props, veg, roads }, ui);

  // --- Capa do Catastro (parcelas, ficha, buscador) ---------------------------------
  const cad = await createCadastre({ world, scene, camera, dom: renderer.domElement, explore, B, ui,
    ensureVoo: () => {
      if (navMode !== 'voo') setNav('voo');
      else if (explore.streetMode !== 'flight') explore.returnToFlight();
    } });
  if (!ensureOperational()) return;

  // --- Bucle ------------------------------------------------------------------------
  const clock = new THREE.Clock();
  const focus = new THREE.Vector3();
  let frames = 0, fpsT = 0;
  // Resolución interna adaptativa en movemento (baixa se non se chega a ~38 fps, sobe se sobra) e,
  // coa cámara quieta, refinado ao límite da iGPU ou á resolución nativa noutras GPU.
  let { max: PR_MAX, min: PR_MIN, still: PR_STILL } = budgetPR();
  let pr = PR_MAX, cur = pr, dynF = 0, dynT = -4, still = 0;
  const setPR = p => { if (Math.abs(p - cur) > 1e-3) { cur = p; post.setPixelRatio(p); } };
  const lastM = new Float32Array(16);
  const camMoved = () => {
    const e = camera.matrixWorld.elements; let d = 0;
    for (let i = 0; i < 16; i++) { d += Math.abs(e[i] - lastM[i]); lastM[i] = e[i]; }
    return d > 1e-4;
  };
  addEventListener('resize', () => { if (!ensureOperational()) return; ({ max: PR_MAX, min: PR_MIN, still: PR_STILL } = budgetPR()); pr = PR_MAX; cur = -1; setPR(pr); });
  $('loading').remove();
  // axuda pechada por defecto; o estado lémbrase entre sesións
  const setHelp = v => {
    if (v && infoOpen) setInfoOpen(false, false);
    $('help').classList.toggle('hidden', !v); $('helpBtn').classList.toggle('on', v);
    localStorage.setItem('ames-help', v ? '1' : '0');
  };
  const toggleHelp = () => setHelp($('help').classList.contains('hidden'));
  $('helpBtn').onclick = e => { e.currentTarget.blur(); toggleHelp(); };
  const helpWasPreferredOpen = localStorage.getItem('ames-help') === '1';
  setInfoOpen(infoOpen, false, false);
  if (infoOpen) helpWasVisible = helpWasPreferredOpen;
  else setHelp(helpWasPreferredOpen);
  const benchmarkRuntimeSnapshot = () => createBenchmarkRuntimeSnapshot({
    userAgent: navigator.userAgent, search: location.search, sky, starPreview, north: world.north,
  });
  const perf = createPerf({ renderer, world, explore, quality, getNavMode: () => navMode, setNavMode: setNav,
    getRuntimeState: benchmarkRuntimeSnapshot,
    getInternalRenderSize: () => [post.composer.readBuffer.width, post.composer.readBuffer.height] });
  const lockedButtons = [$('navBtn'), streetBtn, returnFlightBtn, viewSel,
    $('qualBtn'), $('civilTimeBtn')].filter(Boolean);
  const lockedRegions = [$('searchBox'), $('civilTimePanel')];
  const benchmarkProfile = typeof params === 'undefined' ? null : params.get('benchmark');
  const edgeProfile = benchmarkProfile === 'edge' || benchmarkProfile === 'edge-north';
  const northProfile = benchmarkProfile === 'edge-north';
  $('benchmarkStart').textContent = `Proba de rendemento (${northProfile ? 24 : 72} s)`;
  let benchmarkLocks = null;
  const refreshBenchmark = message => {
    const active = benchmark.active;
    const ready = !!benchmark.result && !active;
    $('benchmarkStart').disabled = active;
    $('benchmarkTools').hidden = !active && !ready;
    $('benchmarkCancel').hidden = !active;
    $('benchmarkCancel').disabled = !active;
    $('benchmarkSave').hidden = !ready;
    $('benchmarkSave').disabled = !ready;
    if (active && !benchmarkLocks) {
      benchmarkLocks = {
        buttons: lockedButtons.map(element => [element, element.disabled]),
        regions: lockedRegions.map(element => [element, element.inert]),
      };
      ++selectionRequest;
      if (viewSel) viewSel.value = committedView;
      for (const key of Object.keys(K)) K[key] = false;
      explore.enable(true); // clear an in-flight flyTo without replacing enabled controls
      explore.controls.enabled = false;
      for (const [element] of benchmarkLocks.buttons) element.disabled = true;
      for (const [element] of benchmarkLocks.regions) element.inert = true;
    } else if (!active && benchmarkLocks) {
      for (const [element, disabled] of benchmarkLocks.buttons) element.disabled = disabled;
      for (const [element, inert] of benchmarkLocks.regions) element.inert = inert;
      benchmarkLocks = null;
    }
    if (message) {
      $('benchmarkStatus').textContent = message;
      ui.toast(message);
    }
  };
  const reportBenchmarkError = error => {
    console.error('Erro na proba FPS:', error);
    refreshBenchmark(`Erro na proba FPS: ${error.message}`);
  };
  benchmark = createVillageBenchmark({
    perf,
    ...(northProfile && world.north ? {
      route: [{ village: 'Franxa norte', ...world.north.view.pose }], routeId: 'north-v1',
    } : {}),
    capturePose: () => ({ position: camera.position.clone(), target: explore.controls.target.clone(),
      controlsEnabled: explore.controls.enabled }),
    restorePose: pose => {
      camera.position.copy(pose.position);
      explore.controls.target.copy(pose.target);
      camera.lookAt(explore.controls.target);
      explore.controls.update();
      explore.controls.enabled = pose.controlsEnabled;
    },
    isFlightReady: () => navMode === 'voo' && explore.streetMode === 'flight',
    setPose: pose => { explore.lookAt(pose.x, pose.z, pose.h, pose.dist, pose.elev); explore.controls.update(); },
    pilot: { get isAfter() { return pilot.isAfter; }, setAfter: value => setPhotoComparison(value) },
    getVisibility: () => document.visibilityState,
    now: () => performance.now(),
    notify: message => refreshBenchmark(message),
  });
  $('benchmarkStart').onclick = () => {
    if (!ensureOperational()) return;
    try {
      if (edgeProfile) assertEdgeBenchmarkReady(benchmarkRuntimeSnapshot());
      benchmark.start();
    } catch (error) { reportBenchmarkError(error); }
  };
  $('benchmarkCancel').onclick = () => {
    return benchmark.cancel().catch(reportBenchmarkError);
  };
  $('benchmarkSave').onclick = () => {
    try { benchmark.download(); } catch (error) { reportBenchmarkError(error); }
  };
  document.addEventListener('visibilitychange', () => {
    if (benchmark.active && document.visibilityState !== 'visible') benchmark.tick(performance.now()).catch(reportBenchmarkError);
  });
  if (edgeProfile) {
    try {
      assertEdgeBenchmarkReady(benchmarkRuntimeSnapshot());
      refreshBenchmark('Edge preparado · 5070 estrelas · norte cargado.');
    } catch (error) {
      refreshBenchmark(`Edge requerido: ${error.message}`);
    }
  } else refreshBenchmark();
  const loadManifest = () => {
    if (!manifestPromise) {
      const request = perf.loadManifest().then(data => (manifest = data));
      const retryable = request.catch(error => {
        if (manifestPromise === retryable) manifestPromise = null;
        throw error;
      });
      manifestPromise = retryable;
    }
    return manifestPromise;
  };
  window.__ames = { scene, renderer, camera, sky, post, terrain, B, props, roads, veg, crops, car, world, textures: T, explore, ui, setNav, cad, perf, benchmark, benchmarkRuntimeSnapshot, isolatedPilot: pilot, get appliedViewId() { return appliedViewId; } };
  window.__amesPerf = perf;
  performance.mark('ames-ready');
  loadManifest().catch(e => {
    console.warn('E0 manifest non dispoñible:', e);
  });
  setNav('voo');
  // Vista inicial: id válido do catálogo restaura a súa pose; o resto cae no inicio seguro.
  const requestedView = new URLSearchParams(location.search).get('view');
  const initialView = hamletCatalog.some(v => v.id === requestedView) ? requestedView : goToView(location.search);
  const startupPose = () => {
    explore.lookAt(START[0], START[1], START[2] + Math.PI * 0.15, 260, 0.6);
    setAppliedView('startup');
  };
  if (viewSel) viewSel.value = lookupView(initialView) ? initialView : '';
  if (lookupView(initialView)) {
    const entry = lookupView(initialView);
    if (entry.fixedView) {
      startupPose();
      const result = placeFixedView(entry.fixedView);
      if (result.placed) {
        setAppliedView(initialView);
        committedView = initialView;
      } else {
        if (viewSel) viewSel.value = '';
        const url = new URL(location.href);
        url.searchParams.delete('view');
        history.replaceState(history.state, '', url.href);
        ui.toast('Vista non dispoñible: mantense o inicio seguro');
      }
      if (viewSel) viewSel.disabled = false;
    } else if (entry.pose) {
      explore.lookAt(entry.pose.x, entry.pose.z, entry.pose.h, entry.pose.dist, entry.pose.elev);
      setAppliedView(initialView);
      committedView = initialView;
      if (viewSel) viewSel.disabled = false;
    } else {
      startupPose(); // inicio seguro inmediato, sen agardar á rede
      const startupRequest = selectionRequest; // xeración do arranque: se o usuario escolle mentres carga, descártase
      loadManifest()
        .then(m => { manifest = m; })
        .catch(e => { console.warn('E0 manifest non dispoñible:', e); })
        .then(() => {
          if (startupRequest !== selectionRequest) return; // unha selección do usuario xa decidiu a vista: non pisotear
          const pose = resolveLocalPose(findManifestView(manifest, entry.manifestId), world.toXZ);
          if (pose) {
            explore.lookAt(pose.x, pose.z, pose.h, pose.dist, pose.elev);
            setAppliedView(initialView);
            committedView = initialView;
          } else if (viewSel) viewSel.value = '';
        })
        .finally(() => {
          if (!viewSel) return;
          const saved = benchmarkLocks?.buttons.find(([element]) => element === viewSel);
          if (saved) saved[1] = false; // desbloquear ao rematar, non durante a proba
          else viewSel.disabled = false;
        });
    }
  } else {
    startupPose();
    if (viewSel) viewSel.disabled = false;
  }
  const renderFrame = () => {
    if (!ensureOperational()) return;
    const timeChange = timeControls.applyPending();
    if (!ensureOperational()) return;
    const frameStartMs = performance.now();
    const raw = clock.getDelta(), dt = Math.min(raw, 0.05);
    if (benchmark.active) benchmark.tick(frameStartMs).catch(reportBenchmarkError);
    const perfFrame = perf.beginFrame(raw, frameStartMs);
    if (navMode === 'coche') {
      car.update(dt, K);
      car.camera(camera, dt, first);
      focus.set(car.state.x, car.group.position.y, car.state.z);
    } else {
      car.update(dt, {});
      explore.update(dt, benchmark.active ? {} : K);
      focus.copy(explore.controls.target);
    }
    first = false;
    if (!ensureOperational()) return;
    sky.update(camera, focus, navMode === 'coche' && Math.abs(car.state.v) > 0.05);
    if (!ensureOperational()) return;
    starPreview?.sync(sky.date, camera.position, sky.sunDir, world, sky.moon);
    if (sky.moon) {
      const label = `Lúa: ${Math.round(sky.moon.illumination * 100)}% iluminada · altura ${(sky.moon.altitudeRad * 180 / Math.PI).toFixed(1)}° · aproximación sen eclipses.`;
      if (label !== lunarLabel) { $('lunarStatus').textContent = label; lunarLabel = label; }
    }
    car.setLights(false);
    veg.update(camera.position);
    props.updateLandmarkLabels(camera.position);
    if (crops) crops.update(camera.position);
    const renderStartMs = performance.now();
    perf.beginRender(perfFrame);
    post.render(dt);
    if (!ensureOperational()) return;
    timeControls.confirmApplied(timeChange);
    const renderSubmitMs = performance.now() - renderStartMs;
    perf.endRender(perfFrame);
    cad.update(dt);

    ui.update(dt, view());
    frames++; fpsT += dt;
    if (fpsT > 1) { $('fps').textContent = Math.round(frames / fpsT) + ' fps' + (cur < NATIVE - 1e-3 ? ` · ${Math.round(cur / NATIVE * 100)}%` : ''); frames = 0; fpsT = 0; }
    // Quieta 0.3 s -> límite de repouso; ao moverse, volta á resolución adaptativa.
    if (camMoved()) { still = 0; setPR(pr); } else if ((still += raw) > 0.3) {
      setPR(PR_STILL); dynF = 0; dynT = Math.min(dynT, 0);
      perf.endFrame(perfFrame, raw, renderSubmitMs, performance.now());
      return;
    }
    dynF++; dynT += raw;
    if (raw > 0.5) { dynF = 0; dynT = Math.min(dynT, 0); } // pestana oculta ou pausa: non contar
    else if (dynT > 1.5) {
      const f = dynF / dynT;
      if (f < 38 && pr > PR_MIN) pr = Math.max(PR_MIN, pr - (f < 25 ? 0.15 : 0.05));
      else if (f > 52 && pr < PR_MAX) pr = Math.min(PR_MAX, pr + 0.05);
      setPR(pr);
      dynF = 0; dynT = 0;
    } else if (dynT < 0) dynF = 0;
    perf.endFrame(perfFrame, raw, renderSubmitMs, performance.now());
  };
  if (!ensureOperational()) return;
  renderer.setAnimationLoop(() => {
    inAnimationFrame = true;
    try { if (ensureOperational()) renderFrame(); }
    catch (error) { failCritical('Erro gráfico crítico', error); }
    finally { inAnimationFrame = false; }
  });
}

// Máscara a 1 m/px arredor das casas: R = sombra de contacto (pegada esvaecida ~2 m),
// G = entorno de ~10 m (xardíns, curros) onde non vai sotobosque
// A = pegada (+ hórreos/muros de props) esvaecida ~1.5 m: AO de contacto e franxa de maleza no pé do muro
function makeNearMask(world, footprints, hardstanding = [], propPolys = []) {
  const w = Math.ceil(world.W), h = Math.ceil(world.H);
  const layer = (blur, halo, extra = []) => {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const src = document.createElement('canvas'); src.width = w; src.height = h;
    const s = src.getContext('2d');
    s.fillStyle = s.strokeStyle = '#fff'; s.lineJoin = 'round'; s.lineWidth = halo * 2;
    for (const p of [...footprints, ...extra]) {
      s.beginPath();
      p.forEach(([x, z], i) => (i ? s.lineTo : s.moveTo).call(s, x + world.W / 2, z + world.H / 2));
      s.closePath(); s.fill(); if (halo) s.stroke();
    }
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    c.filter = `blur(${blur}px)`; c.drawImage(src, 0, 0);
    return c.getImageData(0, 0, w, h).data;
  };
  const ao = layer(1.5, 0), gd = layer(3, 10), cw = layer(0.8, 0, propPolys);
  const d = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = ao[i * 4]; d[i * 4 + 1] = gd[i * 4 + 1]; d[i * 4 + 3] = cw[i * 4];
  }
  for (const surface of hardstanding) {
    const points = surface.polygon.map(([x, z]) => [x + world.W / 2, z + world.H / 2]);
    const x0 = Math.max(0, Math.floor(Math.min(...points.map(point => point[0]))));
    const x1 = Math.min(w, Math.ceil(Math.max(...points.map(point => point[0]))) + 1);
    const z0 = Math.max(0, Math.floor(Math.min(...points.map(point => point[1]))));
    const z1 = Math.min(h, Math.ceil(Math.max(...points.map(point => point[1]))) + 1);
    if (x1 <= x0 || z1 <= z0) continue;
    const surfaceCanvas = document.createElement('canvas');
    surfaceCanvas.width = x1 - x0; surfaceCanvas.height = z1 - z0;
    const surfaceContext = surfaceCanvas.getContext('2d', { willReadFrequently: true });
    surfaceContext.fillStyle = '#fff';
    surfaceContext.beginPath();
    points.forEach(([x, z], index) =>
      (index ? surfaceContext.lineTo : surfaceContext.moveTo).call(surfaceContext, x - x0, z - z0));
    surfaceContext.closePath(); surfaceContext.fill();
    const mask = surfaceContext.getImageData(0, 0, surfaceCanvas.width, surfaceCanvas.height).data;
    for (let row = 0; row < surfaceCanvas.height; row++) for (let column = 0; column < surfaceCanvas.width; column++) {
      const alpha = mask[(row * surfaceCanvas.width + column) * 4 + 3];
      const index = ((z0 + row) * w + x0 + column) * 4 + 2;
      d[index] = Math.max(d[index], alpha);
    }
  }
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

// Exporta a unha .glb a área arredor do coche con materiais PBR simples
async function exportGLB(scene, st, R, parts, ui) {
  ui.toast('Exportando...');
  await new Promise(r => setTimeout(r, 30));
  const out = new THREE.Scene();
  const inR = (sph) => Math.hypot(sph.center.x - st.x, sph.center.z - st.z) < R + sph.radius;
  const ox = st.x, oz = st.z;
  const simple = (src, colorAttr) => {
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) if (src.attributes[k]) g.setAttribute(k, src.attributes[k].clone());
    if (src.index) g.setIndex(src.index.clone());
    if (colorAttr && src.attributes[colorAttr]) g.setAttribute('color', src.attributes[colorAttr].clone());
    else if (src.attributes.color) g.setAttribute('color', src.attributes.color.clone());
    return g;
  };
  const add = (mesh, mat, colorAttr) => {
    mesh.updateWorldMatrix(true, false);
    const g = simple(mesh.geometry, colorAttr);
    g.applyMatrix4(mesh.matrixWorld);
    g.translate(-ox, 0, -oz);
    g.computeBoundingSphere();
    out.add(new THREE.Mesh(g, mat));
  };
  const wsph = m => { m.geometry.computeBoundingSphere(); m.updateWorldMatrix(true, false); return m.geometry.boundingSphere.clone().applyMatrix4(m.matrixWorld); };

  const matCache = new Map();
  for (const lod of parts.terrain.lods) {
    const m = lod.levels[0].object;
    if (!inR(wsph(m))) continue;
    if (!matCache.has(m.material)) matCache.set(m.material, new THREE.MeshStandardMaterial({ map: m.material.map, roughness: 0.95 }));
    add(m, matCache.get(m.material));
  }
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  for (const m of parts.B.group.children) {
    if (!inR(wsph(m))) continue;
    const isRoof = !!m.geometry.attributes.aRC;
    add(m, isRoof ? roofMat : wallMat, isRoof ? 'aRC' : 'aC');
  }
  for (const m of parts.roads.group.children) {
    add(m, new THREE.MeshStandardMaterial({ color: m.material.color && m.material.color.getHex() !== 0xffffff ? m.material.color : 0x3a3a3a, roughness: 0.9 }));
  }
  for (const m of parts.props.group.children) {
    if (!m.isMesh) continue;
    add(m, m.material.clone());
  }
  for (const near of parts.veg.nearIn(st.x, st.z, R)) {
    for (const m of near.children) {
      if (!inR(wsph(m))) continue;
      const mat = new THREE.MeshStandardMaterial({ map: m.material.map, vertexColors: true, alphaTest: m.material.alphaTest, side: m.material.side, roughness: 0.85 });
      add(m, mat);
    }
  }
  const ex = new GLTFExporter();
  const glb = await ex.parseAsync(out, { binary: true, maxTextureSize: 2048 });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  a.download = `ames_${Math.round(st.x)}_${Math.round(st.z)}.glb`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  ui.toast('Exportado ' + a.download);
}

main().catch(error => failCritical('Erro durante a inicialización', error));
