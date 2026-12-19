package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.link.ManualScheduler
import dev.burfdeck.remote.protocol.PointerColour
import dev.burfdeck.remote.protocol.PointerStyle
import org.junit.Assert.assertEquals
import org.junit.Test

class StyleThrottleTest {
    private val scheduler = ManualScheduler()
    private val sent = mutableListOf<Pair<Long, PointerStyle>>()
    private val throttle = StyleThrottle(scheduler, { sent += scheduler.now() to it })

    private fun size(s: Double) = PointerStyle(s, 500, PointerColour.RED)

    @Test
    fun aDragSendsAtMostTenASecondTheNewestEachTime() {
        // A drag reporting every frame for a third of a second.
        var s = 0.0
        repeat(20) {
            throttle.dragged(size(s))
            s += 0.01
            scheduler.advance(16)
        }
        // The first at once, then the newest value each tenth of a second.
        assertEquals(listOf(0L, 100L, 200L, 300L), sent.map { it.first })
        assertEquals(size(0.0), sent[0].second)
        assertEquals(0.06, sent[1].second.size, 1e-9)
    }

    @Test
    fun theValueAtTheEndOfADragGoesAtOnce() {
        throttle.dragged(size(0.1))
        scheduler.advance(30)
        throttle.dragged(size(0.2))
        throttle.settled(size(0.25))
        scheduler.advance(500)
        assertEquals(listOf(0L to size(0.1), 30L to size(0.25)), sent)
    }

    @Test
    fun settlingOnWhatWasLastSentSendsNothingMore() {
        throttle.dragged(size(0.3))
        throttle.settled(size(0.3))
        assertEquals(1, sent.size)
    }

    @Test
    fun aSwatchTappedGoesAtOnce() {
        throttle.settled(PointerStyle(0.5, 500, PointerColour.GREEN))
        assertEquals(listOf(0L to PointerStyle(0.5, 500, PointerColour.GREEN)), sent)
    }
}
