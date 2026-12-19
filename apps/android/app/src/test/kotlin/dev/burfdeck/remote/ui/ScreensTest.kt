package dev.burfdeck.remote.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.burfdeck.remote.link.ManualScheduler
import dev.burfdeck.remote.pointer.PenHold
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The screens, laid out and tapped on the computer under Robolectric, at the boards' size. What a
 * screen shows for a state, and what each key asks of the lecture.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w390dp-h844dp-port")
class ScreensTest {
    @get:Rule val rule = createComposeRule()

    private val controls = PressedControls()
    private val system = mutableListOf<String>()

    private var pointerOn = false
    private var drawing = false

    /** Stands in for the view model's pointer: writes down what the screens asked of it. */
    private fun pointer() = PointerUi(
        available = true,
        on = pointerOn,
        where = { 0.5 to 0.5 },
        toggle = { controls.pressed += "pointer" },
        recentre = { controls.pressed += "re-centre" },
        change = { style, settled -> controls.pressed += "style ${"%.2f".format(java.util.Locale.ROOT, style.size)} ${style.trail} ${style.colour.wire}${if (settled) "" else " (dragging)"}" },
        drawing = drawing,
        clear = { controls.pressed += "clear" },
    )

    private fun show(state: RemoteState) = rule.setContent {
        RemoteTheme(dark = true) {
            RemoteApp(
                state,
                controls,
                SystemActions(
                    lookForLaptop = { system += "look" },
                    turnOnBluetooth = { system += "turn on Bluetooth" },
                    openAppSettings = { system += "settings" },
                ),
                now = { 0 },
            ) { pointerParts(it, pointer()) }
        }
    }

    @Test
    fun lookingSaysThereIsNothingToType() {
        show(RemoteState(link = LinkPhase.Looking))
        rule.onNodeWithText("Looking for burfdeck…").assertIsDisplayed()
        rule.onNodeWithText("NOT FINDING IT?").assertIsDisplayed()
    }

    @Test
    fun connectingNamesTheLaptopFound() {
        show(RemoteState(link = LinkPhase.Connecting(Lectures.laptop)))
        rule.onNodeWithText("Found jp-xps159530").assertIsDisplayed()
        rule.onNodeWithText("Connecting to burfdeck…").assertIsDisplayed()
    }

    @Test
    fun waitingForApprovalNamesTheLaptopAndBothSteps() {
        show(RemoteState(link = LinkPhase.Connected(Lectures.laptop, 517), access = Access.Asking))
        rule.onNodeWithText("Found jp-xps159530").assertIsDisplayed()
        rule.onNodeWithText("Allow this phone on your laptop").assertIsDisplayed()
        rule.onNodeWithText("burfdeck asks on the laptop whether to allow this phone. Click Allow there.").assertIsDisplayed()
    }

    @Test
    fun readyToPresentStartsFromTheSlideOnShowOrTheStart() {
        show(Lectures.ready)
        rule.onNodeWithText("Cell Biology 1: Membranes").assertIsDisplayed()
        rule.onNodeWithText("Slide 7 is on show in burfdeck’s window.").assertIsDisplayed()
        rule.onNodeWithText("Present from slide 7").performClick()
        rule.onNodeWithText("Present from the start").performClick()
        assertEquals(listOf("present from the slide on show", "present from 1"), controls.pressed)
    }

    @Test
    fun presentingShowsTheSlideItsCuesAndNotesAndTheTiming() {
        show(Lectures.presentingState)
        rule.onNodeWithText("Slide 7 of 10").assertIsDisplayed()
        rule.onNodeWithText("Next: 8 · same page, continued").assertIsDisplayed()
        rule.onNodeWithText("Membranes: 4 min left  ·  1 min ahead").assertIsDisplayed()
        rule.onNodeWithText("CUES").assertIsDisplayed()
        rule.onNodeWithText("Hold up the soap bubble wand.").assertIsDisplayed()
        rule.onNodeWithText("Connected").assertIsDisplayed()
    }

    @Test
    fun eachPresentingKeyAsksForItsAction() {
        show(Lectures.presentingState)
        for (word in listOf("Blank", "Timing", "Demo", "Video", "Previous", "Next")) rule.onNodeWithText(word).performClick()
        assertEquals(listOf("blank", "timing", "demo", "video", "previous", "next"), controls.pressed)
    }

    @Test
    fun pointerIsAToggle() {
        show(Lectures.presentingState)
        rule.onNodeWithText("Pointer").performClick()
        assertEquals(listOf("pointer"), controls.pressed)
    }

