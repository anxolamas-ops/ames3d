import { starDirectionFromJ2000 } from './star-astronomy.mjs';

const RADIUS = 1000;
const DEG_TO_RAD = Math.PI / 180;

function coordinates(point) {
  if (!Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) ||
      point[0] < -180 || point[0] > 180 || !Number.isFinite(point[1]) ||
      point[1] < -90 || point[1] > 90) {
    throw new RangeError('coordenadas de constelación inválidas');
  }
  return [((point[0] + 360) % 360) * DEG_TO_RAD, point[1] * DEG_TO_RAD];
}

function features(data) {
  if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new TypeError('colección de constelacións inválida');
  }
  return Array.from(data.features);
}

export function createConstellations(THREE, linesData, namesData, options = {}) {
  const segments = [];
  for (const feature of features(linesData)) {
    if (feature?.type !== 'Feature' || feature.geometry?.type !== 'MultiLineString' ||
        !Array.isArray(feature.geometry.coordinates)) throw new TypeError('liñas inválidas');
    for (const line of feature.geometry.coordinates) {
      if (!Array.isArray(line) || line.length < 2) throw new TypeError('poliliña inválida');
      const points = Array.from(line, coordinates);
      for (let index = 1; index < points.length; index++) segments.push(points[index - 1], points[index]);
    }
  }
  const labels = features(namesData).map((feature) => {
    if (feature?.type !== 'Feature' || feature.geometry?.type !== 'Point' ||
        typeof feature.properties?.name !== 'string' || !feature.properties.name.trim()) {
      throw new TypeError('nome de constelación inválido');
    }
    return { name: feature.properties.name, coordinate: coordinates(feature.geometry.coordinates) };
  });
  const createCanvas = options.createCanvas ?? (() => document.createElement('canvas'));
  if (typeof createCanvas !== 'function') throw new TypeError('createCanvas inválido');
  const canvas = createCanvas();
  canvas.width = 1024;
  canvas.height = Math.max(32, Math.ceil(labels.length / 4) * 32);
  const context = canvas.getContext('2d');
  if (!context) throw new TypeError('canvas 2d non dispoñible');
  context.font = '20px sans-serif';
  context.textBaseline = 'middle';
  context.fillStyle = 'white';

  const opacity = { value: 1 };
  const linePositions = new Float32Array(segments.length * 3);
  const lineGeometry = new THREE.BufferGeometry();
  const linePosition = new THREE.BufferAttribute(linePositions, 3);
  lineGeometry.setAttribute('position', linePosition);
  const lineMaterial = new THREE.ShaderMaterial({
    uniforms: { opacity }, transparent: true, depthTest: true, depthWrite: false,
    fog: false, toneMapped: false,
    vertexShader: `
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = vec4(clip.xy, clip.w, clip.w);
      }
    `,
    fragmentShader: `
      uniform float opacity;
      void main() { gl_FragColor = vec4(0.7, 0.8, 1.0, 0.2 * opacity); }
    `,
  });
  const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
  lines.renderOrder = 1002;
  lines.frustumCulled = false;

  const centers = new Float32Array(labels.length * 4 * 3);
  const offsets = new Float32Array(labels.length * 4 * 2);
  const uvs = new Float32Array(labels.length * 4 * 2);
  const indices = [];
  labels.forEach((label, index) => {
    const column = index % 4;
    const row = Math.floor(index / 4);
    const x = column * 256;
    const y = row * 32;
    context.fillText(label.name, x + 4, y + 16, 248);
    const width = Math.min(248, Math.ceil(context.measureText(label.name).width)) + 8;
    const halfWidth = width * 0.35;
    offsets.set([-halfWidth, -11.2, halfWidth, -11.2, halfWidth, 11.2, -halfWidth, 11.2], index * 8);
    const left = x / canvas.width;
    const right = (x + width) / canvas.width;
    const top = 1 - y / canvas.height;
    const bottom = 1 - (y + 32) / canvas.height;
    uvs.set([left, bottom, right, bottom, right, top, left, top], index * 8);
    const base = index * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const labelGeometry = new THREE.BufferGeometry();
  const labelPosition = new THREE.BufferAttribute(centers, 3);
  labelGeometry.setAttribute('position', labelPosition);
  labelGeometry.setAttribute('offset', new THREE.BufferAttribute(offsets, 2));
  labelGeometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  labelGeometry.setIndex(indices);
  const texture = new THREE.CanvasTexture(canvas);
  const labelMaterial = new THREE.ShaderMaterial({
    uniforms: { opacity, atlas: { value: texture } }, transparent: true, depthTest: true,
    depthWrite: false, fog: false, toneMapped: false,
    vertexShader: `
      attribute vec2 offset;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        viewPosition.xy += offset;
        vec4 clip = projectionMatrix * viewPosition;
        gl_Position = vec4(clip.xy, clip.w, clip.w);
      }
    `,
    fragmentShader: `
      uniform sampler2D atlas;
      uniform float opacity;
      varying vec2 vUv;
      void main() { gl_FragColor = vec4(0.85, 0.9, 1.0, texture2D(atlas, vUv).a * 0.55 * opacity); }
    `,
  });
  const names = new THREE.Mesh(labelGeometry, labelMaterial);
  names.renderOrder = 1002;
  names.frustumCulled = false;
  const group = new THREE.Group();
  group.visible = false;
  group.add(lines, names);
  let previous;

  return {
    group,
    setInstant(date, lat, lon) {
      starDirectionFromJ2000(date, 0, 0, lat, lon);
      const timestamp = date.getTime();
      if (previous && previous.timestamp === timestamp && previous.lat === lat && previous.lon === lon) return;
      const nextLines = new Float32Array(linePositions.length);
      const nextCenters = new Float32Array(centers.length);
      const direction = (coordinate) => {
        const result = starDirectionFromJ2000(date, coordinate[0], coordinate[1], lat, lon);
        return [result.x * RADIUS, result.y * RADIUS, result.z * RADIUS];
      };
      segments.forEach((coordinate, index) => nextLines.set(direction(coordinate), index * 3));
      labels.forEach((label, index) => {
        const position = direction(label.coordinate);
        for (let corner = 0; corner < 4; corner++) nextCenters.set(position, (index * 4 + corner) * 3);
      });
      linePositions.set(nextLines);
      centers.set(nextCenters);
      linePosition.needsUpdate = true;
      labelPosition.needsUpdate = true;
      previous = { timestamp, lat, lon };
    },
    setCameraPosition(pos) {
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
        throw new RangeError('posición da cámara inválida');
      }
      group.position.set(pos.x, pos.y, pos.z);
    },
    setOpacity(value) {
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('opacity debe estar en [0, 1]');
      opacity.value = value;
    },
    setVisible(value) {
      if (typeof value !== 'boolean') throw new TypeError('visibilidade inválida');
      group.visible = value;
    },
  };
}
