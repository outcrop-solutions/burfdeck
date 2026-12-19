package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.protocol.DemoOnShow
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.RemoteState
import dev.burfdeck.remote.ui.Lectures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InkTest {
    private val ink = Ink()

    @Test
    fun aNewStrokeNumberStartsANewLineAndTheSamePlaceTwiceIsKeptOnce() {
        ink.add(4, 0.1, 0.1)
        ink.add(4, 0.2, 0.2)
        ink.add(4, 0.2, 0.2)
        ink.add(5, 0.5, 0.5)
        assertEquals(listOf(listOf(0.1 to 0.1, 0.2 to 0.2), listOf(0.5 to 0.5)), ink.lines.value)
    }

    @Test
    fun afterTheEndTheSameStrokeNumberStartsAnotherLine() {
        ink.add(4, 0.1, 0.1)
        ink.end()
        ink.add(4, 0.3, 0.3)
        assertEquals(2, ink.lines.value.size)
    }

    @Test
    fun clearTakesEveryLineAway() {
        ink.add(0, 0.1, 0.1)
        ink.add(1, 0.2, 0.2)
        ink.clear()
        assertTrue(ink.lines.value.isEmpty())
    }

    private fun drawnOver(state: RemoteState): Ink {
        ink.over(InkGround.of(state))
        ink.add(0, 0.5, 0.5)
        return ink
    }

    @Test
    fun theLinesStayWhileTheSlideDoes() {
        drawnOver(Lectures.presentingState)
        // A new picture, the timing, a note: the same slide, so the lines stay.
        ink.over(InkGround.of(Lectures.presentingState.copy(note = null, timing = null)))
        assertEquals(1, ink.lines.value.size)
        // A dropped connection being made again keeps them too, as the laptop does.
        ink.over(InkGround.of(Lectures.presentingState.copy(link = LinkPhase.Reconnecting(Laptop("a", "b"), 1, 1000))))
        assertEquals(1, ink.lines.value.size)
    }

    @Test
    fun anotherSlideOrScreenTakesThemAway() {
        val state = Lectures.presentingState
        drawnOver(state)
        ink.over(InkGround.of(state.copy(slide = state.slide!!.copy(screen = state.slide!!.screen + 1))))
        assertTrue(ink.lines.value.isEmpty())
        drawnOver(state.copy(slide = state.slide!!.copy(screen = state.slide!!.screen + 1)))
        ink.over(InkGround.of(state.copy(slide = state.slide!!.copy(page = "another"))))
        assertTrue(ink.lines.value.isEmpty())
    }

    @Test
    fun aDemoOpeningOrItsStepMovingTakesThemAway() {
        drawnOver(Lectures.presentingState)
        ink.over(InkGround.of(Lectures.demoState))
        assertTrue(ink.lines.value.isEmpty())
        drawnOver(Lectures.demoState)
        val demo: DemoOnShow = Lectures.demoState.demo!!
        ink.over(InkGround.of(Lectures.demoState.copy(demo = demo.copy(line = (demo.line ?: 0) + 1))))
        assertTrue(ink.lines.value.isEmpty())
        drawnOver(Lectures.demoState)
        ink.over(InkGround.of(Lectures.demoState.copy(demo = demo.copy(browsing = !demo.browsing))))
        assertTrue(ink.lines.value.isEmpty())
    }

    @Test
    fun presentingEndingOrDisconnectingTakesThemAway() {
        drawnOver(Lectures.presentingState)
        ink.over(InkGround.of(Lectures.presentingState.copy(presenting = Lectures.presenting.copy(presenting = false))))
        assertTrue(ink.lines.value.isEmpty())
        drawnOver(Lectures.presentingState)
        ink.over(InkGround.of(Lectures.presentingState.copy(link = LinkPhase.Off)))
        assertTrue(ink.lines.value.isEmpty())
    }
}
