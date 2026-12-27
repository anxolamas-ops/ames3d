/**
 * Resplandor artístico indicativo, non unha imaxe real nin unha medición.
 * O chamador posiciona a esfera na cámara e decide cando amosar o grupo.
 */
export function createLightPollution(THREE) {
  const geometry = new THREE.SphereGeometry(1000, 64, 32);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      strength: { value: 0 },
      night: { value: 0 },
    },
    side: THREE.BackSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    blending: THREE.NormalBlending,
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = vec4(clip.xy, clip.w, clip.w);
      }
    `,
    fragmentShader: `
      uniform float strength;
      uniform float night;
      varying vec3 vDirection;
      void main() {
        vec3 dir = normalize(vDirection);
        float horizon = 1.0 - smoothstep(0.0, 0.5, max(dir.y, 0.0));
        float horizonMask = smoothstep(-0.02, 0.03, dir.y);
        gl_FragColor = vec4(0.9, 0.45, 0.16, 0.2 * strength * night * horizon * horizonMask);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.visible = false;
  group.add(mesh);

  return {
    group,
    mesh,
    setIntensity(strength) {
      if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
        throw new RangeError('strength debe estar en [0, 1]');
      }
      material.uniforms.strength.value = strength;
    },
    setNightOpacity(night) {
      if (!Number.isFinite(night) || night < 0 || night > 1) {
        throw new RangeError('night debe estar en [0, 1]');
      }
      material.uniforms.night.value = night;
    },
    setCameraPosition(pos) {
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
        throw new RangeError('posición da cámara inválida');
      }
      group.position.set(pos.x, pos.y, pos.z);
    },
  };
}
