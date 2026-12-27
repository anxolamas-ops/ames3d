import { starDirectionFromJ2000 } from './star-astronomy.mjs';

const DEG_TO_RAD = Math.PI / 180;
const POLE_RA = 192.85948 * DEG_TO_RAD;
const POLE_DEC = 27.12825 * DEG_TO_RAD;
const CENTER_RA = 266.4051 * DEG_TO_RAD;
const CENTER_DEC = -28.936175 * DEG_TO_RAD;

export function prepareMilkyWayTexture(THREE, texture) {
  if (!texture?.isTexture || texture.image?.width !== 2048 || texture.image?.height !== 1024) {
    throw new RangeError('textura galáctica inválida: esperada imaxe 2048×1024');
  }
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}

/** Fotografía artística ou, sen recurso, banda analítica indicativa. */
export function createMilkyWay(THREE, texture = null) {
  if (texture !== null) prepareMilkyWayTexture(THREE, texture);
  const geometry = new THREE.SphereGeometry(1000, 64, 32);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      galaxyMap: { value: texture },
      hasPhotograph: { value: texture !== null },
      centerLocal: { value: new THREE.Vector3(1, 0, 0) },
      poleLocal: { value: new THREE.Vector3(0, 1, 0) },
      tangentLocal: { value: new THREE.Vector3(0, 0, -1) },
      opacity: { value: 1 },
      bandInner: { value: 0.06 },
      bandOuter: { value: 0.32 },
    },
    side: THREE.BackSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    blending: texture ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = vec4(clip.xy, clip.w, clip.w);
      }
    `,
    fragmentShader: `
      uniform vec3 poleLocal;
      uniform vec3 centerLocal;
      uniform vec3 tangentLocal;
      uniform sampler2D galaxyMap;
      uniform bool hasPhotograph;
      uniform float opacity;
      uniform float bandInner;
      uniform float bandOuter;
      varying vec3 vDirection;
      void main() {
        vec3 dir = normalize(vDirection);
        if (dir.y < 0.0) discard;
        if (hasPhotograph) {
          float longitude = atan(dot(dir, tangentLocal), dot(dir, centerLocal));
          float latitude = asin(clamp(dot(dir, poleLocal), -1.0, 1.0));
          vec2 uv = vec2(0.5 - longitude / (2.0 * 3.141592653589793), 0.5 + latitude / 3.141592653589793);
          vec3 photo = texture2D(galaxyMap, uv).rgb;
          float strip = 1.0 - smoothstep(0.22, 0.6, abs(latitude));
          float horizon = smoothstep(0.0, 0.15, dir.y);
          gl_FragColor = vec4(photo * (0.055 * opacity * strip * horizon), 1.0);
          return;
        }
        float distanceFromPlane = abs(dot(dir, poleLocal));
        float band = 1.0 - smoothstep(bandInner, bandOuter, distanceFromPlane);
        gl_FragColor = vec4(0.70, 0.75, 0.85, 0.0175 * opacity * band);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 1001;
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.visible = false;
  group.add(mesh);

  return {
    group,
    mesh,
    setInstant(date, latDeg, lonDeg) {
      const direction = starDirectionFromJ2000(date, POLE_RA, POLE_DEC, latDeg, lonDeg);
      const centerDirection = starDirectionFromJ2000(date, CENTER_RA, CENTER_DEC, latDeg, lonDeg);
      const pole = new THREE.Vector3(direction.x, direction.y, direction.z).normalize();
      const center = new THREE.Vector3(centerDirection.x, centerDirection.y, centerDirection.z);
      center.addScaledVector(pole, -center.dot(pole)).normalize();
      const tangent = new THREE.Vector3().crossVectors(pole, center).normalize();
      material.uniforms.poleLocal.value.copy(pole);
      material.uniforms.centerLocal.value.copy(center);
      material.uniforms.tangentLocal.value.copy(tangent);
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
    },
  };
}
