package dev.burfdeck.remote.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import dev.burfdeck.remote.pointer.InkLine
import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState
import dev.burfdeck.remote.session.SlidePictures
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Draws every screen, dark and light, to a PNG, to set beside the approved boards and compare by
 * eye. Run by `pnpm android:screens`, which says where to write them; skipped otherwise, since a
 * picture nobody looks at checks nothing. Drawn by Robolectric's copy of Android's own drawing
 * code, at the boards' 390 by 844, twice over for sharpness; there is no status bar or gesture bar.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w390dp-h844dp-port-xhdpi")
class ScreenPictures {
    @get:Rule val rule = createComposeRule()

    private val folder = System.getProperty("burfdeck.screens").orEmpty()
    private var pointerOn = false
    private var drawing = false
    private var where = 0.42 to 0.42
    private var ink: List<InkLine> = emptyList()

    /**
     * The lines on the drawing board: a loop round the third bullet, drawn a little past where it
     * started as a hand does, and a line under the sixth, still being drawn, ending at the dot.
     */
    private fun boardInk(): List<InkLine> {
        val loop = (0..64).map { step ->
            val turn = 2 * Math.PI * (-0.30 + 1.08 * step / 64.0)
            // A touch wider at the end than the start, so the two ends do not meet exactly.
            val grow = 1 + 0.04 * step / 64.0
            0.322 + 0.233 * grow * Math.cos(turn) to 0.405 + 0.07 * grow * Math.sin(turn)
        }
        val under = (0..20).map { step -> 0.095 + (0.47 - 0.095) * step / 20.0 to 0.618 - 0.006 * step / 20.0 }
        return listOf(loop, under)
    }

