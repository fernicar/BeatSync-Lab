import { DrumAudioEngine, GROOVES, GROOVE_ORDER } from './audio.js';
import { BeatSyncRenderer } from './gl.js';

const STORAGE_KEY = 'beatsync_lab_settings_v1';

const dom = {
  canvas: document.getElementById('gl-canvas'),
  statusDot: document.getElementById('status-dot'),
  clockChip: document.getElementById('clock-chip'),
  deltaValue: document.getElementById('delta-value'),
  deltaUnit: document.getElementById('delta-unit'),
  judgePill: document.getElementById('judge-pill'),
  statAvg: document.getElementById('stat-avg'),
  statJitter: document.getElementById('stat-jitter'),
  statBridge: document.getElementById('stat-bridge'),
  statTaps: document.getElementById('stat-taps'),
  beatGlyph: document.getElementById('beat-glyph'),
  beatSub: document.getElementById('beat-sub'),
  sparkOffsetBadge: document.getElementById('spark-offset-badge'),
  sparkFps: document.getElementById('spark-fps'),
  btnPlay: document.getElementById('btn-play'),
  iconPlay: document.getElementById('icon-play'),
  iconStop: document.getElementById('icon-stop'),
  bpmDown: document.getElementById('bpm-down'),
  bpmUp: document.getElementById('bpm-up'),
  bpmNum: document.getElementById('bpm-num'),
  btnGroove: document.getElementById('btn-groove'),
  grooveName: document.getElementById('groove-name'),
  btnReset: document.getElementById('btn-reset'),
  btnCal: document.getElementById('btn-cal'),
  btnDiag: document.getElementById('btn-diag'),
  sheetCal: document.getElementById('sheet-cal'),
  sheetDiag: document.getElementById('sheet-diag'),
  calOffsetVal: document.getElementById('cal-offset-val'),
  calOffsetSlider: document.getElementById('cal-offset-slider'),
  btnApplyAvg: document.getElementById('btn-apply-avg'),
  btnZeroOffset: document.getElementById('btn-zero-offset'),
  calBpmVal: document.getElementById('cal-bpm-val'),
  calBpmSlider: document.getElementById('cal-bpm-slider'),
  toggleHaptics: document.getElementById('toggle-haptics'),
  toggleAccent: document.getElementById('toggle-metronome-accent'),
  diagGrid: document.getElementById('diag-grid'),
  distEarly: document.getElementById('dist-early'),
  distPocket: document.getElementById('dist-pocket'),
  distLate: document.getElementById('dist-late'),
  distBarEarly: document.getElementById('dist-bar-early'),
  distBarPocket: document.getElementById('dist-bar-pocket'),
  distBarLate: document.getElementById('dist-bar-late'),
  btnCopyReport: document.getElementById('btn-copy-report'),
  btnDiagReset: document.getElementById('btn-diag-reset'),
  copyToast: document.getElementById('copy-toast'),
};

const bridge = window.AndroidLatency || null;

// App State
const state = {
  offsetMs: 0,
  hapticsEnabled: true,
  recentTaps: [], // { deltaMs, rawDeltaMs, tintCode, jsDelayMs, nativeQueueMs, ts }
  bridgeSamples: [],
  jsDelaySamples: [],
  streak: 0,
  bestStreak: 0,
  lastAvgMs: 0,
  fps: 0,
  lastFrameTime: performance.now(),
  fpsAccum: 0,
  fpsFrames: 0,
  lastGlyphTimeout: null,
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      bpm: audio.bpm,
      grooveId: audio.grooveId,
      trackMode: audio.trackMode,
      targetMode: audio.targetMode,
      offsetMs: state.offsetMs,
      tapFx: audio.tapFx,
      hapticsEnabled: state.hapticsEnabled,
      accentBarOne: audio.accentBarOne,
    }));
  } catch {
    // ignore storage errors
  }
}

