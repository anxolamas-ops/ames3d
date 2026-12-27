import * as THREE from 'three';
import { chunksOver } from './world.js';
import { loadTex, meanColor, patch, GLSL_HASH } from './util.js';
import { bakeCanopyOcclusion } from './canopy-occlusion.mjs';

// Terreo por anacos con LOD (2/4/8 m), ortofoto PNOA + texturas de detalle segundo a cobertura LiDAR,
// e mapa de normais a 1 m (o microrrelevo vese sen necesidade de polígonos).
export async function buildTerrain(world, T, quality) {
  const { W, H, GS, I0, J0, GW, dem } = world;
  const XE = I0 * GS, ZE = J0 * GS;
  let valleyOrtho = null;
  if (new URLSearchParams(location.search).get('ortho') === '2010') {
    try {
      const { loadValleyOrtho } = await import('./valley-ortho.mjs');
      valleyOrtho = await loadValleyOrtho(world.meta, { THREE });
      if (!valleyOrtho?.ok) valleyOrtho = { ok: false, reason: valleyOrtho?.reason || 'invalid valley ortho result' };
    } catch (error) {
      valleyOrtho = { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  // ortofoto en teselas de TS m aliñadas aos anacos (fetch_zone.py): cada anaco cae nunha soa tesela
  const otl = await (await fetch('orto/tiles.json')).json();
  const [cover, nrm, land, ...ortho] = await Promise.all([
    loadTex('cover', { srgb: false, repeat: false, ext: 'png', dir: 'world/' }),
    loadTex('normals', { srgb: false, repeat: false, ext: 'png', dir: 'world/' }),
    loadTex('landuse', { srgb: false, repeat: false, ext: 'png', dir: 'world/', raw: true }),
    ...otl.tiles.map(t => loadTex(t.n, { repeat: false, dir: 'orto/' })),
  ]);
  const tileOf = new Map(otl.tiles.map((t, q) => [t.i + ',' + t.j, q]));
  for (const t of [cover, nrm, land, ...ortho]) { t.flipY = false; t.needsUpdate = true; }
  // usos SIGPAC: índice de clase, sen interpolar
  land.minFilter = land.magFilter = THREE.NearestFilter; land.generateMipmaps = false;
  const canopy = bakeCanopyOcclusion(world.trees, W, H);
  const canopyTexture = new THREE.DataTexture(canopy.data, canopy.width, canopy.height, THREE.RedFormat);
  canopyTexture.minFilter = canopyTexture.magFilter = THREE.LinearFilter;
  canopyTexture.wrapS = canopyTexture.wrapT = THREE.ClampToEdgeWrapping;
  canopyTexture.generateMipmaps = false;
  canopyTexture.colorSpace = THREE.NoColorSpace;
  canopyTexture.flipY = false;
  canopyTexture.needsUpdate = true;
  const det = { g: T.Grass004, f: T.Ground037, d: T.Ground067, p: T.Asphalt025C };
  const uniforms = {
    tCover: { value: cover }, tNrm: { value: nrm }, tLand: { value: land }, tNear: { value: null }, tCanopyAo: { value: canopyTexture }, uContactAo: { value: 1 }, uWallWeeds: { value: 1 }, uCrop: world.uCrop,
    tGC: { value: det.g.c }, tFC: { value: det.f.c }, tDC: { value: det.d.c }, tPC: { value: det.p.c },
    tPatio: { value: T.Granite002A.c },
    tGN: { value: det.g.n }, tFN: { value: det.f.n },
    uGM: { value: meanColor(det.g.c) }, uFM: { value: meanColor(det.f.c) }, uDM: { value: meanColor(det.d.c) }, uPM: { value: meanColor(det.p.c) },
    uWorld: { value: new THREE.Vector2(W, H) }, uSeason: world.uSeason,
  };
  if (valleyOrtho?.ok) {
    uniforms.tValleyOrtho = { value: valleyOrtho.texture };
    uniforms.uValleyBounds = { value: new THREE.Vector4(...valleyOrtho.bounds) };
  }
  const mats = ortho.map((o, q) => {
    const m = new THREE.MeshStandardMaterial({ map: o, roughness: 0.95, metalness: 0 });
    return patch(m, {
      uniforms,
      vertHead: 'varying vec3 vWP;',
      vertBody: 'vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      fragHead: `varying vec3 vWP; uniform sampler2D tCover, tNrm, tGC, tFC, tDC, tPC, tGN, tFN, tLand, tNear, tPatio, tCanopyAo;
        uniform float uContactAo, uWallWeeds; uniform vec3 uGM, uFM, uDM, uPM; uniform vec2 uWorld; uniform vec4 uSeason, uCrop; vec3 tN; float canopyOcclusion; ${GLSL_HASH}${valleyOrtho?.ok ? ' uniform sampler2D tValleyOrtho; uniform vec4 uValleyBounds;' : ''}`,
      frag: {
        map_fragment: `
          vec2 wuv = (vWP.xz + 0.5 * uWorld) / uWorld;
          vec4 cov = texture2D(tCover, wuv);
          vec4 oc = texture2D(map, vMapUv);${valleyOrtho?.ok ? '\n          oc = texture2D(tValleyOrtho, (vWP.xz - uValleyBounds.xy) / (uValleyBounds.zw - uValleyBounds.xy));' : ''}
          float dist = length(vWP - cameraPosition);
          float fade = 1.0 - smoothstep(35.0, 220.0, dist);
          vec2 duv = vWP.xz / 3.2;
          // lonxe (fade 0) as texturas de detalle non se ven: usar a súa cor media e aforrar 6 lecturas
          vec3 g = uGM, f = uFM, d = uDM, p = uPM;
          if (fade > 0.0) {
            vec2 duv2 = vWP.xz / 11.0 + 0.37;
            float mixv = vnoise(vWP.xz * 0.08);
            g = mix(texture2D(tGC, duv).rgb, texture2D(tGC, duv2).rgb, mixv);
            f = texture2D(tFC, duv * 0.8).rgb;
            d = texture2D(tDC, duv).rgb;
            p = texture2D(tPC, duv * 0.7).rgb;
          }
          float cs = max(cov.r + cov.g + cov.b + cov.a, 0.05);
          vec3 detc = (g / uGM * cov.r + f / uFM * cov.g + d / uDM * cov.b + p / uPM * cov.a) / cs;
          vec3 detA = (g * cov.r + f * cov.g + d * cov.b + p * cov.a) / cs;
          if (cs < 0.1) { detc = vec3(1.0); detA = oc.rgb * 0.7; }
          // lonxe: ortofoto (atenuada, ten luz "cocida"); preto: texturas de detalle coa cor da orto
          vec3 nearC = mix(detA * 1.05, oc.rgb * 0.75 * clamp(detc, 0.3, 2.0), 0.35);
          vec3 farC = oc.rgb * 0.78;
          // --- usos SIGPAC (prado, millo, labradío, mato, froiteiras): cor e sucos segundo a estación ---
          vec2 jit = vec2(vnoise(vWP.xz * 0.6), vnoise(vWP.xz * 0.6 + 17.3)) - 0.5;
          vec4 lu = texture2D(tLand, wuv + jit * 1.6 / uWorld);
          float cl = floor(lu.r * 255.0 + 0.5);
          float open = step(0.5, lu.a) * (1.0 - smoothstep(0.25, 0.6, cov.g)) * (1.0 - smoothstep(0.1, 0.4, cov.a));
          vec3 fdN = vec3(0.0);
          vec4 nearData = texture2D(tNear, wuv);
          float patioMask = nearData.b;
          // V1-B: peso de detalle de vexetación = 0 en patio cuberto, 1 onde non hai patio
          float vegetationDetailWeight = 1.0 - clamp(patioMask, 0.0, 1.0);
          float px = length(fwidth(vWP.xz));  // metros por píxel (para esvaecer as filas finas)
          if (open > 0.01 && cl > 0.5 && cl < 6.5) {
            float an = lu.b * 3.14159265;
            vec2 rd = vec2(cos(an), sin(an)), rn = vec2(-rd.y, rd.x);
            float acr = dot(vWP.xz, rn), alo = dot(vWP.xz, rd);
            float sd = lu.g * 255.0;
            float n1 = vnoise(vWP.xz * 0.23 + sd), n2 = vnoise(vWP.xz * 1.7 - sd);
            // macro (~100 m): ton do prado varía de parcela a parcela
            float mac = vnoise(vWP.xz * 0.009 + 5.0) - 0.5;
            float houseN = smoothstep(0.08, 0.45, nearData.g);
            vec3 grassC = vec3(0.075, 0.13, 0.035) * (g / uGM) * (0.85 + 0.3 * n1) * vec3(1.0 + mac * 0.34, 1.0 + mac * 0.12, 1.0 - mac * 0.3);
            vec3 soilC = vec3(0.15, 0.1, 0.068) * (d / uDM) * (0.8 + 0.35 * n1);
            // arredor das casas: herba segada (máis clara e uniforme) con zonas de terra pisada
            grassC = mix(grassC, vec3(0.1, 0.16, 0.05) * (g / uGM) * (0.92 + 0.16 * n2), houseN * 0.6);
            soilC = mix(soilC, soilC * 1.25, houseN);
            vec3 fc = grassC; float w = 0.0, wf = 0.0;
            if (cl < 1.5) {
              // prado: bandas de sega na primavera e verán, amarelea co calor
              float ph = acr / 2.6 + sd * 0.13, aa = 1.0 - smoothstep(0.15, 0.5, px / 2.6);
              float band = mix(0.5, step(0.5, fract(ph)), aa);
              fc = grassC * (1.0 + (band - 0.5) * 0.18 * (uSeason.x + uSeason.y * 0.8));
              fc = mix(fc, fc * vec3(1.3, 1.12, 0.65), uSeason.y * 0.5 * n1);
              w = 0.5;
            } else if (cl < 2.5 || (cl > 3.5 && cl < 4.5)) {
              // millo (e dobre cultivo con raigrás) / labradío-horta
              bool mi = cl < 2.5;
              float ph = acr / (mi ? 0.75 : 0.9), aa = 1.0 - smoothstep(0.2, 0.6, px / (mi ? 0.75 : 0.9));
              float fr = abs(fract(ph) - 0.5) * 2.0;
              float ridge = mix(0.5, smoothstep(0.0, 1.0, fr), aa);
              float rowv = mix(0.3, 1.0 - smoothstep(0.1, 0.4, fr), aa);
              vec3 till = soilC * (0.68 + 0.5 * ridge);
              float gr = mi ? uCrop.y : uCrop.y * 0.55 * step(0.3, vnoise(vec2(alo * 0.12, floor(ph / 6.0)) + sd));
              vec3 crop = mix(vec3(0.045, 0.095, 0.022), vec3(0.09, 0.16, 0.04), n2) * (mi ? 1.0 : 1.2);
              vec3 grow = mix(till, crop, clamp(rowv * gr * 2.5 + gr * gr * 0.8, 0.0, 1.0));
              vec3 stub = mix(soilC * 1.05, vec3(0.32, 0.26, 0.15), 0.35 + 0.4 * rowv * step(0.45, n2));
              vec3 cc = grassC * (mi ? vec3(1.05, 1.15, 0.9) : vec3(1.1, 1.0, 0.85));
              fc = mix(mix(cc, grow, uCrop.x), stub, uCrop.z);
              fdN.xz = rn * (fract(ph) < 0.5 ? 1.0 : -1.0) * 0.35 * aa * uCrop.x * (1.0 - gr);
              w = mi ? 0.85 : 0.75; wf = 0.55;
            } else if (cl < 3.5) {
              // cereal: verde no inverno-primavera, dourado no verán
              fc = mix(grassC * 1.1, vec3(0.36, 0.28, 0.12) * (0.85 + 0.3 * n2), uSeason.y);
              w = 0.6; wf = 0.4;
            } else if (cl < 5.5) {
              // mato: toxo e xesta, mesturado e escuro; flor amarela na primavera
              fc = mix(vec3(0.04, 0.06, 0.022), vec3(0.1, 0.09, 0.045), n2) * (0.7 + 0.6 * n1);
              fc = mix(fc, mix(grassC, soilC, smoothstep(0.55, 0.8, n2)), houseN * 0.85);
              fc = mix(fc, vec3(0.5, 0.4, 0.02), uSeason.x * 0.8 * step(0.8, vnoise(vWP.xz * 2.3 + sd)));
              w = 0.55; wf = 0.25;
            } else {
              // froiteiras e viña: filas con terra entre herba
              float ph = acr / 2.5, aa = 1.0 - smoothstep(0.15, 0.5, px / 2.5);
              fc = mix(soilC, grassC, mix(0.7, smoothstep(0.15, 0.4, abs(fract(ph) - 0.5) * 2.0), aa));
              w = 0.5;
            }
            if (cl < 4.5) {
              nearC = mix(nearC, oc.rgb * 0.75 * clamp(detc, 0.3, 2.0), 0.45 * open);
              nearC = mix(nearC, fc, w * open * 0.45);
            } else {
              nearC = mix(nearC, fc, w * open);
            }
            farC = mix(farC, fc * 0.95, wf * open * 0.35);
          }
          vec3 col = mix(farC, nearC, fade);
          vec3 patioTexture = texture2D(tPatio, vWP.xz / 3.2).rgb;
          vec3 patioConcrete = mix(vec3(0.54, 0.53, 0.51), patioTexture, 0.25) * 0.90;
          if (patioMask > 0.001) col = mix(col, patioConcrete, patioMask);
          // estación: herba máis amarela no verán, máis verde na primavera (atenuada en patio)
          col = mix(col, col * vec3(1.12, 1.0, 0.72), cov.r * uSeason.y * 0.35 * vegetationDetailWeight);
          // sombra de contacto ao pé das casas (máscara de pegadas esvaecida, ~2 m)
          col *= 1.0 - 0.5 * nearData.r;
          // franxa de maleza/terra no pé do muro (fóra da pegada, nunca sobre pavimento, patio nin estrada)
          float wallA = nearData.a;
          float pave = clamp(max(max(cov.a * 1.6, patioMask), 0.0), 0.0, 1.0);
          canopyOcclusion = 0.0;
          if (dist < 260.0) canopyOcclusion = texture2D(tCanopyAo, wuv).r * 0.26 * (1.0 - smoothstep(120.0, 260.0, dist)) * (1.0 - pave) * (1.0 - nearData.r) * uContactAo;
          float strip = smoothstep(0.04, 0.3, wallA) * (1.0 - smoothstep(0.45, 0.6, wallA)) * (1.0 - pave) * uWallWeeds;
          if (strip > 0.001) {
            float wn = vnoise(vWP.xz * 7.0), wn2 = vnoise(vWP.xz * 1.3 + 9.0);
            vec3 weed = mix(vec3(0.085, 0.15, 0.04), vec3(0.15, 0.2, 0.06), wn) * (0.8 + 0.4 * wn2);
            vec3 dirtC = vec3(0.17, 0.125, 0.085) * (0.8 + 0.4 * wn);
            col = mix(col, mix(dirtC, weed, smoothstep(0.35, 0.6, wn2 + 0.25 * wn)), strip * 0.6 * (0.6 + 0.4 * wn));
          }
          // AO de contacto estreito (0-1.5 m) sobre o ancho esvaecido da pegada e props
          col *= 1.0 - 0.35 * smoothstep(0.03, 0.55, wallA) * uContactAo;
          diffuseColor.rgb *= col;
          tN = texture2D(tNrm, wuv).xyz * 2.0 - 1.0;
          if (fade > 0.0) {
            vec3 dn = (texture2D(tGN, duv).xyz * 2.0 - 1.0) * cov.r + (texture2D(tFN, duv * 0.8).xyz * 2.0 - 1.0) * (cov.g + cov.b);
            tN += (vec3(dn.x, 0.0, -dn.y) * 0.55 + fdN) * fade * vegetationDetailWeight;
          }
          tN = normalize(tN);`,
        normal_fragment_maps: `$
          normal = normalize((viewMatrix * vec4(tN, 0.0)).xyz);`,
        aomap_fragment: `$
          reflectedLight.indirectDiffuse *= 1.0 - canopyOcclusion;`,
      },
    }, valleyOrtho?.ok ? 'terrain-valley-ortho-2010' : 'terrain');
  });

  // Malla dun anaco co paso s; engade saia para tapar fendas entre LOD
  const hAt = (i, j) => dem[Math.min(2 * J0, Math.max(0, j)) * GW + Math.min(2 * I0, Math.max(0, i))];
  function chunkGeo(c, s, q) {
    const [qx0, qz0, qx1, qz1] = otl.tiles[q].r;
    const nx = Math.round((c.x1 - c.x0) / s), nz = Math.round((c.z1 - c.z0) / s);
    const pos = [], uv = [], idx = [];
    const vid = (a, b) => a * (nz + 1) + b;
    for (let a = 0; a <= nx; a++) for (let b = 0; b <= nz; b++) {
      const x = c.x0 + a * s, z = c.z0 + b * s;
      pos.push(x, hAt(Math.round(x / GS) + I0, Math.round(z / GS) + J0), z);
      uv.push((x - qx0) / (qx1 - qx0), (z - qz0) / (qz1 - qz0));
    }
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++)
      idx.push(vid(a, b), vid(a, b + 1), vid(a + 1, b), vid(a + 1, b), vid(a, b + 1), vid(a + 1, b + 1));
    // saia
    const ring = [];
    for (let a = 0; a <= nx; a++) ring.push(vid(a, 0));
    for (let b = 1; b <= nz; b++) ring.push(vid(nx, b));
    for (let a = nx - 1; a >= 0; a--) ring.push(vid(a, nz));
    for (let b = nz - 1; b >= 1; b--) ring.push(vid(0, b));
    ring.push(ring[0]);
    const base = pos.length / 3;
    for (let k = 0; k < ring.length; k++) {
      const v = ring[k];
      pos.push(pos[v * 3], pos[v * 3 + 1] - 1.5 * s, pos[v * 3 + 2]); uv.push(uv[v * 2], uv[v * 2 + 1]);
      if (k) idx.push(ring[k - 1], ring[k], base + k - 1, ring[k], base + k, base + k - 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3).applyMatrix4(new THREE.Matrix4().makeTranslation(-(c.x0 + c.x1) / 2, 0, -(c.z0 + c.z1) / 2)));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  const group = new THREE.Group();
  const lods = [];
  const steps = quality.high ? [[2, 0], [4, 260], [8, 600]] : [[4, 0], [8, 350]];
  for (const c of chunksOver(-XE, XE, -ZE, ZE, world.CHUNK)) {
    const q = tileOf.get(Math.floor(c.x0 / otl.TS) + ',' + Math.floor(c.z0 / otl.TS));
    const lod = new THREE.LOD();
    lod.position.set((c.x0 + c.x1) / 2, 0, (c.z0 + c.z1) / 2);
    for (const [s, d] of steps) {
      if ((c.x1 - c.x0) % s || (c.z1 - c.z0) % s) continue;
      const m = new THREE.Mesh(chunkGeo(c, s, q), mats[q]);
      m.receiveShadow = true; m.castShadow = s <= 4;
      lod.addLevel(m, d);
    }
    if (!lod.levels.length) {
      const m = new THREE.Mesh(chunkGeo(c, GS, q), mats[q]); m.receiveShadow = true; lod.addLevel(m, 0);
    }
    lod.userData.chunk = c;
    group.add(lod); lods.push(lod);
  }

  // Arredores: prolongación plana ata o horizonte, escondida na néboa
  const ringPts = [];
  const northEdge = world.north?.bounds.zmin ?? -ZE;
  for (let x = -XE; x < XE; x += 8) ringPts.push([x, northEdge]);
  for (let z = northEdge; z < ZE; z += 8) ringPts.push([XE, z]);
  for (let x = XE; x > -XE; x -= 8) ringPts.push([x, ZE]);
  for (let z = ZE; z > northEdge; z -= 8) ringPts.push([-XE, z]);
  ringPts.push(ringPts[0]);
  const op = [];
  for (let k = 0; k < ringPts.length; k++) {
    const [x, z] = ringPts[k], hh = world.heightAt(x, z);
    const l = Math.hypot(x, z) || 1;
    op.push(x, hh - 0.2, z, x + x / l * 2500, hh + 30, z + z / l * 2500);
  }
  const oidx = [];
  for (let k = 0; k < ringPts.length - 1; k++) { const a = 2 * k; oidx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const og = new THREE.BufferGeometry();
  og.setAttribute('position', new THREE.Float32BufferAttribute(op, 3));
  og.setIndex(oidx); og.computeVertexNormals();
  const outer = new THREE.Mesh(og, new THREE.MeshStandardMaterial({ color: 0x3a4a2c, roughness: 1, side: THREE.DoubleSide }));
  group.add(outer);

  let outerDem = null;
  const replacements = [];
  try {
    if (new URLSearchParams(location.search).get('outerDem') === '1') {
      const { activateOuterTerrain } = await import('./outer-terrain.mjs');
      for (const lod of lods) {
        const c = lod.userData.chunk;
        if (c.x0 !== -XE && c.x1 !== XE && c.z0 !== -ZE && c.z1 !== ZE) continue;
        const q = tileOf.get(Math.floor(c.x0 / otl.TS) + ',' + Math.floor(c.z0 / otl.TS));
        for (const level of lod.levels) {
          const object = level.object, geometry = chunkGeo(c, GS, q);
          replacements.push({ object, original: object.geometry, geometry });
          object.geometry = geometry;
        }
      }
      outerDem = await activateOuterTerrain({ THREE, world, group, lods, outer });
      if (!outerDem?.ok) outerDem = { ok: false, reason: outerDem?.reason || 'invalid outer terrain result' };
    }
  } catch (error) {
    outerDem = { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    for (const replacement of replacements) {
      if (outerDem?.ok) replacement.original.dispose();
      else { replacement.object.geometry = replacement.original; replacement.geometry.dispose(); }
    }
  }

  return { group, lods, mats, uniforms, outerDem, valleyOrtho };
}
