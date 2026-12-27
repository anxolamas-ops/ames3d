const installed = new WeakMap();
const falloff = 0.0025;
const baseHeight = 20;

// Average of exp(-k * max(height - base, 0)) along the ray.
function meanHeightDensity(start, end) {
  const low = Math.min(start, end), high = Math.max(start, end);
  const span = high - low;
  if (span < 0.00001) return Math.exp(-falloff * Math.max((low + high) * 0.5 - baseHeight, 0));
  if (high <= baseHeight) return 1;
  const below = Math.max(baseHeight - low, 0) / span;
  const aboveLow = Math.max(low, baseHeight);
  const x = falloff * (high - aboveLow);
  const aboveMean = x < 0.001
    ? Math.exp(-falloff * ((aboveLow + high) * 0.5 - baseHeight))
    : Math.exp(-falloff * (aboveLow - baseHeight)) * -Math.expm1(-x) / x;
  return below + (1 - below) * aboveMean;
}

export function aerialFogFactor(distance, cameraHeight, endHeight, density) {
  const t = Math.max(0, Math.min(1, (distance - 70) / 130));
  const nearFade = t * t * (3 - 2 * t);
  return (1 - Math.exp(-density * density * distance * distance * meanHeightDensity(cameraHeight, endHeight))) * nearFade;
}

const expected = {
  fog_pars_vertex: '#ifdef USE_FOG\n\tvarying float vFogDepth;\n#endif',
  fog_vertex: '#ifdef USE_FOG\n\tvFogDepth = - mvPosition.z;\n#endif',
  fog_pars_fragment: '#ifdef USE_FOG\n\tuniform vec3 fogColor;\n\tvarying float vFogDepth;\n\t#ifdef FOG_EXP2\n\t\tuniform float fogDensity;\n\t#else\n\t\tuniform float fogNear;\n\t\tuniform float fogFar;\n\t#endif\n#endif',
  fog_fragment: '#ifdef USE_FOG\n\t#ifdef FOG_EXP2\n\t\tfloat fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );\n\t#else\n\t\tfloat fogFactor = smoothstep( fogNear, fogFar, vFogDepth );\n\t#endif\n\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );\n#endif',
};

const replacements = {
  fog_pars_vertex: expected.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vAerialViewRay;'),
  fog_vertex: expected.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvAerialViewRay = - mvPosition.xyz;'),
  fog_pars_fragment: expected.fog_pars_fragment.replace('varying float vFogDepth;', `varying float vFogDepth;
  varying vec3 vAerialViewRay;
  #ifdef FOG_EXP2
    float aerialMeanDensity(float startHeight, float endHeight) {
      float low = min(startHeight, endHeight), high = max(startHeight, endHeight);
      float span = high - low;
      if (span < 0.00001) return exp(-0.0025 * max((low + high) * 0.5 - 20.0, 0.0));
      if (high <= 20.0) return 1.0;
      float below = max(20.0 - low, 0.0) / span;
      float aboveLow = max(low, 20.0);
      float x = 0.0025 * (high - aboveLow);
      float aboveMean = x < 0.001
        ? exp(-0.0025 * ((aboveLow + high) * 0.5 - 20.0))
        : exp(-0.0025 * (aboveLow - 20.0)) * (1.0 - exp(-x)) / x;
      return below + (1.0 - below) * aboveMean;
    }
  #endif`),
  fog_fragment: expected.fog_fragment.replace(
    'float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
    `float aerialDistance = length(vAerialViewRay);
    vec3 aerialWorldRay = (vec4(-vAerialViewRay, 0.0) * viewMatrix).xyz;
    float aerialEndHeight = cameraPosition.y + aerialWorldRay.y;
    float aerialMean = aerialMeanDensity(cameraPosition.y, aerialEndHeight);
    float fogFactor = (1.0 - exp(-fogDensity * fogDensity * aerialDistance * aerialDistance * aerialMean))
      * smoothstep(70.0, 200.0, aerialDistance);`),
};

export function installAerialPerspective(THREE) {
  const chunks = THREE?.ShaderChunk;
  if (!chunks || typeof chunks !== 'object') throw new Error('Aerial perspective: missing ShaderChunk');
  const previous = installed.get(chunks);
  const required = previous || expected;
  for (const key of Object.keys(expected)) {
    if (chunks[key] !== required[key]) throw new Error(`Aerial perspective: unexpected ${key} hook`);
  }
  if (previous) return;
  Object.assign(chunks, replacements);
  installed.set(chunks, replacements);
}
