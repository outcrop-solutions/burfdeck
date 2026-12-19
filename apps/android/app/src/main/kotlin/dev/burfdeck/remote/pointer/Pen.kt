package dev.burfdeck.remote.pointer

import dev.burfdeck.remote.protocol.PointerKind

/**
 * Turns the pointer's positions into the packets burfdeck reads (docs/remote.md, "The pointer and
 * drawing"): `point` while the presenter only points, `draw` while they hold Pointer to draw, and one
 * `lift` when they let go. It also keeps the phone's own copy of each line in [ink].
 *
 * Stroke numbers tell burfdeck which line a `draw` belongs to. The first line after the app starts is
 * 0, each new line one more, and after 255 the count goes back to 0. The count is not started again
 * on a new connection: burfdeck ends the line being drawn when a phone goes quiet or disconnects, so
 * a number seen before is never mistaken for the line still going.
 *
 * Nothing here is sent twice for safety. The Bluetooth link keeps only the newest pointer packet
 * while one is waiting to go, so a `lift` can be replaced by the `point` after it; that is fine,
 * because burfdeck ends a line on a `point` too, and on a new stroke number, `off`, or half a second
 * with nothing heard.
 */
class Pen(
    private val send: (kind: PointerKind, across: Double, down: Double, stroke: Int) -> Unit,
    private val ink: Ink,
) {
    private var nextStroke = 0
    private var last: Pair<Double, Double>? = null

    /** The number of the line being drawn, or null while the presenter only points. */
    var stroke: Int? = null
        private set

    /** The pointer is at [across], [down]: sent as `draw` while drawing, as `point` otherwise. */
    fun moved(across: Double, down: Double) {
        last = across to down
        val drawing = stroke
        if (drawing == null) {
            send(PointerKind.POINT, across, down, 0)
        } else {
            ink.add(drawing, across, down)
            send(PointerKind.DRAW, across, down, drawing)
        }
    }

    /**
     * Drawing starts: a new line, with a `draw` sent at once where the pointer is, so the line starts
     * where the dot was when the hold took effect rather than one reading later. Before any position
     * is known, the line starts with the first one.
     */
    fun down() {
        if (stroke != null) return
        val number = nextStroke
        nextStroke = (nextStroke + 1) and 0xFF
        stroke = number
        last?.let { (across, down) -> moved(across, down) }
    }

    /** The presenter let go: the line ends where the pointer is, with one `lift`, and pointing goes on. */
    fun up() {
        val drawing = stroke ?: return
        stroke = null
        ink.end()
        last?.let { (across, down) -> send(PointerKind.LIFT, across, down, drawing) }
    }

    /**
     * The pointer went off (its `off` is sent by the pacer): any line being drawn ends with it, as
     * burfdeck ends it on `off`, and nothing is left of where the pointer was.
     */
    fun reset() {
        if (stroke != null) ink.end()
        stroke = null
        last = null
    }
}
