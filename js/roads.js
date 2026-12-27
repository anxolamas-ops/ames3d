import * as THREE from 'three';
import { patch, GLSL_HASH } from './util.js';
import { ROAD_DIRT_TYPES } from './road-topology.mjs';

// Estradas axustadas ao terreo (xa aplanado en lidar_prep.py): asfalto, beiravía de grava,
// liñas pintadas nas vías principais; pistas de terra con herba no medio.
const DIRT = [...ROAD_DIRT_TYPES];
const MAJOR = ['primary', 'secondary', 'tertiary', 'primary_link', 'secondary_link', 'tertiary_link'];

export function buildRoads(world, T, prepared, valleyWater) {
  const roads = world.props.roads;
  if (!prepared?.batches) throw new Error('Faltan as mallas viarias preparadas');
  const { topology, surfaceCorrections } = prepared;
  const roadBatches = prepared;
  const roadBatchGeometry = batch => {
    if (!batch?.valid || !batch.complete) throw new Error(`Lote viario incompleto: ${batch?.reason || 'unknown'}`);
    const positions = batch.renderPositions || batch.positions;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', positions instanceof Float32Array
      ? new THREE.BufferAttribute(positions, 3) : new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('aRd', batch.aRd instanceof Float32Array
      ? new THREE.BufferAttribute(batch.aRd, 4) : new THREE.Float32BufferAttribute(batch.aRd, 4));
    g.setIndex(batch.indices instanceof Uint32Array || batch.indices instanceof Uint16Array
      ? new THREE.BufferAttribute(batch.indices, 1) : batch.indices);
    g.computeVertexNormals();
    return g;
  };
  const roadBatchMesh = (batch, material) => {
    const mesh = new THREE.Mesh(roadBatchGeometry(batch), material);
    const origin = batch.positionOrigin || [0, 0, 0];
    mesh.position.set(origin[0], origin[1], origin[2]);
    return mesh;
  };
  const common = {
    vertHead: 'attribute vec4 aRd; varying vec4 vRd; varying vec3 vWP;',
    vertBody: 'vRd = aRd; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
  };
  const mk = (frag, key, extraUni) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    return patch(m, { ...common, uniforms: extraUni, fragHead: 'varying vec4 vRd; varying vec3 vWP; float rR; ' + GLSL_HASH + frag.head, frag: frag.body }, key);
  };
  const paved = mk({
    head: 'uniform sampler2D tA, tAN, tG, tConcrete, tConcreteN;',
    body: {
      map_fragment: `
        float a = abs(vRd.x), hw = vRd.z; vec2 tuv = vec2(vRd.x, vRd.y) / 3.0;
        vec3 asf = texture2D(tA, tuv).rgb * 0.9;
        vec3 grv = texture2D(tG, tuv * 0.8).rgb;
        float n = vnoise(vWP.xz * 0.9);
        float sh = smoothstep(hw - 0.1 - 0.15 * n, hw + 0.15, a);
        vec3 col = mix(asf, grv, sh);
        rR = mix(0.78, 0.95, sh);
        float concreteMask = step(3.5, vRd.w) * (1.0 - smoothstep(hw - 0.02, hw + 0.08, a));
        if (concreteMask > 0.5) {
          col = texture2D(tConcrete, tuv * 0.75).rgb * 0.78;
          rR = 0.9;
        }
        // liñas: bordos continuos e eixo descontinuo nas vías principais
        float wear = smoothstep(0.25, 0.6, vnoise(vWP.xz * 3.0 + 7.0));
        float line = 0.0;
        if (vRd.w < 0.5) {
          line = step(abs(a - (hw - 0.3)), 0.06);
          line = max(line, step(a, 0.06) * step(fract(vRd.y / 9.0), 0.4));
        } else if (vRd.w < 2.5 && hw >= 2.5) {
          line = step(abs(a - (hw - 0.25)), 0.05) * 0.8;
        }
        line *= (1.0 - sh) * (0.5 + 0.5 * wear);
        col = mix(col, vec3(0.78), line);
        rR = mix(rR, 0.55, line);
        diffuseColor.rgb = col;
        diffuseColor.a = 1.0 - smoothstep(hw + 0.25, hw + 0.9, a + 0.3 * n);`,
      roughnessmap_fragment: `$
        roughnessFactor = rR;`,
      normal_fragment_maps: `$
        vec3 an = texture2D(tAN, vec2(vRd.x, vRd.y) / 3.0).xyz * 2.0 - 1.0;
        if (concreteMask > 0.5) an = texture2D(tConcreteN, vec2(vRd.x, vRd.y) / 4.0).xyz * 2.0 - 1.0;
        normal = normalize(normal + (viewMatrix * vec4(an.x, 0.0, -an.y, 0.0)).xyz * 0.5);`,
    },
  }, 'road-paved', { tA: { value: T.Asphalt025C.c }, tAN: { value: T.Asphalt025C.n },
    tG: { value: T.Ground079S.c }, tConcrete: { value: T.Granite002A.c },
    tConcreteN: { value: T.Granite002A.n } });
  const dirt = mk({
    head: 'uniform sampler2D tD, tG, tDN;',
    body: {
      map_fragment: `
        float a = abs(vRd.x), hw = vRd.z; vec2 tuv = vec2(vRd.x, vRd.y) / 2.5;
        vec3 d = texture2D(tD, tuv).rgb;
        vec3 g = texture2D(tG, tuv).rgb;
        float n = vnoise(vWP.xz * 1.3);
        // rodeiras: herba no centro e nas beiras das pistas
        float grass = hw > 1.0 ? 1.0 - smoothstep(0.15, 0.45, a / hw + 0.2 * n) : 0.0;
        grass = max(grass, smoothstep(hw * 0.75, hw + 0.2, a + 0.3 * n));
        diffuseColor.rgb = mix(d, g * 0.9, grass);
        rR = 0.95;
        diffuseColor.a = (1.0 - smoothstep(hw + 0.1, hw + 0.6, a + 0.35 * n)) * 0.95;`,
      roughnessmap_fragment: `$
        roughnessFactor = rR;`,
      normal_fragment_maps: `$
        vec3 dn = texture2D(tDN, vec2(vRd.x, vRd.y) / 2.5).xyz * 2.0 - 1.0;
        normal = normalize(normal + (viewMatrix * vec4(dn.x, 0.0, -dn.y, 0.0)).xyz * 0.6);`,
    },
  }, 'road-dirt', { tD: { value: T.Ground079S.c }, tDN: { value: T.Ground079S.n }, tG: { value: T.Grass004.c } });

  const group = new THREE.Group();
  group.userData.siteSurfaceCorrections = surfaceCorrections;
  const pv = roads.filter(r => !DIRT.includes(r.t));
  const mDirt = roadBatchMesh(roadBatches.batches.dirt, dirt);
  const mPaved = roadBatchMesh(roadBatches.batches.paved, paved);
  mDirt.receiveShadow = mPaved.receiveShadow = true;
  mDirt.renderOrder = 1; mPaved.renderOrder = 2;
  group.add(mDirt, mPaved);

  const batch = valleyWater?.waterBatch;
  const segments = valleyWater?.bridgeSegments;
  const useValleyWater = batch?.valid === true && batch.complete === true &&
    batch.renderPositions?.length > 0 && batch.renderPositions.length % 3 === 0 &&
    batch.aRd?.length === batch.renderPositions.length / 3 * 4 &&
    batch.indices?.length > 0 && batch.indices.length % 3 === 0 &&
    Array.isArray(batch.positionOrigin) && batch.positionOrigin.length === 3 && batch.positionOrigin.every(Number.isFinite) &&
    Array.isArray(segments) && segments.length > 0 && segments.length <= 16 && segments.every(segment =>
      Array.isArray(segment?.start) && segment.start.length === 2 && segment.start.every(Number.isFinite) &&
      Array.isArray(segment.end) && segment.end.length === 2 && segment.end.every(Number.isFinite) &&
      Number.isFinite(segment.radius) && segment.radius > 0 &&
      Number.isFinite((segment.end[0] - segment.start[0]) ** 2 + (segment.end[1] - segment.start[1]) ** 2) &&
      (segment.end[0] !== segment.start[0] || segment.end[1] !== segment.start[1]));
  const waterBatch = useValleyWater ? batch : roadBatches.batches.water;
  if (waterBatch) {
    const wg = roadBatchGeometry(waterBatch);
    let material = new THREE.MeshStandardMaterial({ color: 0x2c4a55, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    if (useValleyWater) {
      material = patch(material, {
        uniforms: {
          uBridgeSegments: { value: segments.map(segment => new THREE.Vector4(...segment.start, ...segment.end)) },
          uBridgeRadii: { value: segments.map(segment => segment.radius) },
        },
        vertHead: 'varying vec3 vWaterWorld;',
        vertBody: 'vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        fragHead: `varying vec3 vWaterWorld; uniform vec4 uBridgeSegments[${segments.length}]; uniform float uBridgeRadii[${segments.length}];`,
        frag: { map_fragment: `$
          for (int bridgeIndex = 0; bridgeIndex < ${segments.length}; bridgeIndex++) {
            vec4 bridge = uBridgeSegments[bridgeIndex];
            vec2 direction = bridge.zw - bridge.xy;
            vec2 offset = vWaterWorld.xz - bridge.xy;
            float projection = clamp(dot(offset, direction) / dot(direction, direction), 0.0, 1.0);
            vec2 remaining = offset - projection * direction;
            if (dot(remaining, remaining) <= uBridgeRadii[bridgeIndex] * uBridgeRadii[bridgeIndex]) discard;
          }` },
      }, `valley-water-${segments.length}`);
    }
    const wm = new THREE.Mesh(wg, material);
    wm.position.fromArray(waterBatch.positionOrigin || [0, 0, 0]);
    wm.renderOrder = 3;
    group.add(wm);
  }
  return { group, paved: pv, DIRT, MAJOR, topology,
    valleyWater: useValleyWater ? { ok: true } : { ok: false, reason: 'Lote ou mascara de ponte invalido' } };
}
