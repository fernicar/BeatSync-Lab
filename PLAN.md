# PLAN.md — Porting a TypeScript + WebGL2 Rhythm Game to Android WebView

> **Audience:** LLM coding agents / engineers porting an existing **TypeScript + WebGL2 + Web Audio** rhythm game (with decoupled `src/format/`, `src/game/`, single shared `AudioContext`, custom `.obm`/`.bmv`/strip shaders, `960×640` virtual space, `60 Hz` judgement / `30 Hz` physics cadence, and user-mountable `AssetProvider`) into the **custom Kotlin + Jetpack Compose + hardware-accelerated `WebView`** Android shell proven by **BeatSync Lab**.
>
> This is **not** a generic Capacitor/Cordova guide. Every invariant below reflects real Android `WebView` behavior measured on a **`samsung SM-N950F` (Android 12, API 32, Mali-G71, WebView `121.0.6167.164`, `48000 Hz`, `192 frames/buffer`, `OUTPUT_TS` active)**.

---

## 1. Proven Baseline Facts (From `SM-N950F` Benchmark)

Use these real measurements as engineering constraints:

| Signal | Measured Value | Design Consequence |
| --- | --- | --- |
| `webAudio.clockMode` | `OUTPUT_TS` (`Yes (active)`) | `audioCtx.getOutputTimestamp()` works reliably on modern Android WebView and tracks real speaker output time (`baseLatency: 4.0 ms`, `outputLatency: 16.0 ms`). |
| `avgMs` / `medianMs` | `+5.79 ms` / `+4.81 ms` | Judgement using `event.timeStamp` → `getOutputTimestamp()` eliminates the need for aggressive default offsets (`musicDelayMs = 0` remains valid). |
| `avgNativeQueueMs` | **`90.56 ms`** | Android's touch dispatch queue (or main-thread compositor contention) can delay `ACTION_DOWN` delivery significantly before the app sees it. |
| `avgJsEventDelayMs` | **`94.26 ms`** | JS added only **`~3.7 ms`** above native dispatch. Chromium **back-dates `PointerEvent.timeStamp`** to the hardware touch time—scoring remains accurate **only** if you judge with `event.timeStamp`, never `performance.now()`. |
| `webgl2` | `WebGL 2.0 (OpenGL ES 3.0 Chromium)`, `GLSL ES 3.00`, `maxTextureSize: 4096` | Full WebGL2 pipelines work well, but respect `4096` max texture atlas bounds and keep fragment shader + CSS compositor load lean on Mali-G71 class GPUs. |
| `framesPerBuffer` | `192 @ 48000 Hz` (`lowLatency: true`, `proAudio: true`) | WebView Web Audio already negotiates the fast path; keep everything on **one shared `AudioContext`**. |

---

## 2. Target Architecture

Keep **100% of game/format/audio/WebGL2 logic in TypeScript** (`dist/`) and keep Android as a **thin, deterministic host shell**:

```text
TypeScript Repo (Vite/esbuild)           Android Host (this repo pattern)
─────────────────────────────            ────────────────────────────────────────
src/format/   (pure parsers)   ──┐
src/game/     (60Hz/30Hz core) ──┤       app/src/main/
src/assets/   (AssetProvider)  ──┼─►     ├── assets/game/            ◄─ built dist/ (shippable only!)
src/audio/    (1 AudioContext) ──┤       ├── AndroidManifest.xml     (hardwareAccelerated, configChanges)
src/render/   (WebGL2 960×640) ──┘       └── java/.../
                                             ├── MainActivity.kt     (edge-to-edge dark, KEEP_SCREEN_ON)
                                             ├── bridge/GameBridge.kt (diagnostics, queue probe, SAF, haptics)
                                             └── ui/GameWebViewScreen.kt (WebView + lifecycle + GL2 fallback)
```

### Hard Exclusions (Shippability)
- Never copy `_ref/`, `src-gen/`, or `public/_dev-apk/` into `app/src/main/assets/game/`.
- Ship only compiled TypeScript bundle + `public/themes/cover/` + `public/songs/` (original/open Audio Cards).
- Use relative asset URLs in the Vite config (`base: './'`) so `https://appassets.androidplatform.net/assets/game/...` resolves every chunk, `.webp`, `.wasm`, or song file cleanly.

---

## 3. Step-by-Step Implementation Plan

