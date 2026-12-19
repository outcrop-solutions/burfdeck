package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.link.Scheduler
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Tells a tap on the Pointer key from a hold (issue 242, the board "Phone / Drawing (hold Pointer)"),
 * and lets the volume-up key draw too (issue 261).
 *
 * - While the pointer is on, a press let go within [holdMs] is a tap: the pointer turns off, as it
 *   always did. Held that long, drawing starts there and then, and letting go ends the line; the
 *   pointer stays on.
 * - While the pointer is off, a press of any length is a tap: the pointer turns on when it is let
 *   go, and nothing is drawn. Drawing before the presenter has seen where the dot is would put a
 *   line wherever the phone happened to point, so the first press only shows the dot.
 * - While the pointer is on, volume up held down draws at once, with no quarter-second wait: a side
 *   key has no tap to be told apart from. With the pointer off it is left alone, so it changes the
 *   volume and never turns the pointer on, for the same reason a held Pointer only turns it on.
 *
 * The on-screen key and volume up are two holds of one pen. With both held, there is one line: it
 * starts with the first hold and ends when the last is let go. Starting and ending a line for each
 * would instead break it in two where the second hold began, and give the rest a new number.
 *
 * The tap acts when the key is let go, not when it is pressed, since only then is it known not to
 * be a hold. [isOn] says whether the pointer is on; [toggle] turns it on or off; [startDrawing] and
 * [stopDrawing] begin and end a line. Whoever turns the pointer off must call [pointerWentOff].
 */
class PenHold(
    private val scheduler: Scheduler,
    private val isOn: () -> Boolean,
    private val toggle: () -> Unit,
    private val startDrawing: () -> Unit,
    private val stopDrawing: () -> Unit,
    private val holdMs: Long = HOLD_MS,
) {
    private val _drawing = MutableStateFlow(false)

    /** Whether Pointer or volume up is held down and drawing: the key then reads "Drawing". */
    val drawing: StateFlow<Boolean> = _drawing.asStateFlow()

    /** Where a hold of either key has got to. */
    private enum class Hold {
        /** Not held. */
        NONE,

        /** The on-screen key only: down, and not yet known to be a hold rather than a tap. */
        PRESSED,

        /** Held and drawing. */
        DRAWING,

        /**
         * Still held, but the pointer went off while it drew, which ended the line. Letting go then
         * does nothing: no tap, and for volume up, no change of volume either.
         */
        SPENT,
    }

    private var screen = Hold.NONE
    private var key = Hold.NONE
    private var cancelHold: () -> Unit = {}

    /** The presenter's thumb went down on the key. */
    fun press() {
        if (screen != Hold.NONE) return
        screen = Hold.PRESSED
        if (!isOn()) return
        // Volume up is already drawing: the thumb joins that line at once. Were it a tap-to-be, a
        // quick touch of the key mid-line would turn the pointer off and end the line.
        if (key == Hold.DRAWING) {
            screen = Hold.DRAWING
            return
        }
        cancelHold = scheduler.after(holdMs) {
            if (screen == Hold.PRESSED && isOn()) {
                screen = Hold.DRAWING
                update()
            }
        }
    }

    /** The thumb came off the key (or Android took the touch away, which counts the same). */
    fun release() {
        val was = screen
        if (was == Hold.NONE) return
        screen = Hold.NONE
        cancelHold()
        cancelHold = {}
        if (was == Hold.PRESSED) toggle() else update()
    }

    /**
     * Volume up went down: its first press, not one of the repeats Android sends while it is held
     * ([keyRepeat]). Returns true when the press was taken for drawing, and so must not change the
     * volume; false with the pointer off, when the key keeps its own job.
     */
    fun keyDown(): Boolean {
        // A fresh press. Any hold still marked here lost its key up (the app went off the screen
        // mid-hold, say), and is over.
        if (key != Hold.NONE) {
            key = Hold.NONE
            update()
        }
        if (!isOn()) return false
        key = Hold.DRAWING
        // A thumb already on the on-screen key, not yet held long enough to draw, is now part of
        // this line rather than a tap waiting to turn the pointer off.
        if (screen == Hold.PRESSED) {
            cancelHold()
            cancelHold = {}
            screen = Hold.DRAWING
        }
        update()
        return true
    }

    /** One of the repeats while volume up is held: used up, and ignored, if its first press was. */
    fun keyRepeat(): Boolean = key != Hold.NONE

    /** Volume up came up. Returns true when its press was taken for drawing, so this is used up too. */
    fun keyUp(): Boolean {
        if (key == Hold.NONE) return false
        key = Hold.NONE
        update()
        return true
    }

    /**
     * The pointer went off, whatever turned it off. Turning it off already ended any line on the
     * pointer's side; here the key stops reading "Drawing", and the holds still down are marked so
     * that letting them go does nothing. The line is not started again if the pointer comes back
     * on before they are let go: a new hold is needed, so a line never starts by surprise.
     */
    fun pointerWentOff() {
        if (screen == Hold.DRAWING) screen = Hold.SPENT
        if (key == Hold.DRAWING) key = Hold.SPENT
        update()
    }

    /** Starts or ends the line when the holds drawing go from none to one or more, or back. */
    private fun update() {
        val now = screen == Hold.DRAWING || key == Hold.DRAWING
        if (now == _drawing.value) return
        _drawing.value = now
        if (now) startDrawing() else stopDrawing()
    }

    companion object {
        /**
         * How long Pointer must be held before it draws: about a quarter of a second, as the design
         * review settled. Shorter, and an ordinary tap to turn the pointer off, which takes a tenth
         * to a fifth of a second, would draw a dot of a line first; much longer, and the presenter
         * would wonder whether the hold had worked.
         */
        const val HOLD_MS = 250L
    }
}
