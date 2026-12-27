const MAX_SAMPLES = 60000;
const GPU_SAMPLE_EVERY = 6;
const MAX_PENDING_GPU_QUERIES = 4;

function percentiles(values) {
  if (!values.length) return null;
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const at = p => {
    const i = (sorted.length - 1) * p;
    const lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  };
  return {
    count: sorted.length,
    p50: at(0.5), p95: at(0.95), p99: at(0.99),
    min: sorted[0], max: sorted[sorted.length - 1],
  };
}

function summarize(session) {
  const values = key => session.samples.map(s => s[key]).filter(Number.isFinite);
  const countPauses = threshold => values('rafIntervalMs').filter(v => v > threshold).length;
  return {
    schemaVersion: 1,
    label: session.label,
    metadata: session.metadata,
    startedAt: session.startedAt,
    endedAt: session.endedAt || new Date().toISOString(),
    elapsedMs: Math.max(0, (session.endedPerfMs ?? performance.now()) - session.startedPerfMs),
    status: session.samples.length
      ? (session.hiddenFrames ? 'partial-hidden' : 'ok')
      : 'no-visible-samples',
    environment: session.environment,
    visibility: {
      start: session.visibilityAtStart,
      end: document.visibilityState,
      visibleFrames: session.visibleFrames,
      hiddenFrames: session.hiddenFrames,
    },
    load: session.load,
    sampleCount: session.samples.length,
    metrics: {
      rafIntervalMs: percentiles(values('rafIntervalMs')),
      cpuFrameMs: percentiles(values('cpuFrameMs')),
      renderSubmitMs: percentiles(values('renderSubmitMs')),
      gpuMs: percentiles(session.gpuMs),
      drawCalls: percentiles(values('drawCalls')),
      triangles: percentiles(values('triangles')),
      points: percentiles(values('points')),
      lines: percentiles(values('lines')),
    },
    pauses: {
      over50ms: countPauses(50), over100ms: countPauses(100),
      over250ms: countPauses(250), over500ms: countPauses(500),
    },
    gpuTimer: {
      available: session.gpuTimerAvailable,
      sampleEveryFrames: GPU_SAMPLE_EVERY,
      skippedBusy: session.gpuQuerySkipped,
      disjoint: session.gpuDisjoint,
      pending: session.gpuPending,
    },
    resources: session.lastResources,
    resourceNote: 'Three.js geometry/texture counts only; no GPU byte estimate is claimed.',
    samples: session.samples,
    gpuSamplesMs: session.gpuMs,
  };
}

