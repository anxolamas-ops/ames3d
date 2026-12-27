// Fonte única de metadatos das vistas locais; todos os valores son texto de confianza.
// `date` é null cando os ficheiros actuais non rexistran unha data de adquisición fiable.
const entry = (source, reference, known, limit, date = null) => Object.freeze({ source, reference, known, limit, date });

export function hamletProvenance(name) {
  return entry(
    'world/props.json · OpenStreetMap', `Localidade ${name}`,
    'A pose parte do punto etiquetado como hamlet no mapa.',
    'O punto é unha referencia de navegación, non o límite nin o centro oficial da aldea.',
  );
}

export const VIEW_PROVENANCE = Object.freeze({
  'pedrouzos-photo-pilot': entry(
    'Fotografía catastral local de febreiro de 2015 e pegada catastral', 'Catastro 8611705NH2581S',
    'Piloto de seis ocos individuais; vista oblicua afastada para mostrar a casa e os volumes veciños.',
    'Proporcións e orientación aproximadas, non calibradas. Fachada piloto parcial; non representa unha reconstrución completa.',
    '2015-02',
  ),
  'pedrouzos-isolated-house': entry(
    'Fotografía catastral de febreiro de 2015', 'Catastro 8712102NH2581S',
    'Interpretación aproximada dunha casa branca con tellado escuro, pedra, garaxe, terraza, palmeira e valado.',
    'Baseada nunha única fotografía de 2015; nas fachadas non reconstruídas consérvanse paredes e ocos do modelo anterior. O DEM non representa terrazas transitables. Non se garante precisión nin o estado actual.',
    '2015-02',
  ),
  'pedrouzos-red-house': entry(
    'Fotografía catastral de febreiro de 2015', 'Catastro 8611701NH2581S',
    'Interpretación aproximada de fachada vermella, dez ocos, galería branca, cantaría e dúas chemineas.',
    'Orientación non calibrada e proporcións estimadas. Fachadas ocultas e xardín non reconstruídos; non acredita o estado actual.',
    '2015-02',
  ),
  startup: entry(
    'zone.json e inicio seguro do visor', 'Inicio da área fixa',
    'A cámara queda na posición segura da zona.',
    'Non representa unha visita nin unha observación dunha parcela.',
  ),
  start: entry(
    'zone.json', 'start',
    'Punto de inicio fixo definido para a zona.',
    'É unha referencia de navegación, non unha observación de campo.',
  ),
  'home-access': entry(
    'Catastro e OpenStreetMap; revisión visual local', 'Catastro 8579511NH2487N · OSM 117093446',
    'Acceso interpretado a partir das xeometrías e referencias locais.',
    'A relación portal–patio non é un levantamento nin está confirmada no campo.',
  ),
  'pedrouzos-xeral': entry(
    'Fotografías catastrais locais; algunhas de febreiro de 2015', 'Pedrouzos · ámbito de traballo arredor das vivendas',
    'Oito manchas de xardín en sete parcelas e unha parra anterior nunha casa. Lote fotográfico: 44 fachadas parciais e dúas envolventes piloto; 51 fotos revisadas. Detalles documentados: remates, baixantes, 11 segmentos de valo, dúas parras espidas e unha maceta.',
    'Decoración estimada, baseada parcialmente en fotos catastrais locais, algunhas de febreiro de 2015: 8 manchas en 7 parcelas e unha parra. Posición e estado actual non verificados. O radio de ~100 m é ámbito de traballo, non un límite oficial. Ademais hai contorno xenérico de ambiente nas vivendas (chanzos, arbustos, sebes, etc.), sen reproducir elementos reais. O lote conserva cubertas e partes ocultas anteriores nas fachadas parciais, con orientación non calibrada; catro hórreos e unha ruína retidos, non reconstruídos como casas. Non equivale a reconstruír todo Pedrouzos nin as vivendas sen fotos.',
  ),
  'pedrouzos-parra': entry(
    'Catastro; foto de febreiro de 2015', 'Catastro 8809404NH2580N',
    'Parra interpretada a partir da foto catastral.',
    'A posición e a follaxe de verán son aproximadas; non acredita o estado actual.',
    '2015-02',
  ),
  'pedrouzos-panoramica': entry(
    'Punto, altura e dirección leste facilitados polo usuario; DEM local', 'Pedrouzos · 42.909066, -8.650094 · altura aproximada 5 m',
    'Orientación cara ao leste; inclinación estimada a partir do DEM local.',
    'Non é unha coincidencia fotográfica calibrada nin certifica o monte exterior.',
  ),
  'panoramica-oeste': entry(
    'Usuario; foto recortada de 2009', '42.907535, -8.637478 · dirección oeste indicada polo usuario',
    'Punto, altura aproximada e dirección indicados polo usuario; vista aproximada cara ao val.',
    'Altura aproximada de 30 m sobre o chan facilitada polo usuario; pitch e proxección non calibrados. Non se afirma aliñamento real coa foto. A vexetación pode ter cambiado desde 2009.',
    '2009',
  ),
  'forest-ground': entry(
    'LiDAR CNIG en world/trees.bin; ancoraxe e0/manifest.json', 'Acio LiDAR forest-ground · cela 128 m',
    'A ancoraxe do manifesto agrupa 342 rexistros de árbores.',
    'LiDAR non é inventario botánico; a data do voo non consta nos metadatos locais.',
  ),
  'forest-aerial': entry(
    'LiDAR CNIG en world/trees.bin; ancoraxe e0/manifest.json', 'A mesma mostra forest-ground, vista aérea',
    'A cámara observa a mesma mostra de copas desde arriba.',
    'Non acredita especies nin cuberta de sotobosque; a data do voo non consta.',
  ),
  'vilar-xeral': entry(
    'Fotografías catastrais locais · pegadas catastrais · OpenStreetMap', 'Localidade Vilar · 26 fotos revisadas',
    '16 fachadas parciais interpretadas co motor fotográfico; dez referencias conservan o modelo anterior. As melloras singulares de pedra e cubertas anteriores mantéñense.',
    'Orientación e proporcións estimadas, non calibradas. Ocultos, anexos e cubertas anteriores conservados. Sete fachadas axustan os ocos á banda visible sobre o DEM, sen cambiar alturas catastrais. Referencias ocultas, pórticos ou con correspondencia insuficiente non reconstruídas. O punto de navegación non é un límite oficial.',
  ),
  'barouta-xeral': entry(
    'Fotografías catastrais locais · pegadas catastrais · OpenStreetMap', 'Localidade Barouta · 27 fotos revisadas',
    '14 fachadas parciais interpretadas co motor fotográfico; trece referencias conservan o modelo anterior. Escola, igrexa, torre, pórticos e intervencións singulares non substituídos por casas xenéricas.',
    'Orientación e proporcións estimadas, non calibradas. Partes ocultas e cubertas anteriores conservadas. Sete fachadas axustan os ocos á banda visible sobre o DEM; volumes con forte pendente ou altura insuficiente quedan retidos. Non é reconstrución completa nin confirma o estado actual. O punto de navegación non é un límite oficial.',
  ),
  'igrexa-san-tome': entry(
    'world/props.json · rexistro local de lugar', 'Igrexa de San Tomé de Ames',
    'A pose céntrase na coordenada do lugar rexistrado.',
    'Vista de navegación sobre a xeometría local; non comproba o estado nin os detalles actuais.',
  ),
  'ceip-barouta': entry(
    'Fotografía panorámica de 2009 e ortofoto local', 'CEIP Barouta · pegada aproximada do módulo ceip-barouta-pavilion-2009',
    'A vista amosa unha reconstrución de volume sobre unha pegada interpretada.',
    'Pegada, altura e forma son aproximadas; non é un levantamento nin confirma o estado actual.',
    '2009',
  ),
  'cruceiro-cornido': entry(
    'world/props.json · OpenStreetMap', 'Cruceiro de Cornido',
    'A pose céntrase na coordenada do cruceiro rexistrado.',
    'A xeometría é unha representación simplificada; non se verifican os detalles nin o estado actual.',
  ),
  'horreo-pedrouzos': entry(
    'world/props.json · modelo local de hórreos', 'Rexistro situado en Pedrouzos',
    'A pose céntrase nun hórreo existente no modelo.',
    'A forma é unha aproximación visual e non unha reconstrución documentada da estrutura concreta.',
  ),
  'fonte-acheiro': entry(
    'world/props.json · OpenStreetMap', 'Fonte do Acheiro',
    'A pose céntrase na coordenada da fonte rexistrada.',
    'A forma representada é xenérica; non se verifican o estado nin os detalles actuais.',
  ),
  'fonte-supedrouzo': entry(
    'world/props.json · OpenStreetMap', 'Fonte de Supedrouzo',
    'A pose céntrase na coordenada da fonte rexistrada.',
    'A forma representada é xenérica; non se verifican o estado nin os detalles actuais.',
  ),
  'fonte-rio': entry(
    'world/props.json · OpenStreetMap', 'Fonte do Río',
    'A pose céntrase na coordenada da fonte rexistrada.',
    'A forma representada é xenérica; non se verifican o estado nin os detalles actuais.',
  ),
  'sigpac-crop': entry(
    'SIGPAC/FEGA en sigpac/recintos.geojson', 'Recinto 15-2-0-0-503-9000-3 · clase 2',
    'O recinto declara raigrás anual e unha área SIGPAC de 24.170 m².',
    'É unha clase declarada, non unha comprobación do cultivo presente na escena.',
  ),
  'stream-rego-dos-pasos': entry(
    'OpenStreetMap (osm.json)', 'Vía fluvial 100520274 · Rego dos Pasos',
    'A xeometría local está etiquetada como curso de auga.',
    'A etiqueta e trazado OSM non equivalen a unha verificación actual no campo.',
  ),
  'singular-pazo-quintans': entry(
    'OpenStreetMap (osm_poi.json)', 'Obxecto 1234602721 · Pazo de Quintáns',
    'A etiqueta OSM indica edificio histórico de tipo manor.',
    'A xeometría non verifica a fachada, o estado nin os detalles actuais.',
  ),
});

export function viewProvenance(id) {
  return typeof id === 'string' ? VIEW_PROVENANCE[id] || null : null;
}
