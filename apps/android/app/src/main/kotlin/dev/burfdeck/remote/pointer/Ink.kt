package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** One line drawn from the phone: the places the pen went, in order, as fractions across and down the slide. */
typealias InkLine = List<Pair<Double, Double>>

/**
 * The phone's own copy of the lines the presenter draws on the room's screen (issue 242), so the
 * phone's picture of the slide shows them where the room sees them.
 *
 * The lines are made from the very positions the phone sends while drawing, and split into lines
 * by the same rule burfdeck uses (docs/remote.md, "The pointer and drawing"): a point with a new
 * stroke number starts a new line, and [end] (the pen lifted, or the pointer turned off) closes the
 * one being drawn.
 *
 * The lines go when the presenter taps Clear, and when what they were drawn over changes (see
 * [InkGround]), as they do on the laptop. The laptop also clears them when a demo's terminal or web
 * page scrolls under them; the phone is never told of that, so its copy can keep a line a moment
 * longer than the room does. Since the phone shows no picture of a demo, only of a slide, that
 * difference cannot be seen while a demo is on show.
 */
class Ink {
    private val _lines = MutableStateFlow<List<InkLine>>(emptyList())

    /** Every line, oldest first; empty when there is none. */
    val lines: StateFlow<List<InkLine>> = _lines.asStateFlow()

    /** The stroke number of the line being drawn, or null when none is. */
    private var drawing: Int? = null
    private var ground: InkGround? = null

    /**
     * The pen is at [across], [down] on stroke [stroke]: added to the line being drawn, or starting a
     * new one when that is another stroke or none is being drawn. The same place twice in a row is
     * kept once: the phone sends a still pen's place again every tenth of a second.
     */
    fun add(stroke: Int, across: Double, down: Double) {
        val point = across to down
        val all = _lines.value
        if (drawing == stroke && all.isNotEmpty()) {
            val line = all.last()
            if (line.lastOrNull() == point) return
            _lines.value = all.dropLast(1) + listOf(line + point)
        } else {
            drawing = stroke
            _lines.value = all + listOf(listOf(point))
        }
    }

    /** The line being drawn is finished; the next point starts a new one. */
    fun end() {
        drawing = null
    }

    /** Takes every line away. */
    fun clear() {
        drawing = null
        if (_lines.value.isNotEmpty()) _lines.value = emptyList()
    }

    /** What is on show now: when it is not what the lines were drawn over, they go. */
    fun over(now: InkGround) {
        if (ground != null && ground != now) clear()
        ground = now
    }
}

/**
 * What the lines are drawn over, as far as the phone knows it. The lines belong to what was on show
 * when they were drawn, so any change here takes them away: another slide or another screen of the
 * same page, a demo opened or closed, its step moved on or its web page shown or hidden, presenting
 * ending, or the presenter disconnecting. A dropped connection that is being made again is not a
 * change: the laptop keeps the lines meanwhile, and so does the phone.
 */
data class InkGround(
    val page: String?,
    val screen: Int?,
    val demo: String?,
    val step: Int?,
    val browsing: Boolean,
    val presenting: Boolean,
    val connected: Boolean,
) {
    companion object {
        fun of(state: RemoteState) = InkGround(
            page = state.slide?.page,
            screen = state.slide?.screen,
            demo = state.demo?.name,
            step = state.demo?.line,
            browsing = state.demo?.browsing == true,
            presenting = state.presenting.presenting,
            connected = state.link !is LinkPhase.Off && state.link !is LinkPhase.Failed,
        )
    }
}
