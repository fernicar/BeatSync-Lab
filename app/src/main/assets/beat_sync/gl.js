// Pure WebGL2 (GLSL 300 es) studio drum-sync renderer.
// Renders:
//  1. Procedural obsidian studio backdrop + bass-reactive radial glow + target strike ring
//  2. Up to 4 approaching beat pulse rings locked to Web Audio time
//  3. Up to 8 simultaneous GPU touch shockwave ripples originating at exact tap coords
//  4. Radial timing distribution arc (-120ms..+120ms around top of strike ring)
//  5. Live scrolling timing drift sparkline + 16-step beatbox drum sequencer rail
//  6. Radial tap spark bursts

const MAX_RIPPLES = 8;
const MAX_RINGS = 4;

const FULLSCREEN_VS = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}
`;

const FULLSCREEN_FS = `#version 300 es
precision highp float;

out vec4 fragColor;

uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uStrikeRadius;
uniform float uTime;
uniform float uKick;
uniform float uSnare;
uniform float uHat;
uniform float uTargetFlash;

// Upcoming target pulse rings: x = progress (0..1.1), y = kind (0=cyan, 1=amber, 2=coral), z = active
uniform vec3 uRings[${MAX_RINGS}];

// Touch shockwave ripples: xy = pixel coords, z = age seconds, w = tint code (0=mint,1=cyan,2=amber,3=coral)
uniform vec4 uRipples[${MAX_RIPPLES}];