### Phase 1 — Android Host Shell Hardening
1. **`AndroidManifest.xml`**
   - Ensure `android:hardwareAccelerated="true"` on `<application>`.
   - Set `android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden"` on `MainActivity` so rotation never tears down the `WebView`, kills `AudioContext`, or breaks mid-song state.
   - Lock preferred orientation (landscape for `960×640` rhythm gameplay) **only if** the game HUD assumes landscape; otherwise handle letterboxed `960×640` virtual space cleanly on resize.
2. **`MainActivity.kt` & Window Chrome**
   - `window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)`.
   - `enableEdgeToEdge(...)` with transparent dark system bar styles and `#0A0C10` window background (`res/values/themes.xml`) to avoid white flashes before WebGL2's first draw.
   - Optionally hide system bars in gameplay mode via `WindowInsetsControllerCompat` (`BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE`) so accidental bottom-edge swipes don't trigger Home/Recents during fast holds.
3. **`GameWebViewScreen.kt` (`WebView` Configuration)**
   - Serve compiled game assets via `WebViewClient.shouldInterceptRequest` on a virtual HTTPS origin (`https://appassets.androidplatform.net/assets/game/`).
   - Map MIME types explicitly: `.html`, `.js`/`.mjs` (`application/javascript`), `.css`, `.json`, `.webp` (`image/webp`), `.png`, `.ogg` (`audio/ogg`), `.mp3` (`audio/mpeg`), `.m4a` (`audio/mp4`), `.wasm` (`application/wasm`), and binary chart/sprite formats (`application/octet-stream` for `.obm`, `.rof`, `.rfn`, `.rmd`, `.bmv`).
   - Support HTTP `Range` requests (or read small Audio Cards into `ArrayBuffer` via `fetch`) if streaming audio via `<audio>` — **prefer Web Audio `decodeAudioData()`** so everything shares one `AudioContext` clock and avoids media-element latency drift.
   - Enable `javaScriptEnabled = true`, `domStorageEnabled = true` (needed for IndexedDB `AssetProvider` persistence), `mediaPlaybackRequiresUserGesture = false`.
   - Disable file/content URI access (`allowFileAccess = false`, `allowContentAccess = false`), zoom, scrollbars, and overscroll glow.
   - Force `setLayerType(View.LAYER_TYPE_HARDWARE, null)` and `textZoom = 100`.
   - **WebGL2 fallback:** Retain a native Material 3 fallback screen triggered by `onWebGL2Error(message)` displaying Android API, WebView version, device model, and `AudioManager` buffer specs.

### Phase 2 — Timing & Input Latency Contract (Critical)
Follow these rules strictly so the **`~90 ms` Android touch queue** never corrupts gameplay scoring:

1. **Judge strictly on `event.timeStamp` (never `performance.now()`):**
   - On `pointerdown`, `pointermove` (if tracking holds/gestures), and `pointerup`, validate `Math.abs(performance.now() - e.timeStamp) < 500` and use `e.timeStamp`.
   - Feed `e.timeStamp` into the `AudioClock` mapper:
     - **Primary (`OUTPUT_TS`):** `ts = audioCtx.getOutputTimestamp()`. If `ts.contextTime > 0 && ts.performanceTime > 0`, compute `heardCtxTime = ts.contextTime + (eventPerfMs - ts.performanceTime) / 1000`.
     - **Fallback (`CTX_LAT`):** anchor `currentTime` vs `performance.now()`, subtract `outputLatency || baseLatency || 0`.
   - Keep `musicDelayMs` default at **`0`** strictly for user/hardware calibration. Never double-apply `rfn.b` or a second output offset in callers.
2. **Preserve single `AudioContext` + cadence split:**
   - All BGM, hit SE, announcer, battle SFX/voices, and looping hold slots share **one `AudioContext`**.
   - **60 Hz** judge windows (`4 / 8 / 10 / 11` + `perfectBonus`) evaluate against the exact `AudioClock` position (`GetPlayPositionFromSecond` with `rfn.b` + piecewise Type-5 BPM changes).
   - **30 Hz** task/physics loop handles `ActionSub2D`, fighter states, KO hitstop/slow-mo, shutter, `READY`/`GO!`, and `.bmv` movies.
   - `createFrameLoop` must re-arm `requestAnimationFrame` **before** executing `tick()` so pauses/early returns never kill the loop.
