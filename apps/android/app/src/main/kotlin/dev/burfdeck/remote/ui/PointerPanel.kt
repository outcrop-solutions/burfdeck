package dev.burfdeck.remote.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.burfdeck.remote.pointer.InkLine
import dev.burfdeck.remote.protocol.PointerColour
import dev.burfdeck.remote.protocol.PointerStyle
import dev.burfdeck.remote.session.RemoteState
import kotlin.math.roundToInt

// The pointer on the phone's screen (issue 237, the board "Phone / Pointer on"), and drawing with
// it (issue 242, the board "Phone / Drawing (hold Pointer)"). Pointer is a toggle: tapped, the
// pointer comes on and the orientation at that moment is the middle of the slide; tapped again, it
// goes off. While it is on, holding Pointer, or the phone's volume-up key (issue 261), draws a line
// where the dot goes, until it is let go (PenHold says how a tap is told from a hold). While it is on, the line under the title says how,
// the phone's own copy of the slide shows the dot and the lines where the room sees them, and a
// panel in place of the notes sets how the dot looks: Re-centre, Clear, its size, its trail and its
// colour.

/** What the screens need of the pointer, from RemoteViewModel. */
class PointerUi(
    /** False on a phone with no gyroscope: the key stays dimmed. */
    val available: Boolean,
    val on: Boolean,
    /** Where the dot was last sent, as fractions across and down; read while drawing. */
    val where: () -> Pair<Double, Double>?,
    /** For TalkBack's double tap on the key, which has no press and release: on or off. */
    val toggle: () -> Unit,
    val recentre: () -> Unit,
    /** A new look; [settled] when a slider is let go or a swatch tapped, false mid-drag. */
    val change: (style: PointerStyle, settled: Boolean) -> Unit,
    /** Whether Pointer is held down and drawing. */
    val drawing: Boolean = false,
    /** The thumb went down on the key, and came off it: a tap or a hold (PenHold). */
    val press: () -> Unit = {},
    val release: () -> Unit = toggle,
    /** The lines drawn, as fractions of the slide; read while drawing, as [where] is. */
    val ink: () -> List<InkLine> = { emptyList() },
    /** Clear, in the panel: takes the lines away, on the room's screen and here. */
    val clear: () -> Unit = {},
)

/** The Pointer key, and while the pointer is on, the hint, the panel and the dot over the slide. */
fun pointerParts(state: RemoteState, pointer: PointerUi): PointerParts {
    val style = state.pointerStyle
    val key = PointerKey(
        style.colour.swatch,
        on = pointer.on,
        drawing = pointer.drawing,
        onClick = if (pointer.available) pointer.toggle else null,
        onPress = pointer.press,
        onRelease = pointer.release,
    )
    // With the pointer off, lines drawn before it went off still show, as they do in the room.
    // Asked only then, so the lines growing while the pointer is on redraw the slide alone.
    if (!pointer.on) {
        if (pointer.ink().isEmpty()) return PointerParts(key)
        return PointerParts(key, overSlide = { PointerOnSlide(style, { null }, pointer.ink) })
    }
    return PointerParts(
        key = key,
        hint = { PointerHint() },
        panel = { PointerPanel(style, pointer) },
        overSlide = { PointerOnSlide(style, pointer.where, pointer.ink) },
    )
}

/**
 * The line under the title while the pointer is on, saying how to draw and how to turn it off. Since
 * volume up draws too (issue 261) it is too long for one line on a phone 390 dp wide (the boards'),
 * where its last word was cut off. So it may take two lines, but breaks only at a dot: the spaces
 * inside each phrase are ones a line never breaks at, so no phrase is split across the two lines.
 */
internal val POINTER_HINT = listOf("Hold Pointer or volume up to draw", "let go to stop", "tap to turn off")
    .joinToString("\u00A0\u00A0·  ") { it.replace(' ', '\u00A0') }

@Composable
private fun PointerHint() {
    val c = LocalAppColours.current
    Text(POINTER_HINT, style = Type.captionStrong, color = c.statusErrorText.colour, maxLines = 2)
}

/**
 * How thick a drawn line is on a picture [width] pixels across, in pixels. The room's line is a
 * quarter of the room's dot, and the dot is 16 to 64 pixels across on a 1920-wide screen by the
 * Dot size slider (the theme's usual smallest and largest), so the phone's line is that, scaled to
 * its picture of the slide. Never under 2 dp ([least]), or it would be lost on the phone's small copy.
 */
internal fun inkWidth(size: Double, width: Float, least: Float): Float =
    maxOf(least, (0.25 * (16 + 48 * size.coerceIn(0.0, 1.0)) * width / 1920).toFloat())

/** The faint dark edge under a line, a little wider than it, so it shows on a slide of its own colour. */
internal fun inkEdgeWidth(line: Float): Float = line + 2 * maxOf(1f, 0.25f * line)

/** The colour of that edge: the design's ink, #1A171A, at 35%. */
private val INK_EDGE = Color(0x591A171A)

