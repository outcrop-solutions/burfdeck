package dev.burfdeck.remote.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// The pieces every screen is built from, sized as the approved boards size them. A key's size and
// place never depend on what is on show, so a presenter's thumb learns where Next is and finds it
// without looking.

/** Corner radii from the boards. */
object Corner {
    val picture = RoundedCornerShape(8.dp)
    val mark = RoundedCornerShape(8.dp)
    val key = RoundedCornerShape(12.dp)
    val panel = RoundedCornerShape(12.dp)
    val button = RoundedCornerShape(14.dp)
    val move = RoundedCornerShape(16.dp)
}

/**
 * The app's mark and name, at the top of every screen with no lecture yet. A long press on it opens
 * the debug screen, for trying the Bluetooth link by hand; nothing on the screen says so, since a
 * presenter never needs it.
 */
@Composable
fun AppBar(onDebug: () -> Unit) {
    val c = LocalAppColours.current
    Row(
        Modifier.height(44.dp).longPress(onDebug).testTag("app bar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(28.dp).clip(Corner.mark).background(c.accentDefault.colour), contentAlignment = Alignment.Center) {
            Text("b", style = Type.mark, color = c.textOnAccent.colour)
        }
        Spacer(Modifier.width(10.dp))
        Text("burfdeck remote", style = Type.appName, color = c.textPrimary.colour)
    }
}

/** A rounded label with a dot: "Connected", "Reconnecting…", "On screen". */
@Composable
fun Pill(text: String, colour: Color, background: Color, modifier: Modifier = Modifier) {
    Row(
        modifier.height(25.dp).clip(CircleShape).background(background).padding(start = 8.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(colour))
        Spacer(Modifier.width(6.dp))
        Text(text, style = Type.captionStrong, color = colour, maxLines = 1)
    }
}

/** The pill beside the deck's title: green while connected, amber while the link is being made again. */
@Composable
fun ConnectionPill(connected: Boolean, modifier: Modifier = Modifier) {
    val c = LocalAppColours.current
    if (connected) {
        Pill("Connected", c.statusFitsText.colour, c.statusFitsBg.colour, modifier)
    } else {
        Pill("Reconnecting…", c.statusShrunkText.colour, c.statusShrunkBg.colour, modifier)
    }
}

/** A panel: the box cues and notes, a demo's steps, or a tip sit in. */
@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val c = LocalAppColours.current
    Box(modifier.clip(Corner.panel).background(c.bgPanel.colour)) { content() }
}

/** How a key looks. */
enum class KeyLook {
    /** An ordinary key. */
    PLAIN,

    /** Lit: there is something for it on this slide (Demo), or it is on (Blank while blanked). */
    LIT,

    /** The key the presenter will press most here: Run during a demo. */
    STRONG,

    /** Does nothing on this slide (Timing with no presenter view). Still in its place. */
    DISABLED,
}

/**
 * One of the four keys in the row above Previous and Next: 56 high, a quarter of the row each.
 * [hint] is the keyboard key it stands for, under the word, on the demo keys.
 */
@Composable
fun Key(word: String, look: KeyLook, onClick: () -> Unit, modifier: Modifier = Modifier, hint: String? = null, enabled: Boolean = true) {
    val c = LocalAppColours.current
    val (background, text, border) = when (look) {
        KeyLook.PLAIN -> Triple(c.bgRaised, c.textPrimary, null)
        KeyLook.LIT -> Triple(c.accentSubtle, c.accentText, c.accentDefault)
        KeyLook.STRONG -> Triple(c.accentDefault, c.textOnAccent, null)
        KeyLook.DISABLED -> Triple(c.bgRaised, c.textDisabled, null)
    }
    val hintColour = when (look) {
        KeyLook.STRONG -> c.textOnAccent
        KeyLook.DISABLED -> c.textDisabled
        else -> c.textMuted
    }
    Surface(
        onClick = onClick,
        enabled = enabled && look != KeyLook.DISABLED,
        shape = Corner.key,
        color = background.colour,
        border = border?.let { BorderStroke(1.dp, it.colour) },
        modifier = modifier.height(56.dp),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(word, style = if (hint == null) Type.key else Type.keyStrong, color = text.colour, maxLines = 1)
            if (hint != null) Text(hint, style = Type.keyHint, color = hintColour.colour, maxLines = 1)
        }
    }
}

/** A row of four [Key]s with the boards' gaps between them. */
@Composable
fun KeyRow(modifier: Modifier = Modifier, content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)
}

