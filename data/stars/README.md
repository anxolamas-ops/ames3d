# Estrelas HYG 4.1 de magnitude ata 3 e 5

Datos offline derivados de **HYG Database**, de **David Nash / HYG**. Fonte:
[HYG 4.1, CSV versionado](https://raw.githubusercontent.com/astronexus/HYG-Database/c7f7f883fe678cc7680169a50ccd7dcc49b060ce/hyg/CURRENT/hygdata_v41.csv),
commit `c7f7f883fe678cc7680169a50ccd7dcc49b060ce` e blob Git `ba2dec4eb0f6768914c7fc1051258100214ddf84`.
O [README oficial versionado](https://raw.githubusercontent.com/astronexus/HYG-Database/c7f7f883fe678cc7680169a50ccd7dcc49b060ce/hyg/README.md) indica a licenza e describe os campos; nel aparece por erro outro nome para o CSV.

## Adaptación e licenza

Este conxunto é unha **adaptación** do catálogo orixinal: filtra as filas e conserva só catro campos. Distribúese baixo [Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/). Debe manterse a atribución e, ao compartir adaptacións, aplicar a mesma licenza ou unha compatible segundo os seus termos.

## Contido e reprodución

- Saída: `hyg-v41-mag3.json`, un array JSON na mesma orde que o CSV.
- Campos: `id`, `rarad`, `decrad`, `mag`; coordenadas en radiáns, sen conversión de unidades, con época e equinoccio J2000. `mag` é a magnitude visual aparente.
- Selección: `mag <= 3` e `id` positivo. Exclúese `id = 0`, que representa o Sol e non unha estrela do ceo. Os valores cero válidos dos demais campos consérvanse.
- A extracción require magnitudes finitas e, nas estrelas seleccionadas, identificadores válidos e coordenadas finitas dentro dos rangos astronómicos. Os campos relevantes ausentes ou inválidos producen un erro, non unha exclusión silenciosa.
- Ferramenta: [extract-hyg-mag3.py](../../tools/extract-hyg-mag3.py), sen dependencias externas. Executar con Python 3, pasando primeiro a ruta do CSV local e despois unha ruta JSON nova; non sobrescribe ficheiros existentes. O CSV completo só se empregou temporalmente e non está incluído.

## Procedencia da extracción

- Data: 2026-10-30.
- Tamaño da entrada: 33.932.548 bytes.
- SHA-256 da entrada: `d9f69fd86bbf90a4e4d52b4c5c53eacfa6dfc0bfdef85bfd94f095e0bebe4ebd`.
- Estrelas seleccionadas: 179.
- SHA-256 da saída: `09f5467ff50cefe0f4d6681c08c40466f4d700c756931f62692d7b6bfbabc88b`.

## Catálogo de magnitude ata 5

Esta adaptación usa a mesma fonte versionada, atribución e licenza CC BY-SA 4.0 indicadas arriba. A selección aplica os mesmos criterios, co límite inclusivo `mag <= 5`.

- SHA-256 do CSV de entrada: `d9f69fd86bbf90a4e4d52b4c5c53eacfa6dfc0bfdef85bfd94f095e0bebe4ebd`.
- Saída: `hyg-v41-mag5.json`.
- Estrelas seleccionadas: 1637.
- SHA-256 da saída: `9084d695df7284a15f7769994bb842c201d96d4a95fc7ac8c6ae452045c8711c`.
- Desde a raíz do proxecto, co CSV verificado nunha ruta local e sen que exista a saída:

```bash
python3 tools/extract-hyg-mag3.py /ruta/ao/hygdata_v41.csv data/stars/hyg-v41-mag5.json --max-mag 5
```

## Catálogo de magnitude ata 6 con cor B−V

Nova adaptación da mesma fonte HYG 4.1 e da mesma licenza **CC BY-SA 4.0**:
`hyg-v41-mag6-color.json`. Non modifica os catálogos anteriores.

- SHA-256 do CSV de entrada: `d9f69fd86bbf90a4e4d52b4c5c53eacfa6dfc0bfdef85bfd94f095e0bebe4ebd`.
- Selección: `mag <= 6`, identificadores positivos e coordenadas validadas polo extractor existente.
- Campos: os catro anteriores máis `ci`, índice de cor B−V do CSV, sen reinterpretar valores ausentes.
- **5.070 estrelas**, **5.047 con B−V**; as outras 23 levan `ci: null` e represéntanse cun ton neutro.
- Tamaño: 456.189 bytes; SHA-256: `07679df93dbdc4aea40b6a72b5f17cd56602c42ab106876f089e0f0ad5653f3a`.
- Reprodución: executar `extract(source, 6)` de `tools/extract-hyg-mag3.py` sobre o CSV verificado, asociar por `id` a columna `ci` do mesmo CSV e gardala como número finito ou `null`. JSON compacto, `allow_nan=False`, cun salto de liña final.

O catálogo describe fontes estelares, non unha fotografía do ceo. A conversión
de B−V a cor de pantalla, a exposición e o perfil dos puntos son aproximacións
visuais propias; non constitúen calibración fotométrica.

## Panorama fotográfico da Vía Láctea

`milky-way-eso-2048.jpg` adapta a imaxe
[The Milky Way panorama, eso0932a](https://www.eso.org/public/images/eso0932a/),
crédito **ESO/S. Brunier**, baixo
[CC BY 4.0](https://www.eso.org/public/outreach/copyright/).
Non se emprega o orixinal de 800 millóns de píxeles reservado polo autor,
senón a versión pública distribuída por ESO, de 6000×3000.

Transformacións reproducibles con Pillow: converter a RGB, reducir a
2048×1024 con `Image.Resampling.LANCZOS`, aplicar
`ImageFilter.GaussianBlur(2.0)` e gardar JPEG con `quality=88, optimize=True`.
O desenfoque atenúa, pero non elimina, as estrelas e os planetas gravados na
fotografía. Non se realizou modificación xerativa con IA.

- Resultado: 112.394 bytes, SHA-256
  `98aaef9a868f0e9abda3125d8598172b95a2e1342c1a7b6f9d4f90646315bcc2`.
- Unha textura sRGB 2048×1024 con mipmaps require aproximadamente **10,7 MiB
  de memoria GPU** en RGBA8; non confundir co tamaño JPEG.
- Fonte, hash de entrada e licenza: [manifesto ESO](milky-way-eso-source.json).
- Crédito con ligazóns visible xunto ao mapa, fóra do panel horario pechado.
- Plano e centro galácticos orientados coa astronomía J2000 existente;
  rexistro do panorama visual, **non unha calibración WCS**.
- Exposición artística final 0,055, sen novas pasadas de pantalla. A imaxe
  esvaécese co crepúsculo e preto do horizonte. Non é unha medida da
  luminosidade real; a atenuación pola Lúa descríbese abaixo.

## Lúa e atmosfera nocturna

[lunar-state.mjs](../../js/lunar-state.mjs) calcula posición, paralaxe
topocéntrica, distancia e fase aproximadas con elementos de Schlyter e
perturbacións dominantes; conserva o convenio leste/arriba/sur do visor.
Rango UTC compatible coa interface civil 2026–2030. Non modela eclipses,
refracción, libración nin unha textura lunar xeográfica. O disco conserva
o diámetro angular derivado da distancia e queda oculto por terreo/edificios.
O panel horario amosa porcentaxe iluminada e altura xeométrica.

Contraste independente en NASA JPL Horizons, 2026-08-05 01:00 UTC, Ames
(42.900476209°, −8.6483452°, 150 m): diferenza de azimut 0,044°,
altura 0,005°, iluminación 0,246 puntos porcentuais e diámetro 1,665″.
É unha mostra de regresión, non unha garantía global de precisión.

Luz lunar visual: `illumination² × smoothstep(0°,5°,altitude)`, cero baixo
o horizonte. Aumenta suavemente a luz hemisférica, reutiliza a luz direccional
solar (sen sombras nocturnas) e engade un halo/airglow discretos.
Coa máxima luz lunar, as estrelas conservan un factor 0,52 e a fotografía
galáctica outro factor 0,28: `0,52 × 0,28 = 0,1456` do seu valor sen Lúa.
Son respostas artísticas, non fotometría física nin medición de contaminación
lumínica local. O crepúsculo e o control de contaminación seguen aplicándose.

En iGPU omítese a execución do bloom HDR; os seus buffers seguen asignados.
O halo lunar está na xeometría do ceo, sen outra pasada de pantalla completa.

## Constelacións d3-celestial

Ficheiros GeoJSON orixinais de [d3-celestial](https://github.com/ofrohn/d3-celestial), sen modificación, fixados no commit `7e720a3de062059d4c5400a379146a601d9010e0`. Copyright (c) 2015, Olaf Frohn. Distribúense baixo BSD-3-Clause; o texto completo consérvase en `d3-celestial-LICENSE.txt`.

Segundo o [README orixinal fixado](https://raw.githubusercontent.com/ofrohn/d3-celestial/7e720a3de062059d4c5400a379146a601d9010e0/readme.md), a fonte é a páxina de constelacións da IAU, con posicións dos nomes e algunhas modificacións das liñas do autor; os nomes noutros idiomas proceden de Wikipedia. Os nomes IAU son latinos. Os datos son GeoJSON de época J2000: ascensión recta en graos no intervalo [-180, 180] e declinación en [-90, 90].

| Ficheiro local | Fonte fixada | SHA-256 |
|---|---|---|
| `constellations.lines.json` | [Liñas](https://raw.githubusercontent.com/ofrohn/d3-celestial/7e720a3de062059d4c5400a379146a601d9010e0/data/constellations.lines.json) | `294f66bef5d5cf50b1e17f16d2efa1d97a15131612c68dd935adef6e7373e13c` |
| `constellations.json` | [Nomes](https://raw.githubusercontent.com/ofrohn/d3-celestial/7e720a3de062059d4c5400a379146a601d9010e0/data/constellations.json) | `ab4ae692027cbc042c0d6791a84456a65eb7c55656107fd00c58ff6e55d4d8b2` |
| `d3-celestial-LICENSE.txt` | [Licenza](https://raw.githubusercontent.com/ofrohn/d3-celestial/7e720a3de062059d4c5400a379146a601d9010e0/LICENSE) | `a8c79239001ad4bea243d1796b85084e1fc39309c5c5a663930a1b46320254c6` |

Cada GeoJSON contén 89 features e 88 IDs distintos: `Ser` aparece dúas veces en cada ficheiro. A intersección contén os 88 IDs, sen IDs exclusivos de ningún dos dous. Esta discrepancia xa existe nos datos orixinais.
