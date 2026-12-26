package com.example.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val StudioDarkColorScheme =
  darkColorScheme(
    primary = ElectricCyan,
    onPrimary = Color(0xFF061018),
    secondary = SignalAmber,
    onSecondary = Color(0xFF1D1300),
    tertiary = PunchCoral,
    onTertiary = Color.White,
    background = StudioObsidian,
    onBackground = StudioText,
    surface = StudioSurface,
    onSurface = StudioText,
    surfaceVariant = StudioSurfaceVariant,
    onSurfaceVariant = StudioMuted,
    outline = StudioOutline,
  )

@Composable
fun MyApplicationTheme(
  content: @Composable () -> Unit,
) {
  MaterialTheme(
    colorScheme = StudioDarkColorScheme,
    typography = Typography,
    content = content,
  )
}
