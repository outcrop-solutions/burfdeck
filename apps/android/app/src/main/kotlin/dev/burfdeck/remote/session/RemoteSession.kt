package dev.burfdeck.remote.session

import dev.burfdeck.remote.link.Scheduler
import dev.burfdeck.remote.protocol.AccessState
import dev.burfdeck.remote.protocol.Command
import dev.burfdeck.remote.protocol.PictureReceiver
import dev.burfdeck.remote.protocol.PointerKind
import dev.burfdeck.remote.protocol.PointerPackets
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.protocol.PresentingAction
import dev.burfdeck.remote.protocol.State
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What the session needs from the Bluetooth link: somewhere to write. */
interface LinkPort {
    /**
     * Writes a message to Command when its turn in the request queue comes. [message] is called
     * then, not now, so an `ack` waiting behind other requests carries the count at the moment it
     * is sent rather than when it was queued.
     */
    fun send(message: () -> Command)

    /** Writes a pointer packet, replacing one not yet sent. */
    fun pointer(packet: ByteArray)

    /** Disconnects, and stops reconnecting by itself, until the presenter looks again. */
    fun stop()
}

/** What the phone keeps between lectures. */
interface RemoteSettings {
    /** 16 hex digits made at random the first time the app runs, and kept. */
    val phoneId: String

    /** The pointer's look the presenter chose last, or null when they never chose one. */
    var pointerStyle: PointerStyle?
}

/**
 * The phone's half of the conversation with burfdeck, apart from Bluetooth itself
 * (docs/remote.md, "After connecting, and after a drop").
 *
 * It says `hello` when the link is ready, keeps [state] up to date from the laptop's messages,
 * joins the slide pictures, acknowledges their chunks, and turns the presenter's presses into
 * commands. It knows nothing of Android, so all of it is tested on the computer with a stand-in
 * link (RemoteSessionTest); the Android part, BleLink, only moves bytes.
 *
 * Every function is called on one thread, the main thread on the phone.
 */
