package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.link.ManualScheduler
import org.junit.Assert.assertEquals
import org.junit.Test

class PointerPacerTest {
    private val scheduler = ManualScheduler()
    private val sent = mutableListOf<String>()
    private val pacer = PointerPacer(scheduler, send = { a, d -> sent += "${scheduler.now()}: $a, $d" }, sendOff = { sent += "${scheduler.now()}: off" })

    @Test
    fun nothingGoesWhileThePointerIsOff() {
        pacer.moved(0.5, 0.5)
        pacer.stop()
        assertEquals(emptyList<String>(), sent)
    }

    @Test
    fun atMostOnePositionEverySixteenMillisecondsAndTheNewestWins() {
        pacer.start()
        pacer.moved(0.1, 0.1)
        scheduler.advance(4)
        pacer.moved(0.2, 0.2)
        scheduler.advance(4)
        pacer.moved(0.3, 0.3)
        scheduler.advance(8)
        assertEquals(listOf("0: 0.1, 0.1", "16: 0.3, 0.3"), sent)
        // A position after a quiet gap goes at once.
        scheduler.advance(30)
        pacer.moved(0.4, 0.4)
        assertEquals("46: 0.4, 0.4", sent.last())
    }

    @Test
    fun sixtyReadingsASecondAllGo() {
        pacer.start()
        repeat(60) {
            pacer.moved(it / 60.0, 0.5)
            scheduler.advance(17)
        }
        assertEquals(60, sent.size)
    }

    @Test
    fun aStillPhoneSendsItsPositionAgainEveryTenthOfASecond() {
        pacer.start()
        pacer.moved(0.5, 0.5)
        scheduler.advance(350)
        assertEquals(listOf("0: 0.5, 0.5", "100: 0.5, 0.5", "200: 0.5, 0.5", "300: 0.5, 0.5"), sent)
    }

    @Test
    fun turningOffSendsOffOnceAndStopsEverything() {
        pacer.start()
        pacer.moved(0.5, 0.5)
        scheduler.advance(5)
        pacer.moved(0.6, 0.6)
        pacer.stop()
        pacer.stop()
        scheduler.advance(500)
        assertEquals(listOf("0: 0.5, 0.5", "5: off"), sent)
    }
}
