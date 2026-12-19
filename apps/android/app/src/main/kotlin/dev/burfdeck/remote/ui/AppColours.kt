package dev.burfdeck.remote.ui

/**
 * The app's colours, one set for the phone's light setting and one for its dark, from the design
 * tokens exported from Penpot: `design/tokens/app/light.json` and `app/dark.json`, each name
 * looked up in `primitives.json`. They are the same two sets burfdeck's own window uses, so the
 * phone and the laptop look like one product.
 *
 * The phone follows the phone's own light or dark setting rather than being dark only. The
 * designs are drawn in dark; the light set is the tokens' own light counterpart of each colour.
 *
 * Each property is a token's name with its dots and dashes dropped (`bg.base` is [bgBase],
 * `text.on-accent` is [textOnAccent]), as 0xAARRGGBB. They are copied here rather than read when
 * the app is built, to keep the build free of a step of its own; AppColoursTest reads the token
 * files and fails when the two differ, so exporting the tokens again and forgetting this file is
 * caught by `pnpm check`.
 */
data class AppColours(
    val bgBase: Long,
    val bgPanel: Long,
    val bgRaised: Long,
    val bgInset: Long,
    val bgStage: Long,
    val bgHover: Long,
    val bgSelected: Long,
    val borderSubtle: Long,
    val borderStrong: Long,
    val textPrimary: Long,
    val textSecondary: Long,
    val textMuted: Long,
    val textOnAccent: Long,
    val accentDefault: Long,
    val accentHover: Long,
    val accentPressed: Long,
    val accentText: Long,
    val accentSubtle: Long,
    val statusFitsText: Long,
    val statusFitsBg: Long,
    val statusShrunkText: Long,
    val statusShrunkBg: Long,
    val statusSpilledText: Long,
    val statusSpilledBg: Long,
    val statusErrorText: Long,
    val statusErrorBg: Long,
    val focusRing: Long,
) {
    companion object {
        val LIGHT = AppColours(
            bgBase = 0xFFF6EEDC,
            bgPanel = 0xFFFFFDF8,
            bgRaised = 0xFFFFFDF8,
            bgInset = 0xFFEDE4CF,
            bgStage = 0xFFEDE4CF,
            bgHover = 0xFFEDE4CF,
            bgSelected = 0xFFEDF1FF,
            borderSubtle = 0xFFDFD5BF,
            borderStrong = 0xFFC4BAA7,
            textPrimary = 0xFF141114,
            textSecondary = 0xFF3D373A,
            textMuted = 0xFF5A5350,
            textOnAccent = 0xFFFFFDF8,
            accentDefault = 0xFF2F5BFF,
            accentHover = 0xFF2448E0,
            accentPressed = 0xFF1C38B3,
            accentText = 0xFF2448E0,
            accentSubtle = 0xFFEDF1FF,
            statusFitsText = 0xFF136B42,
            statusFitsBg = 0xFFDDF3E7,
            statusShrunkText = 0xFF8A5F00,
            statusShrunkBg = 0xFFFCEFC7,
            statusSpilledText = 0xFF1C38B3,
            statusSpilledBg = 0xFFEDF1FF,
            statusErrorText = 0xFF9E1F24,
            statusErrorBg = 0xFFFDE1E1,
            focusRing = 0xFF5677FF,
        )

        val DARK = AppColours(
            bgBase = 0xFF1A171A,
            bgPanel = 0xFF201C20,
            bgRaised = 0xFF2A2529,
            bgInset = 0xFF141114,
            bgStage = 0xFF141114,
            bgHover = 0xFF2A2529,
            bgSelected = 0xFF0C1538,
            borderSubtle = 0xFF2A2529,
            borderStrong = 0xFF3D373A,
            textPrimary = 0xFFF6EEDC,
            textSecondary = 0xFFDFD5BF,
            textMuted = 0xFFA0978A,
            textOnAccent = 0xFFFFFDF8,
            accentDefault = 0xFF2F5BFF,
            accentHover = 0xFF2448E0,
            accentPressed = 0xFF1C38B3,
            accentText = 0xFF7C95FF,
            accentSubtle = 0xFF0C1538,
            statusFitsText = 0xFF6FCF9C,
            statusFitsBg = 0xFF0F2A1C,
            statusShrunkText = 0xFFF5C451,
            statusShrunkBg = 0xFF2E2104,
            statusSpilledText = 0xFF7C95FF,
            statusSpilledBg = 0xFF0C1538,
            statusErrorText = 0xFFF48A8E,
            statusErrorBg = 0xFF3A1214,
            focusRing = 0xFF5677FF,
        )
    }
}