// Receive safe-area insets from Kotlin so controls stay clear of cutouts and gesture bars.
window.__applySafeInsets = function applySafeInsets(topPx, bottomPx, leftPx, rightPx) {
  const root = document.documentElement.style;
  root.setProperty('--safe-top', `${topPx}px`);
  root.setProperty('--safe-bottom', `${bottomPx}px`);
  root.setProperty('--safe-left', `${leftPx}px`);
  root.setProperty('--safe-right', `${rightPx}px`);
  renderer.setSafeBottom(bottomPx);
};

// Expose pause/resume hooks for Android Activity lifecycle.
window.__onHostPause = function onHostPause() {
  if (audio.isPlaying) {
    audio.pause();
    syncPlayUi();
  }
};

window.__onHostResume = function onHostResume() {
  renderer.resize();
};

const renderer = new BeatSyncRenderer(dom.canvas, (errMsg) => {
  dom.clockChip.textContent = 'GL2 FAIL';
  if (bridge && typeof bridge.onWebGL2Error === 'function') {
    bridge.onWebGL2Error(errMsg);
  }
});

const audio = new DrumAudioEngine({
  onVisualStep: (ev) => {
    const isMajor = ev.isTarget || ev.isBeat || ev.snareAmt >= 2;
    if (!isMajor) return;
    const text = ev.syllable || String(ev.beatNum);
    dom.beatGlyph.textContent = text;
    dom.beatSub.textContent = ev.isTarget
      ? (audio.targetMode === 'drums' ? (ev.snareAmt >= 2 ? 'SNARE HIT' : 'KICK HIT') : `BEAT ${ev.beatNum}`)
      : GROOVES[audio.grooveId].name;
    dom.beatGlyph.classList.add('pop');
    if (state.lastGlyphTimeout) clearTimeout(state.lastGlyphTimeout);
    state.lastGlyphTimeout = setTimeout(() => dom.beatGlyph.classList.remove('pop'), 75);
  },
});

function applySavedSettings() {
  const saved = loadSettings();
  if (!saved) return;
  if (typeof saved.bpm === 'number') audio.setBpm(saved.bpm);
  if (saved.grooveId && GROOVES[saved.grooveId]) audio.setGroove(saved.grooveId);
  if (saved.trackMode) audio.setTrackMode(saved.trackMode);
  if (saved.targetMode) audio.setTargetMode(saved.targetMode);
  if (typeof saved.offsetMs === 'number') state.offsetMs = Math.max(-200, Math.min(200, Math.round(saved.offsetMs)));
  if (saved.tapFx) audio.tapFx = saved.tapFx;
  if (typeof saved.hapticsEnabled === 'boolean') state.hapticsEnabled = saved.hapticsEnabled;
  if (typeof saved.accentBarOne === 'boolean') audio.accentBarOne = saved.accentBarOne;
}

function classifyDelta(deltaMs) {
  const abs = Math.abs(deltaMs);
  if (abs <= 20) return { label: 'LOCKED IN', cls: 'mint', tintCode: 0 };
  if (abs <= 45) return { label: deltaMs < 0 ? 'EARLY · TIGHT' : 'LATE · TIGHT', cls: 'cyan', tintCode: 1 };
  if (abs <= 80) return { label: deltaMs < 0 ? 'EARLY' : 'LATE', cls: 'amber', tintCode: 2 };
  return { label: deltaMs < 0 ? 'VERY EARLY' : 'VERY LATE', cls: 'coral', tintCode: 3 };
}

