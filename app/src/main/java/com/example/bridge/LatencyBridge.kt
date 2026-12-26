package com.example.bridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Build
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject

data class DeviceDiagnostics(
  val androidRelease: String,
  val sdkInt: Int,
  val deviceModel: String,
  val webViewPackage: String,
  val webViewVersion: String,
  val nativeSampleRate: String,
  val framesPerBuffer: String,
  val lowLatency: Boolean,
  val proAudio: Boolean,
) {
  fun toJsonString(): String {
    return JSONObject()
      .put("androidRelease", androidRelease)
      .put("sdkInt", sdkInt)
      .put("deviceModel", deviceModel)
      .put("webViewPackage", webViewPackage)
      .put("webViewVersion", webViewVersion)
      .put("nativeSampleRate", nativeSampleRate)
      .put("framesPerBuffer", framesPerBuffer)
      .put("lowLatency", lowLatency)
      .put("proAudio", proAudio)
      .toString()
  }

  fun toSummaryText(errorReason: String? = null): String {
    return buildString {
      appendLine("BeatSync Lab Diagnostics")
      appendLine("Android: $androidRelease (API $sdkInt)")
      appendLine("Device: $deviceModel")
      appendLine("WebView: $webViewVersion ($webViewPackage)")
      appendLine("Native Audio: $nativeSampleRate Hz, $framesPerBuffer frames/buffer")
      appendLine("Low Latency Feature: $lowLatency | Pro Audio: $proAudio")
      if (!errorReason.isNullOrBlank()) {
        appendLine("Error: $errorReason")
      }
    }
  }
}

class LatencyBridge(
  private val context: Context,
  private val webViewProvider: () -> WebView?,
  private val onWebGlError: (String) -> Unit,
) {
  // Written on UI thread from WebView OnTouchListener; read on JS bridge thread.
  private val lastTouchQueueDelayMs = AtomicReference(-1.0)

  val diagnostics: DeviceDiagnostics by lazy { collectDiagnostics(context) }

  fun recordTouchQueueDelay(delayMs: Double) {
    if (delayMs in 0.0..500.0) {
      lastTouchQueueDelayMs.set(delayMs)
    }
  }

  @JavascriptInterface
  fun getDiagnosticsJson(): String = diagnostics.toJsonString()

  @JavascriptInterface
  fun getLastTouchQueueDelayMs(): Double = lastTouchQueueDelayMs.get()

  @JavascriptInterface
  fun hapticTap() {
    val view = webViewProvider() ?: return
    view.post {
      view.performHapticFeedback(
        HapticFeedbackConstants.CLOCK_TICK,
        HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING,
      )
    }
  }

  @JavascriptInterface
  fun copyText(text: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    val clip = ClipData.newPlainText("BeatSync Lab Report", text)
    clipboard.setPrimaryClip(clip)
  }

  @JavascriptInterface
  fun onWebGL2Error(message: String) {
    val view = webViewProvider()
    if (view != null) {
      view.post { onWebGlError(message) }
    } else {
      onWebGlError(message)
    }
  }

  companion object {
    fun collectDiagnostics(context: Context): DeviceDiagnostics {
      val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      val sampleRate = audioManager?.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE) ?: "unknown"
      val framesPerBuf = audioManager?.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER) ?: "unknown"
      val pm = context.packageManager
      val lowLatency = pm.hasSystemFeature(PackageManager.FEATURE_AUDIO_LOW_LATENCY)
      val proAudio = pm.hasSystemFeature(PackageManager.FEATURE_AUDIO_PRO)

      var wvPkg = "unknown"
      var wvVer = "unknown"
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val pkgInfo = WebView.getCurrentWebViewPackage()
        if (pkgInfo != null) {
          wvPkg = pkgInfo.packageName ?: "unknown"
          wvVer = pkgInfo.versionName ?: "unknown"
        }
      } else {
        for (candidate in listOf("com.android.chrome", "com.google.android.webview")) {
          try {
            @Suppress("DEPRECATION")
            val info = pm.getPackageInfo(candidate, 0)
            wvPkg = info.packageName
            wvVer = info.versionName ?: "unknown"
            break
          } catch (_: Exception) {
            // Try next WebView provider package.
          }
        }
      }

      val model = listOf(Build.MANUFACTURER, Build.MODEL)
        .filter { !it.isNullOrBlank() }
        .joinToString(" ")
        .trim()
        .ifEmpty { "Unknown device" }

      return DeviceDiagnostics(
        androidRelease = Build.VERSION.RELEASE ?: "unknown",
        sdkInt = Build.VERSION.SDK_INT,
        deviceModel = model,
        webViewPackage = wvPkg,
        webViewVersion = wvVer,
        nativeSampleRate = sampleRate,
        framesPerBuffer = framesPerBuf,
        lowLatency = lowLatency,
        proAudio = proAudio,
      )
    }
  }
}
