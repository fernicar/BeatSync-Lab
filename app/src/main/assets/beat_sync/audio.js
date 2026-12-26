// Real-time Web Audio lookahead scheduler + beatbox-style vocal drum synthesizer.
// Zero external audio files required; locked directly to audioCtx.currentTime.

export const GROOVES = {
  boombap: {
    id: 'boombap',
    name: 'BOOM BAP',
    defaultBpm: 96,
    swing: 0.08, // subtle head-nod swing on offbeat 16ths
    // 16-step patterns (1 = hit, 2 = accented)
    kick:  [2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1],
    hat:   [1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 1, 0, 1, 0, 2, 0],
    bass:  [55, 0, 0, 0, 0, 0, 65.4, 0, 49, 0, 0, 0, 0, 0, 55, 0],
    syllables: ['BUH', '', 'ts', '', 'PF', '', 'tsh', 'bh', 'hm', '', 'bh', '', 'PF', '', 'tsh', 'k'],
  },
  funk: {
    id: 'funk',
    name: 'POCKET FUNK',
    defaultBpm: 108,
    swing: 0.12,
    kick:  [2, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    snare: [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0],
    hat:   [1, 1, 1, 1, 1, 0, 2, 1, 1, 1, 1, 1, 1, 0, 2, 1],
    bass:  [65.4, 0, 0, 73.4, 0, 0, 82.4, 0, 65.4, 0, 98, 0, 0, 0, 73.4, 0],
    syllables: ['BUH', 'tk', 'ts', 'bh', 'KAH', '', 'tsh', 'k', 'ts', 'bh', 'ts', 'tk', 'KAH', '', 'bh', 'ts'],
  },
  break: {
    id: 'break',
    name: 'BREAKBEAT',
    defaultBpm: 124,
    swing: 0.04,
    kick:  [2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0],
    snare: [0, 0, 0, 0, 2, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 1],
    hat:   [1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 2, 0, 1, 1, 1, 0],
    bass:  [73.4, 0, 73.4, 0, 0, 0, 65.4, 0, 58.3, 0, 73.4, 0, 0, 0, 87.3, 0],
    syllables: ['BUH', '', 'bh', 'ts', 'PF', '', 'ts', 'k', 'ts', 'k', 'BUH', '', 'PF', 'ts', 'bh', 'k'],
  },
};

export const GROOVE_ORDER = ['boombap', 'funk', 'break'];

export class DrumAudioEngine {
  constructor(callbacks = {}) {
    this.onVisualStep = callbacks.onVisualStep || (() => {});
    this.ctx = null;
    this.noiseBuffer = null;
    this.masterGain = null;
    this.isPlaying = false;
    this.bpm = 96;
    this.grooveId = 'boombap';
    this.trackMode = 'both'; // 'beatbox' | 'click' | 'both'
    this.targetMode = 'quarter'; // 'quarter' | 'backbeat' | 'drums'
    this.tapFx = 'mute'; // 'mute' | 'tick' | 'rim'
    this.accentBarOne = true;

    this.schedulerTimer = null;
    this.scheduleAheadSec = 0.14;
    this.lookaheadMs = 20;

    this.nextStepTime = 0;
    this.currentStep = 0;
    this.currentBar = 0;
    this.sessionStartCtxTime = 0;

    // Anchor fallback when getOutputTimestamp() is unsupported/zero.
    this.lastPerfAnchor = 0;
    this.lastCtxAnchor = 0;
    this.clockMode = 'INIT';

    // Scheduled event ring for visual pulses and tap judging.
    this.events = [];
    this.stepHistory = [];

    // Instant decay envelopes for WebGL2 energy glow.
    this.energy = { kick: 0, snare: 0, hat: 0, target: 0 };
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;

      // Soft studio compressor keeps beatbox + click punchy without clipping on phone speakers.
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.updateAnchor();
    return this.ctx;
  }

  createNoiseBuffer(ctx) {
    const length = Math.floor(ctx.sampleRate * 0.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  updateAnchor() {
    if (!this.ctx) return;
    this.lastCtxAnchor = this.ctx.currentTime;
    this.lastPerfAnchor = performance.now();
  }

  // Maps a DOMHighResTimeStamp (performance.now() epoch) to the audible AudioContext time
  // currently leaving the speaker, using getOutputTimestamp() when available.
  perfToAudibleCtxTime(perfMs) {
    if (!this.ctx) return 0;
    if (typeof this.ctx.getOutputTimestamp === 'function') {
      const ts = this.ctx.getOutputTimestamp();
      if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
        this.clockMode = 'OUTPUT_TS';
        return ts.contextTime + (perfMs - ts.performanceTime) / 1000;
      }
    }
    const baseLat = this.ctx.baseLatency || 0;
    const outLat = this.ctx.outputLatency || 0;
    const totalLat = outLat > 0 ? outLat : baseLat;
    this.clockMode = totalLat > 0 ? 'CTX_LAT' : 'CTX_RAW';
    return this.ctx.currentTime + (perfMs - performance.now()) / 1000 - totalLat;
  }

  getVisualAudioTime() {
    if (!this.ctx) return 0;
    return this.perfToAudibleCtxTime(performance.now());
  }

  getDiagnostics() {
    if (!this.ctx) {
      return {
        state: 'uninitialized',
        sampleRate: '—',
        baseLatency: '—',
        outputLatency: '—',
        clockMode: this.clockMode,
        hasOutputTimestamp: '—',
      };
    }
    const ts = typeof this.ctx.getOutputTimestamp === 'function' ? this.ctx.getOutputTimestamp() : null;
    const tsActive = Boolean(ts && ts.contextTime > 0);
    return {
      state: this.ctx.state,
      sampleRate: `${this.ctx.sampleRate} Hz`,
      baseLatency: this.ctx.baseLatency != null ? `${(this.ctx.baseLatency * 1000).toFixed(1)} ms` : 'n/a',
      outputLatency: this.ctx.outputLatency != null && this.ctx.outputLatency > 0 ? `${(this.ctx.outputLatency * 1000).toFixed(1)} ms` : 'n/a',
      clockMode: this.clockMode,
      hasOutputTimestamp: tsActive ? 'Yes (active)' : typeof this.ctx.getOutputTimestamp === 'function' ? 'Yes (0)' : 'No',
    };
  }

  setBpm(bpm) {
    this.bpm = Math.max(60, Math.min(180, Math.round(bpm)));
  }

  setGroove(id) {
    if (GROOVES[id]) {
      this.grooveId = id;
    }
  }

  setTrackMode(mode) {
    this.trackMode = mode;
  }

  setTargetMode(mode) {
    this.targetMode = mode;
    // Re-tag future events so visual rings match immediately.
    const now = this.ctx ? this.ctx.currentTime : 0;
    const groove = GROOVES[this.grooveId];
    for (const ev of this.events) {
      if (ev.time > now + 0.02) {
        ev.isTarget = this.isTargetStep(ev.step, groove);
      }
    }
  }

  isTargetStep(step, groove) {
    if (this.targetMode === 'quarter') {
      return step % 4 === 0;
    }
    if (this.targetMode === 'backbeat') {
      return step === 4 || step === 12;
    }
    // 'drums': follow kick (accented or main) + snare hits in the beatbox pattern
    return groove.kick[step] > 0 || groove.snare[step] >= 2;
  }

  start() {
    const ctx = this.ensureContext();
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.currentStep = 0;
    this.currentBar = 0;
    this.events = [];
    this.sessionStartCtxTime = ctx.currentTime + 0.14;
    this.nextStepTime = this.sessionStartCtxTime;

    this.scheduler();
    this.schedulerTimer = window.setInterval(() => this.scheduler(), this.lookaheadMs);
  }

  stop() {
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  pause() {
    if (this.isPlaying) {
      this.stop();
    }
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  scheduler() {
    if (!this.isPlaying || !this.ctx) return;
    const now = this.ctx.currentTime;
    while (this.nextStepTime < now + this.scheduleAheadSec) {
      this.scheduleStep(this.currentStep, this.currentBar, this.nextStepTime);
      this.advanceStep();
    }
    // Trim old events beyond 10 seconds ago.
    const cutoff = now - 10;
    while (this.events.length > 0 && this.events[0].time < cutoff) {
      this.events.shift();
    }
    this.updateAnchor();
  }

  advanceStep() {
    const groove = GROOVES[this.grooveId];
    const sixteenth = 60.0 / this.bpm / 4.0;
    // Apply swing pair: even steps lengthen slightly, odd steps shorten to stay locked to the beat.
    const swingOffset = groove.swing * sixteenth;
    const stepDur = this.currentStep % 2 === 0 ? sixteenth + swingOffset : sixteenth - swingOffset;
    this.nextStepTime += stepDur;
    this.currentStep++;
    if (this.currentStep >= 16) {
      this.currentStep = 0;
      this.currentBar++;
    }
  }

  scheduleStep(step, bar, time) {
    const groove = GROOVES[this.grooveId];
    const wantBox = this.trackMode === 'beatbox' || this.trackMode === 'both';
    const wantClick = this.trackMode === 'click' || this.trackMode === 'both';

    const kickAmt = groove.kick[step] || 0;
    const snareAmt = groove.snare[step] || 0;
    const hatAmt = groove.hat[step] || 0;
    const bassFreq = groove.bass[step] || 0;
    const isBeat = step % 4 === 0;
    const beatNum = Math.floor(step / 4) + 1;
    const isDownbeat = step === 0;
    const isTarget = this.isTargetStep(step, groove);

    let kind = 'hat';
    if (snareAmt >= 2) kind = 'snare';
    else if (kickAmt >= 1) kind = 'kick';
    else if (isDownbeat) kind = 'downbeat';
    else if (isBeat) kind = 'beat';

    if (wantBox) {
      if (kickAmt > 0) this.playBeatboxKick(time, kickAmt >= 2 ? 1.0 : 0.72);
      if (snareAmt > 0) this.playBeatboxSnare(time, snareAmt >= 2 ? 0.95 : 0.42);
      if (hatAmt > 0) this.playBeatboxHat(time, hatAmt >= 2);
      if (bassFreq > 0) this.playVocalBass(time, bassFreq);
    }

    if (wantClick && isBeat) {
      const clickLevel = this.trackMode === 'both' ? 0.42 : 0.95;
      const accent = this.accentBarOne && isDownbeat;
      this.playMetronomeClick(time, accent, clickLevel);
    }

    const ev = {
      time,
      step,
      bar,
      beatNum,
      isBeat,
      isDownbeat,
      isTarget,
      kickAmt,
      snareAmt,
      hatAmt,
      kind,
      syllable: groove.syllables[step] || (isBeat ? String(beatNum) : ''),
      triggered: false,
    };
    this.events.push(ev);
  }

  // Called once per animation frame with audible audioCtx time to drive reactive visuals.
  pumpVisualEvents(nowAudible, dt) {
    const decay = Math.exp(-dt * 12);
    this.energy.kick *= decay;
    this.energy.snare *= decay;
    this.energy.hat *= decay;
    this.energy.target *= Math.exp(-dt * 8.5);

    for (const ev of this.events) {
      if (!ev.triggered && ev.time <= nowAudible) {
        ev.triggered = true;
        if (ev.kickAmt > 0) this.energy.kick = Math.max(this.energy.kick, ev.kickAmt >= 2 ? 1.0 : 0.72);
        if (ev.snareAmt > 0) this.energy.snare = Math.max(this.energy.snare, ev.snareAmt >= 2 ? 1.0 : 0.48);
        if (ev.hatAmt > 0) this.energy.hat = Math.max(this.energy.hat, ev.hatAmt >= 2 ? 0.9 : 0.5);
        if (ev.isTarget) this.energy.target = 1.0;
        this.onVisualStep(ev);
      }
    }
  }

  getActiveStepFloat(nowAudible) {
    // Interpolates continuous playhead position 0..16 for the sequencer strip.
    let latest = null;
    for (let i = this.events.length - 1; i >= 0; i--) {
      if (this.events[i].time <= nowAudible) {
        latest = this.events[i];
        break;
      }
    }
    if (!latest) return 0;
    const sixteenth = 60.0 / this.bpm / 4.0;
    const frac = Math.max(0, Math.min(1, (nowAudible - latest.time) / sixteenth));
    return (latest.step + frac) % 16;
  }

  getUpcomingTargets(nowAudible, offsetSec, leadWindowSec) {
    const list = [];
    for (const ev of this.events) {
      if (!ev.isTarget) continue;
      const targetTime = ev.time + offsetSec;
      const remaining = targetTime - nowAudible;
      if (remaining > -0.06 && remaining <= leadWindowSec) {
        list.push({
          remaining,
          progress: 1.0 - remaining / leadWindowSec,
          kind: ev.snareAmt >= 2 ? 2 : ev.isDownbeat ? 1 : 0,
        });
        if (list.length >= 4) break;
      }
    }
    return list;
  }

  findNearestTarget(heardCtxTime, offsetSec) {
    let best = null;
    let bestAbs = Infinity;
    for (const ev of this.events) {
      if (!ev.isTarget) continue;
      const deltaMs = (heardCtxTime - (ev.time + offsetSec)) * 1000;
      const abs = Math.abs(deltaMs);
      if (abs < bestAbs) {
        bestAbs = abs;
        best = { deltaMs, event: ev };
      }
    }
    // Reject taps completely outside a beat window (e.g., before beat 1 started).
    if (!best || bestAbs > 450) return null;
    return best;
  }

  // Optional immediate tap sound feedback.
  playTapFeedback() {
    if (!this.ctx || this.tapFx === 'mute') return;
    const t = this.ctx.currentTime;
    if (this.tapFx === 'tick') {
      this.playMetronomeClick(t, false, 0.5, 2250);
    } else if (this.tapFx === 'rim') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(190, t + 0.032);
      gain.gain.setValueAtTime(0.45, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.038);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.045);
    }
  }

  // --- Synthesized vocal beatbox voices ---

  playBeatboxKick(t, level) {
    // Vocal "buh" sub thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.065);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.17);
    gain.gain.setValueAtTime(0.92 * level, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.22);

    // Lip plosive puff ("p/b")
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(680, t);
    bp.Q.value = 1.6;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.42 * level, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.042);
  }

  playBeatboxSnare(t, level) {
    // Chest/throat vocal punch ("pf-kah")
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(230, t);
    osc.frequency.exponentialRampToValueAtTime(118, t + 0.055);
    og.gain.setValueAtTime(0.55 * level, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.08);

    // Resonant lip-hiss burst ("pf")
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1550, t);
    bp.frequency.exponentialRampToValueAtTime(1050, t + 0.11);
    bp.Q.value = 1.25;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.68 * level, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.125);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + 0.135);

    // Crisp consonant snap ("k")
    const snap = this.ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3600, t);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.38 * level, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.024);
    snap.connect(hp);
    hp.connect(sg);
    sg.connect(this.masterGain);
    snap.start(t);
    snap.stop(t + 0.03);
  }

  playBeatboxHat(t, isOpen) {
    // Mouth "tss / tsh" consonant hi-hat
    const dur = isOpen ? 0.14 : 0.042;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(isOpen ? 5600 : 7200, t);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isOpen ? 7600 : 9400, t);
    bp.Q.value = isOpen ? 1.0 : 1.5;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isOpen ? 0.24 : 0.19, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    noise.connect(hp);
    hp.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    noise.start(t);
    noise.stop(t + dur + 0.01);
  }

  playVocalBass(t, freq) {
    // Warm "mm-buh" hummed bassline giving musical groove
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 3.2;
    lp.frequency.setValueAtTime(220, t);
    lp.frequency.exponentialRampToValueAtTime(520, t + 0.055);
    lp.frequency.exponentialRampToValueAtTime(240, t + 0.22);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  playMetronomeClick(t, isAccent, level = 0.85, overrideFreq = null) {
    const freq = overrideFreq || (isAccent ? 1760 : 1140);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + 0.028);
    g.gain.setValueAtTime((isAccent ? 0.65 : 0.44) * level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.05);
  }
}
