package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.link.ManualScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PenHoldTest {
    private val clock = ManualScheduler()
    private var on = true
    private val asked = mutableListOf<String>()
    private val hold = PenHold(
        clock,
        isOn = { on },
        toggle = {
            on = !on
            asked += "toggle"
        },
        startDrawing = { asked += "draw" },
        stopDrawing = { asked += "lift" },
    )

    @Test
    fun aShortPressIsATapThatActsWhenLetGo() {
        hold.press()
        clock.advance(120)
        assertEquals(emptyList<String>(), asked)
        hold.release()
        assertEquals(listOf("toggle"), asked)
        assertFalse(on)
        // The hold's timer was cancelled: nothing draws later.
        clock.advance(1000)
        assertEquals(listOf("toggle"), asked)
    }

    @Test
    fun aQuarterOfASecondHeldDrawsUntilLetGoAndThePointerStaysOn() {
        hold.press()
        clock.advance(249)
        assertFalse(hold.drawing.value)
        clock.advance(1)
        assertTrue(hold.drawing.value)
        assertEquals(listOf("draw"), asked)
        clock.advance(2000)
        hold.release()
        assertFalse(hold.drawing.value)
        assertEquals(listOf("draw", "lift"), asked)
        assertTrue(on)
    }

    @Test
    fun heldWhileThePointerIsOffItOnlyTurnsOn() {
        on = false
        hold.press()
        clock.advance(3000)
        assertFalse(hold.drawing.value)
        hold.release()
        assertEquals(listOf("toggle"), asked)
        assertTrue(on)
    }

    @Test
    fun thePointerTurnedOffMidHoldDrawsNothing() {
        hold.press()
        on = false
        clock.advance(300)
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun aSecondReleaseOrPressChangesNothing() {
        hold.press()
        hold.press()
        clock.advance(300)
        hold.release()
        hold.release()
        assertEquals(listOf("draw", "lift"), asked)
    }
}
