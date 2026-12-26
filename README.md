# BeatSync Lab
<img width="345" height="741" alt="image" src="https://github.com/user-attachments/assets/315c875e-2146-405a-85c9-5444b9853e29" />

**BeatSync Lab** is an Android test harness built with **Kotlin + Jetpack Compose** hosting a full-screen, hardware-accelerated **WebGL2 (`GLSL 300 es`)** and **Web Audio API** rhythm latency tester inside Android `WebView`.

It was created to benchmark real-world Android `WebView` + WebGL2 + Web Audio + touch-input behavior for rhythm games—specifically **beat- and drum-sync tapping** anywhere on screen (no 4-way arrows or fixed hit lanes).

---

## Features

- **Full-Screen WebGL2 Tap Pad (`app/src/main/assets/beat_sync/gl.js`)**
  - Procedural obsidian studio backdrop with drum-energy reactive radial glow.
  - Approaching beat pulse rings locked to the Web Audio clock (`audioCtx.currentTime`).
  - Up to 8 simultaneous GPU shockwave ripples and particle bursts at the exact touch coordinates.
  - Radial timing cluster arc (`−120 ms` to `+120 ms`, `0 ms` at 12 o'clock).
  - Live scrolling timing-drift sparkline (last 48 taps, `±20 ms` pocket band, running average line).
  - 16-step beatbox drum sequencer rail aligned to the bottom dock.
  - Safe fallback to a native Material 3 diagnostics screen if WebGL2 cannot initialize.

- **Web Audio Lookahead Scheduler & Beatbox Synth (`app/src/main/assets/beat_sync/audio.js`)**
  - Zero external audio assets; all drums are synthesized in real time using oscillators, pitch envelopes, filtered noise bursts, and formant filters.
  - **Grooves:** *Boom Bap* (`96 BPM`), *Pocket Funk* (`108 BPM`), *Breakbeat* (`124 BPM`).
  - **Track Modes:** `BOX` (beatbox + bass hum), `CLICK` (woodblock metronome), or `BOTH`.
  - **Sync Targets:** `1·2·3·4` (quarter notes), `2 & 4` (backbeat), or `DRUMS` (kick + snare hits in the groove).
  - **Clock Sync:** Uses `audioCtx.getOutputTimestamp()` when active (`OUTPUT_TS`) to map touch timestamps to audible speaker time, falling back cleanly to `currentTime - outputLatency` (`CTX_LAT`).

- **Native Android Latency Bridge (`app/src/main/java/com/example/bridge/LatencyBridge.kt`)**
  - Serves `assets/beat_sync/*` from `https://appassets.androidplatform.net/` via `shouldInterceptRequest` (supports ES modules, WebGL2, and Web Audio without `file://` CORS issues).
  - Measures **Android `MotionEvent` queue delay** (`SystemClock.uptimeMillis() - event.eventTime`) on `ACTION_DOWN` / `ACTION_POINTER_DOWN` without consuming touch events.
  - Exposes Android OS/SDK, device model, WebView package/version, and `AudioManager` native sample rate, frames per buffer, low-latency, and pro-audio flags.
  - Provides optional UI-thread-safe haptic ticks (`CLOCK_TICK`) and clipboard report export.

---

## Understanding the Diagnostics JSON

Open **DIAG → COPY REPORT** inside the app to capture a JSON snapshot of a session. Key fields:

| Field | Meaning |
| --- | --- |
| `avgMs` / `medianMs` | Signed offset vs. target (`−` = early, `+` = late). Near `0 ms` with `OUTPUT_TS` active means your physical taps align well with audible sound. |
| `jitterStdMs` / `p90AbsMs` | Consistency/spread of timing errors. Syncopated patterns (`drums`) naturally raise jitter compared to steady `1·2·3·4`. |
| `pocketPct` | Percentage of taps within `±20 ms` of the target. |
| `avgNativeQueueMs` | Delay between hardware touch scan (`MotionEvent.eventTime`) and Android dispatching `ACTION_DOWN` to the WebView UI thread. |
| `avgJsEventDelayMs` | Delay between `e.timeStamp` (Chromium's hardware touch timestamp) and JS `pointerdown` handler execution. Subtract `avgNativeQueueMs` to isolate JS/WebView overhead. |
| `webAudio.clockMode` | `OUTPUT_TS` = `getOutputTimestamp()` active (most accurate). `CTX_LAT` / `CTX_RAW` = fallback estimation. |

### Reference Benchmark (`samsung SM-N950F`, Android 12, WebView `121.0.6167.164`)

A real 200-tap `boombap` / `beatbox` / `drums` test on a Galaxy Note 8 (`Mali-G71`, `48000 Hz`, `192 frames`, `lowLatency: true`, `proAudio: true`) showed:

- **`avgMs: +5.79 ms` / `medianMs: +4.81 ms`** (`OUTPUT_TS` active, `baseLatency: 4.0 ms`, `outputLatency: 16.0 ms`) — accurate beat-sync scoring without manual calibration.
- **`jitterStdMs: 48.49 ms` / `pocketPct: 32%`** — syncopated kick/snare timing spread.
- **`avgNativeQueueMs: 90.56 ms` / `avgJsEventDelayMs: 94.26 ms`** — JS added only **`~3.7 ms`** beyond Android's **`~90.6 ms`** touch dispatch queue delay. Because the app judges using **`e.timeStamp`** (not `performance.now()`), scoring stayed accurate even though the UI/visual feedback pipeline lagged ~90 ms behind raw hardware touch.

**Key takeaway for rhythm games:** Always judge hits against `event.timeStamp` + `getOutputTimestamp()`, and minimize heavy GPU/CSS compositing (such as `backdrop-filter: blur()` over full-screen WebGL2) to keep visual feedback and native touch queue delay low.

---

## Calibration & Usage

1. Tap anywhere on the WebGL2 pad to start the groove and begin recording taps.
2. Open **CAL** to switch patterns, adjust BPM (`60–180`), enable/disable tap feedback sound (`Mute` / `Tick` / `Rimshot`), toggle haptics, or apply your measured average as the manual **Audio Offset** (`−200` to `+200 ms`).
3. Open **DIAG** to inspect live WebGL2, Web Audio, native `AudioManager`, and touch-queue telemetry, or tap **COPY REPORT** to export JSON.

---

## Project Layout

```text
app/src/main/
├── AndroidManifest.xml                    # hardwareAccelerated, orientation configChanges
├── assets/beat_sync/
│   ├── index.html                         # HUD layout + CAL & DIAG sheets
│   ├── styles.css                         # Safe-area studio styling
│   ├── audio.js                           # Lookahead scheduler + beatbox Web Audio synth
│   ├── gl.js                              # WebGL2 (GLSL 300 es) renderer
│   └── app.js                             # Input handling, stats, bridge integration
└── java/com/example/
    ├── MainActivity.kt                    # Edge-to-edge dark bars + FLAG_KEEP_SCREEN_ON
    ├── bridge/LatencyBridge.kt            # @JavascriptInterface diagnostics, queue delay, haptics
    └── ui/
        ├── BeatSyncWebViewScreen.kt       # Hardware WebView host + fallback UI
        └── theme/                         # Obsidian Material 3 theme
```

See **`PLAN.md`** for an LLM-oriented implementation plan describing how to port a full TypeScript + WebGL2 rhythm game onto this Android `WebView` host architecture.

---

## Building

Open in Android Studio or build with Gradle (`minSdk 24`, `targetSdk 37`, Java 11):

```bash
./gradlew :app:assembleDebug
```
