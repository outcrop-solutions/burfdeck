package dev.burfdeck.remote.session

import dev.burfdeck.remote.link.ManualScheduler
import dev.burfdeck.remote.protocol.Command
import dev.burfdeck.remote.protocol.PointerColour
import dev.burfdeck.remote.protocol.PointerKind
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.protocol.PresentingAction
import dev.burfdeck.remote.protocol.TestJpegs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteSessionTest {
    /** Stands in for the Bluetooth link: keeps what the session writes, until the test sends it. */
    private class FakeLink : LinkPort {
        val waiting = mutableListOf<() -> Command>()
        val pointers = mutableListOf<ByteArray>()

        override fun send(message: () -> Command) {
            waiting += message
        }

        override fun pointer(packet: ByteArray) {
            pointers += packet
        }

        var stops = 0

        /** What the real link does on stop: says it is Off. Set once the session exists. */
        var onStop: () -> Unit = {}

        override fun stop() {
            stops++
            onStop()
        }

        /** Sends everything waiting, in order, as the request queue would. */
        fun flush(): List<Command> = waiting.map { it() }.also { waiting.clear() }
    }

    private class Settings(override var pointerStyle: PointerStyle? = null) : RemoteSettings {
        override val phoneId = "9f3c1a7e5b2d4c80"
    }

    private val link = FakeLink()
    private val scheduler = ManualScheduler()
    private val store = MemoryPictureStore()
    private val settings = Settings()
    private val laptop = Laptop("4C:2E:5E:11:A0:3B", "jp-laptop")
    private val session by lazy { RemoteSession(link, store, settings, scheduler, "0.3.0") }

    private fun connect() = session.linkChanged(LinkPhase.Connected(laptop, 517))

    private fun welcome() = session.received("""{ "type": "welcome", "phone": "9f3c1a7e5b2d4c80", "protocol": 1, "burfdeck": "0.3.0", "computer": "jp-laptop" }""")

    /** A picture that reads as a whole JPEG, of at least [size] bytes. */
    private fun jpeg(size: Int) = TestJpegs.made(maxOf(size, TestJpegs.SMALLEST))

    private fun chunk(slide: Int, place: Int, last: Boolean, body: ByteArray) =
        byteArrayOf(slide.toByte(), 0, place.toByte(), (if (last) 0x80 else 0).toByte()) + body

    @Test
    fun saysHelloWhenConnectedAndWaitsForAnAnswer() {
        connect()
        assertEquals(listOf(Command.Hello("0.3.0", "9f3c1a7e5b2d4c80")), link.flush())
        assertEquals(Access.Waiting, session.state.value.access)
    }

    @Test
    fun helloNamesThePicturesThePhoneHas() {
        store.begin("m4k2q9")
        (1..12).forEach { store.put(it, jpeg(4)) }
        store.put(15, jpeg(4))
        connect()
        assertEquals(
            listOf(Command.Hello("0.3.0", "9f3c1a7e5b2d4c80", Command.PicturesHave("m4k2q9", listOf(1..12, 15..15)))),
            link.flush(),
        )
    }

    @Test
    fun accessMessagesForAnotherPhoneAreIgnored() {
        connect()
        session.received("""{ "type": "access", "phone": "0000000000000000", "state": "refused" }""")
        assertEquals(Access.Waiting, session.state.value.access)
        session.received("""{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "asking" }""")
        assertEquals(Access.Asking, session.state.value.access)
        session.received("""{ "type": "welcome", "phone": "0000000000000000", "protocol": 1, "burfdeck": "0.3.0", "computer": "x" }""")
        assertEquals(Access.Asking, session.state.value.access)
        welcome()
        assertEquals(Access.Welcomed("jp-laptop", "0.3.0"), session.state.value.access)
    }

    @Test
    fun aRefusalStopsTheLinkAndStaysOnShowUntilThePhoneLooksAgain() {
        link.onStop = { session.linkChanged(LinkPhase.Off) }
        connect()
        session.received("""{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "refused" }""")
        assertEquals(1, link.stops)
        assertEquals(LinkPhase.Off, session.state.value.link)
        assertEquals(Access.Refused, session.state.value.access)
        session.linkChanged(LinkPhase.Looking)
        assertEquals(Access.NotConnected, session.state.value.access)
    }

    @Test
    fun anUpdateNeededStopsTheLinkButAskingDoesNot() {
        connect()
        session.received("""{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "asking" }""")
        assertEquals(0, link.stops)
        session.received("""{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "update-burfdeck", "protocol": 1 }""")
        assertEquals(1, link.stops)
        assertEquals(Access.UpdateBurfdeck(1), session.state.value.access)
        session.linkChanged(LinkPhase.Off)
        assertEquals(Access.UpdateBurfdeck(1), session.state.value.access)
    }

    @Test
    fun commandsWaitForWelcome() {
        connect()
        link.flush()
        session.next()
        session.press(PresentingAction.BLANK)
        session.pointer(PointerKind.POINT, 0.5, 0.5)
        assertTrue(link.flush().isEmpty())
        assertTrue(link.pointers.isEmpty())
        welcome()
        session.next()
        session.previous()
        session.goTo(15)
        session.press(PresentingAction.DEMO_RUN_STEP)
        session.startPresenting(4)
        session.stopPresenting()
        session.pointer(PointerKind.POINT, 0.25, 0.5)
        assertEquals(
            listOf(Command.Next, Command.Previous, Command.GoTo(15), Command.Press(PresentingAction.DEMO_RUN_STEP), Command.StartPresenting(4), Command.StopPresenting),
            link.flush(),
        )
        assertEquals(1, link.pointers.size)
    }

    @Test
    fun theSavedPointerLookIsSentOnWelcomeNotWithHello() {
        settings.pointerStyle = PointerStyle(0.8, 1000, PointerColour.GREEN)
        connect()
        assertEquals(1, link.flush().size) // hello only
        welcome()
        assertEquals(listOf(Command.SetPointerStyle(PointerStyle(0.8, 1000, PointerColour.GREEN))), link.flush())
    }

    @Test
    fun changingThePointerLookSavesAndSendsIt() {
        connect()
        welcome()
        link.flush()
        session.setPointerStyle(PointerStyle(0.2, 0, PointerColour.AMBER))
        assertEquals(PointerStyle(0.2, 0, PointerColour.AMBER), settings.pointerStyle)
        assertEquals(listOf(Command.SetPointerStyle(PointerStyle(0.2, 0, PointerColour.AMBER))), link.flush())
    }

    @Test
    fun theLaptopsPointerLookReplacesThePhonesButAnUnknownColourIsKept() {
        connect()
        session.received("""{ "type": "pointer-style", "size": 0.4, "trail": 300, "colour": "cobalt" }""")
        assertEquals(PointerStyle(0.4, 300, PointerColour.COBALT), session.state.value.pointerStyle)
        session.received("""{ "type": "pointer-style", "size": 0.9, "trail": 100, "colour": "violet" }""")
        assertEquals(PointerStyle(0.9, 100, PointerColour.COBALT), session.state.value.pointerStyle)
    }

    @Test
    fun eachStateMessageReplacesItsPart() {
        connect()
        welcome()
        session.received("""{ "type": "deck", "title": "Cell biology 1" }""")
        session.received("""{ "type": "slide", "slide": 4, "slides": 31, "page": "osmosis", "number": 3, "title": "Osmosis", "screen": 1, "screens": 2, "cues": "", "notes": "N", "demos": [] }""")
        session.received("""{ "type": "presenting", "presenting": true, "presenterView": true, "blank": true, "build": null, "video": null, "demo": null }""")
        session.received("""{ "type": "demo", "demo": { "name": "d", "title": "D", "browsing": false, "line": null, "total": 1, "before": 0, "after": 0, "steps": [] } }""")
        val state = session.state.value
        assertEquals("Cell biology 1", state.deck)
        assertEquals("Osmosis", state.slide?.title)
        assertEquals("N", state.slide?.notes)
        assertTrue(state.presenting.blank)
        assertEquals("d", state.demo?.name)
        session.received("""{ "type": "demo", "demo": null }""")
        assertNull(session.state.value.demo)
    }

    @Test
    fun aNoteShowsForAFewSeconds() {
        connect()
        session.received("""{ "type": "note", "text": "There is no demo on this slide." }""")
        assertEquals("There is no demo on this slide.", session.state.value.note?.text)
        scheduler.advance(RemoteSession.NOTE_MS)
        assertNull(session.state.value.note)
    }

    @Test
    fun picturesAreJoinedKeptAndAcknowledged() {
        connect()
        welcome()
        link.flush()
        session.received("""{ "type": "pictures", "set": "m4k2q9", "slides": 31, "width": 720, "height": 405, "format": "jpeg" }""")
        val picture = jpeg(300)
        session.pictureChunk(chunk(2, 0, false, picture.copyOfRange(0, 200)))
        session.pictureChunk(chunk(2, 1, true, picture.copyOfRange(200, 300)))
        assertEquals(picture.toList(), session.state.value.pictures.jpegs[2]?.toList())
        assertEquals(picture.toList(), store.all()[2]?.toList())
        assertEquals(listOf(Command.Ack(2)), link.flush())
    }

    @Test
    fun onlyOneAckWaitsAndItCarriesTheCountWhenSent() {
        connect()
        link.flush()
        session.received("""{ "type": "pictures", "set": "s", "slides": 40, "width": 720, "height": 405, "format": "jpeg" }""")
        // 40 one-chunk pictures arrive before the link gets round to writing anything.
        (1..40).forEach { session.pictureChunk(chunk(it, 0, true, jpeg(8))) }
        assertEquals(listOf(Command.Ack(40)), link.flush())
    }

    @Test
    fun aBrokenPictureIsAskedForAgain() {
        connect()
        link.flush()
        session.received("""{ "type": "pictures", "set": "s", "slides": 40, "width": 720, "height": 405, "format": "jpeg" }""")
        session.pictureChunk(chunk(3, 0, false, jpeg(8)))
        session.pictureChunk(chunk(4, 0, true, jpeg(8)))
        assertEquals(listOf(Command.PictureAgain(3), Command.Ack(2)), link.flush())
    }

    @Test
    fun aDamagedPictureIsNotSavedAndIsAskedForAgain() {
        connect()
        welcome()
        link.flush()
        session.received("""{ "type": "pictures", "set": "s", "slides": 40, "width": 720, "height": 405, "format": "jpeg" }""")
        // Every chunk arrived, each 2 bytes short, as on a paired Pixel 10 Pro.
        val damaged = TestJpegs.cutAtChunkEnds(TestJpegs.slide())
        val parts = damaged.toList().chunked(509)
        parts.forEachIndexed { i, part -> session.pictureChunk(chunk(5, i, i == parts.size - 1, part.toByteArray())) }
        assertNull(store.all()[5])
        assertNull(session.state.value.pictures.jpegs[5])
        // The acknowledgement was queued at the 16th chunk, and carries the count when it is sent.
        assertEquals(listOf(Command.Ack(parts.size), Command.PictureAgain(5)), link.flush())
        assertTrue(session.state.value.log.any { it.contains("picture 5 arrived damaged") })
    }

    @Test
    fun aStalledPictureIsAskedForAgain() {
        connect()
        link.flush()
        session.received("""{ "type": "pictures", "set": "s", "slides": 40, "width": 720, "height": 405, "format": "jpeg" }""")
        session.pictureChunk(chunk(3, 0, false, jpeg(8)))
        scheduler.advance(4_000)
        assertEquals(listOf(Command.PictureAgain(3)), link.flush())
    }

    @Test
    fun aNewPictureSetReplacesTheOld() {
        store.begin("old")
        store.put(1, jpeg(4))
        connect()
        session.received("""{ "type": "pictures", "set": "new", "slides": 3, "width": 720, "height": 405, "format": "jpeg" }""")
        assertEquals("new", session.state.value.pictures.set)
        assertTrue(session.state.value.pictures.jpegs.isEmpty())
        assertTrue(store.all().isEmpty())
    }

    @Test
    fun afterADropTheSlideStaysAndHelloIsSaidAgainWithMessageCountsAfresh() {
        connect()
        welcome()
        session.received("""{ "type": "deck", "title": "Cell biology 1" }""")
        link.flush()
        session.linkChanged(LinkPhase.Reconnecting(laptop, 1, 1000))
        assertEquals(Access.NotConnected, session.state.value.access)
        assertEquals("Cell biology 1", session.state.value.deck)
        session.next()
        assertTrue(link.flush().isEmpty())
        connect()
        assertEquals(listOf(Command.Hello("0.3.0", "9f3c1a7e5b2d4c80")), link.flush())
    }

    @Test
    fun theTimingClockStartsWhenTheMessageArrives() {
        connect()
        scheduler.advance(5_000)
        session.received("""{ "type": "timing", "timing": { "sections": 4, "section": "Part 2: Tools", "index": 2, "left": 312, "late": 180 } }""")
        scheduler.advance(12_000)
        assertEquals(300, session.state.value.timing?.leftNow(scheduler.now()))
    }
}
