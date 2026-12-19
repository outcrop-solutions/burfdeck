package dev.burfdeck.remote.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** The token colours in force, light or dark, for screens that need one Material has no role for. */
val LocalAppColours = staticCompositionLocalOf { AppColours.DARK }

/**
 * The app's look, light or dark as the phone is set, with the design tokens' colours given to
 * Material's roles so Material's own buttons and text already use them. The colours are fixed:
 * Android's wallpaper colours (dynamic colour) are not used, since the app should look the same
 * on every phone, as burfdeck does on every laptop.
 */
@Composable
fun RemoteTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colours = if (dark) AppColours.DARK else AppColours.LIGHT
    CompositionLocalProvider(LocalAppColours provides colours) {
        MaterialTheme(colorScheme = colours.scheme(dark), content = content)
    }
}

private fun AppColours.scheme(dark: Boolean): ColorScheme {
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = Color(accentDefault),
        onPrimary = Color(textOnAccent),
        primaryContainer = Color(accentSubtle),
        onPrimaryContainer = Color(accentText),
        background = Color(bgBase),
        onBackground = Color(textPrimary),
        surface = Color(bgPanel),
        onSurface = Color(textPrimary),
        surfaceVariant = Color(bgRaised),
        onSurfaceVariant = Color(textSecondary),
        surfaceContainer = Color(bgPanel),
        surfaceContainerHigh = Color(bgRaised),
        surfaceContainerLow = Color(bgInset),
        outline = Color(borderStrong),
        outlineVariant = Color(borderSubtle),
        error = Color(statusErrorText),
        errorContainer = Color(statusErrorBg),
        onErrorContainer = Color(statusErrorText),
    )
}