/** What the round Pointer key between Previous and Next shows. */
data class PointerKey(
    /** The dot's colour: the pointer's chosen colour. */
    val dot: Long,
    val on: Boolean = false,
    /** Held down and drawing: the key is solid red and reads "Drawing". */
    val drawing: Boolean = false,
    /**
     * Null while the key does nothing: on a phone with no gyroscope to aim with. Otherwise what
     * TalkBack's double tap does, which has no press and release to tell a hold from.
     */
    val onClick: (() -> Unit)? = null,
    /** The thumb went down on the key, and came off it: RemoteViewModel tells a tap from a hold. */
    val onPress: () -> Unit = {},
    val onRelease: () -> Unit = { onClick?.invoke() },
)

/**
 * Previous, the Pointer key and Next, along the bottom: the three keys used most, the largest,
 * and always in the same place. Next is the widest, under the right thumb.
 */
@Composable
fun MoveRow(onPrevious: () -> Unit, onNext: () -> Unit, pointer: PointerKey, enabled: Boolean, modifier: Modifier = Modifier) {
    val c = LocalAppColours.current
    Row(modifier.fillMaxWidth().height(88.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Surface(onClick = onPrevious, enabled = enabled, shape = Corner.move, color = c.bgRaised.colour, modifier = Modifier.width(84.dp).fillMaxSize()) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Text("‹", style = Type.arrow, color = c.textPrimary.colour)
                Text("Previous", style = Type.caption, color = c.textSecondary.colour)
            }
        }
        PointerButton(pointer, enabled)
        Surface(
            onClick = onNext,
            enabled = enabled,
            shape = Corner.move,
            color = c.accentDefault.colour,
            modifier = Modifier.weight(1f).fillMaxSize(),
        ) {
            Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Text("Next", style = Type.next, color = c.textOnAccent.colour)
                Spacer(Modifier.width(8.dp))
                Text("›", style = Type.arrow, color = c.textOnAccent.colour, modifier = Modifier.padding(bottom = 4.dp))
            }
        }
    }
}

/**
 * The round Pointer key. It reports the thumb going down and coming off rather than taps, because a
 * hold draws (PenHold says how the two are told apart), so it is not one of Material's buttons,
 * which act only on a tap. TalkBack's double tap, which has no hold, turns the pointer on or off.
 */
@Composable
private fun PointerButton(pointer: PointerKey, enabled: Boolean) {
    val c = LocalAppColours.current
    val works = enabled && pointer.onClick != null
    val press by rememberUpdatedState(pointer.onPress)
    val release by rememberUpdatedState(pointer.onRelease)
    val haptic = LocalHapticFeedback.current
    // A small knock in the hand as drawing starts, since the presenter is looking at the room.
    LaunchedEffect(pointer.drawing) {
        if (pointer.drawing) haptic.performHapticFeedback(HapticFeedbackType.LongPress)
    }
    val drawing = pointer.on && pointer.drawing
    val (background, border) = when {
        drawing -> Primitives.RED_500.colour to null
        pointer.on -> c.statusErrorBg.colour to BorderStroke(2.dp, Primitives.RED_500.colour)
        else -> c.bgRaised.colour to BorderStroke(1.dp, c.borderStrong.colour)
    }
    Box(
        Modifier
            .size(88.dp)
            .alpha(if (pointer.onClick == null) 0.5f else 1f)
            .clip(CircleShape)
            .background(background)
            .let { if (border != null) it.border(border, CircleShape) else it }
            .semantics(mergeDescendants = true) {
                role = Role.Button
                if (works) onClick { pointer.onClick?.invoke(); true } else disabled()
            }
            .let {
                if (!works) it
                else it.pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown()
                        press()
                        try {
                            // Until the thumb comes off, even if it slides off the key while the
                            // presenter aims: a line should not end because a thumb moved.
                            do {
                                val event = awaitPointerEvent()
                            } while (event.changes.any { it.pressed })
                        } finally {
                            // Also when Android takes the touch away (a call coming in, say).
                            release()
                        }
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            if (drawing) {
                Box(Modifier.size(22.dp).clip(CircleShape).background(Primitives.NEUTRAL_0.colour))
            } else {
                Dot(pointer.dot.colour, 18.dp)
            }
            Spacer(Modifier.height(4.dp))
            Text(
                when {
                    drawing -> "Drawing"
                    pointer.on -> "Pointer on"
                    else -> "Pointer"
                },
                style = if (pointer.on) Type.caption.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold) else Type.captionStrong,
                color = when {
                    drawing -> Primitives.NEUTRAL_0.colour
                    pointer.on -> c.statusErrorText.colour
                    else -> c.textSecondary.colour
                },
            )
        }
    }
}

