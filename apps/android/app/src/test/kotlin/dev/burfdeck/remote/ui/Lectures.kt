package dev.burfdeck.remote.ui

import dev.burfdeck.remote.protocol.DemoName
import dev.burfdeck.remote.protocol.DemoOnShow
import dev.burfdeck.remote.protocol.DemoStep
import dev.burfdeck.remote.protocol.State
import dev.burfdeck.remote.protocol.TimingPlace
import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState
import dev.burfdeck.remote.session.TimingClock

/** The lecture the approved boards show, as the phone would hold it, for the screens' tests. */
object Lectures {
    val laptop = Laptop("4C:2E:5E:11:A0:3B", "jp-xps159530")

    val slide = State.Slide(
        slide = 7,
        slides = 10,
        page = "membranes",
        number = 6,
        title = "What a membrane is",
        screen = 1,
        screens = 2,
        cues = "Hold up the soap bubble wand.",
        notes = "Ask who has seen a soap bubble up close. The film is a bilayer too, just upside down.",
        demos = listOf(DemoName("bubbles", "Soap bubbles", ready = true)),
    )

    val presenting = State.Presenting(presenting = true, presenterView = true, blank = false, build = null, videoPaused = null, demo = null)

    /** "Membranes: 4 min left · 1 min ahead", as at the moment it arrived (time 0). */
    val timing = TimingClock(TimingPlace(sections = 4, section = "Membranes", index = 2, left = 4 * 60 + 20, late = -75), receivedAt = 0)

    val connected = RemoteState(
        link = LinkPhase.Connected(laptop, 517),
        access = Access.Welcomed("jp-xps159530", "0.3.0"),
        deck = "Cell Biology 1: Membranes",
        slide = slide,
    )

    val ready = connected

    val presentingState = connected.copy(presenting = presenting, timing = timing)

    val reconnecting = presentingState.copy(link = LinkPhase.Reconnecting(laptop, 1, 1000), access = Access.NotConnected)

    /** Reconnecting, with the phone's Bluetooth turned off: nothing is tried until it is on again. */
    val bluetoothOff = reconnecting.copy(link = LinkPhase.WaitingForBluetooth(laptop))

    val demo = DemoOnShow(
        name = "mcp-board",
        title = "An MCP server, by hand",
        browsing = false,
        line = 4,
        total = 9,
        before = 1,
        after = 1,
        steps = listOf(
            DemoStep(2, "run", "mcp tools/list", null, ran = true, found = null),
            DemoStep(3, "mark", "list_cards", null, ran = true, found = true),
            DemoStep(4, "mark", "List the cards in one column", null, ran = true, found = false),
            DemoStep(5, "run", "mcp tools/call list_cards column=Planning", "Ask 1: “What’s still in Planning this sprint?”", ran = false, found = null),
            DemoStep(6, "run", "mcp tools/call move_card number=1387 to=Done", null, ran = false, found = null),
            DemoStep(7, "run", "mcp tools/call move_card number=1387 to=Backlog", null, ran = false, found = null),
        ),
    ).let { it.copy(line = 5) }

    val demoState = presentingState.copy(
        deck = "Why MCP? A lecture",
        slide = slide.copy(slide = 9, slides = 31, title = "An MCP server, by hand"),
        presenting = presenting.copy(demo = "mcp-board"),
        demo = demo,
    )
}
