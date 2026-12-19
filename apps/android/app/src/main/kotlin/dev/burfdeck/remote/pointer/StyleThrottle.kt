package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.link.Scheduler
import dev.burfdeck.remote.protocol.PointerStyle

/**
 * Sends the pointer's look while the presenter drags a slider, without sending a message for every
 * step of the drag.
 *
 * The presenter tunes the dot by watching it on the room's screen, so the look has to change there
 * while the slider moves, not only when the thumb lifts. But a drag reports a new value every
 * frame, and each `pointer-style` is a Bluetooth write that waits its turn with the commands and
 * picture acknowledgements; 60 a second would hold up Next. So during a drag at most one goes every
 * [gapMs], the newest value when the gap is up, and the value at the end of the drag always goes
 * at once, so the room ends on exactly what the slider shows.
 */
class StyleThrottle(
    private val scheduler: Scheduler,
    private val send: (PointerStyle) -> Unit,
    private val gapMs: Long = GAP_MS,
) {
    private var sentAt = Long.MIN_VALUE / 2
    private var lastSent: PointerStyle? = null
    private var waiting: PointerStyle? = null
    private var cancelTurn: () -> Unit = {}

    /** The slider moved to [style] and is still held. */
    fun dragged(style: PointerStyle) {
        val now = scheduler.now()
        if (now - sentAt >= gapMs) {
            go(style)
        } else {
            val first = waiting == null
            waiting = style
            if (first) cancelTurn = scheduler.after(sentAt + gapMs - now) { waiting?.let(::go) }
        }
    }

    /** The thumb lifted at [style], or a swatch was tapped: sent now, unless it was the last sent. */
    fun settled(style: PointerStyle) {
        cancelTurn()
        waiting = null
        if (style != lastSent) go(style)
    }

    private fun go(style: PointerStyle) {
        cancelTurn()
        waiting = null
        sentAt = scheduler.now()
        lastSent = style
        send(style)
    }

    companion object {
        /** Ten a second: smooth enough to watch the dot grow, a sixth of a frame-by-frame drag. */
        const val GAP_MS = 100L
    }
}