/** The lines and the dot over the phone's copy of the slide, where the room sees them. */
@Composable
private fun BoxScope.PointerOnSlide(style: PointerStyle, where: () -> Pair<Double, Double>?, ink: () -> List<InkLine>) {
    Canvas(Modifier.fillMaxSize()) {
        val lines = ink()
        if (lines.isNotEmpty()) {
            val line = inkWidth(style.size, size.width, 2.dp.toPx())
            val paths = lines.map { points ->
                Path().apply {
                    points.forEachIndexed { index, (across, down) ->
                        val x = size.width * across.toFloat()
                        val y = size.height * down.toFloat()
                        if (index == 0) moveTo(x, y) else lineTo(x, y)
                    }
                    // A line of one point is a dot: a stroke of no length with round ends draws one.
                    if (points.size == 1) lineTo(size.width * points[0].first.toFloat(), size.height * points[0].second.toFloat())
                }
            }
            val edge = Stroke(inkEdgeWidth(line), cap = StrokeCap.Round, join = StrokeJoin.Round)
            val body = Stroke(line, cap = StrokeCap.Round, join = StrokeJoin.Round)
            // Every edge first, then every line, so where two lines cross neither one's edge cuts the other.
            for (path in paths) drawPath(path, INK_EDGE, style = edge)
            for (path in paths) drawPath(path, Color(style.colour.swatch), style = body)
        }
        val (across, down) = where() ?: return@Canvas
        val centre = Offset(size.width * across.toFloat(), size.height * down.toFloat())
        // 14 across on the board's 358-wide slide at medium; smaller and larger with the size.
        val radius = (5 + 6 * style.size.toFloat()).dp.toPx()
        drawCircle(Color(Primitives.NEUTRAL_0), radius + 2.dp.toPx(), centre)
        drawCircle(Color(style.colour.swatch), radius, centre)
    }
}

/** The panel in place of the notes while the pointer is on. */
@Composable
private fun PointerPanel(style: PointerStyle, pointer: PointerUi) {
    val c = LocalAppColours.current
    Panel(Modifier.fillMaxSize().testTag("pointer panel")) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 16.dp)) {
            // As the board spaces them: POINTER at the left, Clear at the right, Re-centre between.
            Row(Modifier.fillMaxWidth().height(29.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("POINTER", style = Type.label, color = c.statusErrorText.colour)
                // bg.hover rather than bg.raised: the same grey on the dark set, but on the light set
                // raised is the panel's own white, and the button would vanish into it.
                Surface(onClick = pointer.recentre, shape = CircleShape, color = c.bgHover.colour, modifier = Modifier.height(29.dp)) {
                    Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        // The board's ◎, drawn: the app's fonts do not have it.
                        Canvas(Modifier.size(12.dp)) {
                            val ink = c.textPrimary.colour
                            drawCircle(ink, size.minDimension / 2 - 0.75.dp.toPx(), style = Stroke(1.5.dp.toPx()))
                            drawCircle(ink, 2.dp.toPx())
                        }
                        Text("  Re-centre", style = Type.captionStrong, color = c.textPrimary.colour)
                    }
                }
                Surface(
                    onClick = pointer.clear,
                    shape = CircleShape,
                    color = c.bgHover.colour,
                    modifier = Modifier.height(29.dp).testTag("clear drawing").semantics { contentDescription = "Clear the drawing" },
                ) {
                    Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        // The board's ✕, drawn, as ◎ is.
                        Canvas(Modifier.size(10.dp)) {
                            val ink = c.textPrimary.colour
                            val width = 1.5.dp.toPx()
                            drawLine(ink, Offset(0f, 0f), Offset(size.width, size.height), width, StrokeCap.Round)
                            drawLine(ink, Offset(size.width, 0f), Offset(0f, size.height), width, StrokeCap.Round)
                        }
                        Text("  Clear", style = Type.captionStrong, color = c.textPrimary.colour)
                    }
                }
            }
            Gap(14.dp)
            StyleSlider(
                name = "Dot size",
                value = style.size.toFloat(),
                range = 0f..1f,
                steps = 0,
                fill = style.colour.swatch.colour,
                label = { sizeLabel(it.toDouble()) },
                onChange = { value, settled -> pointer.change(style.copy(size = value.toDouble().coerceIn(0.0, 1.0)), settled) },
            )
            Gap(14.dp)
            StyleSlider(
                name = "Trail",
                value = style.trail.toFloat(),
                range = 0f..PointerStyle.MAX_TRAIL.toFloat(),
                // Tenths of a second: 0, 100, … 2000.
                steps = PointerStyle.MAX_TRAIL / 100 - 1,
                fill = style.colour.swatch.colour,
                label = { trailLabel(it.roundToInt()) },
                onChange = { value, settled ->
                    pointer.change(style.copy(trail = ((value / 100).roundToInt() * 100).coerceIn(0, PointerStyle.MAX_TRAIL)), settled)
                },
            )
            Gap(14.dp)
            Text("Colour", style = Type.key, color = c.textPrimary.colour)
            Gap(8.dp)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                for (colour in PointerColour.entries) {
                    Swatch(colour, chosen = colour == style.colour) { pointer.change(style.copy(colour = colour), true) }
                }
            }
        }
    }
}

