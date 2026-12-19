package dev.burfdeck.remote.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.burfdeck.remote.session.Laptop

// The screens before a lecture is on the phone: looking for the laptop, being let in, and the
// reasons the phone stopped. "Looking for the laptop" and "Waiting for approval" are the approved
// boards; the rest have no board and are drawn the same way: the app's mark at the top, one sign,
// heading and sentence in the middle, and at most two big buttons at the bottom, where the
// presenting keys will be.

/** The frame of every screen here: the app bar, then [content] filling the rest. */
@Composable
fun NoLectureFrame(onDebug: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val c = LocalAppColours.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.bgBase.colour)
            .safeDrawingPadding()
            .padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 16.dp),
    ) {
        AppBar(onDebug)
        Gap(16.dp)
        content()
    }
}

/** A sign, a heading and a sentence, in the middle of the screen. */
@Composable
private fun ColumnScope.Middle(sign: @Composable () -> Unit, heading: String, sentence: String?, above: String? = null, aboveColour: Color? = null) {
    val c = LocalAppColours.current
    Column(
        Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        sign()
        if (above != null) {
            Text(above, style = Type.body.copy(fontWeight = Type.key.fontWeight), color = aboveColour ?: c.statusFitsText.colour, textAlign = TextAlign.Center)
            Gap(14.dp)
        }
        Text(heading, style = Type.heading, color = c.textPrimary.colour, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 320.dp))
        if (sentence != null) {
            Gap(14.dp)
            Text(sentence, style = Type.reading, color = c.textSecondary.colour, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 320.dp))
        }
    }
}

/** The Bluetooth sign in its ring, the ring breathing gently while the phone is looking. */
@Composable
private fun LookingSign(breathing: Boolean) {
    val c = LocalAppColours.current
    val alpha = if (breathing) {
        val transition = rememberInfiniteTransition(label = "looking")
        val value by transition.animateFloat(0.45f, 1f, infiniteRepeatable(tween(1200), RepeatMode.Reverse), label = "ring")
        value
    } else {
        1f
    }
    Beacon(c.accentDefault.colour.copy(alpha = alpha)) { BluetoothSign(c.accentText.colour) }
    Gap(14.dp)
}

/** A tip in a panel at the foot of the screen: "Not finding it?". */
@Composable
private fun Tip(label: String, text: String) {
    val c = LocalAppColours.current
    Panel(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(label.uppercase(), style = Type.label, color = c.textMuted.colour)
            Gap(6.dp)
            Text(text, style = Type.small, color = c.textSecondary.colour)
        }
    }
}

/** Phone / Looking for the laptop. */
@Composable
fun LookingScreen(onDebug: () -> Unit) = NoLectureFrame(onDebug) {
    Middle(
        sign = { LookingSign(breathing = true) },
        heading = "Looking for burfdeck…",
        sentence = "Open a deck in burfdeck on your laptop, with Bluetooth on. This phone finds it by itself; there is nothing to type.",
    )
    Tip(
        "Not finding it?",
        "Check Bluetooth is on in the laptop’s settings, and that burfdeck’s status bar does not say “Bluetooth is off”.",
    )
}

/**
 * Found a laptop, and connecting with nothing to ask of the presenter. No board: "Looking" with the
 * laptop's name, since a phone allowed before passes through here in a second or two.
 */
@Composable
fun ConnectingScreen(laptop: Laptop?, onDebug: () -> Unit) = NoLectureFrame(onDebug) {
    Middle(
        sign = { LookingSign(breathing = true) },
        above = laptop?.let { "Found ${it.name}" },
        heading = "Connecting to burfdeck…",
        sentence = "This takes a moment. The first time, the laptop asks whether to allow this phone.",
    )
}

/**
 * Phone / Waiting for approval: the two things the presenter does the first time, pairing and
 * allowing. No pairing number on the phone's own screen: Android shows it in its own question.
 * [step] is the one happening now, whose number is lit; the board shows both alike, and lighting
 * the current one is the one addition, so the presenter can tell the first is done.
 */
@Composable
fun ApprovalScreen(laptop: Laptop?, step: Int, onDebug: () -> Unit) = NoLectureFrame(onDebug) {
    val c = LocalAppColours.current
    Column(
        Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        if (laptop != null) {
            Text("Found ${laptop.name}", style = Type.body.copy(fontWeight = Type.key.fontWeight), color = c.statusFitsText.colour, textAlign = TextAlign.Center)
            Gap(14.dp)
        }
        Text("Allow this phone on your laptop", style = Type.heading, color = c.textPrimary.colour, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 320.dp))
        Gap(14.dp)
        Panel(Modifier.fillMaxWidth().padding(horizontal = 6.dp)) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ApprovalStep(1, "Android and your laptop each show a pairing number. If they match, confirm on both.", now = step == 1, done = step > 1)
                ApprovalStep(2, "burfdeck asks on the laptop whether to allow this phone. Click Allow there.", now = step == 2, done = false)
            }
        }
        Gap(14.dp)
        Text("Only once: next time it connects by itself.", style = Type.small, color = c.textMuted.colour, textAlign = TextAlign.Center)
    }
}