    @Test
    fun whileThePointerIsOnItsControlsReplaceTheNotes() {
        pointerOn = true
        show(Lectures.presentingState)
        rule.onNodeWithText("Pointer on").assertIsDisplayed()
        rule.onNodeWithText(POINTER_HINT).assertIsDisplayed()
        assertEquals("Hold Pointer or volume up to draw  ·  let go to stop  ·  tap to turn off", POINTER_HINT.replace('\u00A0', ' '))
        rule.onNodeWithText("Hold up the soap bubble wand.").assertDoesNotExist()
        rule.onNodeWithText("Medium").assertIsDisplayed()
        rule.onNodeWithText("Short · ½ second").assertIsDisplayed()
        rule.onNodeWithText("Re-centre", substring = true).performClick()
        rule.onNodeWithContentDescription("green").performClick()
        rule.onNodeWithContentDescription("Trail").performSemanticsAction(SemanticsActions.SetProgress) { it(1500f) }
        rule.onNodeWithContentDescription("Dot size").performSemanticsAction(SemanticsActions.SetProgress) { it(0.9f) }
        rule.onNodeWithText("Pointer on").performClick()
        assertEquals(
            listOf("re-centre", "style 0.50 500 green", "style 0.50 1500 red", "style 0.90 500 red", "pointer"),
            controls.pressed,
        )
    }

    @Test
    fun clearSendsClearDrawing() {
        pointerOn = true
        show(Lectures.presentingState)
        rule.onNodeWithTag("clear drawing").assertIsDisplayed().performClick()
        assertEquals(listOf("clear"), controls.pressed)
    }

    @Test
    fun whileDrawingTheKeyReadsDrawing() {
        pointerOn = true
        drawing = true
        show(Lectures.presentingState)
        rule.onNodeWithText("Drawing").assertIsDisplayed()
        rule.onNodeWithText("Pointer on").assertDoesNotExist()
    }

    /**
     * The key with the view model's own tap-or-hold rule behind it: a quick press turns the pointer
     * off, and a press held for a quarter of a second draws until it is let go, the pointer staying on.
     */
    @Test
    fun aTapTurnsThePointerOffAndAHoldDraws() {
        val clock = ManualScheduler()
        var on by mutableStateOf(true)
        val asked = mutableListOf<String>()
        val hold = PenHold(clock, isOn = { on }, toggle = { on = !on; asked += "toggle" }, startDrawing = { asked += "draw" }, stopDrawing = { asked += "lift" })
        rule.setContent {
            RemoteTheme(dark = true) {
                val held by hold.drawing.collectAsState()
                RemoteApp(Lectures.presentingState, controls, SystemActions(), now = { 0 }) {
                    pointerParts(
                        it,
                        PointerUi(
                            available = true, on = on, where = { 0.5 to 0.5 }, toggle = {}, recentre = {}, change = { _, _ -> },
                            drawing = held, press = hold::press, release = hold::release,
                        ),
                    )
                }
            }
        }
        // Held: nothing until a quarter of a second has passed, then drawing, until let go.
        rule.onNodeWithText("Pointer on").performTouchInput { down(center) }
        clock.advance(200)
        assertEquals(emptyList<String>(), asked)
        clock.advance(60)
        rule.onNodeWithText("Drawing").assertIsDisplayed()
        rule.onNodeWithText("Drawing").performTouchInput { up() }
        assertEquals(listOf("draw", "lift"), asked)
        rule.onNodeWithText("Pointer on").assertIsDisplayed()
        // Tapped: off.
        rule.onNodeWithText("Pointer on").performClick()
        assertEquals(listOf("draw", "lift", "toggle"), asked)
        rule.onNodeWithText("Pointer").assertIsDisplayed()
    }

    @Test
    fun aSliderDraggedReportsAsItGoesAndSettlesWhenLetGo() {
        pointerOn = true
        show(Lectures.presentingState)
        rule.onNodeWithContentDescription("Trail").performTouchInput { swipeRight(startX = centerX, endX = right) }
        val styles = controls.pressed.filter { it.startsWith("style") }
        assertTrue(styles.size > 1)
        assertTrue(styles.dropLast(1).all { it.endsWith("(dragging)") })
        assertEquals("style 0.50 2000 red", styles.last())
    }

    @Test
    fun demoAndTimingRestWhenThereIsNothingForThem() {
        show(Lectures.presentingState.copy(slide = Lectures.slide.copy(demos = emptyList()), presenting = Lectures.presenting.copy(presenterView = false)))
        rule.onNodeWithText("Demo").assertIsNotEnabled()
        rule.onNodeWithText("Timing").assertIsNotEnabled()
    }