function computeStats() {
  const taps = state.recentTaps;
  const n = taps.length;
  if (n === 0) {
    return { count: 0, avg: 0, jitter: 0, min: 0, max: 0, median: 0, p90Abs: 0, earlyPct: 0, pocketPct: 0, latePct: 0, avgBridge: null, avgJsDelay: 0 };
  }
  const vals = taps.map((t) => t.deltaMs);
  const sum = vals.reduce((a, b) => a + b, 0);
  const avg = sum / n;
  const variance = vals.reduce((acc, v) => acc + (v - avg) * (v - avg), 0) / n;
  const jitter = Math.sqrt(variance);
  const sorted = [...vals].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[n - 1];
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const absSorted = vals.map((v) => Math.abs(v)).sort((a, b) => a - b);
  const p90Abs = absSorted[Math.min(n - 1, Math.floor(n * 0.9))];

  let pocket = 0;
  let early = 0;
  let late = 0;
  for (const v of vals) {
    if (Math.abs(v) <= 20) pocket++;
    else if (v < 0) early++;
    else late++;
  }

  const avgBridge = state.bridgeSamples.length > 0
    ? state.bridgeSamples.reduce((a, b) => a + b, 0) / state.bridgeSamples.length
    : null;
  const avgJsDelay = state.jsDelaySamples.length > 0
    ? state.jsDelaySamples.reduce((a, b) => a + b, 0) / state.jsDelaySamples.length
    : 0;

  return {
    count: n,
    avg,
    jitter,
    min,
    max,
    median,
    p90Abs,
    earlyPct: (early / n) * 100,
    pocketPct: (pocket / n) * 100,
    latePct: (late / n) * 100,
    avgBridge,
    avgJsDelay,
  };
}

function fmtSigned(v, decimals = 0) {
  const rounded = v.toFixed(decimals);
  return (Number(rounded) > 0 ? '+' : '') + rounded;
}

function updateStatsUi(lastTap = null) {
  const st = computeStats();
  state.lastAvgMs = st.avg;

  if (lastTap) {
    const info = classifyDelta(lastTap.deltaMs);
    dom.deltaValue.textContent = fmtSigned(lastTap.deltaMs, 0);
    dom.judgePill.textContent = info.label;
    dom.judgePill.className = `judge-pill ${info.cls}`;
  } else if (st.count === 0) {
    dom.deltaValue.textContent = '--';
    dom.judgePill.textContent = audio.isPlaying ? 'TAP ON BEAT' : 'READY';
    dom.judgePill.className = 'judge-pill';
  }

  dom.statAvg.textContent = st.count > 0 ? `${fmtSigned(st.avg, 1)}ms` : '--';
  dom.statJitter.textContent = st.count >= 2 ? `${st.jitter.toFixed(1)}ms` : '--';
  if (st.avgBridge !== null) {
    dom.statBridge.textContent = `${st.avgBridge.toFixed(1)}ms`;
  } else if (st.count > 0) {
    dom.statBridge.textContent = `${st.avgJsDelay.toFixed(1)}ms`;
  } else {
    dom.statBridge.textContent = '--';
  }
  dom.statTaps.textContent = String(st.count);
  dom.sparkOffsetBadge.textContent = `OFF ${fmtSigned(state.offsetMs, 0)} ms`;

  // Update diagnostics panel if open
  if (!dom.sheetDiag.hidden) {
    renderDiagnostics();
  }
}

function syncControlsUi() {
  dom.bpmNum.textContent = String(audio.bpm);
  dom.calBpmVal.textContent = `${audio.bpm} BPM`;
  dom.calBpmSlider.value = String(audio.bpm);
  dom.grooveName.textContent = GROOVES[audio.grooveId].name;
  dom.calOffsetSlider.value = String(state.offsetMs);
  dom.calOffsetVal.textContent = `${fmtSigned(state.offsetMs, 0)} ms`;
  dom.sparkOffsetBadge.textContent = `OFF ${fmtSigned(state.offsetMs, 0)} ms`;
  dom.toggleHaptics.checked = state.hapticsEnabled;
  dom.toggleAccent.checked = audio.accentBarOne;

  document.querySelectorAll('[data-track]').forEach((b) => {
    b.classList.toggle('active', b.dataset.track === audio.trackMode);
  });
  document.querySelectorAll('[data-target]').forEach((b) => {
    b.classList.toggle('active', b.dataset.target === audio.targetMode);
  });
  document.querySelectorAll('[data-groove]').forEach((b) => {
    b.classList.toggle('active', b.dataset.groove === audio.grooveId);
  });
  document.querySelectorAll('[data-tapfx]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tapfx === audio.tapFx);
  });
}

