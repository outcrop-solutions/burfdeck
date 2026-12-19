package dev.burfdeck.remote.ui

import dev.burfdeck.remote.protocol.DemoOnShow
import dev.burfdeck.remote.protocol.DemoStep
import dev.burfdeck.remote.protocol.State
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.TimingClock

// The sentences the screens build from what burfdeck sent, kept apart from the drawing so each is
// tested on the computer (WordsTest). The wording follows the approved boards; where a board shows
// one example, the other cases are worded the same way.

/** The timing line under the deck's title, and whether it is in the warning colour. */
data class TimingLine(val text: String, val behind: Boolean)

/**
 * "Membranes: 4 min left · 1 min ahead", ticking with [now] (TimingClock says how). Null with no
 * timing plan, which burfdeck keeps only while the presenter view is open.
 *
 * The board also starts the line with the time since presenting began ("18:42 elapsed"), but
 * burfdeck does not send that, and a phone that connected halfway through cannot work it out, so
 * the line starts at the section.
 */
fun timingLine(timing: TimingClock?, now: Long): TimingLine? {
    timing ?: return null
    val section = timing.place.section ?: return TimingLine("Timing starts at the plan's first section", behind = false)
    val left = timing.leftNow(now) ?: return TimingLine(section, behind = false)
    val sectionPart = if (left >= 0) "$section: ${minutes(left)} left" else "$section: ${minutes(-left)} over"
    val late = timing.lateNow(now)
    val text = if (late == null) sectionPart else "$sectionPart  ·  ${aheadText(-late)}"
    return TimingLine(text, timing.behind(now))
}

/** Whole minutes, as the presenter view counts them; under a minute is said as such. */
private fun minutes(seconds: Int): String = if (seconds < 60) "under a minute" else "${seconds / 60} min"

/**
 * "on time" within a minute either way, otherwise whole minutes ahead or behind: the presenter
 * view's own words (aheadText in apps/desktop/src/view/timing.ts), so the two never disagree.
 * [ahead] is in seconds, below 0 when behind.
 */
fun aheadText(ahead: Int): String {
    val minutes = kotlin.math.abs(ahead) / 60
    if (minutes == 0) return "on time"
    return "$minutes min ${if (ahead > 0) "ahead" else "behind"}"
}

/**
 * The Reconnecting board's banner, a heading and a sentence, while the connection is being made
 * again over [link]. The board words the usual case, a dropped connection; with the phone's
 * Bluetooth off, nothing reconnects until the presenter turns it on, so the banner says that
 * instead of promising the keys will come back by themselves.
 */
fun reconnectWords(link: LinkPhase): Pair<String, String> = if (link is LinkPhase.WaitingForBluetooth) {
    "Bluetooth is off on this phone" to
        "Turn it on to reconnect. The room’s screen hasn’t changed, and the laptop’s keyboard still works."
} else {
    "Lost the laptop for a moment" to
        "The room’s screen hasn’t changed. Keys come back when the phone reconnects; the laptop’s keyboard still works."
}

/** "Slide 7 of 10". */
fun slideOf(slide: State.Slide): String = "Slide ${slide.slide} of ${slide.slides}"

/**
 * What → does next, beside the slide number: another bullet, the rest of the same page, the next
 * page, or nothing at the end.
 */
fun nextLine(slide: State.Slide, presenting: State.Presenting): String = when {
    presenting.presenting && presenting.build != null -> "Next: the next bullet"
    slide.screen < slide.screens -> "Next: ${slide.slide + 1} · same page, continued"
    slide.slide < slide.slides -> "Next: ${slide.slide + 1}"
    else -> "The last slide"
}

/** "Slide 9 of 31  ·  step 4 of 7 on this slide", over a demo's steps. */
fun demoPlace(slide: State.Slide?, demo: DemoOnShow): String {
    val where = demo.steps.indexOfFirst { it.number == demo.line }
    val steps = demo.steps.size
    val stepPart = when {
        steps == 0 -> "no steps on this slide"
        where >= 0 -> "step ${where + 1} of $steps on this slide"
        steps == 1 -> "1 step on this slide"
        else -> "$steps steps on this slide"
    }
    return if (slide == null) stepPart else "${slideOf(slide)}  ·  $stepPart"
}

/** What a step does, in the words its row shows. */
fun stepText(step: DemoStep): String = when (step.kind) {
    "run" -> step.text.orEmpty()
    "open" -> "Open ${step.text.orEmpty()}"
    "show-browser" -> "Show the browser"
    "mark" -> "Mark “${step.text.orEmpty()}”"
    "mark-page" -> "Mark on the page “${step.text.orEmpty()}”"
    // A kind added to burfdeck after this app: shown as written, so the step is still there.
    else -> listOfNotNull(step.kind, step.text).joinToString(" ")
}

/** Whether a step's words are a command, set in the terminal's font. */
fun isCommand(step: DemoStep): Boolean = step.kind == "run"

/** The line under a mark step that ran but found nothing, as the presenter view says it. */
fun notFoundText(step: DemoStep): String =
    if (step.kind == "mark-page") "Not found on the page. Nothing was drawn." else "Not found in the last output. Nothing was drawn."

/** The dot's size in a word, beside its slider: the board's "Medium". [size] runs from 0 to 1. */
fun sizeLabel(size: Double): String = when {
    size < 1.0 / 3 -> "Small"
    size < 2.0 / 3 -> "Medium"
    else -> "Large"
}

/**
 * The trail's length in words, beside its slider: the board's "Short · ½ second". Halves of a
 * second are written as fractions, as the board does; anything else to a tenth.
 */
fun trailLabel(ms: Int): String {
    if (ms <= 0) return "None"
    val word = when {
        ms <= 600 -> "Short"
        ms <= 1300 -> "Medium"
        else -> "Long"
    }
    val seconds = when {
        ms == 500 -> "½ second"
        ms == 1000 -> "1 second"
        ms % 1000 == 0 -> "${ms / 1000} seconds"
        ms % 500 == 0 -> "${ms / 1000}½ seconds"
        else -> "%.1f seconds".format(java.util.Locale.ROOT, ms / 1000.0)
    }
    return "$word · $seconds"
}