    @Test
    fun videoIsDimmedOnAScreenWithNoVideo() {
        show(Lectures.presentingState.copy(slide = Lectures.slide.copy(videos = 0)))
        rule.onNodeWithText("Video").assertIsNotEnabled()
    }

    @Test
    fun videoIsLitOnAScreenWithOne() {
        show(Lectures.presentingState.copy(slide = Lectures.slide.copy(videos = 1)))
        rule.onNodeWithText("Video").assertIsEnabled().performClick()
        assertEquals(listOf("video"), controls.pressed)
    }

    @Test
    fun videoStaysOfferedWhenAnOlderBurfdeckDoesNotSayHowManyVideosTheScreenHas() {
        show(Lectures.presentingState.copy(slide = Lectures.slide.copy(videos = null)))
        rule.onNodeWithText("Video").assertIsEnabled()
    }

    @Test
    fun whileAVideoPlaysItsKeysTakeDemoAndVideosPlaces() {
        show(Lectures.presentingState.copy(presenting = Lectures.presenting.copy(videoPaused = false)))
        rule.onNodeWithText("Pause").performClick()
        rule.onNodeWithText("Close").performClick()
        assertEquals(listOf("pause", "close"), controls.pressed)
    }

    @Test
    fun aDemoShowsItsStepsWithTheDemoKeysBesidePreviousAndNext() {
        show(Lectures.demoState)
        rule.onNodeWithText("Demo: An MCP server, by hand").assertIsDisplayed()
        rule.onNodeWithText("Slide 9 of 31  ·  step 4 of 6 on this slide").assertIsDisplayed()
        rule.onNodeWithText("Not found in the last output. Nothing was drawn.").assertIsDisplayed()
        rule.onNodeWithTag("step on the line").assertIsDisplayed()
        for (word in listOf("Back", "Run", "Step on", "Close", "Previous", "Next")) rule.onNodeWithText(word).performClick()
        assertEquals(listOf("demo-previous-step", "demo-run-step", "demo-next-step", "close", "previous", "next"), controls.pressed)
    }

    @Test
    fun reconnectingKeepsTheSlideAndRestsTheKeys() {
        show(Lectures.reconnecting)
        rule.onNodeWithText("Reconnecting…").assertIsDisplayed()
        rule.onNodeWithText("Lost the laptop for a moment").assertIsDisplayed()
        rule.onNodeWithText("Hold up the soap bubble wand.").assertIsDisplayed()
        rule.onNodeWithText("Next").assertIsNotEnabled()
        rule.onNodeWithText("Previous").assertIsNotEnabled()
    }

    @Test
    fun bluetoothOffKeepsTheSlideAndSaysToTurnItOn() {
        show(Lectures.bluetoothOff)
        rule.onNodeWithText("Bluetooth is off on this phone").assertIsDisplayed()
        rule.onNodeWithText("Turn it on to reconnect. The room’s screen hasn’t changed, and the laptop’s keyboard still works.").assertIsDisplayed()
        rule.onNodeWithText("Hold up the soap bubble wand.").assertIsDisplayed()
        rule.onNodeWithText("Next").assertIsNotEnabled()
    }

    @Test
    fun theStatesWithNoBoardOfferWhatHelps() {
        show(RemoteState(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.BLUETOOTH_OFF)))
        rule.onNodeWithText("Turn on Bluetooth").performClick()
        assertEquals(listOf("turn on Bluetooth"), system)
    }

    @Test
    fun aRefusedPermissionOffersTheSettings() {
        show(RemoteState(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_PERMISSION)))
        rule.onNodeWithText("The remote needs Nearby devices").assertIsDisplayed()
        rule.onNodeWithText("Allow Nearby devices").performClick()
        rule.onNodeWithText("Open the app’s settings").performClick()
        assertEquals(listOf("look", "settings"), system)
    }

    @Test
    fun aRefusalSaysSoAndCanLookAgain() {
        show(RemoteState(access = Access.Refused))
        rule.onNodeWithText("This phone was not allowed").assertIsDisplayed()
        rule.onNodeWithText("Look again").performClick()
        assertEquals(listOf("look"), system)
    }

    @Test
    fun aLongPressOnTheTitleOpensTheDebugScreenAndBackClosesIt() {
        show(Lectures.presentingState)
        rule.onNodeWithTag("deck title").performTouchInput { longClick() }
        rule.onNodeWithText("burfdeck remote: debug screen").assertIsDisplayed()
        rule.onNodeWithText("Back").performClick()
        rule.onNodeWithText("Slide 7 of 10").assertIsDisplayed()
    }
}
