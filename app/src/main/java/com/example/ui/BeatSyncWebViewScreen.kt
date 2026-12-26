package com.example.ui

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.R
import com.example.bridge.DeviceDiagnostics
import com.example.bridge.LatencyBridge
import java.io.IOException

private const val ASSET_HOST = "appassets.androidplatform.net"
private const val START_URL = "https://$ASSET_HOST/assets/beat_sync/index.html"

@Composable
fun BeatSyncWebViewScreen() {
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  val density = LocalDensity.current
  val layoutDirection = LocalLayoutDirection.current

  val safeInsets = WindowInsets.safeDrawing
  val topDp = with(density) { safeInsets.getTop(this).toDp().value }
  val bottomDp = with(density) { safeInsets.getBottom(this).toDp().value }
  val leftDp = with(density) { safeInsets.getLeft(this, layoutDirection).toDp().value }
  val rightDp = with(density) { safeInsets.getRight(this, layoutDirection).toDp().value }

  var webViewRef by remember { mutableStateOf<WebView?>(null) }
  var pageLoaded by remember { mutableStateOf(false) }
  var webGlError by remember { mutableStateOf<String?>(null) }
  var reloadKey by remember { mutableIntStateOf(0) }

  val bridge = remember(context) {
    LatencyBridge(
      context = context.applicationContext,
      webViewProvider = { webViewRef },
      onWebGlError = { msg -> webGlError = msg },
    )
  }

  // Push safe-area insets cleanly into WebView CSS vars after load and whenever bars change.
  LaunchedEffect(pageLoaded, topDp, bottomDp, leftDp, rightDp, webViewRef) {
    if (pageLoaded) {
      val js = "window.__applySafeInsets && window.__applySafeInsets($topDp, $bottomDp, $leftDp, $rightDp);"
      webViewRef?.evaluateJavascript(js, null)
    }
  }

  DisposableEffect(lifecycleOwner, webViewRef) {
    val observer = LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_PAUSE -> {
          webViewRef?.evaluateJavascript("window.__onHostPause && window.__onHostPause();", null)
          webViewRef?.onPause()
        }
        Lifecycle.Event.ON_RESUME -> {
          webViewRef?.onResume()
          webViewRef?.evaluateJavascript("window.__onHostResume && window.__onHostResume();", null)
        }
        else -> Unit
      }
    }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose {
      lifecycleOwner.lifecycle.removeObserver(observer)
    }
  }

  DisposableEffect(reloadKey) {
    onDispose {
      webViewRef?.apply {
        stopLoading()
        removeJavascriptInterface("AndroidLatency")
        destroy()
      }
      webViewRef = null
      pageLoaded = false
    }
  }

  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(MaterialTheme.colorScheme.background),
  ) {
    if (webGlError == null) {
      AndroidView(
        modifier = Modifier
          .fillMaxSize()
          .testTag("webgl2_webview"),
        factory = { ctx ->
          createConfiguredWebView(
            context = ctx,
            bridge = bridge,
            onPageFinished = { pageLoaded = true },
          ).also { webViewRef = it }
        },
        update = { view ->
          if (view.url == null) {
            view.loadUrl(START_URL)
          }
        },
      )
    } else {
      WebGl2FallbackScreen(
        diagnostics = bridge.diagnostics,
        errorReason = webGlError.orEmpty(),
        onCopy = {
          bridge.copyText(bridge.diagnostics.toSummaryText(webGlError))
        },
        onRetry = {
          webGlError = null
          reloadKey++
        },
      )
    }
  }
}

