// Visual atmospheric response, not calibrated sky luminance or lunar albedo.
export function createNightSky(THREE) {
  const uniforms = {
    moonDirection: { value: new THREE.Vector3(0, -1, 0) },
    light: { value: 0 }, night: { value: 0 },
  };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16),
    new THREE.ShaderMaterial({
      uniforms, side: THREE.BackSide, transparent: true,
      depthTest: true, depthWrite: false, fog: false, toneMapped: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = vec4(clip.xy, clip.w, clip.w);
        }`,
      fragmentShader: `
        varying vec3 vDirection;
        uniform vec3 moonDirection;
        uniform float light, night;
        void main() {
          vec3 d = normalize(vDirection);
          if (d.y < 0.0) discard;
          float horizon = exp(-max(d.y, 0.0) * 5.0);
          float halo = pow(max(dot(d, moonDirection), 0.0), 160.0);
          vec3 airglow = mix(vec3(0.0007, 0.0011, 0.0018),
                            vec3(0.0025, 0.0031, 0.0040), horizon);
          vec3 lunar = vec3(0.007, 0.010, 0.016) * light *
                       (0.25 + 0.5 * horizon + halo * 2.0);
          gl_FragColor = vec4((airglow + lunar) * night, 1.0);
        }`,
    }));
  dome.name = 'night-atmosphere'; dome.renderOrder = 1000.5; dome.frustumCulled = false;
  const moonUniforms = {
    sun: { value: new THREE.Vector3(0, 0, 1) },
    horizon: { value: new THREE.Vector3() }, visibility: { value: 0 },
    night: uniforms.night,
  };
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: moonUniforms, transparent: true, depthTest: true, depthWrite: false,
    fog: false, toneMapped: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      varying vec2 vDisk;
      void main() {
        vDisk = position.xy;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = vec4(clip.xy, clip.w, clip.w);
      }`,
    fragmentShader: `
      varying vec2 vDisk;
      uniform vec3 sun, horizon;
      uniform float visibility, night;
      void main() {
        float r2 = dot(vDisk, vDisk);
        if (r2 > 1.0 || visibility <= 0.0 ||
            horizon.x + dot(horizon.yz, vDisk) < 0.0) discard;
        vec3 normal = vec3(vDisk, sqrt(max(0.0, 1.0 - r2)));
        float diffuse = max(dot(normal, sun), 0.0);
        float mare = 0.90 + 0.06 * sin(vDisk.x * 17.0 + sin(vDisk.y * 13.0)) *
                                  sin(vDisk.y * 19.0 - vDisk.x * 8.0);
        // Night disk occults stars; daytime moonlight adds to the foreground sky.
        gl_FragColor = vec4(vec3(0.86, 0.84, 0.78) * diffuse * mare * visibility,
                            night);
      }`,
  }));
  moon.name = 'moon-disk'; moon.renderOrder = 1003; moon.frustumCulled = false;
  const group = new THREE.Group(); group.name = 'lunar-night-sky'; group.add(dome, moon);
  const direction = new THREE.Vector3(), right = new THREE.Vector3();
  const up = new THREE.Vector3(), towardEye = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0), sun = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  return {
    group, moon, dome,
    update(state, night) {
      if (!state || !Number.isFinite(night) || night < 0 || night > 1 ||
          !Number.isFinite(state.angularRadiusRad) || state.angularRadiusRad <= 0 ||
          state.angularRadiusRad >= Math.PI / 2 ||
          !Number.isFinite(state.lightFactor) || state.lightFactor < 0 || state.lightFactor > 1 ||
          ![state.direction, state.sunDirection].every(v => v &&
            [v.x, v.y, v.z].every(Number.isFinite) &&
            Number.isFinite(Math.hypot(v.x, v.y, v.z)) &&
            Math.hypot(v.x, v.y, v.z) > 0)) throw new RangeError('Estado lunar inválido');
      direction.set(state.direction.x, state.direction.y, state.direction.z).normalize();
      sun.set(state.sunDirection.x, state.sunDirection.y, state.sunDirection.z).normalize();
      towardEye.copy(direction).negate();
      right.crossVectors(worldUp, towardEye);
      if (right.lengthSq() < 1e-8) right.crossVectors(new THREE.Vector3(0, 0, 1), towardEye);
      right.normalize(); up.crossVectors(towardEye, right).normalize();
      basis.makeBasis(right, up, towardEye); moon.quaternion.setFromRotationMatrix(basis);
      moon.position.copy(direction).multiplyScalar(1000);
      moon.scale.setScalar(1000 * Math.tan(state.angularRadiusRad));
      moonUniforms.sun.value.set(sun.dot(right), sun.dot(up), sun.dot(towardEye));
      moonUniforms.horizon.value.set(direction.y, right.y * Math.tan(state.angularRadiusRad),
        up.y * Math.tan(state.angularRadiusRad));
      moonUniforms.visibility.value = Math.max(0, Math.min(1, (direction.y + state.angularRadiusRad) / 0.04)) *
        (0.25 + 0.75 * night);
      moon.visible = direction.y + Math.sin(state.angularRadiusRad) > 0;
      uniforms.moonDirection.value.copy(direction);
      uniforms.light.value = state.lightFactor;
      uniforms.night.value = night;
    },
  };
}