/**
 * The pointer's dot as the room sees it: its colour inside a white ring, so it shows on light, dark
 * and cobalt slides alike (docs/remote.md, `pointer-style`).
 */
@Composable
fun Dot(colour: Color, size: Dp, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(size + 4.dp)
            .clip(CircleShape)
            .background(Primitives.NEUTRAL_0.colour)
            .padding(2.dp)
            .clip(CircleShape)
            .background(colour),
    )
}

/** A big full-width button, as on Ready to present: 56 high. */
@Composable
fun BigButton(text: String, strong: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val c = LocalAppColours.current
    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = Corner.button,
        color = if (strong) c.accentDefault.colour else c.bgRaised.colour,
        modifier = modifier.fillMaxWidth().height(56.dp),
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(text, style = Type.button, color = if (strong) c.textOnAccent.colour else c.textPrimary.colour, textAlign = TextAlign.Center)
        }
    }
}

/**
 * The slide's picture, as burfdeck drew it for the phone, with its corners rounded. Before its
 * picture has arrived (pictures come while presenting, a few slides ahead), the slide's title
 * stands in, so the presenter still knows which slide this is. [overlay] draws over the picture:
 * the blanked screen, and the pointer's dot.
 */
@Composable
fun SlidePicture(
    jpeg: ByteArray?,
    title: String?,
    ratio: Float,
    modifier: Modifier = Modifier,
    overlay: @Composable BoxScope.() -> Unit = {},
) {
    val c = LocalAppColours.current
    val picture: ImageBitmap? = remember(jpeg) { jpeg?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() } }
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio(ratio)
            .clip(Corner.picture)
            .background(c.bgStage.colour)
            .border(1.dp, c.borderSubtle.colour, Corner.picture)
            .semantics { contentDescription = title?.let { "Slide: $it" } ?: "Slide" },
        contentAlignment = Alignment.Center,
    ) {
        if (picture != null) {
            Image(picture, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
        } else {
            Text(
                title ?: "",
                style = Type.deckTitle,
                color = c.textMuted.colour,
                textAlign = TextAlign.Center,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(24.dp),
            )
        }
        overlay()
    }
}

/** Bluetooth's sign, drawn rather than typed: the app's fonts do not have it. */
@Composable
fun BluetoothSign(colour: Color, modifier: Modifier = Modifier) {
    Canvas(modifier.size(width = 22.dp, height = 40.dp)) {
        val w = size.width
        val h = size.height
        val left = w * 0.12f
        val mid = w * 0.5f
        val right = w * 0.88f
        val path = Path().apply {
            moveTo(left, h * 0.27f)
            lineTo(right, h * 0.72f)
            lineTo(mid, h * 0.96f)
            lineTo(mid, h * 0.04f)
            lineTo(right, h * 0.28f)
            lineTo(left, h * 0.73f)
        }
        drawPath(path, colour, style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** A round sign at the middle of a screen with no lecture yet: Bluetooth's while looking. */
@Composable
fun Beacon(ring: Color, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val c = LocalAppColours.current
    Box(
        modifier.size(96.dp).clip(CircleShape).background(c.bgPanel.colour).border(3.dp, ring, CircleShape),
        contentAlignment = Alignment.Center,
        content = content,
    )
}

/** A gap of [height] in a column. */
@Composable
fun Gap(height: Dp) = Spacer(Modifier.height(height))

/** Draws a dot at a fraction across and down a box, for the pointer over the slide's picture. */
@Composable
fun BoxScope.DotAt(across: Float, down: Float, colour: Color, size: Dp) {
    Canvas(Modifier.fillMaxSize()) {
        val centre = Offset(this.size.width * across, this.size.height * down)
        val radius = size.toPx() / 2
        drawCircle(Color(Primitives.NEUTRAL_0), radius + 2.dp.toPx(), centre)
        drawCircle(colour, radius, centre)
    }
}

/** Calls [action] on a long press, and does nothing on a tap: for the hidden way to the debug screen. */
fun Modifier.longPress(action: () -> Unit): Modifier = pointerInput(action) { detectTapGestures(onLongPress = { action() }) }