vec3 tintColor(float code) {
  if (code < 0.5) return vec3(0.204, 0.961, 0.659); // mint #34F5A8
  if (code < 1.5) return vec3(0.133, 0.902, 1.000); // cyan #22E6FF
  if (code < 2.5) return vec3(1.000, 0.690, 0.125); // amber #FFB020
  return vec3(1.000, 0.302, 0.427);                 // coral #FF4D6D
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 dVec = px - uCenter;
  float dist = length(dVec);
  float minDim = min(uResolution.x, uResolution.y);

  // Obsidian studio base + subtle radial ambient light reacting to drum hits.
  vec3 col = vec3(0.035, 0.043, 0.062);
  float bgGlow = exp(-dist / (minDim * 0.68));
  col += vec3(0.015, 0.085, 0.115) * bgGlow * (0.45 + 0.75 * uKick);
  col += vec3(0.110, 0.035, 0.060) * exp(-dist / (minDim * 0.48)) * uSnare * 0.65;
  col += vec3(0.045, 0.055, 0.075) * exp(-dist / (minDim * 0.85)) * uHat * 0.25;

  // Fine polar acoustic guide rings around strike zone.
  float guide1 = smoothstep(1.3, 0.0, abs(dist - uStrikeRadius * 1.48));
  float guide2 = smoothstep(1.3, 0.0, abs(dist - uStrikeRadius * 1.95));
  col += vec3(0.10, 0.14, 0.20) * (guide1 * 0.32 + guide2 * 0.20);

  // Soft interior pad fill.
  float innerFill = smoothstep(uStrikeRadius + 2.0, uStrikeRadius - 3.0, dist);
  col += vec3(0.02, 0.07, 0.095) * innerFill * (0.28 + 0.55 * uTargetFlash);

  // Target strike ring (crisp anti-aliased stroke + soft bloom).
  float ringWidth = 2.6 + uKick * 2.2 + uTargetFlash * 2.0;
  float sDist = abs(dist - uStrikeRadius);
  float strikeCore = smoothstep(ringWidth, ringWidth * 0.2, sDist);
  float strikeHalo = exp(-sDist / (11.0 + uTargetFlash * 10.0)) * (0.28 + 0.55 * uTargetFlash);
  vec3 strikeCol = mix(vec3(0.133, 0.902, 1.000), vec3(1.0, 0.69, 0.125), uSnare * 0.45);
  col += strikeCol * (strikeCore * 0.85 + strikeHalo);

  // Subtle dashed outer ring rotating slowly with time.
  float ang = atan(dVec.y, dVec.x);
  float dash = smoothstep(0.0, 0.18, sin(ang * 24.0 + uTime * 0.35));
  float outerR = uStrikeRadius * 1.18 + uKick * 4.0;
  col += vec3(0.14, 0.28, 0.36) * smoothstep(1.5, 0.0, abs(dist - outerR)) * dash * 0.42;

  // Upcoming converging beat rings: start outside and lock right onto uStrikeRadius at progress == 1.0.
  for (int i = 0; i < ${MAX_RINGS}; i++) {
    vec3 r = uRings[i];
    if (r.z > 0.5) {
      float prog = r.x;
      float targetR = mix(uStrikeRadius * 2.35, uStrikeRadius, clamp(prog, 0.0, 1.08));
      float d = abs(dist - targetR);
      float fadeIn = smoothstep(0.0, 0.22, prog);
      float fadeOut = 1.0 - smoothstep(1.0, 1.08, prog);
      float alpha = fadeIn * fadeOut;
      vec3 rCol = r.y > 1.5
        ? vec3(1.000, 0.302, 0.427)
        : (r.y > 0.5 ? vec3(1.000, 0.690, 0.125) : vec3(0.133, 0.902, 1.000));
      float line = smoothstep(2.8, 0.4, d);
      float glow = exp(-d / 14.0) * 0.32;
      col += rCol * (line * 0.92 + glow) * alpha;
    }
  }

  // GPU shockwave ripples expanding from exact finger touch coordinates.
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 rp = uRipples[i];
    if (rp.z >= 0.0 && rp.z < 0.72) {
      float t = rp.z / 0.72;
      float rpDist = length(px - rp.xy);
      float radius = 14.0 + pow(t, 0.68) * (minDim * 0.44);
      float fade = (1.0 - t) * (1.0 - t);
      float d = abs(rpDist - radius);
      float ring = smoothstep(4.0, 0.6, d) * fade;
      float flash = exp(-rpDist / (54.0 * (1.0 - t * 0.5) + 1.0)) * (1.0 - t) * 0.38;
      vec3 rc = tintColor(rp.w);
      col += rc * (ring * 1.15 + flash);
    }
  }

  // Subtle vignette & micro film grain to eliminate gradient banding.
  float vig = smoothstep(minDim * 1.35, minDim * 0.32, dist);
  col *= mix(0.68, 1.0, vig);
  float grain = (hash21(px + fract(uTime * 17.0) * 100.0) - 0.5) * 0.018;
  col += grain;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const BATCH_VS = `#version 300 es
precision highp float;
in vec2 aPos;
in vec4 aColor;
uniform vec2 uResolution;
out vec4 vColor;
void main() {
  vec2 clip = (aPos / uResolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vColor = aColor;
}
`;

