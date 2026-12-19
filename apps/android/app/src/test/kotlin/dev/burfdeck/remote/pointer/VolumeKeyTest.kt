package dev.burfdeck.remote.pointer

import android.view.KeyEvent
import dev.burfdeck.remote.link.ManualScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Drawing with volume up (issue 261): the phone's side keys, as Android hands them to the activity,
 * and whether each is used up or left to change the volume. Under Robolectric for Android's own
 * KeyEvent.
 */
@RunWith(RobolectricTestRunner::class)
class VolumeKeyTest {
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

    private fun key(action: Int, code: Int = KeyEvent.KEYCODE_VOLUME_UP, repeat: Int = 0) =
        volumeKeyDraws(KeyEvent(0L, 0L, action, code, repeat), hold)

    private fun down(code: Int = KeyEvent.KEYCODE_VOLUME_UP, repeat: Int = 0) = key(KeyEvent.ACTION_DOWN, code, repeat)

    private fun up(code: Int = KeyEvent.KEYCODE_VOLUME_UP) = key(KeyEvent.ACTION_UP, code)

    /** The pointer is turned off from elsewhere (the app leaving the screen, presenting ending). */
    private fun turnOff() {
        on = false
        hold.pointerWentOff()
    }

    @Test
    fun heldWithThePointerOnItDrawsAtOnceUntilLetGo() {
        assertTrue(down())
        // No quarter-second wait, as the on-screen key has: a side key has no tap to tell apart.
        assertTrue(hold.drawing.value)
        assertEquals(listOf("draw"), asked)
        clock.advance(2000)
        assertTrue(up())
        assertFalse(hold.drawing.value)
        assertEquals(listOf("draw", "lift"), asked)
        assertTrue(on)
    }

    @Test
    fun itsRepeatsAreUsedUpAndChangeNothing() {
        down()
        for (n in 1..30) assertTrue(down(repeat = n))
        up()
        assertEquals(listOf("draw", "lift"), asked)
    }

    @Test
    fun volumeDownIsNeverTaken() {
        assertFalse(down(KeyEvent.KEYCODE_VOLUME_DOWN))
        assertFalse(down(KeyEvent.KEYCODE_VOLUME_DOWN, repeat = 1))
        assertFalse(up(KeyEvent.KEYCODE_VOLUME_DOWN))
        on = false
        assertFalse(down(KeyEvent.KEYCODE_VOLUME_DOWN))
        assertFalse(up(KeyEvent.KEYCODE_VOLUME_DOWN))
        assertEquals(emptyList<String>(), asked)
        assertFalse(hold.drawing.value)
    }

    @Test
    fun withThePointerOffVolumeUpKeepsItsJobAndNeverTurnsThePointerOn() {
        on = false
        assertFalse(down())
        assertFalse(down(repeat = 1))
        clock.advance(1000)
        assertFalse(up())
        assertFalse(on)
        assertFalse(hold.drawing.value)
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun otherKeysAreLeftAlone() {
        assertFalse(down(KeyEvent.KEYCODE_BACK))
        assertFalse(up(KeyEvent.KEYCODE_BACK))
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun keyThenScreenTogetherMakeOneLine() {
        down()
        hold.press()
        // The thumb joins the line: a quick touch of the key mid-line does not turn the pointer off.
        hold.release()
        assertTrue(on)
        assertTrue(hold.drawing.value)
        hold.press()
        clock.advance(1000)
        up()
        assertTrue(hold.drawing.value)
        hold.release()
        assertFalse(hold.drawing.value)
        assertEquals(listOf("draw", "lift"), asked)
        assertTrue(on)
    }

    @Test
    fun screenHoldThenKeyTogetherMakeOneLine() {
        hold.press()
        clock.advance(300)
        assertEquals(listOf("draw"), asked)
        assertTrue(down())
        hold.release()
        assertTrue(hold.drawing.value)
        assertTrue(up())
        assertEquals(listOf("draw", "lift"), asked)
        assertTrue(on)
    }

    @Test
    fun theKeyPressedDuringAScreenTapMakesItPartOfTheLine() {
        hold.press()
        clock.advance(100)
        down()
        // Let go before a quarter of a second: no tap, since the press is now part of a line.
        hold.release()
        clock.advance(1000)
        assertTrue(on)
        assertTrue(hold.drawing.value)
        up()
        assertEquals(listOf("draw", "lift"), asked)
    }

    @Test
    fun thePointerTurningOffMidHoldEndsTheLineAndTheKeyUpIsStillUsedUp() {
        down()
        turnOff()
        assertFalse(hold.drawing.value)
        assertEquals(listOf("draw", "lift"), asked)
        // Still held: its repeats and its key up are the press that drew, so the volume stays put.
        assertTrue(down(repeat = 1))
        assertTrue(up())
        assertFalse(on)
        assertEquals(listOf("draw", "lift"), asked)
        // The next press, with the pointer off, is the volume's again.
        assertFalse(down())
        assertFalse(up())
    }

    @Test
    fun thePointerBackOnMidHoldDoesNotStartTheLineAgain() {
        down()
        turnOff()
        on = true
        down(repeat = 5)
        assertFalse(hold.drawing.value)
        up()
        assertEquals(listOf("draw", "lift"), asked)
    }

    @Test
    fun aKeyUpLostWhileTheAppWasAwayDoesNotSwallowTheNextPress() {
        down()
        turnOff()
        // No key up came: the app went off the screen while the key was held.
        assertFalse(down())
        assertFalse(up())
    }

    @Test
    fun theScreenHoldAfterThePointerWentOffDoesNotTurnItBackOn() {
        hold.press()
        clock.advance(300)
        turnOff()
        assertFalse(hold.drawing.value)
        hold.release()
        assertFalse(on)
        assertEquals(listOf("draw", "lift"), asked)
    }
}