function syncPlayUi() {
  const live = audio.isPlaying;
  dom.btnPlay.classList.toggle('playing', live);
  dom.iconPlay.hidden = live;
  dom.iconStop.hidden = !live;
  dom.statusDot.classList.toggle('live', live);
  if (!live) {
    dom.beatGlyph.textContent = 'TAP';
    dom.beatSub.textContent = 'ANYWHERE TO START';
    if (state.recentTaps.length === 0) {
      dom.judgePill.textContent = 'READY';
    }
  } else {
    dom.beatSub.textContent = audio.targetMode === 'drums' ? 'FOLLOW THE DRUMS' : 'KEEP THE BEAT';
    if (state.recentTaps.length === 0) {
      dom.judgePill.textContent = 'LISTEN & TAP';
    }
  }
}

function togglePlay() {
  if (audio.isPlaying) {
    audio.stop();
  } else {
    audio.start();
  }
  syncPlayUi();
}

function resetMetrics() {
  state.recentTaps = [];
  state.bridgeSamples = [];
  state.jsDelaySamples = [];
  state.streak = 0;
  state.bestStreak = 0;
  updateStatsUi(null);
}

function getNativeDiag() {
  if (!bridge || typeof bridge.getDiagnosticsJson !== 'function') return null;
  try {
    return JSON.parse(bridge.getDiagnosticsJson());
  } catch {
    return null;
  }
}

function renderDiagnostics() {
  const st = computeStats();
  const aDiag = audio.getDiagnostics();
  const nDiag = getNativeDiag();
  const glDiag = renderer.info;

  const items = [
    { k: 'RENDER ENGINE', v: glDiag.ok ? `${glDiag.contextType} (${glDiag.glslVersion})` : `FAILED: ${glDiag.error}`, wide: true },
    { k: 'GPU RENDERER', v: glDiag.renderer, wide: true },
    { k: 'AUDIO CLOCK', v: `${aDiag.clockMode} · ${aDiag.sampleRate}` },
    { k: 'OUTPUT TS API', v: aDiag.hasOutputTimestamp },
    { k: 'BASE / OUT LAT', v: `${aDiag.baseLatency} / ${aDiag.outputLatency}` },
    { k: 'LIVE FPS', v: state.fps > 0 ? `${Math.round(state.fps)} fps` : '—' },
    { k: 'MEAN / MEDIAN', v: st.count > 0 ? `${fmtSigned(st.avg, 1)} / ${fmtSigned(st.median, 1)} ms` : '—' },
    { k: 'JITTER / P90 ABS', v: st.count >= 2 ? `±${st.jitter.toFixed(1)} / ${st.p90Abs.toFixed(0)} ms` : '—' },
    { k: 'MIN / MAX', v: st.count > 0 ? `${fmtSigned(st.min, 0)} / ${fmtSigned(st.max, 0)} ms` : '—' },
    { k: 'BEST STREAK', v: `${state.bestStreak} (±35ms)` },
    { k: 'JS EVENT DELAY', v: st.count > 0 ? `${st.avgJsDelay.toFixed(2)} ms avg` : '—' },
    { k: 'NATIVE QUEUE', v: st.avgBridge !== null ? `${st.avgBridge.toFixed(2)} ms avg` : 'Web-only' },
  ];

  if (nDiag) {
    items.push(
      { k: 'ANDROID / SDK', v: `${nDiag.androidRelease} (API ${nDiag.sdkInt})` },
      { k: 'WEBVIEW VER', v: `${nDiag.webViewVersion}` },
      { k: 'DEVICE', v: nDiag.deviceModel, wide: true },
      { k: 'NATIVE AUDIO', v: `${nDiag.nativeSampleRate} Hz · ${nDiag.framesPerBuffer} frames` },
      { k: 'AUDIO FLAGS', v: `LL:${nDiag.lowLatency ? 'Y' : 'N'} PRO:${nDiag.proAudio ? 'Y' : 'N'}` },
    );
  }

  dom.diagGrid.textContent = '';
  for (const it of items) {
    const cell = document.createElement('div');
    cell.className = it.wide ? 'diag-item wide' : 'diag-item';
    const k = document.createElement('span');
    k.className = 'diag-k';
    k.textContent = it.k;
    const v = document.createElement('span');
    v.className = 'diag-v';
    v.textContent = String(it.v);
    cell.appendChild(k);
    cell.appendChild(v);
    dom.diagGrid.appendChild(cell);
  }

  dom.distEarly.textContent = `EARLY ${st.earlyPct.toFixed(0)}%`;
  dom.distPocket.textContent = `POCKET (±20ms) ${st.pocketPct.toFixed(0)}%`;
  dom.distLate.textContent = `LATE ${st.latePct.toFixed(0)}%`;
  dom.distBarEarly.style.width = `${st.earlyPct.toFixed(1)}%`;
  dom.distBarPocket.style.width = `${st.pocketPct.toFixed(1)}%`;
  dom.distBarLate.style.width = `${st.latePct.toFixed(1)}%`;
}