const BATCH_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 fragColor;
void main() {
  fragColor = vColor;
}
`;

const COLORS = {
  mint:  [0.204, 0.961, 0.659],
  cyan:  [0.133, 0.902, 1.000],
  amber: [1.000, 0.690, 0.125],
  coral: [1.000, 0.302, 0.427],
  white: [0.950, 0.970, 0.990],
  muted: [0.460, 0.540, 0.640],
  track: [0.160, 0.210, 0.290],
};

function compileShader(gl, type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const msg = gl.getShaderInfoLog(s) || 'Shader compile error';
    gl.deleteShader(s);
    throw new Error(msg);
  }
  return s;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const msg = gl.getProgramInfoLog(prog) || 'Program link error';
    gl.deleteProgram(prog);
    throw new Error(msg);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

export class BeatSyncRenderer {
  constructor(canvas, onError) {
    this.canvas = canvas;
    this.onError = onError || (() => {});
    this.gl = null;
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.safeBottomPx = 0;

    this.ripples = [];
    this.particles = [];
    this.batchVerts = new Float32Array(24000 * 6); // x, y, r, g, b, a
    this.batchCount = 0;

    this.info = {
      ok: false,
      contextType: 'none',
      renderer: 'n/a',
      vendor: 'n/a',
      version: 'n/a',
      glslVersion: 'n/a',
      maxTextureSize: 'n/a',
      error: '',
    };

    this.init();
  }

  init() {
    const opts = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      desynchronized: true,
    };
    const gl = this.canvas.getContext('webgl2', opts);
    if (!gl) {
      this.info.error = 'WebGL2 context could not be initialized on this WebView/GPU.';
      this.onError(this.info.error);
      return;
    }

    try {
      this.gl = gl;
      this.fsProg = linkProgram(gl, FULLSCREEN_VS, FULLSCREEN_FS);
      this.fsLoc = {
        res: gl.getUniformLocation(this.fsProg, 'uResolution'),
        center: gl.getUniformLocation(this.fsProg, 'uCenter'),
        strikeR: gl.getUniformLocation(this.fsProg, 'uStrikeRadius'),
        time: gl.getUniformLocation(this.fsProg, 'uTime'),
        kick: gl.getUniformLocation(this.fsProg, 'uKick'),
        snare: gl.getUniformLocation(this.fsProg, 'uSnare'),
        hat: gl.getUniformLocation(this.fsProg, 'uHat'),
        targetFlash: gl.getUniformLocation(this.fsProg, 'uTargetFlash'),
        rings: gl.getUniformLocation(this.fsProg, 'uRings[0]'),
        ripples: gl.getUniformLocation(this.fsProg, 'uRipples[0]'),
      };

      this.batchProg = linkProgram(gl, BATCH_VS, BATCH_FS);
      this.batchResLoc = gl.getUniformLocation(this.batchProg, 'uResolution');
      this.batchVao = gl.createVertexArray();
      this.batchVbo = gl.createBuffer();
      gl.bindVertexArray(this.batchVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.batchVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this.batchVerts.byteLength, gl.DYNAMIC_DRAW);
      const posLoc = gl.getAttribLocation(this.batchProg, 'aPos');
      const colLoc = gl.getAttribLocation(this.batchProg, 'aColor');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(colLoc);
      gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, 24, 8);
      gl.bindVertexArray(null);

      this.fsVao = gl.createVertexArray();

      this.ringUniformData = new Float32Array(MAX_RINGS * 3);
      this.rippleUniformData = new Float32Array(MAX_RIPPLES * 4);

      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      this.info = {
        ok: true,
        contextType: 'WebGL2',
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        version: gl.getParameter(gl.VERSION),
        glslVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
        maxTextureSize: String(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
        error: '',
      };

      this.resize();

      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.info.ok = false;
        this.info.error = 'WebGL2 context lost';
      });
      this.canvas.addEventListener('webglcontextrestored', () => {
        this.init();
      });
    } catch (err) {
      this.info.ok = false;
      this.info.error = String(err && err.message ? err.message : err);
      this.onError(this.info.error);
    }
  }

  setSafeBottom(cssPx) {
    this.safeBottomPx = cssPx;
  }

  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.gl.viewport(0, 0, w, h);
    }
  }

  spawnTap(cssX, cssY, tintCode) {
    const x = cssX * this.dpr;
    const y = cssY * this.dpr;
    this.ripples.push({ x, y, age: 0, tintCode });
    if (this.ripples.length > MAX_RIPPLES) {
      this.ripples.shift();
    }

    const rgb = tintCode === 0 ? COLORS.mint
      : tintCode === 1 ? COLORS.cyan
      : tintCode === 2 ? COLORS.amber
      : COLORS.coral;
    const count = 14;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.28;
      const spd = (140 + Math.random() * 210) * this.dpr;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.36 + Math.random() * 0.22,
        maxLife: 0.55,
        size: (2.2 + Math.random() * 2.5) * this.dpr,
        rgb,
      });
    }
  }

  pushVert(x, y, r, g, b, a) {
    if ((this.batchCount + 1) * 6 > this.batchVerts.length) return;
    const o = this.batchCount * 6;
    this.batchVerts[o] = x;
    this.batchVerts[o + 1] = y;
    this.batchVerts[o + 2] = r;
    this.batchVerts[o + 3] = g;
    this.batchVerts[o + 4] = b;
    this.batchVerts[o + 5] = a;
    this.batchCount++;
  }

  pushRect(x, y, w, h, rgb, a) {
    const x2 = x + w;
    const y2 = y + h;
    const [r, g, b] = rgb;
    this.pushVert(x, y, r, g, b, a);
    this.pushVert(x2, y, r, g, b, a);
    this.pushVert(x2, y2, r, g, b, a);
    this.pushVert(x, y, r, g, b, a);
    this.pushVert(x2, y2, r, g, b, a);
    this.pushVert(x, y2, r, g, b, a);
  }

  pushLine(x1, y1, x2, y2, thickness, rgb, a) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const nx = (-dy / len) * (thickness * 0.5);
    const ny = (dx / len) * (thickness * 0.5);
    const [r, g, b] = rgb;
    this.pushVert(x1 + nx, y1 + ny, r, g, b, a);
    this.pushVert(x2 + nx, y2 + ny, r, g, b, a);
    this.pushVert(x2 - nx, y2 - ny, r, g, b, a);
    this.pushVert(x1 + nx, y1 + ny, r, g, b, a);
    this.pushVert(x2 - nx, y2 - ny, r, g, b, a);
    this.pushVert(x1 - nx, y1 - ny, r, g, b, a);
  }

  render(state, dt, nowSec) {
    const gl = this.gl;
    if (!gl || !this.info.ok) return;

    this.resize();

    const w = this.width;
    const h = this.height;
    const dpr = this.dpr;
    const cx = w * 0.5;
    const cy = h * 0.47;
    const minDim = Math.min(w, h);
    const strikeR = minDim * 0.21;

    // Advance ripples & particles
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      this.ripples[i].age += dt;
      if (this.ripples[i].age > 0.72) this.ripples.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.91;
      p.vy *= 0.91;
    }

    // Pack upcoming rings uniform
    this.ringUniformData.fill(0);
    for (let i = 0; i < Math.min(MAX_RINGS, state.upcomingRings.length); i++) {
      const rg = state.upcomingRings[i];
      this.ringUniformData[i * 3] = rg.progress;
      this.ringUniformData[i * 3 + 1] = rg.kind;
      this.ringUniformData[i * 3 + 2] = 1.0;
    }

    // Pack touch ripples uniform
    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (i < this.ripples.length) {
        const rp = this.ripples[i];
        this.rippleUniformData[i * 4] = rp.x;
        this.rippleUniformData[i * 4 + 1] = rp.y;
        this.rippleUniformData[i * 4 + 2] = rp.age;
        this.rippleUniformData[i * 4 + 3] = rp.tintCode;
      } else {
        this.rippleUniformData[i * 4 + 2] = -1.0;
      }
    }

    // Pass 1: Procedural WebGL2 backdrop + rings + shockwaves
    gl.disable(gl.BLEND);
    gl.useProgram(this.fsProg);
    gl.bindVertexArray(this.fsVao);
    gl.uniform2f(this.fsLoc.res, w, h);
    gl.uniform2f(this.fsLoc.center, cx, cy);
    gl.uniform1f(this.fsLoc.strikeR, strikeR);
    gl.uniform1f(this.fsLoc.time, nowSec);
    gl.uniform1f(this.fsLoc.kick, state.energy.kick);
    gl.uniform1f(this.fsLoc.snare, state.energy.snare);
    gl.uniform1f(this.fsLoc.hat, state.energy.hat);
    gl.uniform1f(this.fsLoc.targetFlash, state.energy.target);
    gl.uniform3fv(this.fsLoc.rings, this.ringUniformData);
    gl.uniform4fv(this.fsLoc.ripples, this.rippleUniformData);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pass 2: 2D GPU geometry batch (radial arc, sparkline, 16-step beatbox rail, sparks)
    this.batchCount = 0;

    // 2a. Radial timing distribution arc around the strike ring (-120ms..+120ms around top 12 o'clock)
    const arcR = strikeR * 1.18;
    const arcHalf = Math.PI * 0.42; // +/- 75 deg
    // Center 0ms top marker
    this.pushLine(cx, cy - arcR - 11 * dpr, cx, cy - arcR + 10 * dpr, 2.6 * dpr, COLORS.white, 0.8);
    // ±20ms guide ticks
    for (const ms of [-80, -45, -20, 20, 45, 80]) {
      const ang = -Math.PI * 0.5 + (ms / 120) * arcHalf;
      const r0 = arcR - 4 * dpr;
      const r1 = arcR + (Math.abs(ms) === 20 ? 7 : 4) * dpr;
      this.pushLine(
        cx + Math.cos(ang) * r0,
        cy + Math.sin(ang) * r0,
        cx + Math.cos(ang) * r1,
        cy + Math.sin(ang) * r1,
        1.5 * dpr,
        Math.abs(ms) === 20 ? COLORS.mint : COLORS.muted,
        Math.abs(ms) === 20 ? 0.55 : 0.30,
      );
    }

    // Recent tap markers plotted radially by signed offset
    const arcTaps = state.recentTaps.slice(-24);
    for (let i = 0; i < arcTaps.length; i++) {
      const t = arcTaps[i];
      const norm = Math.max(-1, Math.min(1, t.deltaMs / 120));
      const ang = -Math.PI * 0.5 + norm * arcHalf;
      const fade = 0.25 + 0.75 * ((i + 1) / arcTaps.length);
      const isLast = i === arcTaps.length - 1;
      const rgb = t.tintCode === 0 ? COLORS.mint
        : t.tintCode === 1 ? COLORS.cyan
        : t.tintCode === 2 ? COLORS.amber
        : COLORS.coral;
      const r0 = arcR - (isLast ? 14 : 9) * dpr;
      const r1 = arcR + (isLast ? 14 : 9) * dpr;
      this.pushLine(
        cx + Math.cos(ang) * r0,
        cy + Math.sin(ang) * r0,
        cx + Math.cos(ang) * r1,
        cy + Math.sin(ang) * r1,
        (isLast ? 4.2 : 2.6) * dpr,
        rgb,
        isLast ? 1.0 : fade * 0.9,
      );
    }

    // 2b. Bottom sparkline + 16-step drum sequencer aligned directly to the DOM spacer rect.
    const fallbackMaxW = Math.min(w - 28 * dpr, 520 * dpr);
    const sx = state.stripRect ? state.stripRect.left * dpr : (w - fallbackMaxW) * 0.5;
    const panelMaxW = state.stripRect ? state.stripRect.width * dpr : fallbackMaxW;
    const stripTop = state.stripRect
      ? state.stripRect.top * dpr
      : h - this.safeBottomPx * dpr - 260 * dpr;
    const stripH = state.stripRect ? state.stripRect.height * dpr : 112 * dpr;

    // Sparkline card backdrop
    const graphH = Math.max(44 * dpr, stripH - 48 * dpr);
    const graphY = stripTop;
    const graphMidY = graphY + graphH * 0.5;
    this.pushRect(sx, graphY, panelMaxW, graphH, [0.055, 0.072, 0.105], 0.74);

    // ±20ms pocket band
    const bandHalf = (20 / 120) * (graphH * 0.44);
    this.pushRect(sx, graphMidY - bandHalf, panelMaxW, bandHalf * 2, COLORS.mint, 0.07);

    // Axis lines: 0ms center + ±45ms rails
    const rail45 = (45 / 120) * (graphH * 0.44);
    this.pushLine(sx + 4 * dpr, graphMidY, sx + panelMaxW - 4 * dpr, graphMidY, 1.2 * dpr, COLORS.white, 0.35);
    this.pushLine(sx + 4 * dpr, graphMidY - rail45, sx + panelMaxW - 4 * dpr, graphMidY - rail45, 1.0 * dpr, COLORS.cyan, 0.18);
    this.pushLine(sx + 4 * dpr, graphMidY + rail45, sx + panelMaxW - 4 * dpr, graphMidY + rail45, 1.0 * dpr, COLORS.cyan, 0.18);

    // Tap bars (up to 48 recent taps)
    const graphTaps = state.recentTaps.slice(-48);
    const maxSlots = 48;
    const innerW = panelMaxW - 16 * dpr;
    const slotW = innerW / maxSlots;
    const barW = Math.max(2.5 * dpr, slotW * 0.62);
    const startIdx = maxSlots - graphTaps.length;

    for (let i = 0; i < graphTaps.length; i++) {
      const t = graphTaps[i];
      const norm = Math.max(-1, Math.min(1, t.deltaMs / 120));
      const bx = sx + 8 * dpr + (startIdx + i) * slotW + (slotW - barW) * 0.5;
      const barLen = norm * (graphH * 0.44);
      const by = barLen >= 0 ? graphMidY : graphMidY + barLen;
      const bh = Math.max(2.5 * dpr, Math.abs(barLen));
      const rgb = t.tintCode === 0 ? COLORS.mint
        : t.tintCode === 1 ? COLORS.cyan
        : t.tintCode === 2 ? COLORS.amber
        : COLORS.coral;
      const isLast = i === graphTaps.length - 1;
      this.pushRect(bx, by, barW, bh, rgb, isLast ? 1.0 : 0.78);
    }

    // Running average horizontal indicator line when we have 3+ taps
    if (state.statsCount >= 3) {
      const avgNorm = Math.max(-1, Math.min(1, state.avgMs / 120));
      const ay = graphMidY + avgNorm * (graphH * 0.44);
      this.pushLine(sx + 6 * dpr, ay, sx + panelMaxW - 6 * dpr, ay, 1.6 * dpr, COLORS.amber, 0.72);
    }

    // 2c. 16-step beatbox drum sequencer rail below sparkline
    const seqY = graphY + graphH + 8 * dpr;
    const seqH = 40 * dpr;
    const gap = 3 * dpr;
    const cellW = (panelMaxW - gap * 15) / 16;
    const groove = state.groove;
    const playStep = state.isPlaying ? state.stepFloat : -1;

    for (let i = 0; i < 16; i++) {
      const x = sx + i * (cellW + gap);
      const active = playStep >= 0 && Math.floor(playStep) === i;
      const isBeat = i % 4 === 0;
      const kick = groove.kick[i] > 0;
      const snare = groove.snare[i] > 0;
      const hat = groove.hat[i] > 0;

      // Cell container
      this.pushRect(
        x,
        seqY,
        cellW,
        seqH,
        active ? COLORS.cyan : isBeat ? [0.12, 0.16, 0.22] : [0.075, 0.095, 0.135],
        active ? 0.26 : 0.80,
      );

      // Kick bar (bottom)
      if (kick) {
        this.pushRect(x + 2 * dpr, seqY + seqH - 10 * dpr, cellW - 4 * dpr, 7 * dpr, COLORS.cyan, active ? 1.0 : 0.72);
      }
      // Snare bar (middle)
      if (snare) {
        this.pushRect(x + 2 * dpr, seqY + seqH * 0.5 - 3.5 * dpr, cellW - 4 * dpr, 7 * dpr, COLORS.coral, active ? 1.0 : groove.snare[i] >= 2 ? 0.82 : 0.35);
      }
      // Hat dot (top)
      if (hat) {
        this.pushRect(x + cellW * 0.32, seqY + 4 * dpr, cellW * 0.36, 4.5 * dpr, COLORS.amber, active ? 1.0 : groove.hat[i] >= 2 ? 0.82 : 0.42);
      }
    }

    // Playhead sweep bar across 16 steps
    if (playStep >= 0) {
      const phX = sx + (playStep / 16) * panelMaxW;
      this.pushLine(phX, seqY - 2 * dpr, phX, seqY + seqH + 2 * dpr, 2.4 * dpr, COLORS.white, 0.9);
    }

    // 2d. Tap burst sparks
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      this.pushRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size, p.rgb, alpha);
    }

    // Flush batch
    if (this.batchCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.batchProg);
      gl.bindVertexArray(this.batchVao);
      gl.uniform2f(this.batchResLoc, w, h);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.batchVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.batchVerts.subarray(0, this.batchCount * 6));
      gl.drawArrays(gl.TRIANGLES, 0, this.batchCount);
      gl.bindVertexArray(null);
    }
  }
}
