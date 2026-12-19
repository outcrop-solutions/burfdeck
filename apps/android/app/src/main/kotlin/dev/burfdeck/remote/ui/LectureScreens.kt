package dev.burfdeck.remote.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.burfdeck.remote.protocol.DemoOnShow
import dev.burfdeck.remote.protocol.DemoStep
import dev.burfdeck.remote.protocol.PresentingAction
import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState

// The screens with a lecture on the phone: Ready to present, Presenting and Demo on show, each also
// drawn as it is while the connection is being made again (the Reconnecting board).
//
// Presenting and Demo share their bottom: the row of four keys, then Previous, Pointer and Next,
// always in the same places, so the presenter's thumb finds Next without looking. Only the four
// keys' words change between the slide (Blank, Timing, Demo, Video) and a demo (Back, Run, Step on,
// Close), which is what the board "Demo on show" settled: Previous and Next stay beside the demo
// keys.

/** What the screens need besides the state: the actions, the clock, and the hidden debug spot. */
class LectureContext(
    val controls: RemoteControls,
    /** Milliseconds on the timing clock (SystemClock.elapsedRealtime on the phone), read when drawn. */
    val now: () -> Long,
    val onDebug: () -> Unit,
)

/** The laptop's name, for "On jp-laptop". */
private fun computer(state: RemoteState): String? =
    (state.access as? Access.Welcomed)?.computer?.takeIf { it.isNotEmpty() } ?: laptop(state.link)?.name

private fun RemoteState.pictureRatio(): Float =
    if (pictures.width > 0 && pictures.height > 0) pictures.width.toFloat() / pictures.height else 16f / 9f

private fun RemoteState.jpeg(): ByteArray? = slide?.let { pictures.jpegs[it.slide] }

// ── Ready to present ────────────────────────────────────────────────────────────────────────────

/**
 * Phone / Ready to present: connected, and the deck is not being presented. The deck's path the
 * board shows under the title is not sent by burfdeck, so the line gives the laptop and the
 * number of slides.
 */
@Composable
fun ReadyScreen(state: RemoteState, catchingUp: Boolean, context: LectureContext) = NoLectureFrame(context.onDebug) {
    val c = LocalAppColours.current
    val slide = state.slide
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            state.deck ?: "burfdeck",
            style = Type.readyTitle,
            color = c.textPrimary.colour,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        ConnectionPill(connected = !catchingUp)
    }
    Gap(4.dp)
    val about = listOfNotNull(computer(state)?.let { "On $it" }, slide?.let { "${it.slides} slides" })
    Text(about.joinToString("  ·  "), style = Type.caption, color = c.textMuted.colour, maxLines = 1)
    Gap(14.dp)
    SlidePicture(state.jpeg(), slide?.title ?: state.deck, state.pictureRatio())
    Gap(14.dp)
    Text(
        slide?.let { "Slide ${it.slide} is on show in burfdeck’s window." } ?: "burfdeck has not said which slide is on show yet.",
        style = Type.body,
        color = c.textSecondary.colour,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
    Spacer(Modifier.weight(1f))
    state.note?.let {
        NoteBanner(it.text)
        Gap(14.dp)
    }
    Box {
        Column(Modifier.alpha(if (catchingUp) 0.45f else 1f)) {
            BigButton(
                slide?.let { "Present from slide ${it.slide}" } ?: "Present",
                strong = true,
                onClick = { context.controls.startPresenting(null) },
                enabled = !catchingUp,
            )
            Gap(14.dp)
            BigButton("Present from the start", strong = false, onClick = { context.controls.startPresenting(1) }, enabled = !catchingUp)
        }
        if (catchingUp) ReconnectBanner(state.link, Modifier.align(Alignment.Center))
    }
    Gap(14.dp)
    Text(
        "Slide pictures come to this phone while you present the first few slides.",
        style = Type.caption,
        color = c.textMuted.colour,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
}

// ── Presenting and Demo on show ─────────────────────────────────────────────────────────────────

/** The frame of Presenting and Demo on show: 16 from the edges, as the boards have it. */
@Composable
private fun LectureFrame(content: @Composable ColumnScope.() -> Unit) {
    val c = LocalAppColours.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.bgBase.colour)
            .safeDrawingPadding()
            .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
        content = content,
    )
}

