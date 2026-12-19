package dev.burfdeck.remote

import android.app.Application
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.burfdeck.remote.link.BleLink
import dev.burfdeck.remote.link.HandlerScheduler
import dev.burfdeck.remote.pointer.Ink
import dev.burfdeck.remote.pointer.InkGround
import dev.burfdeck.remote.pointer.InkLine
import dev.burfdeck.remote.pointer.PenHold
import dev.burfdeck.remote.pointer.PointerSensor
import dev.burfdeck.remote.pointer.StyleThrottle
import dev.burfdeck.remote.pointer.volumeKeyDraws
import dev.burfdeck.remote.protocol.PointerKind
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.protocol.PresentingAction
import dev.burfdeck.remote.session.DiskPictureStore
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteSession
import dev.burfdeck.remote.session.RemoteState
import dev.burfdeck.remote.ui.RemoteControls
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.io.File

/**
 * What the screens hold on to: [state] to draw, and one function for each thing the presenter can
 * do. The screens never reach the Bluetooth link or the messages themselves.
 *
 * A ViewModel because Android keeps it alive while the activity is rebuilt (when the phone is
 * turned sideways, say), so turning the phone never drops the connection to the laptop.
 */
class RemoteViewModel(app: Application) : AndroidViewModel(app), RemoteControls {
    private val handler = Handler(Looper.getMainLooper())
    private val scheduler = HandlerScheduler(handler)

    private val link: BleLink = BleLink(
        app,
        handler,
        scheduler,
        object : BleLink.Events {
            override fun phase(phase: LinkPhase) = session.linkChanged(phase)
            override fun message(text: String) = session.received(text)
            override fun pictureChunk(chunk: ByteArray) = session.pictureChunk(chunk)
            override fun said(line: String) = session.linkSaid(line)
        },
    )

    // Made after the link, which it writes to; the link reaches it only once Connect is pressed.
    private val session = RemoteSession(
        link = link,
        store = DiskPictureStore(File(app.cacheDir, "pictures")),
        settings = PreferenceSettings(app),
        scheduler = scheduler,
        appVersion = BuildConfig.VERSION_NAME,
    )

    val state: StateFlow<RemoteState> = session.state

    /** The phone's copy of the lines drawn on the room's screen (issue 242). */
    private val ink = Ink()

    // The pointer (issue 237), and drawing with it (issue 242). Made after the session, which it
    // sends through.
    private val pointerSensor: PointerSensor = PointerSensor(
        app,
        scheduler,
        send = { kind, across, down, stroke -> session.pointer(kind, across, down, stroke) },
        ink = ink,
        // Made below; reached only once the pointer has been on.
        wentOff = { penHold.pointerWentOff() },
    )

    /** Tells a tap on the Pointer key (on or off) from a hold (draw), and draws while volume up is held. */
    private val penHold: PenHold = PenHold(
        scheduler,
        isOn = { pointerSensor.on.value },
        toggle = { pointerSensor.toggle() },
        startDrawing = { pointerSensor.startDrawing() },
        stopDrawing = { pointerSensor.stopDrawing() },
    )

    /** Whether the pointer is on, and where its dot was last sent. */
    val pointerOn: StateFlow<Boolean> = pointerSensor.on
    val pointerAt: StateFlow<Pair<Double, Double>?> = pointerSensor.where
    val pointerAvailable: Boolean get() = pointerSensor.available

    /** Whether Pointer or volume up is held down and drawing, and the lines drawn so far. */
    val drawing: StateFlow<Boolean> = penHold.drawing
    val inkLines: StateFlow<List<InkLine>> = ink.lines

    private val styleThrottle = StyleThrottle(scheduler, session::setPointerStyle)

    init {
        // The pointer belongs to presenting: when presenting ends, from the phone or the laptop,
        // it goes off, so the phone does not go on reading its sensor for nothing.
        viewModelScope.launch {
            session.state.collect { if (!it.presenting.presenting) pointerSensor.turnOff() }
        }
        // The lines on the phone's copy of the slide go when what they were drawn over does.
        viewModelScope.launch {
            session.state.collect { ink.over(InkGround.of(it)) }
        }
    }

    /** Looks for a laptop; the activity has asked for the Bluetooth permission first. */
    fun connect() = link.connect()

    override fun choose(laptop: Laptop) = link.choose(laptop.address)

    override fun disconnect() = link.disconnect()

    override fun next() = session.next()

    override fun previous() = session.previous()

    fun goTo(slide: Int) = session.goTo(slide)

    override fun startPresenting(slide: Int?) = session.startPresenting(slide)

    override fun stopPresenting() = session.stopPresenting()

    override fun press(action: PresentingAction) = session.press(action)

    override fun setPointerStyle(style: PointerStyle) = session.setPointerStyle(style)

    /** Clear, in the pointer panel: the lines go from the room's screen and from the phone's. */
    fun clearDrawing() {
        session.clearDrawing()
        ink.clear()
    }

    /** The Pointer key, for TalkBack's double tap: on, with the phone's orientation now as the middle; or off. */
    fun togglePointer() = pointerSensor.toggle()

    /** The thumb went down on the Pointer key: a tap or a hold, which [penHold] tells apart. */
    fun pressPointer() = penHold.press()

    /** The thumb came off the Pointer key. */
    fun releasePointer() = penHold.release()

    /**
     * A key from the phone's own keys, before Android acts on it: true when volume up was used up
     * for drawing, so the volume must not change (volumeKeyDraws says which keys, and when).
     */
    fun sideKey(event: KeyEvent): Boolean = volumeKeyDraws(event, penHold)

    fun pointerOff() = pointerSensor.turnOff()

    fun recentrePointer() = pointerSensor.recentre()

    /**
     * The pointer's look from its sliders and swatches: sent while a slider is dragged at most ten
     * times a second, and at once when it is [settled] (StyleThrottle says why). Each one sent is
     * also kept for later lectures, by the session.
     */
    fun changePointerStyle(style: PointerStyle, settled: Boolean) =
        if (settled) styleThrottle.settled(style) else styleThrottle.dragged(style)

    /** For the pointer (issue 237): where it points, as fractions of the room's slide. */
    override fun pointer(kind: PointerKind, across: Double, down: Double) = session.pointer(kind, across, down)

    /** The Bluetooth permissions were refused: the link says so in its state. */
    fun permissionRefused() = session.linkChanged(LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_PERMISSION))

    override fun onCleared() {
        pointerSensor.turnOff()
        link.close()
    }
}
