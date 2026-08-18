package dev.insight.app.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

val Marker = Color(0xFFF4D35E)          // highlighter yellow
val Ink = Color(0xFF1B1F2A)

private val Light = lightColorScheme(
    primary = Color(0xFF5B4B12), secondary = Color(0xFF6B5E3A), tertiary = Color(0xFF3F5A44),
    primaryContainer = Color(0xFFFFE58A), onPrimaryContainer = Color(0xFF1F1A00),
    background = Color(0xFFFCF9F2), surface = Color(0xFFFCF9F2),
)
private val Dark = darkColorScheme(
    primary = Marker, secondary = Color(0xFFD5C68C), tertiary = Color(0xFFA5D0AA),
    primaryContainer = Color(0xFF524400), onPrimaryContainer = Color(0xFFFFE58A),
    background = Ink, surface = Ink,
)

@Composable
fun InsightTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val ctx = LocalContext.current
    val scheme = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> if (dark) dynamicDarkColorScheme(ctx) else dynamicLightColorScheme(ctx)
        dark -> Dark
        else -> Light
    }
    MaterialTheme(colorScheme = scheme, content = content)
}
