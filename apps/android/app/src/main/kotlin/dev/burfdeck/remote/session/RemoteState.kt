package dev.burfdeck.remote.session

import dev.burfdeck.remote.protocol.DemoOnShow
import dev.burfdeck.remote.protocol.PointerColour
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.protocol.State

// Everything the phone knows about the lecture, in one value the screens read. The designed
// screens (issue 232, after the design review) draw from this alone; they never talk to the
// Bluetooth link themselves. Each part is replaced whole when its message arrives, as the contract
// says each message replaces everything the phone knew about its part.

/** A laptop offering burfdeck's service, by the Bluetooth name it advertises. */
data class Laptop(val address: String, val name: String)

/** Where the Bluetooth link to the laptop is. */
sealed interface LinkPhase {
    /** Not connected, and not trying: before Connect is pressed, or after Disconnect. */
    data object Off : LinkPhase

    /** The phone cannot look for a laptop until the presenter does something about it. */
    data class Unavailable(val why: Why) : LinkPhase {
        enum class Why { BLUETOOTH_OFF, NO_PERMISSION, NO_BLUETOOTH }
    }

    /** Scanning for laptops offering burfdeck's service. */
    data object Looking : LinkPhase

    /** More than one laptop is offering burfdeck; the presenter picks one. */
    data class Choosing(val laptops: List<Laptop>) : LinkPhase

    data class Connecting(val laptop: Laptop) : LinkPhase

    /**
     * Android is pairing with the laptop: both screens show a six-digit number for the presenter
     * to confirm. Happens the first time only.
     */
    data class Pairing(val laptop: Laptop) : LinkPhase

    /** Connected and subscribed; `hello` has been sent. [mtu] is the packet size granted. */
    data class Connected(val laptop: Laptop, val mtu: Int) : LinkPhase

    /** The connection dropped; trying again by itself in [inMs], for the [attempt]th time. */
    data class Reconnecting(val laptop: Laptop, val attempt: Int, val inMs: Long) : LinkPhase

    /**
     * The phone's Bluetooth was turned off while connected to [laptop], or on the way to it. No
     * tries are made, since none could work; the moment Bluetooth is on again the phone connects
     * to [laptop] by itself. Shown as Reconnecting is, with the last slide kept, but saying why.
     */
    data class WaitingForBluetooth(val laptop: Laptop) : LinkPhase

    /** Stopped, for a reason the presenter must act on (the pairing was not confirmed, say). */
    data class Failed(val reason: String) : LinkPhase
}

/** Whether burfdeck lets this phone drive the lecture (docs/remote.md, "Allowing a phone"). */
sealed interface Access {
    /** No connection, or `hello` not sent yet. */
    data object NotConnected : Access

    /** `hello` sent, no answer yet. */
    data object Waiting : Access

    /** burfdeck's window is asking the presenter whether to allow this phone. */
    data object Asking : Access

    /** The presenter said no. */
    data object Refused : Access

    /** This app is too old for burfdeck on the laptop; [protocol] is the version burfdeck speaks. */
    data class UpdatePhone(val protocol: Int?) : Access

    /** burfdeck on the laptop is too old for this app. */
    data class UpdateBurfdeck(val protocol: Int?) : Access

    /** Allowed. [computer] is the laptop's Bluetooth name; [burfdeck] its version. */
    data class Welcomed(val computer: String, val burfdeck: String) : Access

    /**
     * An answer that will be the same however often the phone asks: refused, or an update
     * needed on one side. The link stops on one, and it stays on show after the connection
     * closes, until the presenter looks again.
     */
    val final: Boolean get() = this == Refused || this is UpdatePhone || this is UpdateBurfdeck
}

/** The slide pictures of the one set the phone keeps (docs/remote.md, "Slide pictures"). */
data class SlidePictures(
    val set: String? = null,
    val slides: Int = 0,
    val width: Int = 0,
    val height: Int = 0,
    /** Each slide's JPEG, by the number its footer shows. A slide not here has not arrived yet. */
    val jpegs: Map<Int, ByteArray> = emptyMap(),
)

/** A `note` from the laptop, shown for a few seconds from [at]. */
data class ShownNote(val text: String, val at: Long)

data class RemoteState(
    val link: LinkPhase = LinkPhase.Off,
    val access: Access = Access.NotConnected,
    /** The title of the deck the phone is driving, or null before burfdeck has said. */
    val deck: String? = null,
    /** The slide on show, with its cues and notes in markdown. Kept through a dropped connection. */
    val slide: State.Slide? = null,
    val presenting: State.Presenting = State.Presenting.NOT_PRESENTING,
    /** The live demo on show in place of the slide, with the slide's steps, or null. */
    val demo: DemoOnShow? = null,
    /** The timing plan, kept ticking by the phone; null when there is no plan or no presenter view. */
    val timing: TimingClock? = null,
    val pictures: SlidePictures = SlidePictures(),
    val pointerStyle: PointerStyle = DEFAULT_POINTER_STYLE,
    val note: ShownNote? = null,
    /**
     * The last few messages each way, as text, newest last. For the temporary debug screen and
     * for trying the link; the designed screens do not show it.
     */
    val log: List<String> = emptyList(),
) {
    val welcomed: Boolean get() = access is Access.Welcomed

    companion object {
        /**
         * The look shown before burfdeck has said the theme's, when the presenter has saved none:
         * red, medium, with a half-second trail, the start the design review settled on (18 December
         * 2026). It is replaced within a moment of `welcome`, so it is never what the room sees.
         */
        val DEFAULT_POINTER_STYLE = PointerStyle(size = 0.5, trail = 500, colour = PointerColour.RED)
    }
}