3. **Eliminate avoidable WebView touch/compositor lag:**
   - Put `touch-action: none; user-select: none; -webkit-tap-highlight-color: transparent;` on the canvas and root container to bypass double-tap zoom / scroll disambiguation delays.
   - **Avoid `backdrop-filter: blur(...)`** and heavy overlapping DOM animations above the active WebGL2 gameplay canvas; on Mali-G71 class GPUs, CSS blur compositing over WebGL2 can inflate `avgNativeQueueMs` dramatically.
   - Cap canvas backing DPR (`Math.min(devicePixelRatio, 2.0)`—consider `1.5` fallback if live FPS drops below 55 on older GPUs).
   - Enforce `maxTextureSize <= 4096` for sprite atlases / `.obm` / `.bmv` textures and avoid per-frame shader recompilation or unbounded buffer reallocation.
   - Handle `webglcontextlost` (`e.preventDefault()`) and restore shaders/textures/VAOs on `webglcontextrestored`.
4. **Native touch-queue telemetry probe (keep permanently in dev/diag builds):**
   - Attach a **non-consuming** `setOnTouchListener` (returns `false`) on `WebView` recording `SystemClock.uptimeMillis() - event.eventTime` on `ACTION_DOWN` and `ACTION_POINTER_DOWN` into an `AtomicReference<Double>`.
   - Note: `MotionEvent.eventTime` uses `SystemClock.uptimeMillis()` while JS `e.timeStamp` uses `performance.timeOrigin`—**never subtract them directly**. Report them separately as `avgNativeQueueMs` and `avgJsEventDelayMs` (`performance.now() - e.timeStamp`).
5. **Multi-touch hold tracking:**
   - Key holds strictly by `PointerEvent.pointerId` (not mouse/single touch assumptions).
   - Respect the game's rule: holds bind to initiating contact and score on release note's time; lifting early immediately breaks the hold pair; gesture releases accept direction from any contact while the hold remains alive.
   - Call `pointermove` / `pointerup` / `pointercancel` handlers with `event.timeStamp` as well so Android edge gestures (`pointercancel`) cleanly break holds without stuck notes.

### Phase 3 — Native Bridge (`@JavascriptInterface` `AndroidHost`)
Replace browser-only ergonomics cleanly while keeping the web build working when `window.AndroidHost` is absent:

| Method | Threading | Purpose |
| --- | --- | --- |
| `getDiagnosticsJson()` | Bridge thread | Android release/API, device model, WebView version/package, `AudioManager` sample rate / frames per buffer, low-latency & pro-audio flags. |
| `getLastTouchQueueDelayMs()` | Bridge thread (`AtomicReference`) | Last `ACTION_DOWN`/`ACTION_POINTER_DOWN` dispatch delay for `DIAG` overlay. |
| `hapticTap(style)` | Post to UI thread (`view.post`) | Light `CLOCK_TICK` / impact feedback on confirmed hits (toggleable). |
| `openAssetPicker()` | Post to UI thread (`ActivityResultContracts.OpenDocument`) | Native SAF picker for importing user `.apk` backups or `.mp3`/`.m4a`/`.ogg` Audio Cards (zero broad storage permissions required—Google Play compliant). Stream bytes or a local temp URL to the WebView `AssetProvider` for IndexedDB persistence. |
| `copyText(text)` | Bridge thread (`ClipboardManager`) | Export diagnostics JSON / scores. |
| `onWebGL2Error(message)` | Post to UI thread | Trigger native Material 3 fallback screen if WebGL2 fails. |

*(Optional)* **Back button routing:** Register Compose `BackHandler` in `GameWebViewScreen` to call `window.__onHostBack?.()` so hardware/gesture back pauses active songs or pops menus instead of immediately killing the Activity.

### Phase 4 — Lifecycle & Audio Survival
Wire `LifecycleEventObserver` into `GameWebViewScreen.kt`:
- **`ON_PAUSE`:** Call `window.__onHostPause?.()` (suspends the single shared `AudioContext`, pauses song state cleanly, stops haptic spam), then call `webView.onPause()`.
- **`ON_RESUME`:** Call `webView.onResume()`, then `window.__onHostResume?.()` (resizes WebGL2 viewport; resume `AudioContext` only when player resumes gameplay or taps).
- **`onDispose`:** `stopLoading()`, remove JS interface, `destroy()` `WebView`.
- **Bluetooth / audio route changes (optional polish):** Listen to `AudioManager.AudioDeviceCallback` and push `window.__onAudioRouteChanged?.()` so the game can show a subtle prompt if the user connects Bluetooth headphones (which typically add `100–250 ms` latency beyond `getOutputTimestamp()` accuracy).

