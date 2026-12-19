package dev.burfdeck.remote.protocol

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Every message, written and read, against the examples in docs/remote.md. */
class MessagesTest {
    private fun assertJson(expected: String, command: Command) = assertEquals(parseJson(expected), parseJson(command.encode()))

    // ── From the phone ──────────────────────────────────────────────────────────────────────────

    @Test
    fun hello() {
        assertJson(
            """{ "type": "hello", "protocol": 1, "app": "0.3.0", "phone": "9f3c1a7e5b2d4c80", "pictures": { "set": "m4k2q9", "have": [[1, 12], [15, 15]] } }""",
            Command.Hello("0.3.0", "9f3c1a7e5b2d4c80", Command.PicturesHave("m4k2q9", listOf(1..12, 15..15))),
        )
    }

    @Test
    fun helloWithNoPicturesLeavesThemOut() {
        assertJson("""{ "type": "hello", "protocol": 1, "app": "0.3.0", "phone": "9f3c1a7e5b2d4c80" }""", Command.Hello("0.3.0", "9f3c1a7e5b2d4c80"))
        assertJson(
            """{ "type": "hello", "protocol": 1, "app": "0.3.0", "phone": "9f3c1a7e5b2d4c80" }""",
            Command.Hello("0.3.0", "9f3c1a7e5b2d4c80", Command.PicturesHave("m4k2q9", emptyList())),
        )
    }

    @Test
    fun go() {
        assertJson("""{ "type": "go", "move": "next" }""", Command.Next)
        assertJson("""{ "type": "go", "move": "previous" }""", Command.Previous)
        assertJson("""{ "type": "go", "slide": 15 }""", Command.GoTo(15))
    }

    @Test
    fun startAndStopPresenting() {
        assertJson("""{ "type": "start-presenting" }""", Command.StartPresenting())
        assertJson("""{ "type": "start-presenting", "slide": 4 }""", Command.StartPresenting(4))
        assertJson("""{ "type": "stop-presenting" }""", Command.StopPresenting)
    }

    @Test
    fun everyPresentingKey() {
        assertJson("""{ "type": "press", "action": "demo-run-step" }""", Command.Press(PresentingAction.DEMO_RUN_STEP))
        assertEquals(
            listOf("blank", "timing", "demo", "video", "pause", "close", "demo-next-step", "demo-previous-step", "demo-run-step"),
            PresentingAction.entries.map { it.wire },
        )
    }

    @Test
    fun pointerStyle() {
        assertJson(
            """{ "type": "pointer-style", "size": 0.4, "trail": 300, "colour": "cobalt" }""",
            Command.SetPointerStyle(PointerStyle(0.4, 300, PointerColour.COBALT)),
        )
    }

    @Test
    fun pointerStyleOutOfRangeIsBroughtIntoRange() {
        assertEquals(PointerStyle(1.0, 2000, PointerColour.RED), PointerStyle.of(1.5, 9000, PointerColour.RED))
        assertEquals(PointerStyle(0.0, 0, PointerColour.RED), PointerStyle.of(-1.0, -5, PointerColour.RED))
    }

    @Test
    fun clearDrawingAckAndPictureAgain() {
        assertJson("""{ "type": "clear-drawing" }""", Command.ClearDrawing)
        assertJson("""{ "type": "ack", "chunks": 160 }""", Command.Ack(160))
        assertJson("""{ "type": "picture-again", "slide": 7 }""", Command.PictureAgain(7))
    }

    // ── To the phone ────────────────────────────────────────────────────────────────────────────

    @Test
    fun access() {
        assertEquals(
            State.Access("9f3c1a7e5b2d4c80", AccessState.ASKING, null),
            State.decode("""{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "asking" }"""),
        )
        assertEquals(
            State.Access("9f3c1a7e5b2d4c80", AccessState.UPDATE_PHONE, 2),
            State.decode("""{ "type": "access", "phone": "9f3c1a7e5b2d4c80", "state": "update-phone", "protocol": 2 }"""),
        )
        assertEquals(AccessState.entries.map { it.wire }, listOf("asking", "refused", "update-phone", "update-burfdeck"))
    }

    @Test
    fun welcome() {
        assertEquals(
            State.Welcome("9f3c1a7e5b2d4c80", 1, "0.3.0", "jp-laptop"),
            State.decode("""{ "type": "welcome", "phone": "9f3c1a7e5b2d4c80", "protocol": 1, "burfdeck": "0.3.0", "computer": "jp-laptop" }"""),
        )
    }

    @Test
    fun deck() {
        assertEquals(State.Deck("Cell biology 1"), State.decode("""{ "type": "deck", "title": "Cell biology 1" }"""))
    }

    @Test
    fun slide() {
        val text = """
            {
              "type": "slide",
              "slide": 4,
              "slides": 31,
              "page": "osmosis",
              "number": 3,
              "title": "Osmosis",
              "screen": 1,
              "screens": 2,
              "cues": "- Ask who has seen a raisin swell",
              "notes": "Water moves towards the side with more dissolved in it.\n\n**Pause** for the question.",
              "demos": [{ "name": "osmosis-sim", "title": "Osmosis simulator", "ready": true }],
              "videos": 1
            }
        """
        assertEquals(
            State.Slide(
                slide = 4, slides = 31, page = "osmosis", number = 3, title = "Osmosis", screen = 1, screens = 2,
                cues = "- Ask who has seen a raisin swell",
                notes = "Water moves towards the side with more dissolved in it.\n\n**Pause** for the question.",
                demos = listOf(DemoName("osmosis-sim", "Osmosis simulator", true)),
                videos = 1,
            ),
            State.decode(text),
        )
    }

