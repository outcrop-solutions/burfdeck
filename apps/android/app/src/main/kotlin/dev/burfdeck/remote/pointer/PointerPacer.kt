package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.link.Scheduler

/**
 * Decides when a pointer position goes to burfdeck, while the pointer is on (docs/remote.md, "The
 * pointer and drawing").
 *
 * The motion sensor can report faster than the link carries positions, and a position is out of
 * date 16 ms later, so at most one goes every [gapMs] (about 60 a second): a newer one waiting for
 * its turn replaces an older one, and the newest goes when the gap is up. The Bluetooth link then
 * does the same once more, keeping only the newest position while a write waits.
 *
 * burfdeck hides the dot when nothing has come for half a second, so a phone that drops out never
 * leaves a dot stuck on the room's screen. A phone held perfectly still may get no new reading for
 * that long, so the last position is sent again whenever [keepAliveMs] passes with nothing sent.
 *
 * [send] is called with across and down as fractions of the slide; [sendOff] once, when the
 * pointer is turned off.
 */
class PointerPacer(
    private val scheduler: Scheduler,
    private val send: (across: Double, down: Double) -> Unit,
    private val sendOff: () -> Unit,
    private val gapMs: Long = GAP_MS,
    private val keepAliveMs: Long = KEEP_ALIVE_MS,
) {
    private var on = false
    private var last: Pair<Double, Double>? = null
    private var waiting: Pair<Double, Double>? = null
    private var sentAt = Long.MIN_VALUE / 2
    private var cancelTurn: () -> Unit = {}
    private var cancelKeepAlive: () -> Unit = {}

    val isOn: Boolean get() = on

    /** The pointer is on from now; nothing goes until the first position. */
    fun start() {
        on = true
    }

    /** The dot is at [across], [down]. */
    fun moved(across: Double, down: Double) {
        if (!on) return
        val now = scheduler.now()
        if (now - sentAt >= gapMs) {
            go(across to down)
        } else if (waiting == null) {
            waiting = across to down
            cancelTurn = scheduler.after(sentAt + gapMs - now) { waiting?.let(::go) }
        } else {
            waiting = across to down
        }
    }

    /** The pointer is off: sends `off` once, and nothing more until [start]. */
    fun stop() {
        if (!on) return
        on = false
        cancelTurn()
        cancelKeepAlive()
        waiting = null
        last = null
        sendOff()
    }

    private fun go(position: Pair<Double, Double>) {
        cancelTurn()
        cancelKeepAlive()
        waiting = null
        last = position
        sentAt = scheduler.now()
        send(position.first, position.second)
        cancelKeepAlive = scheduler.after(keepAliveMs) { if (on) last?.let(::go) }
    }

    companion object {
        /** About 60 positions a second. */
        const val GAP_MS = 16L

        /** Well inside burfdeck's half second, so one late packet does not hide the dot. */
        const val KEEP_ALIVE_MS = 100L
    }
}
