# E0 — medición visible do percorrido de cámaras

## Resultado e alcance

Realizáronse dúas pasadas completas polas 13 vistas do manifesto, co visor visible e enfocado. As 26 capturas remataron en `ok`; todas tiveron 0 frames ocultos e 0 resultados GPU disjoint. É unha medición válida **do navegador integrado observado**, non unha certificación do PC Intel UHD físico nin dos equipos RTX/S23.

- Pasada A: 2026-10-20 07:08:52Z; 3.000 ms medidos por cámara, 1.200 ms de estabilización; duración total 55.735 ms.
- Pasada B (mesma ruta): 2026-10-20 07:11:25Z; 2.500 ms medidos por cámara, 1.200 ms de estabilización; duración total 49.087 ms.
- 3.564 samples de frame en total. Os percentís están separados por vista e pasada; non se agregan como se todas as escenas fosen iguais.
- As capturas visuais de `start`, `junction-x` e `bridge-ac453-pilot` revisáronse na sesión, pero a ferramenta non permitiu arquivalas como ficheiros de imaxe no workspace.

## Contorno observado

- Viewport CSS: 1024×768; `devicePixelRatio` informado: ~1,0; `renderer.getPixelRatio()`: 1,5; buffer real: 1536×1152. A diferenza queda rexistrada, non se presupón que o DPR solicitado no manifesto coincidise co DPR efectivo do navegador.
- Perfil: `high`, detección aproximada iGPU; WebGL2 e `EXT_disjoint_timer_query_webgl2` dispoñibles.
- Renderer informado por ANGLE: Intel UHD, D3D11. O `userAgent` do navegador integrado identifica Windows/Electron, mentres o workspace anfitrión é Linux; polo tanto, o nome do renderer non proba que se medise o equipo físico Intel obxectivo.
- A navegación informou `DOMContentLoaded` 564,1 ms, `load` 564,5 ms e 109 recursos. Estes son tempos do navegador, non unha medida de dispoñibilidade da escena nin unha separación controlada carga fría/quente.
- O campo antigo `appReadyMsAfterNavigation` non se usa: rexistraba o `performance.now()` ao iniciar a captura, non ao completar a carga. Retirouse do harness.

## Como ler as táboas

Cada tripla é p50 / p95 / p99. `rAF`, `CPU` e `envío` están en ms; `GPU` mide `post.render()` mediante timer query. `calls` e `triángulos` son os valores por frame, acumulados entre os pases de render de Three.js. `geo/texturas` son contadores de recursos no momento da captura, non bytes de VRAM. `n` é o número de frames visibles usados para os percentís.

## Pasada A — primeira pasada visible

| Vista | n | rAF ms | CPU frame ms | Envío CPU ms | GPU ms | Calls | Triángulos | Geo/texturas |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `start` | 128 | 23,70 / 35,60 / 39,19 | 10,40 / 13,76 / 18,41 | 9,60 / 12,86 / 17,55 | 22,25 / 23,35 / 23,63 | 853 | 2.086.353 | 997 / 79 |
| `junction-t-ac453` | 146 | 20,60 / 33,80 / 37,23 | 6,65 / 8,17 / 9,35 | 5,85 / 7,50 / 8,61 | 18,91 / 19,76 / 19,91 | 343 | 1.761.673 | 1.025 / 80 |
| `junction-x` | 164 | 18,30 / 26,11 / 30,58 | 5,80 / 7,80 / 8,97 | 4,90 / 7,29 / 8,45 | 16,86 / 17,53 / 18,11 | 179 | 1.669.531 | 1.060 / 81 |
| `junction-oblique` | 135 | 22,50 / 36,11 / 38,17 | 8,70 / 10,86 / 12,46 | 8,00 / 9,93 / 11,43 | 20,89 / 21,82 / 22,63 | 756 | 2.123.445 | 1.143 / 83 |
| `bridge-ac453-pilot` | 147 | 20,60 / 31,84 / 34,76 | 5,90 / 8,27 / 9,01 | 5,20 / 7,60 / 8,31 | 18,78 / 19,73 / 19,88 | 213 | 1.726.921 | 1.171 / 83 |
| `curve-grade-ac453` | 159 | 18,80 / 28,80 / 31,79 | 5,50 / 7,72 / 8,48 | 4,70 / 7,01 / 7,47 | 17,37 / 18,32 / 18,37 | 228 | 1.711.367 | 1.208 / 83 |
| `mapped-gate-access` | 143 | 20,80 / 33,70 / 47,69 | 9,60 / 11,97 / 16,71 | 8,90 / 11,26 / 15,96 | 19,47 / 19,85 / 22,04 | 1.023 | 2.171.829 | 1.361 / 92 |
| `wall-lidar-slope` | 161 | 17,30 / 33,80 / 35,18 | 5,40 / 7,40 / 8,40 | 4,70 / 6,80 / 7,58 | 16,60 / 17,25 / 17,70 | 155 | 1.708.159 | 1.375 / 92 |
| `forest-ground` | 144 | 20,90 / 34,40 / 37,30 | 6,90 / 8,40 / 9,49 | 6,30 / 7,89 / 8,74 | 19,56 / 20,08 / 20,31 | 451 | 1.893.497 | 1.403 / 92 |
| `forest-aerial` | 162 | 16,70 / 33,07 / 38,44 | 5,20 / 8,50 / 9,26 | 4,70 / 7,90 / 8,56 | 16,82 / 17,40 / 17,92 | 101 | 1.590.583 | 1.422 / 92 |
| `sigpac-crop` | 136 | 22,35 / 28,75 / 32,59 | 6,40 / 7,80 / 9,51 | 5,60 / 6,95 / 8,81 | 20,68 / 22,09 / 22,26 | 183 | 1.774.367 | 1.464 / 92 |
| `stream-rego-dos-pasos` | 147 | 17,00 / 34,44 / 44,20 | 4,80 / 6,80 / 8,04 | 4,20 / 6,20 / 7,36 | 18,88 / 19,60 / 20,30 | 112 | 1.657.641 | 1.464 / 92 |
| `singular-pazo-quintans` | 154 | 19,30 / 27,83 / 34,99 | 6,15 / 8,83 / 10,84 | 5,30 / 7,83 / 10,08 | 17,65 / 19,78 / 21,71 | 181 | 1.731.791 | 1.484 / 92 |