export function createPerf({ renderer, world, explore, quality, getNavMode, setNavMode,
  getRuntimeState = () => null, getInternalRenderSize = () => null }) {
  const gl = renderer.getContext();
  const timerExt = renderer.capabilities.isWebGL2
    ? gl.getExtension('EXT_disjoint_timer_query_webgl2')
    : null;
  const pendingQueries = [];
  renderer.info.autoReset = false;

  let active = null;
  let lastResult = null;
  let manifest = null;
  let currentView = null;

  const rendererIdentity = () => {
    try {
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        vendor: gl.getParameter(debug ? debug.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
        renderer: gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
      };
    } catch {
      return { vendor: null, renderer: null };
    }
  };

  const loadSnapshot = () => {
    const nav = performance.getEntriesByType('navigation')[0];
    const resources = performance.getEntriesByType('resource');
    const sameOrigin = resources.filter(r => {
      try { return new URL(r.name).origin === location.origin; } catch { return false; }
    });
    const sum = (entries, key) => entries.reduce((n, r) => n + (Number(r[key]) || 0), 0);
    return {
      navigationType: nav?.type || 'unknown',
      domContentLoadedMs: nav?.domContentLoadedEventEnd || null,
      loadEventMs: nav?.loadEventEnd || null,
      resourceCount: resources.length,
      sameOriginResourceCount: sameOrigin.length,
      transferSizeBytes: sum(sameOrigin, 'transferSize'),
      encodedBodySizeBytes: sum(sameOrigin, 'encodedBodySize'),
      decodedBodySizeBytes: sum(sameOrigin, 'decodedBodySize'),
      note: 'Transfer sizes depend on cache/server timing; these are network resource counters, not GPU memory.',
    };
  };

  const internalSize = () => {
    const size = getInternalRenderSize();
    if (size == null) return null;
    if (!Array.isArray(size) || size.length !== 2 ||
        !size.every(n => Number.isInteger(n) && Number.isFinite(n) && n > 0)) {
      throw new TypeError('Invalid internal render size');
    }
    return [...size];
  };
  const environment = () => ({
    capturedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    visibilityState: document.visibilityState,
    viewportCssPx: [innerWidth, innerHeight],
    devicePixelRatio,
    drawingBufferPx: [renderer.domElement.width, renderer.domElement.height],
    internalRenderSizePx: internalSize(),
    runtime: getRuntimeState(),
    quality: { name: quality.name, high: !!quality.high, igpu: !!quality.igpu },
    webgl2: !!renderer.capabilities.isWebGL2,
    ...rendererIdentity(),
    timerQueryExtension: !!timerExt,
  });

  function pollGpuQueries() {
    if (!timerExt) return;
    for (let i = pendingQueries.length - 1; i >= 0; i--) {
      const item = pendingQueries[i];
      let ready = false;
      try { ready = gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE); } catch { ready = true; }
      if (!ready) continue;
      try {
        if (gl.getParameter(timerExt.GPU_DISJOINT_EXT)) item.session.gpuDisjoint++;
        else item.session.gpuMs.push(gl.getQueryParameter(item.query, gl.QUERY_RESULT) / 1e6);
      } catch {
        item.session.gpuDisjoint++;
      }
      try { gl.deleteQuery(item.query); } catch { /* context may have been lost */ }
      item.session.gpuPending = Math.max(0, item.session.gpuPending - 1);
      pendingQueries.splice(i, 1);
    }
  }

  function start(label = 'e0-capture', metadata = {}) {
    if (active) throw new Error('Stop the active E0 capture before starting another one.');
    const rendererInfo = renderer.info;
    active = {
      label,
      metadata,
      startedAt: new Date().toISOString(),
      startedPerfMs: performance.now(),
      visibilityAtStart: document.visibilityState,
      environment: environment(),
      load: loadSnapshot(),
      gpuTimerAvailable: !!timerExt,
      gpuQuerySkipped: 0,
      gpuDisjoint: 0,
      gpuPending: 0,
      samples: [],
      gpuMs: [],
      visibleFrames: 0,
      hiddenFrames: 0,
      lastResources: {
        geometries: rendererInfo.memory.geometries,
        textures: rendererInfo.memory.textures,
      },
    };
    lastResult = null;
    return { label, startedAt: active.startedAt, environment: active.environment, load: active.load };
  }

  function beginFrame(rawSeconds, callbackStartMs) {
    renderer.info.reset();
    pollGpuQueries();
    if (!active) return null;
    const visible = document.visibilityState === 'visible';
    if (visible) active.visibleFrames++;
    else active.hiddenFrames++;
    return { session: active, visible, rawMs: rawSeconds * 1000, callbackStartMs, query: null };
  }

  function beginRender(frame) {
    if (frame) {
      frame.drawingBufferPx = [renderer.domElement.width, renderer.domElement.height];
      frame.internalRenderSizePx = internalSize();
    }
    if (!frame?.visible || !timerExt || active !== frame.session) return;
    const session = frame.session;
    if (session.visibleFrames % GPU_SAMPLE_EVERY !== 1) return;
    if (pendingQueries.length >= MAX_PENDING_GPU_QUERIES) {
      session.gpuQuerySkipped++;
      return;
    }
    try {
      const query = gl.createQuery();
      gl.beginQuery(timerExt.TIME_ELAPSED_EXT, query);
      frame.query = query;
      session.gpuPending++;
      pendingQueries.push({ query, session });
    } catch {
      session.gpuTimerAvailable = false;
    }
  }

  function endRender(frame) {
    if (!frame?.query) return;
    try { gl.endQuery(timerExt.TIME_ELAPSED_EXT); } catch { frame.session.gpuDisjoint++; }
  }

  function endFrame(frame, rawSeconds, renderSubmitMs, frameEndMs) {
    if (!frame?.visible || active !== frame.session) return;
    const s = frame.session;
    const info = renderer.info;
    if (s.samples.length < MAX_SAMPLES) {
      s.samples.push({
        tMs: frameEndMs - s.startedPerfMs,
        view: currentView,
        rafIntervalMs: s.metadata.excludePreStartInterval && frame.callbackStartMs - frame.rawMs < s.startedPerfMs
          ? null : rawSeconds * 1000,
        cpuFrameMs: frameEndMs - frame.callbackStartMs,
        renderSubmitMs,
        drawingBufferPx: frame.drawingBufferPx ?? [renderer.domElement.width, renderer.domElement.height],
        internalRenderSizePx: frame.internalRenderSizePx ?? null,
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        points: info.render.points,
        lines: info.render.lines,
      });
    }
    s.lastResources = {
      geometries: info.memory.geometries,
      textures: info.memory.textures,
    };
  }

  async function stop() {
    if (!active) return lastResult;
    const session = active;
    active = null;
    session.endedAt = new Date().toISOString();
    session.endedPerfMs = performance.now();
    const deadline = performance.now() + 1200;
    while (session.gpuPending && performance.now() < deadline) {
      pollGpuQueries();
      if (!session.gpuPending) break;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    pollGpuQueries();
    lastResult = summarize(session);
    return lastResult;
  }

  async function loadManifest() {
    if (manifest) return manifest;
    const response = await fetch('e0/manifest.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`E0 manifest load failed: ${response.status}`);
    manifest = await response.json();
    return manifest;
  }

  async function setView(id) {
    const data = await loadManifest();
    const view = data.views.find(v => v.id === id);
    if (!view) throw new Error(`Unknown E0 view: ${id}`);
    if (getNavMode() !== 'voo') setNavMode('voo');
    document.getElementById('help')?.classList.add('hidden');
    document.getElementById('cadPanel')?.classList.add('hidden');
    document.getElementById('cadLabels')?.classList.add('hidden');
    explore.enable(true);
    const [x, z] = world.toXZ(...view.target);
    explore.lookAt(x, z, view.heading, view.distance, view.elevation);
    currentView = id;
    return { id, target: view.target, localXZ: [x, z], heading: view.heading, distance: view.distance, elevation: view.elevation };
  }

  function download(result = lastResult || (active ? summarize(active) : null)) {
    if (!result) throw new Error('No E0 capture is available.');
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    const runtime = result.captures?.[0]?.perf?.environment?.runtime ?? result.environment?.runtime;
    const safe = value => String(value).replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '');
    const suffix = runtime ? `-${safe(runtime.browser?.name || 'other')}-${safe(runtime.release || 'unknown')}-${safe(new Date().toISOString())}` : '';
    link.download = `${result.label || 'e0-capture'}${suffix}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
  }

  return {
    loadManifest,
    setView,
    start,
    stop,
    beginFrame,
    beginRender,
    endRender,
    endFrame,
    snapshot: () => active ? summarize(active) : lastResult,
    download,
    get currentView() { return currentView; },
    get active() { return !!active; },
    get timerQueryAvailable() { return !!timerExt; },
  };
}