@Composable
private fun ApprovalStep(number: Int, text: String, now: Boolean, done: Boolean) {
    val c = LocalAppColours.current
    Row {
        Text(
            if (done) "✓" else "$number",
            style = Type.body.copy(fontWeight = if (now || done) Type.keyStrong.fontWeight else null),
            color = when {
                done -> c.statusFitsText
                now -> c.accentText
                else -> c.textSecondary
            }.colour,
            modifier = Modifier.width(22.dp),
        )
        Text(text, style = Type.body, color = (if (now) c.textPrimary else c.textSecondary).colour)
    }
}

/** More than one laptop near the phone runs burfdeck. No board: one big button for each. */
@Composable
fun ChoosingScreen(laptops: List<Laptop>, onChoose: (Laptop) -> Unit, onDebug: () -> Unit) = NoLectureFrame(onDebug) {
    Middle(
        sign = { LookingSign(breathing = false) },
        heading = "Which laptop?",
        sentence = "More than one laptop near this phone is running burfdeck. Pick yours; next time the phone goes back to it by itself.",
    )
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        laptops.forEachIndexed { i, laptop -> BigButton(laptop.name, strong = i == 0, onClick = { onChoose(laptop) }) }
    }
}

/** What the phone can offer when it has stopped: Bluetooth off, the permission, a refusal… */
data class SystemActions(
    /** Asks for the Bluetooth permission if need be, then looks for the laptop. */
    val lookForLaptop: () -> Unit = {},
    /** Android's own "Turn on Bluetooth?" question; looks for the laptop once it is on. */
    val turnOnBluetooth: () -> Unit = {},
    /** The app's page in Android's settings, for a permission refused for good. */
    val openAppSettings: () -> Unit = {},
)

/** The words and buttons for each reason the phone stopped. None of these has a board. */
@Composable
fun StoppedScreen(why: Screen.Why, computer: String?, system: SystemActions, onDebug: () -> Unit) = NoLectureFrame(onDebug) {
    val c = LocalAppColours.current
    val on = computer?.let { "burfdeck on $it" } ?: "burfdeck on the laptop"
    val words: Triple<String, String, Boolean> = when (why) {
        Screen.Why.NotLooking -> Triple("Not looking for burfdeck", "The phone stopped looking for the laptop. Look again when burfdeck is open.", false)
        Screen.Why.BluetoothOff -> Triple("Bluetooth is off", "The remote talks to burfdeck over Bluetooth. Turn it on, and the phone looks for the laptop by itself.", true)
        Screen.Why.NoPermission -> Triple(
            "The remote needs Nearby devices",
            "The remote finds your laptop over Bluetooth, which Android calls Nearby devices. It never asks where you are.",
            true,
        )
        Screen.Why.NoBluetooth -> Triple("This phone has no Bluetooth", "The remote talks to burfdeck over Bluetooth Low Energy, which this phone does not have.", true)
        is Screen.Why.Failed -> Triple("Could not connect", why.reason, true)
        Screen.Why.Refused -> Triple(
            "This phone was not allowed",
            "$on said no to this phone. burfdeck asks again after it is restarted; then look again and click Allow on the laptop.",
            true,
        )
        Screen.Why.UpdatePhone -> Triple(
            "Update the burfdeck remote",
            "$on is newer than this app, and the two cannot talk. Install the newest burfdeck remote on this phone, then look again.",
            true,
        )
        Screen.Why.UpdateBurfdeck -> Triple(
            "Update burfdeck on the laptop",
            "This app is newer than $on, and the two cannot talk. Update burfdeck on the laptop, then look again.",
            true,
        )
    }
    val (heading, sentence, attention) = words
    Middle(
        sign = {
            Beacon(if (attention) c.statusShrunkText.colour else c.accentDefault.colour) {
                if (why == Screen.Why.BluetoothOff || why == Screen.Why.NotLooking || why == Screen.Why.NoPermission) {
                    BluetoothSign(c.accentText.colour, Modifier.alpha(0.6f))
                } else {
                    Text("!", style = Type.heading.copy(fontSize = Type.arrow.fontSize), color = c.statusShrunkText.colour)
                }
            }
            Gap(14.dp)
        },
        heading = heading,
        sentence = sentence,
    )
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        when (why) {
            Screen.Why.BluetoothOff -> BigButton("Turn on Bluetooth", strong = true, onClick = system.turnOnBluetooth)
            Screen.Why.NoPermission -> {
                BigButton("Allow Nearby devices", strong = true, onClick = system.lookForLaptop)
                BigButton("Open the app’s settings", strong = false, onClick = system.openAppSettings)
            }
            Screen.Why.NoBluetooth -> Spacer(Modifier)
            Screen.Why.NotLooking -> BigButton("Look for burfdeck", strong = true, onClick = system.lookForLaptop)
            else -> BigButton("Look again", strong = true, onClick = system.lookForLaptop)
        }
    }
}
