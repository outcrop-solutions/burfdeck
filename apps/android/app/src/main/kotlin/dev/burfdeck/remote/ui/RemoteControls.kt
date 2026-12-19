package dev.burfdeck.remote.ui

import dev.burfdeck.remote.protocol.PointerKind
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.protocol.PresentingAction
import dev.burfdeck.remote.session.Laptop

/**
 * Everything the screens can ask of the lecture. RemoteViewModel does each by sending burfdeck a
 * command; the screens' tests hand in a stand-in that writes down what was pressed, so a screen
 * is tested without Bluetooth.
 */
interface RemoteControls {
    fun choose(laptop: Laptop)
    fun disconnect()
    fun next()
    fun previous()

    /** From the slide on show, unless [slide] names one. */
    fun startPresenting(slide: Int? = null)
    fun stopPresenting()
    fun press(action: PresentingAction)
    fun setPointerStyle(style: PointerStyle)

    /** Where the pointer is, as fractions of the room's slide. */
    fun pointer(kind: PointerKind, across: Double = 0.0, down: Double = 0.0)
}