/**
 * The deck's title with the connection's pill, and under them the timing line. A long press on the
 * title opens the debug screen. [line] replaces the timing line (the pointer's hint, when it is on).
 */
@Composable
fun LectureHeader(state: RemoteState, catchingUp: Boolean, context: LectureContext, line: (@Composable () -> Unit)? = null) {
    val c = LocalAppColours.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            state.deck ?: "burfdeck",
            style = Type.deckTitle,
            color = c.textPrimary.colour,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).longPress(context.onDebug).testTag("deck title"),
        )
        Spacer(Modifier.width(8.dp))
        ConnectionPill(connected = !catchingUp)
    }
    Gap(4.dp)
    if (line != null) {
        line()
    } else {
        // Read here, not higher up, so the line redraws every second without the rest of the screen.
        val timing = timingLine(state.timing, context.now())
        val fallback = computer(state)?.let { "On $it" } ?: ""
        Text(
            timing?.text ?: fallback,
            style = Type.caption,
            color = (if (timing?.behind == true) c.statusShrunkText else c.textMuted).colour,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** What the Pointer key and, while the pointer is on, its hint, panel and dot show (PointerPanel.kt). */
class PointerParts(
    val key: PointerKey,
    /** The line under the title while the pointer is on. */
    val hint: (@Composable () -> Unit)? = null,
    /** Shown in place of the cues and notes while the pointer is on. */
    val panel: (@Composable () -> Unit)? = null,
    /** Drawn over the slide's picture: the dot, where the room sees it. */
    val overSlide: (@Composable BoxScope.() -> Unit)? = null,
)

/** Phone / Presenting, and Phone / Reconnecting when [catchingUp]. */
@Composable
fun PresentingScreen(state: RemoteState, catchingUp: Boolean, context: LectureContext, pointer: PointerParts) = LectureFrame {
    val c = LocalAppColours.current
    val slide = state.slide
    val presenting = state.presenting
    LectureHeader(state, catchingUp, context, pointer.hint)
    Gap(12.dp)
    SlidePicture(state.jpeg(), slide?.title, state.pictureRatio()) {
        if (presenting.blank) {
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.85f)), contentAlignment = Alignment.Center) {
                Text("Blank: the room sees black", style = Type.captionStrong, color = Primitives.NEUTRAL_0.colour)
            }
        }
        presenting.videoPaused?.let { paused ->
            Pill(
                if (paused) "Video paused" else "Video playing",
                c.accentText.colour,
                c.accentSubtle.colour,
                Modifier.align(Alignment.BottomStart).padding(8.dp),
            )
        }
        pointer.overSlide?.invoke(this)
    }
    Gap(8.dp)
    if (slide != null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(slideOf(slide), style = Type.bodyStrong, color = c.textPrimary.colour)
            Spacer(Modifier.width(8.dp).weight(1f))
            Text(nextLine(slide, presenting), style = Type.caption, color = c.textMuted.colour, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    Gap(12.dp)
    Box(Modifier.fillMaxWidth().weight(1f)) {
        if (pointer.panel != null) {
            pointer.panel.invoke()
        } else {
            NotesPanel(slide?.cues.orEmpty(), slide?.notes.orEmpty())
        }
        state.note?.let { NoteBanner(it.text, Modifier.align(Alignment.BottomCenter).padding(8.dp)) }
    }
    Gap(12.dp)
    KeysAndMoves(catchingUp, state.link, context, pointer.key) {
        val press = context.controls::press
        val video = presenting.videoPaused != null
        Key("Blank", if (presenting.blank) KeyLook.LIT else KeyLook.PLAIN, { press(PresentingAction.BLANK) }, Modifier.weight(1f), enabled = !catchingUp)
        Key("Timing", if (presenting.presenterView) KeyLook.PLAIN else KeyLook.DISABLED, { press(PresentingAction.TIMING) }, Modifier.weight(1f), enabled = !catchingUp)
        if (video) {
            // While a video plays in place of the slide, its two keys take Demo's and Video's places.
            Key(if (presenting.videoPaused == true) "Play" else "Pause", KeyLook.LIT, { press(PresentingAction.PAUSE) }, Modifier.weight(1f), enabled = !catchingUp)
            Key("Close", KeyLook.PLAIN, { press(PresentingAction.CLOSE) }, Modifier.weight(1f), enabled = !catchingUp)
        } else {
            val demos = slide?.demos.orEmpty().isNotEmpty()
            Key("Demo", if (demos) KeyLook.LIT else KeyLook.DISABLED, { press(PresentingAction.DEMO) }, Modifier.weight(1f), enabled = !catchingUp)
            // Lit when the screen on show has a video V plays, dimmed when it has none, as Demo is.
            // A burfdeck too old to say how many leaves Video as it always was, plain and working:
            // on a slide with none, burfdeck answers with a note saying so.
            val videoLook = when (slide?.videos) {
                null -> KeyLook.PLAIN
                0 -> KeyLook.DISABLED
                else -> KeyLook.LIT
            }
            Key("Video", videoLook, { press(PresentingAction.VIDEO) }, Modifier.weight(1f), enabled = !catchingUp)
        }
    }
}

/** Phone / Demo on show: the demo's steps in place of the slide, with the demo keys. */
@Composable
fun DemoScreen(state: RemoteState, demo: DemoOnShow, catchingUp: Boolean, context: LectureContext, pointer: PointerParts) = LectureFrame {
    val c = LocalAppColours.current
    LectureHeader(state, catchingUp, context, pointer.hint)
    Gap(12.dp)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            "Demo: ${demo.title}",
            style = Type.deckTitle,
            color = c.textPrimary.colour,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        Pill(if (demo.browsing) "Browser on screen" else "On screen", c.accentText.colour, c.accentSubtle.colour)
    }
    Gap(8.dp)
    Text(demoPlace(state.slide, demo), style = Type.caption, color = c.textMuted.colour, maxLines = 1)
    Gap(12.dp)
    Box(Modifier.fillMaxWidth().weight(1f)) {
        if (pointer.panel != null) pointer.panel.invoke() else StepsPanel(demo)
        state.note?.let { NoteBanner(it.text, Modifier.align(Alignment.BottomCenter).padding(8.dp)) }
    }
    Gap(12.dp)
    KeysAndMoves(catchingUp, state.link, context, pointer.key) {
        val press = context.controls::press
        Key("Back", KeyLook.PLAIN, { press(PresentingAction.DEMO_PREVIOUS_STEP) }, Modifier.weight(1f), hint = "step back", enabled = !catchingUp)
        Key("Run", KeyLook.STRONG, { press(PresentingAction.DEMO_RUN_STEP) }, Modifier.weight(1f), hint = "Enter", enabled = !catchingUp)
        Key("Step on", KeyLook.PLAIN, { press(PresentingAction.DEMO_NEXT_STEP) }, Modifier.weight(1f), hint = "next step", enabled = !catchingUp)
        Key("Close", KeyLook.PLAIN, { press(PresentingAction.CLOSE) }, Modifier.weight(1f), hint = "to the slide", enabled = !catchingUp)
    }
}

