package dev.burfdeck.remote.ui

import dev.burfdeck.remote.protocol.DemoStep
import dev.burfdeck.remote.protocol.TimingPlace
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.TimingClock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WordsTest {
    private fun clock(section: String?, left: Int?, late: Int?) = TimingClock(TimingPlace(4, section, 2, left, late), receivedAt = 0)

    @Test
    fun theTimingLineTicksFromWhenTheMessageArrived() {
        val timing = clock("Membranes", 4 * 60 + 20, -75)
        assertEquals(TimingLine("Membranes: 4 min left  ·  1 min ahead", behind = false), timingLine(timing, 0))
        assertEquals(TimingLine("Membranes: 3 min left  ·  1 min ahead", behind = false), timingLine(timing, 30_000))
        assertEquals(TimingLine("Membranes: under a minute left  ·  1 min ahead", behind = false), timingLine(timing, 4 * 60_000))
    }

    @Test
    fun runningOverAndFallingBehind() {
        val timing = clock("Part 2: Tools", 60, 50)
        assertEquals(TimingLine("Part 2: Tools: 1 min left  ·  on time", behind = false), timingLine(timing, 0))
        // Two minutes on, a minute over: 50 s late plus 60 s over is 110 s behind, past the minute allowed.
        assertEquals(TimingLine("Part 2: Tools: 1 min over  ·  1 min behind", behind = true), timingLine(timing, 120_000))
    }

    @Test
    fun noPlanOrNoSectionYet() {
        assertNull(timingLine(null, 0))
        assertEquals("Timing starts at the plan's first section", timingLine(clock(null, null, null), 0)?.text)
    }

    @Test
    fun whatNextDoes() {
        val slide = Lectures.slide
        val presenting = Lectures.presenting
        assertEquals("Next: 8 · same page, continued", nextLine(slide, presenting))
        assertEquals("Next: 8", nextLine(slide.copy(screen = 2), presenting))
        assertEquals("The last slide", nextLine(slide.copy(slide = 10, screen = 2), presenting))
        assertEquals("Next: the next bullet", nextLine(slide, presenting.copy(build = 2)))
    }

    @Test
    fun whereTheDemoIs() {
        assertEquals("Slide 9 of 31  ·  step 4 of 6 on this slide", demoPlace(Lectures.demoState.slide, Lectures.demo))
        assertEquals("6 steps on this slide", demoPlace(null, Lectures.demo.copy(line = null)))
        assertEquals("no steps on this slide", demoPlace(null, Lectures.demo.copy(steps = emptyList())))
    }

    @Test
    fun eachKindOfStepInWords() {
        fun step(kind: String, text: String?) = DemoStep(1, kind, text, null, ran = false, found = null)
        assertEquals("git log --oneline", stepText(step("run", "git log --oneline")))
        assertEquals("Open https://example.org", stepText(step("open", "https://example.org")))
        assertEquals("Show the browser", stepText(step("show-browser", null)))
        assertEquals("Mark “list_cards”", stepText(step("mark", "list_cards")))
        assertEquals("Mark on the page “#board”", stepText(step("mark-page", "#board")))
        assertEquals("zoom 2x", stepText(step("zoom", "2x")))
        assertEquals("Not found on the page. Nothing was drawn.", notFoundText(step("mark-page", "#board")))
    }

    @Test
    fun thePointerSlidersInWords() {
        assertEquals("Small", sizeLabel(0.1))
        assertEquals("Medium", sizeLabel(0.45))
        assertEquals("Large", sizeLabel(1.0))
        assertEquals("None", trailLabel(0))
        assertEquals("Short · 0.3 seconds", trailLabel(300))
        assertEquals("Short · ½ second", trailLabel(500))
        assertEquals("Medium · 1 second", trailLabel(1000))
        assertEquals("Long · 1½ seconds", trailLabel(1500))
        assertEquals("Long · 2 seconds", trailLabel(2000))
    }

    @Test
    fun theReconnectingBannerSaysWhenBluetoothIsOff() {
        val laptop = Laptop("AA:BB", "jp-laptop")
        assertEquals("Lost the laptop for a moment", reconnectWords(LinkPhase.Reconnecting(laptop, 1, 1000)).first)
        val (heading, sentence) = reconnectWords(LinkPhase.WaitingForBluetooth(laptop))
        assertEquals("Bluetooth is off on this phone", heading)
        // It must not promise the keys come back by themselves: they come back only once the
        // presenter turns Bluetooth on.
        assertEquals("Turn it on to reconnect. The room’s screen hasn’t changed, and the laptop’s keyboard still works.", sentence)
    }
}
