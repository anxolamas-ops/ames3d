// The caller supplies the camera adapter; this module has no DOM or navigation side effects.
export const VILLAGE_ROUTE = Object.freeze([
  Object.freeze({ village: 'Pedrouzos', x: -52, z: -950, h: 0.7, dist: 210, elev: 0.95 }),
  Object.freeze({ village: 'Vilar', x: 22.9, z: -778.4, h: 1.1, dist: 130, elev: 0.78 }),
  Object.freeze({ village: 'Barouta', x: -484.3, z: -986.9, h: 1.1, dist: 130, elev: 0.78 }),
]);
const WARM_MS = 2000, CAPTURE_MS = 10000;

export function scoreCapture(result) {
  const intervals = (result?.samples || []).map(s => s.rafIntervalMs)
    .filter(n => Number.isFinite(n) && n > 0);
  const sorted = [...intervals].sort((a, b) => a - b);
  const mean = intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null;
  const i = (sorted.length - 1) * 0.95;
  const p95Ms = sorted.length ? sorted[Math.floor(i)] +
    (sorted[Math.ceil(i)] - sorted[Math.floor(i)]) * (i - Math.floor(i)) : null;
  const averageFps = mean === null ? null : 1000 / mean;
  const valid = result?.status === 'ok' && result.visibility?.start === 'visible'
    && result.visibility?.end === 'visible' && result.visibility?.visibleFrames > 0
    && result.visibility?.hiddenFrames === 0 && intervals.length >= 100;
  return { sampleCount: intervals.length, averageFps, p95Ms,
    meetsTarget: !!valid && averageFps >= 25 && p95Ms <= 40 };
}

export function createVillageBenchmark({ perf, capturePose, restorePose, isFlightReady,
  setPose, pilot, getVisibility, now, notify, route = VILLAGE_ROUTE, routeId = 'villages-v1' }) {
  if (!Array.isArray(route) || !route.length || typeof routeId !== 'string' || !routeId.trim()) {
    throw new TypeError('Ruta de proba inválida');
  }
  const names = new Set();
  const villages = Object.freeze(route.map(pose => {
    if (!pose || typeof pose.village !== 'string' || !pose.village.trim() ||
        names.has(pose.village.trim()) ||
        !['x', 'z', 'h', 'dist', 'elev'].every(key => Number.isFinite(pose[key])) ||
        pose.dist <= 0 || pose.elev < 0 || pose.elev > Math.PI / 2) {
      throw new TypeError('Posición da ruta inválida');
    }
    names.add(pose.village.trim());
    return Object.freeze({ village: pose.village, x: pose.x, z: pose.z, h: pose.h,
      dist: pose.dist, elev: pose.elev });
  }));
  const routeVersion = route === VILLAGE_ROUTE && routeId === 'villages-v1' ? 1 : 2;
  let run = null;
  let result = null;

  function report(message) { notify(message); }
  function segment(r) { return villages[r.index % villages.length]; }
  function applyPose(r, time) {
    const pose = segment(r);
    setPose({ x: pose.x, z: pose.z, h: pose.h + 0.6 * Math.max(0, time - r.segmentStart) / 1000,
      dist: pose.dist, elev: pose.elev });
  }
  function restore(r) {
    try { pilot.setAfter(r.originalAfter); }
    finally { restorePose(r.originalPose); }
  }
  function beginSegment(r, time) {
    r.segmentStart = time;
    r.phase = 'warmup';
    pilot.setAfter(r.index >= villages.length);
    applyPose(r, time);
    report(`${r.index >= villages.length ? 'Despois' : 'Antes'} · ${segment(r).village}: quecemento`);
  }
  function start() {
    if (run) throw new Error('A proba xa está en curso.');
    if (perf.active) throw new Error('Xa hai unha captura de rendemento activa.');
    if (getVisibility() !== 'visible') throw new Error('A pestana debe estar visible.');
    if (!isFlightReady()) throw new Error('A proba require modo voo sen cámara de rúa.');
    const r = { index: 0, originalPose: capturePose(), originalAfter: pilot.isAfter,
      captures: [], phase: 'warmup', pending: null, aborted: false, owned: false };
    result = null;
    run = r;
    try { beginSegment(r, now()); }
    catch (error) {
      try { restore(r); } finally { run = null; }
      throw error;
    }
  }
  async function abort(r, message) {
    if (r.aborted) return r.pendingAbort;
    r.aborted = true;
    r.pendingAbort = (async () => {
      try {
        if (r.pending) await r.pending;
        else if (r.owned) { r.owned = false; await perf.stop(); }
      } finally {
        try { restore(r); } finally { if (run === r) run = null; result = null; }
        report(message);
      }
    })();
    return r.pendingAbort;
  }
  async function cancel() {
    if (run) await abort(run, 'Proba cancelada; resultado non válido.');
  }
  async function tick(time = now()) {
    const r = run;
    if (!r || r.aborted) return;
    if (getVisibility() !== 'visible') {
      await abort(r, 'Proba cancelada: pestana non visible.');
      return;
    }
    if (r.pending) return;
    try {
      applyPose(r, time);
      if (r.phase === 'warmup' && time - r.segmentStart >= WARM_MS) {
        const pass = r.index < villages.length ? 'before' : 'after';
        const label = `village-${pass}-${segment(r).village.toLowerCase()}`;
        perf.start(label, { pass, village: segment(r).village, routeVersion,
          ...(routeVersion === 2 ? { routeId } : {}), excludePreStartInterval: true });
        r.owned = true;
        r.phase = 'capture';
        r.captureStart = time;
        report(`${pass === 'before' ? 'Antes' : 'Despois'} · ${segment(r).village}: captura`);
      } else if (r.phase === 'capture' && time - r.captureStart >= CAPTURE_MS) {
        r.owned = false;
        r.pending = Promise.resolve(perf.stop());
        const capture = await r.pending;
        r.pending = null;
        if (r.aborted) return;
        if (getVisibility() !== 'visible') {
          await abort(r, 'Proba cancelada: pestana non visible.');
          return;
        }
        const pass = r.index < villages.length ? 'before' : 'after';
        r.captures.push({ village: segment(r).village, pass, label: capture.label,
          score: scoreCapture(capture), perf: capture });
        if (++r.index === 2 * villages.length) {
          const completed = { schemaVersion: 1, routeVersion, label: 'village-benchmark',
            plan: { warmupMs: WARM_MS, captureMs: CAPTURE_MS, headingRadiansPerSecond: 0.6,
              passes: ['before', 'after'], villages, ...(routeVersion === 2 ? { routeId } : {}) },
            adaptiveResolution: 'Application-controlled; per-frame internalRenderSizePx records internal resolution and drawingBufferPx records output resolution.',
            captures: r.captures };
          restore(r);
          result = completed;
          run = null;
          report('Proba rematada; xa se pode gardar.');
        } else beginSegment(r, now());
      }
    } catch (error) {
      if (run === r) await abort(r, 'Erro na proba; resultado non válido.');
      throw error;
    }
  }
  function download() {
    if (!result || run) throw new Error('Non hai unha proba completa dispoñible.');
    return perf.download(result);
  }
  return { start, tick, cancel, download, get active() { return !!run; },
    get result() { return result; } };
}
