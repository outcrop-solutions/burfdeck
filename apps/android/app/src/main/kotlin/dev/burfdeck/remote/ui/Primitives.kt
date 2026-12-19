package dev.burfdeck.remote.ui

import androidx.compose.ui.graphics.Color
import dev.burfdeck.remote.protocol.PointerColour

/**
 * The few colours the remote's boards use that are not among the app tokens in [AppColours]:
 * plain colours from `design/tokens/primitives.json`, named as there. PrimitivesTest reads that
 * file and fails when one of these differs from it.
 *
 * They are the pointer's five colours (the dot on the Pointer key, and the swatches), and the
 * grey of a key that does nothing on the slide on show. The tokens have no colour for either: the
 * pointer's colours are the same whether the phone is light or dark, because they stand for the
 * dot on the room's screen; and burfdeck's own window has no disabled keys.
 */
object Primitives {
    const val RED_500 = 0xFFE0383E
    const val COBALT_500 = 0xFF2F5BFF
    const val AMBER_500 = 0xFFD99A00
    const val GREEN_500 = 0xFF1F9D63
    const val NEUTRAL_0 = 0xFFFFFDF8
    const val NEUTRAL_300 = 0xFFC4BAA7
    const val NEUTRAL_600 = 0xFF5A5350
}

/** A Long colour from [AppColours] or [Primitives], as Compose takes it. */
val Long.colour: Color get() = Color(this)

/**
 * The words on a key that does nothing on the slide on show (Video on a slide with none). The dark
 * board's grey, neutral.600; on the light set the grey the same step from the background, neutral.300,
 * since neutral.600 is the light set's ordinary quiet text and would read as a working key.
 */
val AppColours.textDisabled: Long get() = if (this == AppColours.DARK) Primitives.NEUTRAL_600 else Primitives.NEUTRAL_300

/**
 * The colour the phone draws for each of the pointer's five colours. The theme says what each is on
 * the room's screen; the phone shows the design's own, which the burfdeck theme uses too.
 */
val PointerColour.swatch: Long
    get() = when (this) {
        PointerColour.RED -> Primitives.RED_500
        PointerColour.COBALT -> Primitives.COBALT_500
        PointerColour.AMBER -> Primitives.AMBER_500
        PointerColour.GREEN -> Primitives.GREEN_500
        PointerColour.WHITE -> Primitives.NEUTRAL_0
    }