---

## 4. Packaging & Integration Steps for the TypeScript Repo

1. **Build config:** Set `base: './'`, target ES2019+ (safe for WebView 80+; `SM-N950F` runs 121), disable source maps in release APK builds.
2. **Exclude dev assets:** Add a build script (`npm run build:android`) that runs `npm run verify` (`tsc --noEmit` + Vitest), builds `dist/`, asserts `_ref/` and `_dev-apk/` are absent from `dist/`, and copies `dist/*` → `app/src/main/assets/game/`.
3. **Host adapter (`src/platform/android.ts`):**
   - Feature-detect `window.AndroidHost`.
   - Expose `getSafeInsets()`, `haptic()`, `pickAssetFile()`, `copyDiagnostics()`, and register `window.__applySafeInsets`, `window.__onHostPause`, `window.__onHostResume`, `window.__onHostBack`.
   - Keep `src/format/` and `src/game/` completely free of Android bridge imports.
4. **Input adapter:** Verify `pointerdown` / `pointermove` / `pointerup` / `pointercancel` all feed `e.timeStamp` into the `AudioClock` judge path.
5. **Safe-area insets:** Position virtual HUD / menus inside `--safe-top / --safe-bottom / --safe-left / --safe-right`, while keeping the `960×640` WebGL2 letterbox/stage full-bleed behind transparent system bars.

---

## 5. Verification Checklist

Run these checks on a physical Android device (not emulator only):

- [ ] **Asset serving:** ES modules, WebGL2 shaders, `.webp` cover theme, and audio files all return `200 OK` from `https://appassets.androidplatform.net/` with zero CORS or MIME errors in `chrome://inspect`.
- [ ] **Clock accuracy:** `DIAG` reports `clockMode: OUTPUT_TS` (`hasOutputTimestamp: Yes (active)`). Steady `1·2·3·4` tapping hits `|avgMs| < 15 ms` with `offsetMs = 0`.
- [ ] **Queue-delay regression check:** Measure `avgNativeQueueMs` during an active song with all gameplay shaders/animations running. If it climbs high (e.g., `> 40 ms` on mid-range hardware), profile and strip CSS `backdrop-filter`, lower DPR cap (`1.5`), or reduce fragment shader overdraw before tuning judgement windows.
- [ ] **Hit-window invariance:** Artificially stalling main thread for `50 ms` still judges accurately against `e.timeStamp` (doesn't shift scores by `+50 ms`).
- [ ] **Multi-touch holds:** Two simultaneous fingers + third tap + edge `pointercancel` never leak stuck hold slots or break `pointerId` binding.
- [ ] **Lifecycle & rotation:** Lock screen / switch apps / return cleanly pauses and resumes the single `AudioContext` with zero duplicate BGM or frozen `requestAnimationFrame` loop.
- [ ] **Audio offset & BPM changes:** Verify Type-5 mid-song BPM changes, `rfn.b` offsets, `READY`/`GO!` dynamic trigger, and user `musicDelayMs` stay aligned after backgrounding and resuming.
- [ ] **Fallback:** Disabling hardware acceleration or forcing `getContext('webgl2')` failure triggers the native Material 3 diagnostics screen cleanly.
- [ ] **Play compliance:** SAF `OpenDocument` / Photo Picker used for importing backups/Audio Cards—no `READ_EXTERNAL_STORAGE` / `READ_MEDIA_*` permissions requested.

---

## 6. Decision Gate: Stay in WebView vs. Go Native (GLES 3.0 + Oboe/AAudio)

Stay in this **Kotlin + `WebView`** shell while:
- `WebGL2` initializes cleanly (`maxTextureSize >= 4096`), FPS holds steady at `60 Hz`, and `OUTPUT_TS` is active.
- Stripping heavy CSS compositing keeps `avgNativeQueueMs` low and visual hit response feels crisp.
- You want a single TypeScript codebase shared between Web and Android.

Migrate `src/format/` + `src/game/` to **Kotlin + OpenGL ES 3.0 + Oboe/AAudio** only if:
- `avgNativeQueueMs` stays unacceptably high even with a bare fullscreen WebGL2 canvas (no CSS blur, DPR `1.0`), **or**
- Immediate tap-to-sound feedback (key-sounded hits) feels noticeably sluggish compared to native games on target devices, **or**
- Target hardware ships outdated/broken WebView drivers lacking WebGL2 support.
