const CATALOG = 'data/stars/hyg-v41-mag6-color.json';
const GALAXY = 'data/stars/milky-way-eso-2048.jpg';
const CIVIL = Math.sin(6 * Math.PI / 180);
const ASTRONOMICAL = Math.sin(18 * Math.PI / 180);

export function isStarPreview(search) {
  const stars = new URLSearchParams(search).get('stars');
  return stars === null || stars === 'preview';
}

export async function loadStarPreview({ search, THREE, fetchImpl = globalThis.fetch, loadTexture = url => new THREE.TextureLoader().loadAsync(url), createField, createBand, createPollution, createConstellations }) {
  if (!isStarPreview(search)) return null;
  let data;
  try {
    const response = await fetchImpl(CATALOG);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    throw new Error('Non se puido cargar o catálogo experimental de estrelas', { cause: error });
  }
  if (!createField) ({ createStarField: createField } = await import('./star-field.mjs?catalog=mag6-color'));
  let bandError = null;
  if (!createBand) {
    const { createMilkyWay, prepareMilkyWayTexture } = await import('./milky-way.mjs');
    createBand = async three => {
      let texture;
      try {
        texture = prepareMilkyWayTexture(three, await loadTexture(GALAXY));
      } catch (error) {
        bandError = error instanceof Error ? error : new Error('Non se puido cargar a fotografía ESO', { cause: error });
        return createMilkyWay(three);
      }
      return createMilkyWay(three, texture);
    };
  }
  if (!createPollution) ({ createLightPollution: createPollution } = await import('./light-pollution.mjs'));
  const field = createField(THREE, data);
  const band = await createBand(THREE);
  const pollution = createPollution(THREE);
  const group = new THREE.Group();
  group.visible = false;
  field.group.visible = true;
  band.group.visible = true;
  pollution.group.visible = true;
  group.add(field.group, band.group, pollution.group);
  let constellations = null;
  let constellationsError = null;
  try {
    const [lines, names] = await Promise.all(['constellations.lines.json', 'constellations.json'].map(async name => {
      const response = await fetchImpl(`data/stars/${name}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${name}`);
      return response.json();
    }));
    if (!createConstellations) ({ createConstellations } = await import('./constellations.mjs'));
    constellations = createConstellations(THREE, lines, names);
    constellations.group.visible = false;
    group.add(constellations.group);
  } catch (error) {
    constellationsError = error;
  }
  let previous;
  let strength = 0;
  return {
    group,
    bandError,
    constellationsError,
    get constellationsAvailable() { return constellations !== null; },
    setConstellationsVisible(value) {
      if (typeof value !== 'boolean') throw new TypeError('visibilidade inválida');
      if (constellations) constellations.setVisible(value);
    },
    setPollutionIntensity(value) {
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError('intensidade debe estar en [0, 1]');
      }
      strength = value;
    },
    sync(date, position, sunDir, world, moon = null) {
      const moonlight = moon === null ? 0 : moon.lightFactor;
      if (!Number.isFinite(moonlight) || moonlight < 0 || moonlight > 1) throw new RangeError('Luz lunar inválida');
      field.setCameraPosition(position);
      band.setCameraPosition(position);
      pollution.setCameraPosition(position);
      constellations?.setCameraPosition(position);
      const timestamp = date.getTime();
      if (!previous || previous.timestamp !== timestamp ||
          Math.hypot(position.x - previous.x, position.y - previous.y, position.z - previous.z) >= 25) {
        const latitude = world.LATC - position.z / 110540;
        const longitude = world.LONC + position.x / (111320 * Math.cos(world.LATC * Math.PI / 180));
        field.setInstant(date, latitude, longitude);
        band.setInstant(date, latitude, longitude);
        constellations?.setInstant(date, latitude, longitude);
        previous = { timestamp, x: position.x, y: position.y, z: position.z };
      }
      const t = Math.max(0, Math.min(1, (-sunDir.y - CIVIL) / (ASTRONOMICAL - CIVIL)));
      const opacity = t * t * (3 - 2 * t);
      pollution.setNightOpacity(opacity);
      pollution.setIntensity(strength);
      const starOpacity = opacity * (1 - 0.6 * strength) * (1 - 0.48 * moonlight);
      field.setOpacity(starOpacity);
      band.setOpacity(starOpacity * (1 - 0.72 * moonlight));
      constellations?.setOpacity(starOpacity);
    },
  };
}

export function bindConstellationsControl(input, status, preview) {
  input.checked = false;
  input.disabled = !preview.constellationsAvailable;
  status.textContent = input.disabled ? 'Constelacións non dispoñibles' : '';
  input.addEventListener('change', () => preview.setConstellationsVisible(input.checked));
}

export function bindPollutionControl(input, output, preview) {
  input.addEventListener('input', () => {
    const value = input.valueAsNumber;
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    preview.setPollutionIntensity(value / 100);
    output.textContent = value === 0 ? '0% (desactivado)' : `${value}%`;
  });
}