class RemoteSession(
    private val link: LinkPort,
    private val store: PictureStore,
    private val settings: RemoteSettings,
    private val scheduler: Scheduler,
    /** This app's version, for `hello`. */
    private val appVersion: String,
) {
    private val _state = MutableStateFlow(
        RemoteState(
            pointerStyle = settings.pointerStyle ?: RemoteState.DEFAULT_POINTER_STYLE,
            pictures = SlidePictures(set = store.set, jpegs = store.all()),
        ),
    )
    val state: StateFlow<RemoteState> = _state.asStateFlow()

    private val receiver = PictureReceiver()
    private val pointerPackets = PointerPackets()
    private var ackQueued = false
    private var stopStallCheck: () -> Unit = {}
    private var hideNote: () -> Unit = {}

    // ── From the link ───────────────────────────────────────────────────────────────────────────

    /** The link moved to [phase]. On reaching Connected, says `hello`; on leaving it, forgets the connection. */
    fun linkChanged(phase: LinkPhase) {
        val was = _state.value.link
        _state.update {
            // Looking again after a refusal or an update: the old answer is about to be replaced
            // by a new one, and showing it while looking would say the phone is still refused.
            val looking = phase is LinkPhase.Looking || phase is LinkPhase.Connecting || phase is LinkPhase.Choosing
            it.copy(link = phase, access = if (looking && it.access.final) Access.NotConnected else it.access)
        }
        if (phase is LinkPhase.Connected && was !is LinkPhase.Connected) {
            connected()
        } else if (phase !is LinkPhase.Connected && was is LinkPhase.Connected) {
            disconnected()
        }
    }

    /** One whole JSON message from State, already joined from its frames. */
    fun received(text: String) {
        record("◀ $text")
        val message = State.decode(text) ?: return
        val me = settings.phoneId
        when (message) {
            is State.Access -> if (message.phone == me) {
                val access = when (message.state) {
                    AccessState.ASKING -> Access.Asking
                    AccessState.REFUSED -> Access.Refused
                    AccessState.UPDATE_PHONE -> Access.UpdatePhone(message.protocol)
                    AccessState.UPDATE_BURFDECK -> Access.UpdateBurfdeck(message.protocol)
                }
                _state.update { it.copy(access = access) }
                // A refusal or a version mismatch will be the same answer on every try, so the
                // link stops rather than reconnecting by itself every few seconds into the same
                // answer (and, after a refusal, into the laptop disconnecting it again). The
                // answer stays on show until the presenter looks again.
                if (access.final) link.stop()
            }
            is State.Welcome -> if (message.phone == me) {
                _state.update { it.copy(access = Access.Welcomed(message.computer, message.burfdeck)) }
                // The saved look goes now, not with `hello`: burfdeck refuses everything but
                // `hello` from a phone not yet allowed, so sent earlier it would be lost.
                settings.pointerStyle?.let { saved -> write { Command.SetPointerStyle(saved) } }
            }
            is State.Deck -> _state.update { it.copy(deck = message.title) }
            is State.Slide -> _state.update { it.copy(slide = message) }
            is State.Presenting -> _state.update { it.copy(presenting = message) }
            is State.Demo -> _state.update { it.copy(demo = message.demo) }
            is State.Timing -> _state.update {
                it.copy(timing = message.timing?.let { place -> TimingClock(place, scheduler.now()) })
            }
            is State.Pictures -> {
                store.begin(message.set)
                receiver.begin(message)
                _state.update {
                    it.copy(pictures = SlidePictures(message.set, message.slides, message.width, message.height, store.all()))
                }
            }
            is State.PointerStyleNow -> _state.update {
                it.copy(pointerStyle = PointerStyle.of(message.size, message.trail, message.colour ?: it.pointerStyle.colour))
            }
            is State.Note -> showNote(message.text)
        }
    }

    /**
     * One notification from Pictures. A finished picture is saved and shown only when it reads as
     * a JPEG; a damaged one is said in the debug log, and asked for again once (PictureReceiver).
     */
    fun pictureChunk(chunk: ByteArray) {
        val outcome = receiver.accept(chunk, scheduler.now())
        outcome.damaged?.let { (slide, why) -> record("· picture $slide arrived damaged ($why), not kept") }
        outcome.picture?.let { (slide, jpeg) ->
            store.put(slide, jpeg)
            _state.update { it.copy(pictures = it.pictures.copy(jpegs = it.pictures.jpegs + (slide to jpeg))) }
        }
        outcome.again.forEach { slide -> write { Command.PictureAgain(slide) } }
        if (outcome.ack) ack()
    }

    /** A line from the link for the debug log: what it asked of Android, and what Android said. */
    fun linkSaid(line: String) = record("· $line")

    // ── From the presenter ──────────────────────────────────────────────────────────────────────

    fun next() = command(Command.Next)

    fun previous() = command(Command.Previous)

    fun goTo(slide: Int) = command(Command.GoTo(slide))

    fun startPresenting(slide: Int? = null) = command(Command.StartPresenting(slide))

    fun stopPresenting() = command(Command.StopPresenting)

    fun press(action: PresentingAction) = command(Command.Press(action))

    fun clearDrawing() = command(Command.ClearDrawing)

    /** The presenter changed the pointer's look: kept for later lectures, and sent if welcomed. */
    fun setPointerStyle(style: PointerStyle) {
        settings.pointerStyle = style
        _state.update { it.copy(pointerStyle = style) }
        command(Command.SetPointerStyle(style))
    }

    /**
     * Where the pointer is, as fractions of the room's slide (issue 237 calls this from the
     * phone's motion sensor). Dropped unless welcomed: burfdeck drops a pointer packet from a
     * phone it has not allowed anyway.
     */
    fun pointer(kind: PointerKind, across: Double = 0.0, down: Double = 0.0, stroke: Int = 0) {
        if (!_state.value.welcomed) return
        link.pointer(pointerPackets.next(kind, across, down, stroke))
    }

    // ── Inside ──────────────────────────────────────────────────────────────────────────────────

    private fun connected() {
        receiver.reset()
        ackQueued = false
        val have = store.set?.let { set ->
            ranges(store.all().keys).takeIf { it.isNotEmpty() }?.let { Command.PicturesHave(set, it) }
        }
        _state.update { it.copy(access = Access.Waiting) }
        write { Command.Hello(app = appVersion, phone = settings.phoneId, pictures = have) }
        checkForStalls()
    }

    private fun disconnected() {
        stopStallCheck()
        receiver.reset()
        ackQueued = false
        // What was on show stays, so the screens can show the last slide while reconnecting;
        // burfdeck sends everything afresh after the next `hello`. So does a refusal or an update
        // needed, the reason the link stopped, so the screen can go on saying it.
        _state.update { it.copy(access = if (it.access.final) it.access else Access.NotConnected) }
    }

    /** A presenter's command: sent only once welcomed, since burfdeck refuses it before. */
    private fun command(command: Command) {
        if (_state.value.welcomed) write { command }
    }

    private fun write(message: () -> Command) {
        link.send {
            val built = message()
            record("▶ ${built.encode()}")
            built
        }
    }

    /**
     * Only one `ack` waits in the queue at a time, carrying the count when its turn comes. While
     * pictures stream in, 16 chunks arrive faster than one write's turn may come round, and a line
     * of acks each carrying an older count would only delay the commands behind them.
     */
    private fun ack() {
        if (ackQueued) return
        ackQueued = true
        link.send {
            ackQueued = false
            Command.Ack(receiver.chunks)
        }
    }

    private fun checkForStalls() {
        stopStallCheck = scheduler.after(STALL_CHECK_MS) {
            receiver.stalled(scheduler.now())?.let { slide -> write { Command.PictureAgain(slide) } }
            checkForStalls()
        }
    }

    private fun showNote(text: String) {
        hideNote()
        val note = ShownNote(text, scheduler.now())
        _state.update { it.copy(note = note) }
        hideNote = scheduler.after(NOTE_MS) { _state.update { if (it.note === note) it.copy(note = null) else it } }
    }

    private fun record(line: String) {
        _state.update { it.copy(log = (it.log + line).takeLast(LOG_LINES)) }
    }

    companion object {
        /** How long the phone shows a `note`: long enough to read a sentence, as a glance. */
        const val NOTE_MS = 4_000L

        private const val STALL_CHECK_MS = 1_000L
        private const val LOG_LINES = 40
    }
}
