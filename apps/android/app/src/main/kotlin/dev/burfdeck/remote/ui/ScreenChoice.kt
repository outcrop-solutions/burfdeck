package dev.burfdeck.remote.ui

import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState

/**
 * Which screen the phone shows. The approved boards draw seven: Looking for the laptop, Waiting
 * for approval, Ready to present, Presenting, Demo on show, Reconnecting and Pointer on (the last
 * two are Presenting with a banner, and with the pointer's controls). The rest (Bluetooth off, a
 * refusal, an update needed, a failure) have no board and are drawn in the same style by
 * [Screen.Stopped].
 */
sealed interface Screen {
    /** Scanning for a laptop offering burfdeck. */
    data object Looking : Screen

    /**
     * Found a laptop and on the way to being let in, with nothing to ask of the presenter: the
     * Bluetooth connection is being made, or `hello` is waiting for its answer.
     */
    data class Connecting(val laptop: Laptop?) : Screen

    /** More than one laptop near the phone is running burfdeck. */
    data class Choosing(val laptops: List<Laptop>) : Screen

    /**
     * Waiting for approval: [step] 1 while Android pairs (both screens show a number to confirm),
     * 2 while burfdeck's window asks whether to allow the phone.
     */
    data class Approval(val laptop: Laptop?, val step: Int) : Screen

    /** Not connected, for a reason the presenter has to act on, or can only read. */
    data class Stopped(val why: Why) : Screen

    /**
     * Ready to present, Presenting or Demo on show. [catchingUp] while the connection has
     * dropped and is being made again: the last slide stays on show, the keys rest, and a banner
     * says why, rather than the screen jumping back to "Looking" in the middle of a lecture.
     */
    data class Lecture(val view: View, val catchingUp: Boolean) : Screen

    enum class View { READY, PRESENTING, DEMO }

    sealed interface Why {
        /** Not looking: the presenter disconnected (from the debug screen). */
        data object NotLooking : Why
        data object BluetoothOff : Why
        data object NoPermission : Why
        data object NoBluetooth : Why
        data class Failed(val reason: String) : Why
        data object Refused : Why
        data object UpdatePhone : Why
        data object UpdateBurfdeck : Why
    }
}

/**
 * Picks the screen for [state]. Kept apart from the drawing so every case is tested on the
 * computer (ScreenChoiceTest); the order of the checks below is the decision.
 */
fun screenFor(state: RemoteState): Screen {
    // burfdeck's answer to `hello` outlasts the connection it came on (RemoteSession keeps it):
    // a refused phone is disconnected by the laptop at once, and the screen must go on saying why
    // rather than fall back to "Looking".
    when (state.access) {
        Access.Refused -> return Screen.Stopped(Screen.Why.Refused)
        is Access.UpdatePhone -> return Screen.Stopped(Screen.Why.UpdatePhone)
        is Access.UpdateBurfdeck -> return Screen.Stopped(Screen.Why.UpdateBurfdeck)
        else -> {}
    }
    when (val link = state.link) {
        LinkPhase.Off -> return Screen.Stopped(Screen.Why.NotLooking)
        is LinkPhase.Unavailable -> return Screen.Stopped(
            when (link.why) {
                LinkPhase.Unavailable.Why.BLUETOOTH_OFF -> Screen.Why.BluetoothOff
                LinkPhase.Unavailable.Why.NO_PERMISSION -> Screen.Why.NoPermission
                LinkPhase.Unavailable.Why.NO_BLUETOOTH -> Screen.Why.NoBluetooth
            },
        )
        is LinkPhase.Failed -> return Screen.Stopped(Screen.Why.Failed(link.reason))
        is LinkPhase.Choosing -> return Screen.Choosing(link.laptops)
        is LinkPhase.Pairing -> return Screen.Approval(link.laptop, 1)
        // With a lecture on the phone this is drawn as Reconnecting, below, with a banner saying
        // Bluetooth is off. With none, there is nothing to keep on show, and "Connecting" would be
        // untrue while Bluetooth is off.
        is LinkPhase.WaitingForBluetooth -> if (state.slide == null) return Screen.Stopped(Screen.Why.BluetoothOff)
        else -> {}
    }
    if (state.access is Access.Welcomed) return Screen.Lecture(view(state), catchingUp = false)
    if (state.access == Access.Asking) return Screen.Approval(laptop(state.link), 2)
    // On the way in, or back in. With a lecture already on the phone, this is a dropped
    // connection being made again: keep the lecture on show.
    if (state.slide != null) return Screen.Lecture(view(state), catchingUp = true)
    return when (val link = state.link) {
        LinkPhase.Looking -> Screen.Looking
        else -> Screen.Connecting(laptop(link))
    }
}

private fun view(state: RemoteState): Screen.View = when {
    !state.presenting.presenting -> Screen.View.READY
    state.demo != null -> Screen.View.DEMO
    else -> Screen.View.PRESENTING
}

/** The laptop the link is with, when it is with one. */
fun laptop(link: LinkPhase): Laptop? = when (link) {
    is LinkPhase.Connecting -> link.laptop
    is LinkPhase.Pairing -> link.laptop
    is LinkPhase.Connected -> link.laptop
    is LinkPhase.Reconnecting -> link.laptop
    is LinkPhase.WaitingForBluetooth -> link.laptop
    else -> null
}