function buildTextReport() {
  const st = computeStats();
  const aDiag = audio.getDiagnostics();
  const nDiag = getNativeDiag();
  return JSON.stringify({
    app: 'BeatSync Lab',
    timestamp: new Date().toISOString(),
    settings: { bpm: audio.bpm, groove: audio.grooveId, trackMode: audio.trackMode, targetMode: audio.targetMode, offsetMs: state.offsetMs },
    metrics: {
      taps: st.count,
      avgMs: Number(st.avg.toFixed(2)),
      medianMs: Number(st.median.toFixed(2)),
      jitterStdMs: Number(st.jitter.toFixed(2)),
      p90AbsMs: Number(st.p90Abs.toFixed(2)),
      minMs: Number(st.min.toFixed(1)),
      maxMs: Number(st.max.toFixed(1)),
      pocketPct: Number(st.pocketPct.toFixed(1)),
      avgJsEventDelayMs: Number(st.avgJsDelay.toFixed(2)),
      avgNativeQueueMs: st.avgBridge !== null ? Number(st.avgBridge.toFixed(2)) : null,
    },
    webgl2: renderer.info,
    webAudio: aDiag,
    android: nDiag,
  }, null, 2);
}

// Primary tap handler on the full-screen WebGL2 canvas.
dom.canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const nowPerf = performance.now();
  // Use the event timestamp when it shares performance.now() epoch, otherwise fallback safely.
  const eventPerf = typeof e.timeStamp === 'number' && Math.abs(nowPerf - e.timeStamp) < 500
    ? e.timeStamp
    : nowPerf;
  const jsDelayMs = Math.max(0, nowPerf - eventPerf);

  let nativeQueueMs = null;
  if (bridge && typeof bridge.getLastTouchQueueDelayMs === 'function') {
    const q = bridge.getLastTouchQueueDelayMs();
    if (typeof q === 'number' && q >= 0 && q < 250) {
      nativeQueueMs = q;
    }
  }

  // If stopped, first tap starts the groove immediately!
  if (!audio.isPlaying) {
    audio.start();
    syncPlayUi();
    renderer.spawnTap(e.clientX, e.clientY, 1);
    if (state.hapticsEnabled && bridge && typeof bridge.hapticTap === 'function') {
      bridge.hapticTap();
    }
    return;
  }

  audio.playTapFeedback();
  if (state.hapticsEnabled && bridge && typeof bridge.hapticTap === 'function') {
    bridge.hapticTap();
  }

  const heardCtxTime = audio.perfToAudibleCtxTime(eventPerf);
  const rawHit = audio.findNearestTarget(heardCtxTime, 0);
  const calHit = audio.findNearestTarget(heardCtxTime, state.offsetMs / 1000);

  if (!calHit) {
    // Lead-in before beat 1 — show cyan ripple without skewing stats.
    renderer.spawnTap(e.clientX, e.clientY, 1);
    return;
  }

  const deltaMs = calHit.deltaMs;
  const rawDeltaMs = rawHit ? rawHit.deltaMs : deltaMs;
  const info = classifyDelta(deltaMs);

  const tapRecord = {
    deltaMs,
    rawDeltaMs,
    tintCode: info.tintCode,
    jsDelayMs,
    nativeQueueMs,
    ts: Date.now(),
  };

  state.recentTaps.push(tapRecord);
  if (state.recentTaps.length > 200) state.recentTaps.shift();

  state.jsDelaySamples.push(jsDelayMs);
  if (state.jsDelaySamples.length > 32) state.jsDelaySamples.shift();

  if (nativeQueueMs !== null) {
    state.bridgeSamples.push(nativeQueueMs);
    if (state.bridgeSamples.length > 32) state.bridgeSamples.shift();
  }

  if (Math.abs(deltaMs) <= 35) {
    state.streak++;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
  } else {
    state.streak = 0;
  }

  renderer.spawnTap(e.clientX, e.clientY, info.tintCode);
  updateStatsUi(tapRecord);
});

