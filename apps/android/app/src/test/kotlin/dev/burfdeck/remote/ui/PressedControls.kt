package dev.burfdeck.remote.ui

import dev.burfdeck.remote.protocol.PointerKind
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.protocol.PresentingAction
import dev.burfdeck.remote.session.Laptop

/** Stands in for the view model: writes down each thing the screens asked for, in words. */
class PressedControls : RemoteControls {
    val pressed = mutableListOf<String>()

    override fun choose(laptop: Laptop) { pressed += "choose ${laptop.name}" }
    override fun disconnect() { pressed += "disconnect" }
    override fun next() { pressed += "next" }
    override fun previous() { pressed += "previous" }
    override fun startPresenting(slide: Int?) { pressed += "present from ${slide ?: "the slide on show"}" }
    override fun stopPresenting() { pressed += "stop presenting" }
    override fun press(action: PresentingAction) { pressed += action.wire }
    override fun setPointerStyle(style: PointerStyle) { pressed += "style $style" }
    override fun pointer(kind: PointerKind, across: Double, down: Double) { pressed += "pointer $kind" }
}
