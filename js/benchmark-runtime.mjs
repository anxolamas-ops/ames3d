export const VIEWER_RELEASE = 'a3d-lunar-atmosphere-20261109-r4';
const CATALOG = 'data/stars/hyg-v41-mag6-color.json';

export function classifyBenchmarkBrowser(userAgent) {
  if (typeof userAgent !== 'string') throw new TypeError('userAgent inválido');
  const electron = /\bElectron\/([\d.]+)/i.exec(userAgent);
  if (electron) return { name: 'electron', version: electron[1] };
  const edge = /\bEdg\/([\d.]+)/i.exec(userAgent);
  if (edge && !/Mobile|Android|iPhone|iPad|iPod/i.test(userAgent)) {
    return { name: 'edge', version: edge[1] };
  }
  return { name: 'other', version: null };
}

export function createBenchmarkRuntimeSnapshot({ userAgent, search, sky, starPreview, north }) {
  if (typeof search !== 'string' || !(sky?.date instanceof Date) ||
      !Number.isFinite(sky.date.getTime()) || !Number.isFinite(sky.sunDir?.y) ||
      Math.abs(sky.sunDir.y) > 1) throw new TypeError('Estado do ceo inválido');
  let loadedCount = 0, nightOpacity = 0;
  if (starPreview != null) {
    if (!Array.isArray(starPreview.group?.children)) throw new TypeError('Capa de estrelas inválida');
    const points = [];
    const visit = node => {
      if (!node || typeof node !== 'object') throw new TypeError('Nodo de estrelas inválido');
      if (node.isPoints) points.push(node);
      if (node.children !== undefined) {
        if (!Array.isArray(node.children)) throw new TypeError('Nodos de estrelas inválidos');
        node.children.forEach(visit);
      }
    };
    starPreview.group.children.forEach(visit);
    if (points.length !== 1) throw new TypeError('Puntos de estrelas inválidos');
    loadedCount = points[0].geometry?.attributes?.position?.count;
    nightOpacity = points[0].material?.uniforms?.opacity?.value;
    if (!Number.isInteger(loadedCount) || loadedCount < 0 ||
        !Number.isFinite(nightOpacity) || nightOpacity < 0 || nightOpacity > 1) {
      throw new TypeError('Xeometría ou opacidade de estrelas inválida');
    }
  }
  if (north != null && (!Array.isArray(north.footprints) ||
      (north.bounds != null && (typeof north.bounds !== 'object' || Array.isArray(north.bounds))))) {
    throw new TypeError('Norte inválido');
  }
  return {
    release: VIEWER_RELEASE, browser: classifyBenchmarkBrowser(userAgent), search,
    sceneUtc: sky.date.toISOString(), sunAltitudeDeg: Math.asin(sky.sunDir.y) * 180 / Math.PI,
    stars: { enabled: !!starPreview, loadedCount, catalog: CATALOG,
      photoMilkyWay: !!starPreview && !starPreview.bandError, nightOpacity },
    moon: sky.moon ? {
      illumination: sky.moon.illumination, altitudeDeg: sky.moon.altitudeRad * 180 / Math.PI,
      angularDiameterDeg: sky.moon.angularRadiusRad * 360 / Math.PI,
      lightFactor: sky.moon.lightFactor, approximate: true,
    } : null,
    north: { loaded: !!north, bounds: north?.bounds == null ? null : JSON.parse(JSON.stringify(north.bounds)),
      footprintCount: north?.footprints.length ?? 0 },
  };
}

export function assertEdgeBenchmarkReady(runtime) {
  if (runtime?.browser?.name !== 'edge' || runtime.release !== VIEWER_RELEASE ||
      runtime.stars?.loadedCount !== 5070 || !runtime.stars.photoMilkyWay ||
      !runtime.north?.loaded) {
    throw new Error('Edge requerido: versión actual, 5070 estrelas, fotografía galáctica e franxa norte cargada.');
  }
}