## Pasada B — repetición da mesma ruta

| Vista | n | rAF ms | CPU frame ms | Envío CPU ms | GPU ms | Calls | Triángulos | Geo/texturas |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `start` | 114 | 22,10 / 32,34 / 44,85 | 10,40 / 12,27 / 12,86 | 9,80 / 11,33 / 12,32 | 20,76 / 21,51 / 21,83 | 853 | 2.086.353 | 1.467 / 92 |
| `junction-t-ac453` | 130 | 19,35 / 32,41 / 33,47 | 6,60 / 8,40 / 9,50 | 5,90 / 7,51 / 8,64 | 18,04 / 18,59 / 19,04 | 343 | 1.761.673 | 1.474 / 92 |
| `junction-x` | 142 | 17,50 / 25,28 / 29,10 | 5,50 / 8,48 / 9,52 | 4,80 / 7,40 / 8,69 | 16,10 / 16,77 / 18,62 | 179 | 1.669.531 | 1.469 / 92 |
| `junction-oblique` | 116 | 21,70 / 35,70 / 36,20 | 8,50 / 10,60 / 11,66 | 7,90 / 9,70 / 10,73 | 20,32 / 20,77 / 21,29 | 756 | 2.123.445 | 1.471 / 92 |
| `bridge-ac453-pilot` | 126 | 19,55 / 31,17 / 40,42 | 5,50 / 8,10 / 9,10 | 4,80 / 7,13 / 8,15 | 18,20 / 19,00 / 19,80 | 213 | 1.726.921 | 1.477 / 92 |
| `curve-grade-ac453` | 131 | 18,90 / 29,10 / 36,35 | 5,50 / 7,20 / 8,18 | 4,80 / 6,75 / 7,37 | 17,50 / 18,80 / 20,28 | 228 | 1.711.367 | 1.508 / 92 |
| `mapped-gate-access` | 117 | 21,40 / 34,36 / 41,26 | 9,60 / 11,12 / 12,04 | 8,90 / 10,32 / 11,52 | 19,88 / 20,37 / 20,91 | 1.023 | 2.171.829 | 1.470 / 92 |
| `wall-lidar-slope` | 135 | 17,50 / 33,56 / 44,13 | 5,20 / 7,53 / 8,46 | 4,50 / 6,93 / 7,97 | 16,57 / 16,93 / 17,16 | 155 | 1.708.159 | 1.474 / 92 |
| `forest-ground` | 120 | 21,00 / 35,93 / 40,91 | 7,05 / 9,81 / 13,22 | 6,30 / 9,20 / 11,98 | 19,29 / 20,65 / 21,37 | 451 | 1.893.497 | 1.470 / 92 |
| `forest-aerial` | 136 | 16,85 / 33,72 / 36,36 | 4,90 / 8,50 / 9,16 | 4,30 / 8,03 / 8,60 | 16,63 / 17,15 / 18,05 | 101 | 1.590.583 | 1.476 / 92 |
| `sigpac-crop` | 113 | 22,40 / 30,78 / 34,52 | 6,50 / 8,68 / 10,06 | 5,80 / 7,94 / 9,05 | 20,77 / 22,36 / 22,93 | 183 | 1.774.367 | 1.489 / 92 |
| `stream-rego-dos-pasos` | 126 | 17,20 / 34,08 / 47,53 | 5,10 / 7,75 / 8,82 | 4,65 / 7,12 / 8,15 | 18,29 / 19,23 / 19,24 | 112 | 1.657.641 | 1.478 / 92 |
| `singular-pazo-quintans` | 132 | 19,05 / 25,79 / 35,90 | 5,80 / 7,20 / 7,40 | 5,05 / 6,75 / 7,07 | 17,62 / 18,13 / 18,25 | 181 | 1.731.791 | 1.485 / 92 |

En ambas pasadas, os pausas superiores a 100 ms foron 0. Os frames con intervalo superior a 50 ms foron 6 na pasada A e 7 na B. Non se capturaron bytes de memoria GPU.