    @Test
    fun aSlideFromAnOlderBurfdeckSaysNothingOfItsVideos() {
        // Left out by a burfdeck from before the field, which the phone must tell from "none".
        val slide = State.decode("""{ "type": "slide", "slide": 4, "slides": 31, "demos": [] }""") as State.Slide
        assertNull(slide.videos)
        assertEquals(0, (State.decode("""{ "type": "slide", "slide": 4, "slides": 31, "demos": [], "videos": 0 }""") as State.Slide).videos)
    }

    @Test
    fun presenting() {
        assertEquals(
            State.Presenting(presenting = true, presenterView = true, blank = false, build = 2, videoPaused = null, demo = "osmosis-sim"),
            State.decode("""{ "type": "presenting", "presenting": true, "presenterView": true, "blank": false, "build": 2, "video": null, "demo": "osmosis-sim" }"""),
        )
        assertEquals(
            true,
            (State.decode("""{ "type": "presenting", "presenting": true, "presenterView": false, "blank": false, "build": null, "video": { "paused": true }, "demo": null }""") as State.Presenting).videoPaused,
        )
    }

    @Test
    fun demo() {
        val text = """
            {
              "type": "demo",
              "demo": {
                "name": "mcp-board",
                "title": "An MCP board",
                "browsing": false,
                "line": 4,
                "total": 9,
                "before": 2,
                "after": 3,
                "steps": [
                  { "number": 3, "kind": "run", "text": "gh repo create demo-board --private", "note": "Say why private", "ran": true },
                  { "number": 4, "kind": "open", "text": "https://github.com/your-name/demo-board", "ran": false },
                  { "number": 5, "kind": "mark", "text": "create_issue", "ran": true, "found": false },
                  { "number": 6, "kind": "show-browser", "ran": false }
                ]
              }
            }
        """
        assertEquals(
            State.Demo(
                DemoOnShow(
                    name = "mcp-board", title = "An MCP board", browsing = false, line = 4, total = 9, before = 2, after = 3,
                    steps = listOf(
                        DemoStep(3, "run", "gh repo create demo-board --private", "Say why private", ran = true, found = null),
                        DemoStep(4, "open", "https://github.com/your-name/demo-board", null, ran = false, found = null),
                        DemoStep(5, "mark", "create_issue", null, ran = true, found = false),
                        DemoStep(6, "show-browser", null, null, ran = false, found = null),
                    ),
                ),
            ),
            State.decode(text),
        )
        assertEquals(State.Demo(null), State.decode("""{ "type": "demo", "demo": null }"""))
    }

    @Test
    fun timing() {
        assertEquals(
            State.Timing(TimingPlace(4, "Part 2: Tools", 2, 312, 180)),
            State.decode("""{ "type": "timing", "timing": { "sections": 4, "section": "Part 2: Tools", "index": 2, "left": 312, "late": 180 } }"""),
        )
        assertEquals(
            State.Timing(TimingPlace(4, null, null, null, null)),
            State.decode("""{ "type": "timing", "timing": { "sections": 4, "section": null } }"""),
        )
        assertEquals(State.Timing(null), State.decode("""{ "type": "timing", "timing": null }"""))
    }

    @Test
    fun pictures() {
        assertEquals(
            State.Pictures("m4k2q9", 31, 720, 405, "jpeg"),
            State.decode("""{ "type": "pictures", "set": "m4k2q9", "slides": 31, "width": 720, "height": 405, "format": "jpeg" }"""),
        )
    }

    @Test
    fun pointerStyleFromTheLaptop() {
        assertEquals(
            State.PointerStyleNow(0.4, 300, PointerColour.COBALT),
            State.decode("""{ "type": "pointer-style", "size": 0.4, "trail": 300, "colour": "cobalt" }"""),
        )
        // A colour this app does not know leaves the colour as it was: null here, kept by the session.
        assertEquals(
            State.PointerStyleNow(1.0, 2000, null),
            State.decode("""{ "type": "pointer-style", "size": 3, "trail": 5000, "colour": "violet" }"""),
        )
    }

    @Test
    fun note() {
        assertEquals(State.Note("There is no demo on this slide."), State.decode("""{ "type": "note", "text": "There is no demo on this slide." }"""))
    }

    // ── What the contract says to ignore ────────────────────────────────────────────────────────

    @Test
    fun anUnknownTypeIsIgnored() {
        assertNull(State.decode("""{ "type": "hologram", "colour": "blue" }"""))
        assertNull(State.decode("""{ "title": "no type" }"""))
    }

    @Test
    fun unknownFieldsAreIgnored() {
        assertEquals(
            State.Deck("Cell biology 1"),
            State.decode("""{ "type": "deck", "title": "Cell biology 1", "colour": "blue", "extra": { "a": [1, 2] } }"""),
        )
    }

    @Test
    fun aMessageMissingWhatTheAppNeedsIsDroppedNotGuessed() {
        assertNull(State.decode("""{ "type": "deck" }"""))
        assertNull(State.decode("""{ "type": "slide", "slides": 31 }"""))
        assertNull(State.decode("""{ "type": "deck", "title": 7 }"""))
    }

    @Test
    fun textThatIsNotJsonIsIgnored() {
        assertNull(State.decode("not json"))
        assertNull(State.decode("[1, 2]"))
        assertNull(State.decode(""))
    }
}