// Controls wiring
dom.btnPlay.addEventListener('click', togglePlay);
dom.btnReset.addEventListener('click', resetMetrics);
dom.btnDiagReset.addEventListener('click', () => {
  resetMetrics();
  renderDiagnostics();
});

dom.bpmDown.addEventListener('click', () => {
  audio.setBpm(audio.bpm - 2);
  syncControlsUi();
  saveSettings();
});
dom.bpmUp.addEventListener('click', () => {
  audio.setBpm(audio.bpm + 2);
  syncControlsUi();
  saveSettings();
});

dom.btnGroove.addEventListener('click', () => {
  const idx = GROOVE_ORDER.indexOf(audio.grooveId);
  const next = GROOVES[GROOVE_ORDER[(idx + 1) % GROOVE_ORDER.length]];
  audio.setGroove(next.id);
  audio.setBpm(next.defaultBpm);
  syncControlsUi();
  saveSettings();
});

document.querySelectorAll('[data-track]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.setTrackMode(btn.dataset.track);
    syncControlsUi();
    saveSettings();
  });
});

document.querySelectorAll('[data-target]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.setTargetMode(btn.dataset.target);
    syncControlsUi();
    saveSettings();
  });
});

document.querySelectorAll('[data-groove]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const g = GROOVES[btn.dataset.groove];
    audio.setGroove(g.id);
    audio.setBpm(g.defaultBpm);
    syncControlsUi();
    saveSettings();
  });
});

document.querySelectorAll('[data-tapfx]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.tapFx = btn.dataset.tapfx;
    syncControlsUi();
    saveSettings();
  });
});

dom.calOffsetSlider.addEventListener('input', () => {
  state.offsetMs = Number(dom.calOffsetSlider.value);
  dom.calOffsetVal.textContent = `${fmtSigned(state.offsetMs, 0)} ms`;
  dom.sparkOffsetBadge.textContent = `OFF ${fmtSigned(state.offsetMs, 0)} ms`;
  saveSettings();
});

dom.btnApplyAvg.addEventListener('click', () => {
  if (state.recentTaps.length === 0) return;
  // Average of raw uncompensated deltas directly tells us the device/output bias.
  const rawAvg = state.recentTaps.reduce((a, t) => a + t.rawDeltaMs, 0) / state.recentTaps.length;
  state.offsetMs = Math.max(-200, Math.min(200, Math.round(rawAvg)));
  syncControlsUi();
  saveSettings();
});

dom.btnZeroOffset.addEventListener('click', () => {
  state.offsetMs = 0;
  syncControlsUi();
  saveSettings();
});

