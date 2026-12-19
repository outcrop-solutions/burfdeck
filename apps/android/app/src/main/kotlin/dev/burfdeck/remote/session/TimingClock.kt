package dev.burfdeck.remote.session

import dev.burfdeck.remote.protocol.TimingPlace

/**
 * The lecture's timing plan, kept ticking on the phone (docs/remote.md, "timing").
 *
 * burfdeck sends the timing only when presenting starts, when a section is reached and after
 * `welcome`, not every second: a message a second would share the link with the pictures for no
 * gain. So the phone counts from the moment the message arrived. Only lengths of time are sent,
 * never times of day, so the phone's clock and the laptop's never need to agree. The sums are the
 * presenter view's own (apps/desktop/src/view/timing.ts), so the phone and the presenter view say
 * the same thing.
 *
 * [receivedAt] and the `now` given to each function are milliseconds on a clock that never jumps
 * (Android's elapsedRealtime), so changing the phone's time during a lecture moves nothing.
 */
data class TimingClock(val place: TimingPlace, val receivedAt: Long) {
    /** Seconds since the message arrived. */
    private fun since(now: Long): Int = ((now - receivedAt).coerceAtLeast(0) / 1000).toInt()

    /** The section's seconds left now; below 0 once it has run over. Null before the first section. */
    fun leftNow(now: Long): Int? = place.left?.let { it - since(now) }

    /**
     * How many seconds behind the lecture is now; below 0 when ahead. How late the section was
     * reached, plus however far it has run over since: reaching Part 2 three minutes late is three
     * minutes behind, and running a minute over makes it four.
     */
    fun lateNow(now: Long): Int? {
        val late = place.late ?: return null
        val left = leftNow(now) ?: return late
        return late + maxOf(0, -left)
    }

    /**
     * Whether to warn: the lecture is more than a minute behind. A lecture is rarely to the second,
     * and a warning that came on ten seconds after each planned change would soon be ignored, so
     * the presenter view allows a minute and the phone does the same.
     */
    fun behind(now: Long): Boolean = (lateNow(now) ?: 0) > ALLOWANCE_SECONDS

    companion object {
        const val ALLOWANCE_SECONDS = 60
    }
}