/**
 * A slider as the board draws it: a 6-high rail filled in the dot's colour up to a white knob,
 * with its name and its value in words above. Drawn here rather than with Material's slider, whose
 * thick rail and narrow knob are not the board's. The value follows the thumb on the phone at
 * once, while [onChange] passes every step on (the view model decides how often to send them) and
 * says when the thumb lifts.
 */
@Composable
private fun StyleSlider(
    name: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    steps: Int,
    fill: Color,
    label: (Float) -> String,
    onChange: (Float, settled: Boolean) -> Unit,
) {
    val c = LocalAppColours.current
    // While the thumb is held, the slider shows where it is, not the last value sent.
    var held by remember { mutableFloatStateOf(Float.NaN) }
    val shown = if (held.isNaN()) value else held
    val report by rememberUpdatedState(onChange)
    val span = range.endInclusive - range.start

    /** The value [x] across the rail stands for, on one of [steps] when it has them. */
    fun snap(raw: Float): Float {
        val inRange = raw.coerceIn(range.start, range.endInclusive)
        if (steps <= 0) return inRange
        val step = span / (steps + 1)
        return range.start + ((inRange - range.start) / step).roundToInt() * step
    }

    fun moved(v: Float, settled: Boolean) {
        val snapped = snap(v)
        if (settled) {
            held = Float.NaN
            report(snapped, true)
        } else {
            held = snapped
            report(snapped, false)
        }
    }

    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(name, style = Type.key, color = c.textPrimary.colour, modifier = Modifier.weight(1f))
            Text(label(shown), style = Type.small, color = c.textMuted.colour)
        }
        Gap(8.dp)
        val knob = 24.dp
        Box(
            Modifier
                .fillMaxWidth()
                .height(28.dp)
                .semantics {
                    contentDescription = name
                    progressBarRangeInfo = ProgressBarRangeInfo(shown, range, steps)
                    setProgress { target ->
                        moved(target, settled = true)
                        true
                    }
                }
                .pointerInput(range, steps) {
                    val edge = knob.toPx() / 2
                    fun at(x: Float) = range.start + (x - edge) / (size.width - 2 * edge) * span
                    detectTapGestures { moved(at(it.x), settled = true) }
                }
                .pointerInput(range, steps) {
                    val edge = knob.toPx() / 2
                    fun at(x: Float) = range.start + (x - edge) / (size.width - 2 * edge) * span
                    var last = Float.NaN
                    detectHorizontalDragGestures(
                        onDragStart = { last = at(it.x); moved(last, settled = false) },
                        onDragEnd = { moved(last, settled = true) },
                        onDragCancel = { moved(last, settled = true) },
                        onHorizontalDrag = { change, _ ->
                            change.consume()
                            last = at(change.position.x)
                            moved(last, settled = false)
                        },
                    )
                },
        ) {
            Canvas(Modifier.fillMaxSize()) {
                val edge = knob.toPx() / 2
                val fraction = if (span == 0f) 0f else ((shown - range.start) / span).coerceIn(0f, 1f)
                val x = edge + fraction * (size.width - 2 * edge)
                val railHeight = 6.dp.toPx()
                val top = (size.height - railHeight) / 2
                val radius = CornerRadius(railHeight / 2)
                drawRoundRect(c.borderStrong.colour, Offset(0f, top), Size(size.width, railHeight), radius)
                drawRoundRect(fill, Offset(0f, top), Size(x, railHeight), radius)
                drawCircle(c.borderStrong.colour, edge + 1.dp.toPx(), Offset(x, size.height / 2))
                drawCircle(Color(Primitives.NEUTRAL_0), edge, Offset(x, size.height / 2))
            }
        }
    }
}

/** One of the five colours. The one chosen sits in a ring, as the board draws it. */
@Composable
private fun Swatch(colour: PointerColour, chosen: Boolean, onClick: () -> Unit) {
    val c = LocalAppColours.current
    val dark = c == AppColours.DARK
    // White on the light set's cream needs an edge to be seen at all.
    val edge = if (colour == PointerColour.WHITE && !dark) BorderStroke(1.dp, c.borderStrong.colour) else null
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .let { if (chosen) it.background(c.bgBase.colour).border(2.dp, (if (dark) Primitives.NEUTRAL_0 else c.textPrimary).colour, CircleShape) else it }
            .clickable(onClick = onClick)
            .semantics {
                contentDescription = colour.wire
                role = Role.RadioButton
                selected = chosen
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(if (chosen) 28.dp else 32.dp)
                .clip(CircleShape)
                .background(colour.swatch.colour)
                .let { if (edge != null) it.border(edge, CircleShape) else it },
        )
    }
}