@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
private fun createConfiguredWebView(
  context: Context,
  bridge: LatencyBridge,
  onPageFinished: () -> Unit,
): WebView {
  return WebView(context).apply {
    layoutParams = ViewGroup.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT,
    )
    setBackgroundColor(0xFF0A0C10.toInt())
    setLayerType(View.LAYER_TYPE_HARDWARE, null)
    overScrollMode = View.OVER_SCROLL_NEVER
    isVerticalScrollBarEnabled = false
    isHorizontalScrollBarEnabled = false

    settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      mediaPlaybackRequiresUserGesture = false
      allowFileAccess = false
      allowContentAccess = false
      cacheMode = WebSettings.LOAD_NO_CACHE
      useWideViewPort = true
      loadWithOverviewMode = true
      setSupportZoom(false)
      builtInZoomControls = false
      displayZoomControls = false
      textZoom = 100
    }

    addJavascriptInterface(bridge, "AndroidLatency")

    // Measure native MotionEvent delivery queue delay without consuming or delaying touch events.
    setOnTouchListener { _, event ->
      val action = event.actionMasked
      if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
        val queueDelay = (SystemClock.uptimeMillis() - event.eventTime).toDouble()
        bridge.recordTouchQueueDelay(queueDelay)
      }
      false
    }

    webViewClient = object : WebViewClient() {
      override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?,
      ): WebResourceResponse? {
        val uri = request?.url ?: return null
        if (uri.scheme != "https" || uri.host != ASSET_HOST) return null
        val path = uri.path ?: return null
        if (!path.startsWith("/assets/beat_sync/")) return null

        val assetPath = path.removePrefix("/assets/")
        val mime = when {
          assetPath.endsWith(".html") -> "text/html"
          assetPath.endsWith(".js") -> "application/javascript"
          assetPath.endsWith(".css") -> "text/css"
          assetPath.endsWith(".json") -> "application/json"
          assetPath.endsWith(".svg") -> "image/svg+xml"
          else -> "application/octet-stream"
        }
        return try {
          val stream = context.assets.open(assetPath)
          val headers = mapOf("Cache-Control" to "no-store")
          WebResourceResponse(mime, "UTF-8", 200, "OK", headers, stream)
        } catch (_: IOException) {
          WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), null)
        }
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        super.onPageFinished(view, url)
        onPageFinished()
      }
    }

    loadUrl(START_URL)
  }
}

@Composable
private fun WebGl2FallbackScreen(
  diagnostics: DeviceDiagnostics,
  errorReason: String,
  onCopy: () -> Unit,
  onRetry: () -> Unit,
) {
  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(MaterialTheme.colorScheme.background)
      .windowInsetsPadding(WindowInsets.safeDrawing)
      .padding(20.dp),
    contentAlignment = Alignment.Center,
  ) {
    Surface(
      modifier = Modifier
        .fillMaxWidth()
        .widthIn(max = 520.dp)
        .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(22.dp))
        .verticalScroll(rememberScrollState()),
      shape = RoundedCornerShape(22.dp),
      color = MaterialTheme.colorScheme.surface,
      tonalElevation = 4.dp,
    ) {
      Column(
        modifier = Modifier.padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
      ) {
        Icon(
          imageVector = Icons.Rounded.ErrorOutline,
          contentDescription = stringResource(R.string.fallback_title),
          tint = MaterialTheme.colorScheme.tertiary,
          modifier = Modifier.size(36.dp),
        )
        Text(
          text = stringResource(R.string.fallback_title),
          style = MaterialTheme.typography.headlineSmall,
          fontWeight = FontWeight.Bold,
          color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
          text = stringResource(R.string.fallback_subtitle),
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
          text = stringResource(R.string.fallback_hint),
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.secondary,
        )

        DiagnosticRow(stringResource(R.string.fallback_error_label), errorReason)
        DiagnosticRow(
          stringResource(R.string.fallback_webview_label),
          "${diagnostics.webViewVersion} (${diagnostics.webViewPackage})",
        )
        DiagnosticRow(
          stringResource(R.string.fallback_android_label),
          "${diagnostics.androidRelease} (API ${diagnostics.sdkInt}) · ${diagnostics.deviceModel}",
        )
        DiagnosticRow(
          stringResource(R.string.fallback_audio_label),
          "${diagnostics.nativeSampleRate} Hz · ${diagnostics.framesPerBuffer} frames",
        )

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
          OutlinedButton(
            onClick = onCopy,
            modifier = Modifier
              .weight(1f)
              .testTag("fallback_copy_button"),
          ) {
            Icon(
              imageVector = Icons.Rounded.ContentCopy,
              contentDescription = null,
              modifier = Modifier.size(18.dp),
            )
            Text(
              text = stringResource(R.string.fallback_copy_diagnostics),
              modifier = Modifier.padding(start = 6.dp),
              maxLines = 1,
            )
          }
          Button(
            onClick = onRetry,
            colors = ButtonDefaults.buttonColors(
              containerColor = MaterialTheme.colorScheme.primary,
              contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            modifier = Modifier
              .weight(1f)
              .testTag("fallback_retry_button"),
          ) {
            Icon(
              imageVector = Icons.Rounded.Refresh,
              contentDescription = null,
              modifier = Modifier.size(18.dp),
            )
            Text(
              text = stringResource(R.string.fallback_retry),
              modifier = Modifier.padding(start = 6.dp),
              maxLines = 1,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun DiagnosticRow(label: String, value: String) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp))
      .padding(horizontal = 12.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text(
      text = label.uppercase(),
      style = MaterialTheme.typography.labelSmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      fontFamily = FontFamily.Monospace,
    )
    Text(
      text = value,
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurface,
      fontFamily = FontFamily.Monospace,
    )
  }
}