dom.calBpmSlider.addEventListener('input', () => {
  audio.setBpm(Number(dom.calBpmSlider.value));
  syncControlsUi();
  saveSettings();
});

document.querySelectorAll('.preset-bpm').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.setBpm(Number(btn.dataset.bpm));
    syncControlsUi();
    saveSettings();
  });
});

dom.toggleHaptics.addEventListener('change', () => {
  state.hapticsEnabled = dom.toggleHaptics.checked;
  saveSettings();
});

dom.toggleAccent.addEventListener('change', () => {
  audio.accentBarOne = dom.toggleAccent.checked;
  saveSettings();
});

// Sheets
dom.btnCal.addEventListener('click', () => {
  dom.sheetCal.hidden = false;
  syncControlsUi();
});

dom.btnDiag.addEventListener('click', () => {
  dom.sheetDiag.hidden = false;
  renderDiagnostics();
});

document.querySelectorAll('.close-sheet').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.dataset.close).hidden = true;
  });
});

[dom.sheetCal, dom.sheetDiag].forEach((backdrop) => {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.hidden = true;
  });
});

dom.btnCopyReport.addEventListener('click', async () => {
  const report = buildTextReport();
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(report);
    } else if (bridge && typeof bridge.copyText === 'function') {
      bridge.copyText(report);
    }
    dom.copyToast.hidden = false;
    setTimeout(() => { dom.copyToast.hidden = true; }, 1800);
  } catch {
    if (bridge && typeof bridge.copyText === 'function') {
      bridge.copyText(report);
      dom.copyToast.hidden = false;
      setTimeout(() => { dom.copyToast.hidden = true; }, 1800);
    }
  }
});

// Space bar support on keyboards / emulators
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    const rect = dom.canvas.getBoundingClientRect();
    dom.canvas.dispatchEvent(new PointerEvent('pointerdown', {
      clientX: rect.width * 0.5,
      clientY: rect.height * 0.47,
      pointerId: 99,
      bubbles: false,
    }));
  }
});

// Frame loop — re-arm rAF BEFORE running tick so early returns/errors never kill the loop.
function frame(nowPerf) {
  window.requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0.001, (nowPerf - state.lastFrameTime) / 1000));
  state.lastFrameTime = nowPerf;

  // Live FPS calculation updated twice per second.
  state.fpsAccum += dt;
  state.fpsFrames++;
  if (state.fpsAccum >= 0.5) {
    state.fps = state.fpsFrames / state.fpsAccum;
    state.fpsAccum = 0;
    state.fpsFrames = 0;
    dom.sparkFps.textContent = `${Math.round(state.fps)} FPS`;
    if (renderer.info.ok) {
      dom.clockChip.textContent = `GL2 · ${audio.clockMode}`;
    }
  }

  const nowAudible = audio.getVisualAudioTime();
  audio.pumpVisualEvents(nowAudible, dt);

  const beatSec = 60.0 / audio.bpm;
  const leadWindowSec = beatSec * 1.35;
  const upcomingRings = audio.isPlaying
    ? audio.getUpcomingTargets(nowAudible, state.offsetMs / 1000, leadWindowSec)
    : [];

  const spacer = document.querySelector('.gl-strip-spacer');
  const stripRect = spacer ? spacer.getBoundingClientRect() : null;

  renderer.render(
    {
      energy: audio.energy,
      upcomingRings,
      recentTaps: state.recentTaps,
      statsCount: state.recentTaps.length,
      avgMs: state.lastAvgMs,
      groove: GROOVES[audio.grooveId],
      isPlaying: audio.isPlaying,
      stepFloat: audio.getActiveStepFloat(nowAudible),
      stripRect,
    },
    dt,
    nowPerf / 1000,
  );
}

applySavedSettings();
syncControlsUi();
syncPlayUi();
updateStatsUi(null);
window.requestAnimationFrame(frame);