    /** A stand-in for the slide picture burfdeck sends: the board's "What a membrane is". */
    private fun slidePicture(): ByteArray {
        val bitmap = Bitmap.createBitmap(960, 540, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(0xFFFFFDF8.toInt())
        val title = Paint().apply { color = 0xFF141114.toInt(); textSize = 44f; isFakeBoldText = true; isAntiAlias = true }
        val text = Paint().apply { color = 0xFF3D373A.toInt(); textSize = 22f; isAntiAlias = true }
        val bullet = Paint().apply { color = 0xFF2F5BFF.toInt() }
        canvas.drawText("What a membrane is", 60f, 100f, title)
        val lines = listOf(
            "Membranes are about 5 nm thick", "Built from a phospholipid bilayer", "Heads face water, tails face each other",
            "Cholesterol keeps the layer fluid", "Proteins float in the layer like icebergs", "Some proteins span the whole membrane",
            "Channels let ions through, one kind each", "Carriers change shape to move a molecule",
        )
        lines.forEachIndexed { i, line ->
            canvas.drawRect(64f, 146f + i * 34, 72f, 154f + i * 34, bullet)
            canvas.drawText(line, 90f, 157f + i * 34, text)
        }
        canvas.drawLine(60f, 470f, 900f, 470f, Paint().apply { color = 0xFFDFD5BF.toInt() })
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
        return out.toByteArray()
    }

    private fun withPicture(state: RemoteState, slide: Int): RemoteState =
        state.copy(pictures = SlidePictures("set", 10, 960, 540, mapOf(slide to slidePicture())))

    private fun draw(name: String, state: RemoteState, dark: Boolean) {
        rule.setContent {
            RemoteTheme(dark = dark) {
                RemoteApp(state, PressedControls(), SystemActions(), now = { 0 }) {
                    pointerParts(it, PointerUi(available = true, on = pointerOn, where = { where }, toggle = {}, recentre = {}, change = { _, _ -> }, drawing = drawing, ink = { ink }))
                }
            }
        }
        rule.mainClock.advanceTimeBy(2_000)
        // The first picture taken in a run comes out empty, whichever screen it is; a second
        // capture of the same screen is right, so every screen is captured twice.
        rule.onRoot().captureToImage()
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        val file = File(folder, "${if (dark) "dark" else "light"}/$name.png")
        file.parentFile!!.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun drawDark(name: String, state: RemoteState) {
        assumeTrue("set by pnpm android:screens", folder.isNotEmpty())
        draw(name, state, dark = true)
    }

    private fun drawLight(name: String, state: RemoteState) {
        assumeTrue("set by pnpm android:screens", folder.isNotEmpty())
        draw(name, state, dark = false)
    }

    // One test per picture: Compose's test rule takes one screen per test.

    @Test fun lookingDark() = drawDark("looking-for-the-laptop", RemoteState(link = LinkPhase.Looking))
    @Test fun lookingLight() = drawLight("looking-for-the-laptop", RemoteState(link = LinkPhase.Looking))

    private val asking = RemoteState(link = LinkPhase.Connected(Lectures.laptop, 517), access = Access.Asking)
    @Test fun approvalDark() = drawDark("waiting-for-approval", asking)
    @Test fun approvalLight() = drawLight("waiting-for-approval", asking)

    @Test fun readyDark() = drawDark("ready-to-present", withPicture(Lectures.ready, 7))
    @Test fun readyLight() = drawLight("ready-to-present", withPicture(Lectures.ready, 7))

    @Test fun presentingDark() = drawDark("presenting", withPicture(Lectures.presentingState, 7))
    @Test fun presentingLight() = drawLight("presenting", withPicture(Lectures.presentingState, 7))

    @Test fun demoDark() = drawDark("demo-on-show", Lectures.demoState)
    @Test fun demoLight() = drawLight("demo-on-show", Lectures.demoState)

    @Test fun reconnectingDark() = drawDark("reconnecting", withPicture(Lectures.reconnecting, 7))
    @Test fun reconnectingLight() = drawLight("reconnecting", withPicture(Lectures.reconnecting, 7))

    @Test fun bluetoothOffReconnectingDark() = drawDark("reconnecting-bluetooth-off", withPicture(Lectures.bluetoothOff, 7))
    @Test fun bluetoothOffReconnectingLight() = drawLight("reconnecting-bluetooth-off", withPicture(Lectures.bluetoothOff, 7))

    @Test fun pointerOnDark() {
        pointerOn = true
        drawDark("pointer-on", withPicture(Lectures.presentingState, 7))
    }

    @Test fun pointerOnLight() {
        pointerOn = true
        drawLight("pointer-on", withPicture(Lectures.presentingState, 7))
    }

    private fun drawingOnTheSlide() {
        pointerOn = true
        drawing = true
        where = 0.47 to 0.612
        ink = boardInk()
    }

    @Test fun pointerDrawingDark() {
        drawingOnTheSlide()
        drawDark("pointer-drawing", withPicture(Lectures.presentingState, 7))
    }

    @Test fun pointerDrawingLight() {
        drawingOnTheSlide()
        drawLight("pointer-drawing", withPicture(Lectures.presentingState, 7))
    }

    // The states with no board.
    @Test fun connectingDark() = drawDark("connecting", RemoteState(link = LinkPhase.Connecting(Lectures.laptop)))
    @Test fun choosingDark() = drawDark("choosing", RemoteState(link = LinkPhase.Choosing(listOf(Lectures.laptop, Lectures.laptop.copy(address = "x", name = "lab-pc-04")))))
    @Test fun bluetoothOffDark() = drawDark("bluetooth-off", RemoteState(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.BLUETOOTH_OFF)))
    @Test fun noPermissionDark() = drawDark("no-permission", RemoteState(link = LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_PERMISSION)))
    @Test fun refusedDark() = drawDark("refused", RemoteState(access = Access.Refused))
    @Test fun updatePhoneDark() = drawDark("update-phone", RemoteState(access = Access.UpdatePhone(2)))
    @Test fun updateBurfdeckDark() = drawDark("update-burfdeck", RemoteState(access = Access.UpdateBurfdeck(1)))
    @Test fun failedDark() = drawDark("failed", RemoteState(link = LinkPhase.Failed("No laptop is offering burfdeck. Is burfdeck open with a deck, and Bluetooth on?")))
    @Test fun blankedWithANoteDark() = drawDark(
        "presenting-blanked-with-a-note",
        withPicture(Lectures.presentingState, 7).copy(
            presenting = Lectures.presenting.copy(blank = true),
            note = dev.burfdeck.remote.session.ShownNote("There is no video on this slide.", 0),
            slide = Lectures.slide.copy(notes = "Water moves towards the side with **more dissolved** in it.\n\n- Pause for the question\n- Then show `osmosis-sim`"),
        ),
    )
}
