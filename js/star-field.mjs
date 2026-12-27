import { starDirectionFromJ2000 } from './star-astronomy.mjs';

const RADIUS = 1000;

// Aproximación visual de tres bandas de Planck, non filtros fotométricos reais.
const WAVELENGTHS = [610e-9, 550e-9, 460e-9];
function planck(wavelength, temperature) {
  return 1 / (wavelength ** 5 * Math.expm1(0.01438777 / (wavelength * temperature)));
}
const WHITE_REFERENCE = WAVELENGTHS.map(wavelength => planck(wavelength, 6500));

function starColor(ci) {
  if (ci == null) return [1, 1, 1];
  if (!Number.isFinite(ci) || ci < -0.5 || ci > 4) {
    throw new RangeError('índice de cor de estrela inválido');
  }
  const temperature = Math.max(2000, Math.min(12000,
    4600 * (1 / (0.92 * ci + 1.7) + 1 / (0.92 * ci + 0.62))));
  const rgb = WAVELENGTHS.map((wavelength, i) => planck(wavelength, temperature) / WHITE_REFERENCE[i]);
  const max = Math.max(...rgb);
  return rgb.map(value => 0.3 + 0.7 * value / max);
}

/**
 * Lote offline de estrelas J2000. O chamador activa o grupo e recalcula a
 * posición ao cambiar instante ou observador. Aproximación visual sen
 * movemento propio nin refracción; atribución en data/stars/README.md.
 */
export function createStarField(THREE, data) {
  if (!Array.isArray(data)) throw new TypeError('data debe ser un array');
  const ids = new Set();
  const stars = Array.from(data, (star) => {
    if (!star || !Number.isSafeInteger(star.id) || star.id <= 0 || ids.has(star.id)) {
      throw new RangeError('id de estrela inválido ou duplicado');
    }
    if (!Number.isFinite(star.rarad) || star.rarad < 0 || star.rarad >= 2 * Math.PI ||
        !Number.isFinite(star.decrad) || star.decrad < -Math.PI / 2 || star.decrad > Math.PI / 2 ||
        !Number.isFinite(star.mag) || star.mag > 6) {
      throw new RangeError('coordenadas ou magnitude de estrela inválidas');
    }
    const flux = 10 ** (-0.4 * star.mag);
    if (!Number.isFinite(Math.fround(flux)) || !Number.isFinite(Math.fround(star.mag))) {
      throw new RangeError('fluxo ou magnitude de estrela non representable');
    }
    const color = starColor(star.ci);
    ids.add(star.id);
    return { rarad: star.rarad, decrad: star.decrad, mag: star.mag, flux, color };
  });

  const positions = new Float32Array(stars.length * 3);
  const brightness = new Float32Array(stars.length);
  const flux = new Float32Array(stars.length);
  const magnitude = new Float32Array(stars.length);
  const colors = new Float32Array(stars.length * 3);
  stars.forEach((star, i) => {
    // Resposta artística limitada ao fluxo, non unha calibración fotométrica.
    flux[i] = star.flux;
    brightness[i] = Math.min(1, Math.pow(star.flux / 4, 0.45));
    magnitude[i] = star.mag;
    colors.set(star.color, i * 3);
  });

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', position);
  geometry.setAttribute('brightness', new THREE.BufferAttribute(brightness, 1));
  geometry.setAttribute('flux', new THREE.BufferAttribute(flux, 1));
  geometry.setAttribute('magnitude', new THREE.BufferAttribute(magnitude, 1));
  geometry.setAttribute('starColor', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { opacity: { value: 1 }, limitingMagnitude: { value: 6.4 } },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    vertexShader: `
      attribute float brightness;
      attribute float magnitude;
      attribute vec3 starColor;
      varying float vBrightness;
      varying float vMag;
      varying float vAltitude;
      varying vec3 vColor;
      void main() {
        vBrightness = brightness;
        vMag = magnitude;
        vAltitude = normalize(position).y;
        vColor = starColor;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = vec4(clip.xy, clip.w, clip.w);
        gl_PointSize = 2.0 + 2.6 * pow(brightness, 0.6);
      }
    `,
    fragmentShader: `
      uniform float opacity;
      uniform float limitingMagnitude;
      varying float vBrightness;
      varying float vMag;
      varying float vAltitude;
      varying vec3 vColor;
      void main() {
        if (vAltitude < 0.0) discard;
        float r = length(gl_PointCoord * 2.0 - 1.0);
        if (r >= 1.0) discard;
        float profile = exp(-3.5 * r * r) * (1.0 - smoothstep(0.75, 1.0, r));
        float extinction = exp(-0.15 * (1.0 / (max(vAltitude, 0.0) + 0.08) - 1.0 / 1.08));
        float visibility = 1.0 - smoothstep(limitingMagnitude - 0.4, limitingMagnitude + 0.1, vMag);
        gl_FragColor = vec4(vColor * 2.0, opacity * vBrightness * extinction * profile * visibility);
      }
    `,
  });
  const points = new THREE.Points(geometry, material);
  points.renderOrder = 1002;
  points.frustumCulled = false;
  const group = new THREE.Group();
  group.visible = false;
  group.add(points);
  let previous;

  return {
    group,
    points,
    setInstant(date, latDeg, lonDeg) {
      // Tamén valida observador e intervalo UTC cando o catálogo está baleiro.
      starDirectionFromJ2000(date, 0, 0, latDeg, lonDeg);
      const timestamp = date.getTime();
      if (previous && previous.timestamp === timestamp && previous.latDeg === latDeg && previous.lonDeg === lonDeg) return;
      const next = new Float32Array(positions.length);
      stars.forEach((star, i) => {
        const direction = starDirectionFromJ2000(date, star.rarad, star.decrad, latDeg, lonDeg);
        next.set([direction.x * RADIUS, direction.y * RADIUS, direction.z * RADIUS], i * 3);
      });
      positions.set(next);
      position.needsUpdate = true;
      previous = { timestamp, latDeg, lonDeg };
    },
    setCameraPosition(pos) {
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
        throw new RangeError('posición da cámara inválida');
      }
      group.position.set(pos.x, pos.y, pos.z);
    },
    setOpacity(opacity) {
      if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
        throw new RangeError('opacity debe estar en [0, 1]');
      }
      material.uniforms.opacity.value = opacity;
      material.uniforms.limitingMagnitude.value = 3 + 3.4 * opacity;
    },
  };
}
