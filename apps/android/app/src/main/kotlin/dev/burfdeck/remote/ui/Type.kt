package dev.burfdeck.remote.ui

import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.burfdeck.remote.R

// The remote's fonts and text sizes, as the approved Penpot boards set them ("Phone remote" page;
// the sizes are the boards' own, at 390 by 844).
//
// The fonts are the burfdeck theme's own three, copied into res/font from
// examples/themes/burfdeck/fonts, so the phone and the slides read as one product and nothing is
// fetched from the web. Each is one variable font file holding every weight: Android picks the
// weight by the font's `wght` setting, so each weight below names the same file with a different
// setting rather than a file of its own. Their licence texts travel inside the app, in
// assets/licences, as the fonts' licence asks (docs/licences.md).

@OptIn(ExperimentalTextApi::class)
private fun atkinson(weight: Int) = Font(
    R.font.atkinson_hyperlegible_next,
    FontWeight(weight),
    variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
)

@OptIn(ExperimentalTextApi::class)
private fun mono(weight: Int) = Font(
    R.font.atkinson_hyperlegible_mono,
    FontWeight(weight),
    variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
)

/**
 * Bricolage Grotesque also changes its letter shapes with the size it is set at (its `opsz`
 * setting), and starts at its poster size, 96. The boards set it at 16 to 22, where a browser
 * picks the shapes for that size by itself and Android does not, so the size is given here, once,
 * in the middle of that range. Left out, every title would come out in the narrow, tightly
 * spaced poster cut and read smaller than the boards.
 */
@OptIn(ExperimentalTextApi::class)
private fun bricolage(weight: Int) = Font(
    R.font.bricolage_grotesque,
    FontWeight(weight),
    variationSettings = FontVariation.Settings(FontVariation.weight(weight), FontVariation.Setting("opsz", 18f)),
)

/** Atkinson Hyperlegible Next: every word on the screens but titles and commands. */
val AtkinsonNext = FontFamily(atkinson(400), atkinson(600), atkinson(700))

/** Atkinson Hyperlegible Mono: a demo's commands, as the terminal shows them. */
val AtkinsonMono = FontFamily(mono(400), mono(700))

/** Bricolage Grotesque: the app's name, the deck's title, and each screen's heading. */
val Bricolage = FontFamily(bricolage(700), bricolage(800))

/** The text styles the boards use, by what they are for. Colours are set where each is used. */
object Type {
    /** "burfdeck remote" beside the mark. */
    val appName = TextStyle(fontFamily = Bricolage, fontWeight = FontWeight.Bold, fontSize = 18.sp, lineHeight = 25.sp)

    /** The deck's title in the lecture's header, and a demo's title. */
    val deckTitle = TextStyle(fontFamily = Bricolage, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 22.sp)

    /** The deck's title on Ready to present, a size up from the lecture's header. */
    val readyTitle = appName

    /** The one heading of a screen with no lecture yet: "Looking for burfdeck…". */
    val heading = TextStyle(fontFamily = Bricolage, fontWeight = FontWeight.Bold, fontSize = 22.sp, lineHeight = 30.sp)

    /** The "b" in the app's mark. */
    val mark = TextStyle(fontFamily = Bricolage, fontWeight = FontWeight.ExtraBold, fontSize = 16.sp, lineHeight = 22.sp)

    /** Cues and notes, and the sentence under a heading. */
    val reading = TextStyle(fontFamily = AtkinsonNext, fontSize = 15.sp, lineHeight = 21.sp)

    val body = TextStyle(fontFamily = AtkinsonNext, fontSize = 14.sp, lineHeight = 20.sp)
    val bodyStrong = body.copy(fontWeight = FontWeight.Bold)
    val small = TextStyle(fontFamily = AtkinsonNext, fontSize = 13.sp, lineHeight = 18.sp)

    /** The timing line, the caption beside the slide number, and other quiet lines. */
    val caption = TextStyle(fontFamily = AtkinsonNext, fontSize = 12.sp, lineHeight = 17.sp)
    val captionStrong = caption.copy(fontWeight = FontWeight.SemiBold)

    /** "CUES", "NOTES", "STEPS": small capitals, spaced out a little. */
    val label = TextStyle(fontFamily = AtkinsonNext, fontWeight = FontWeight.Bold, fontSize = 11.sp, lineHeight = 15.sp, letterSpacing = 0.08.em)

    /** The words on a presenting key: Blank, Timing, Demo. */
    val key = TextStyle(fontFamily = AtkinsonNext, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 19.sp)

    /** A demo key's word, with the keyboard key it stands for under it in [keyHint]. */
    val keyStrong = key.copy(fontWeight = FontWeight.Bold)
    val keyHint = TextStyle(fontFamily = AtkinsonNext, fontSize = 10.sp, lineHeight = 14.sp)

    /** "Next" on the big blue key. */
    val next = TextStyle(fontFamily = AtkinsonNext, fontWeight = FontWeight.Bold, fontSize = 20.sp, lineHeight = 27.sp)

    /** The ‹ and › arrows on Previous and Next. */
    val arrow = TextStyle(fontFamily = AtkinsonNext, fontSize = 34.sp, lineHeight = 34.sp)

    /** The two big buttons on Ready to present. */
    val button = TextStyle(fontFamily = AtkinsonNext, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 22.sp)

    /** A demo step's command. */
    val command = TextStyle(fontFamily = AtkinsonMono, fontSize = 13.sp, lineHeight = 17.sp)
    val commandStrong = command.copy(fontWeight = FontWeight.Bold)
}
