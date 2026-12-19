package dev.burfdeck.remote.session

import dev.burfdeck.remote.protocol.TimingPlace
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TimingClockTest {
    private val clock = TimingClock(TimingPlace(sections = 4, section = "Part 2: Tools", index = 2, left = 312, late = 30), receivedAt = 10_000)

    @Test
    fun secondsLeftCountDownFromWhenTheMessageArrived() {
        assertEquals(312, clock.leftNow(10_000))
        assertEquals(312, clock.leftNow(10_999))
        assertEquals(302, clock.leftNow(20_000))
        assertEquals(-8, clock.leftNow(330_000))
    }

    @Test
    fun lateGrowsOnlyOnceTheSectionRunsOver() {
        assertEquals(30, clock.lateNow(10_000))
        assertEquals(30, clock.lateNow(322_000)) // 0 left: on its last second
        assertEquals(40, clock.lateNow(332_000)) // 10 seconds over
    }

    @Test
    fun warnsOnceMoreThanAMinuteBehind() {
        assertFalse(clock.behind(322_000 + 30_000)) // 30 + 30 = 60: a minute, not more
        assertTrue(clock.behind(322_000 + 31_000))
    }

    @Test
    fun beforeTheFirstSectionThereIsNothingToCount() {
        val before = TimingClock(TimingPlace(4, null, null, null, null), 0)
        assertNull(before.leftNow(5_000))
        assertNull(before.lateNow(5_000))
        assertFalse(before.behind(5_000))
    }
}
