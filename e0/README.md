# E0 — liña base e cámaras repetibles

Manifesto de cámaras: [manifest.json](manifest.json). Os puntos están ancorados en OSM, Catastro, SIGPAC ou en agregados derivados de LiDAR; non son elementos singulares inventados. A captura usa a bbox, inicio e escena fixa documentados no manifesto.

## Estado observado antes de E1a

- OSM principal: `osm.json`, timestamp `2026-10-19T21:49:50Z`; 326 ways viarios e 100% das xeometrías teñen a mesma lonxitude que a lista de node IDs.
- OSM POI: `osm_poi.json`, timestamp `2026-07-15T15:22:01Z`.
- Tras corrixir a API de instrumentación, unha recarga con caché desactivada cargou o manifesto, `setView('junction-x')` funcionou, o visor debuxou a escena e non houbo erros de páxina; o contexto WebGL2 non estaba perdido.
- Completáronse dúas pasadas visibles pola ruta de 13 cámaras, con 3.564 samples, cero frames ocultos e cero resultados GPU disjoint. Os percentís p50/p95/p99 por vista e pasada están en [visible-route-20261020.md](visible-route-20261020.md).
- O navegador informou WebGL2, `EXT_disjoint_timer_query_webgl2`, perfil `high` e renderer Intel UHD vía ANGLE. O viewport foi 1024×768 CSS; DPR informado ~1.0, pixel ratio do renderer 1.5 e buffer real 1536×1152. A discrepancia queda rexistrada.
- O `userAgent` do navegador integrado indica Windows/Electron mentres o workspace anfitrión é Linux. Este é un benchmark válido do navegador observado, non unha certificación do hardware físico Intel UHD; RTX 2080 Super e S23 Ultra continúan pendentes.
- As pasadas mediron unha escena xa inicializada: non separan carga fría e caché quente. Tampouco se arquivaron as imaxes de referencia no workspace; as vistas `start`, `junction-x` e `bridge-ac453-pilot` revisáronse visualmente na sesión.
- Unha proba anterior co tab oculto rematou correctamente en `no-visible-samples` (0 frames visibles, 6 ocultos); eses datos seguen invalidados e non forman parte do benchmark.
- Eliminouse de `perf.js` o campo `appReadyMsAfterNavigation`: tomaba o reloxo ao iniciar a captura, non ao completar a carga. Os tempos DOM/load son Navigation Timing e non dispoñibilidade da escena.

## Contrato de medición

Co visor aberto, usar `window.__amesPerf.setView(id)`, esperar o tempo `settleMs`, chamar `start(label)` e `stop()`. As dúas pasadas rexistradas cumpren a visibilidade e a repetición de ruta, pero non son unha comparación controlada de carga fría fronte a caché quente. Para esa comparación, iniciar a captura desde unha navegación fría reproducible e repetir co mesmo viewport, DPR efectivo, perfil e ruta.

- `rafIntervalMs`: intervalo entre callbacks de animación; mostra cadencia, non tempo de render.
- `cpuFrameMs`: traballo síncrono do fío principal por callback; non inclúe a finalización da GPU.
- `renderSubmitMs`: tempo CPU de envío dos pases de `post.render()`.
- `gpuMs`: extensión de timer query, só se o driver/browser a expón e non marca o resultado como disjoint.
- `drawCalls` e `triangles`: acumulados entre todos os pases nun callback; `renderer.info` reiníciase unha vez no límite do frame.
- `geometries` e `textures`: contadores de recursos de Three.js, non bytes de VRAM. Non se estiman bytes sen unha medida fiable.

Unha sesión con `document.visibilityState !== "visible"` queda marcada e non produce percentís válidos. Os percentís p50/p95/p99 calcúlanse por separado para cadence, traballo CPU, envío CPU e GPU.

## Perfís

O código actual ofrece `high`/`low` e detección aproximada de iGPU; non son aínda tres perfís finais. O hardware detectado, a calidade e a escala deben rexistrarse con cada export. A equivalencia manual para RTX/S23 só serve para probar configuracións, non valida eses dispositivos.