/**
 * The bottom of Presenting and Demo on show: [keys], then Previous, Pointer and Next. While the
 * connection is being made again the keys rest, dimmed, under the Reconnecting board's banner.
 */
@Composable
private fun KeysAndMoves(catchingUp: Boolean, link: LinkPhase, context: LectureContext, pointer: PointerKey, keys: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    Box {
        Column(Modifier.alpha(if (catchingUp) 0.45f else 1f)) {
            KeyRow(content = keys)
            Gap(12.dp)
            MoveRow(context.controls::previous, context.controls::next, pointer, enabled = !catchingUp)
        }
        // Over the row of four keys, as on the board.
        if (catchingUp) ReconnectBanner(link, Modifier.offset(y = (-8).dp))
    }
}

/**
 * The Reconnecting board's banner, worded for why the phone is not connected (reconnectWords). The
 * laptop's own keyboard still drives the lecture meanwhile.
 */
@Composable
private fun ReconnectBanner(link: LinkPhase, modifier: Modifier = Modifier) {
    val (heading, sentence) = reconnectWords(link)
    val c = LocalAppColours.current
    Column(
        modifier
            .fillMaxWidth()
            .clip(Corner.panel)
            .background(c.statusShrunkBg.colour)
            .border(1.dp, c.statusShrunkText.colour, Corner.panel)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Text(heading, style = Type.bodyStrong, color = c.statusShrunkText.colour)
        Gap(4.dp)
        Text(
            sentence,
            style = Type.caption,
            color = c.textSecondary.colour,
        )
    }
}

/** A `note` from burfdeck ("There is no demo on this slide."), shown for a few seconds. */
@Composable
private fun NoteBanner(text: String, modifier: Modifier = Modifier) {
    val c = LocalAppColours.current
    androidx.compose.material3.Surface(
        shape = Corner.panel,
        color = c.bgRaised.colour,
        border = BorderStroke(1.dp, c.borderStrong.colour),
        shadowElevation = 4.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Text(text, style = Type.body, color = c.textPrimary.colour, modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp))
    }
}

/** The slide's cues and notes, in a panel that scrolls when they are long. */
@Composable
private fun NotesPanel(cues: String, notes: String) {
    val c = LocalAppColours.current
    Panel(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 16.dp)) {
            if (cues.isNotBlank()) {
                Text("CUES", style = Type.label, color = c.accentText.colour)
                Gap(10.dp)
                Markdown(cues, Type.reading, c.textPrimary.colour)
                Gap(12.dp)
            }
            if (notes.isNotBlank()) {
                Text("NOTES", style = Type.label, color = c.textMuted.colour)
                Gap(10.dp)
                Markdown(notes, Type.reading, c.textSecondary.colour)
            }
            if (cues.isBlank() && notes.isBlank()) {
                Text("No cues or notes on this slide.", style = Type.reading, color = c.textMuted.colour)
            }
        }
    }
}

/** A demo's steps for this slide, the one on the input line lit and kept in view. */
@Composable
private fun StepsPanel(demo: DemoOnShow) {
    val c = LocalAppColours.current
    val list = rememberLazyListState()
    val current = demo.steps.indexOfFirst { it.number == demo.line }
    LaunchedEffect(demo.line) {
        // One step of the ones before it stays in view, so the presenter sees what just ran.
        if (current >= 0) list.animateScrollToItem(maxOf(0, current - 1))
    }
    Panel(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().padding(start = 16.dp, end = 16.dp, top = 14.dp)) {
            Text("STEPS", style = Type.label, color = c.textMuted.colour)
            Gap(6.dp)
            if (demo.steps.isEmpty()) {
                Text("This slide has no steps of the demo.", style = Type.reading, color = c.textMuted.colour)
            }
            LazyColumn(state = list, verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxSize()) {
                itemsIndexed(demo.steps) { _, step -> StepRow(step, onLine = step.number == demo.line) }
                item { Gap(10.dp) }
            }
        }
    }
}

/**
 * One step, as the board draws its four kinds: run (a green tick, quiet), not found (amber, with
 * why), on the input line (lit, with its note), and still to come (a dot).
 */
@Composable
private fun StepRow(step: DemoStep, onLine: Boolean) {
    val c = LocalAppColours.current
    val notFound = step.ran && step.found == false
    val (mark, markColour) = when {
        notFound -> "!" to c.statusShrunkText
        step.ran -> "✓" to c.statusFitsText
        onLine -> "›" to c.accentText
        else -> "·" to c.textMuted
    }
    val background = when {
        onLine -> c.accentSubtle
        notFound -> c.statusShrunkBg
        else -> null
    }
    val textColour = if (step.ran && !onLine && !notFound) c.textMuted else c.textPrimary
    val command = isCommand(step)
    val style = when {
        command && onLine -> Type.commandStrong
        command -> Type.command
        onLine -> Type.small.copy(fontWeight = Type.keyStrong.fontWeight)
        else -> Type.small
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(Corner.picture)
            .let { if (background != null) it.background(background.colour) else it }
            .let { if (onLine) it.border(1.dp, c.accentDefault.colour, Corner.picture) else it }
            .padding(horizontal = 10.dp, vertical = 8.dp)
            .testTag(if (onLine) "step on the line" else "step"),
    ) {
        Text(mark, style = Type.keyStrong, color = markColour.colour, modifier = Modifier.width(16.dp))
        Column {
            Text(stepText(step), style = style, color = textColour.colour)
            when {
                notFound -> Text(notFoundText(step), style = Type.caption, color = c.statusShrunkText.colour)
                onLine && step.note != null -> {
                    Gap(3.dp)
                    Text(step.note, style = Type.caption, color = c.textSecondary.colour)
                }
            }
        }
    }
}
