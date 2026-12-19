package dev.burfdeck.remote

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.RemoteState
import dev.burfdeck.remote.ui.RemoteControls

// A bare screen for trying the Bluetooth link by hand: where the connection is and the messages
// going each way, with Connect, Disconnect, Previous and Next. It was the app's only screen until
// the designed screens (issue 232) replaced it, and is kept for testing the link on a phone. A
// presenter never sees it: it opens on a long press on the app's mark, or on the deck's title while
// presenting, and Back (or Android's back gesture) closes it.

@Composable
fun DebugScreen(state: RemoteState, remote: RemoteControls, connect: () -> Unit, onClose: () -> Unit) {
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("burfdeck remote: debug screen", fontSize = 18.sp, modifier = Modifier.weight(1f))
                OutlinedButton(onClick = onClose) { Text("Back") }
            }
            Text("Link: ${describe(state.link)}")
            Text("Access: ${state.access}")
            state.deck?.let { Text("Deck: $it") }
            state.slide?.let { Text("Slide ${it.slide} of ${it.slides}: ${it.title} (screen ${it.screen} of ${it.screens})") }
            Text(
                "Presenting: ${state.presenting.presenting}, blank ${state.presenting.blank}, " +
                    "pictures ${state.pictures.jpegs.size} of ${state.pictures.slides}",
            )
            state.note?.let { Text("Note: ${it.text}") }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                when (state.link) {
                    LinkPhase.Off, is LinkPhase.Failed, is LinkPhase.Unavailable -> Button(onClick = connect) { Text("Connect") }
                    else -> OutlinedButton(onClick = remote::disconnect) { Text("Disconnect") }
                }
                Button(onClick = remote::previous, enabled = state.welcomed) { Text("Previous") }
                Button(onClick = remote::next, enabled = state.welcomed) { Text("Next") }
            }
            (state.link as? LinkPhase.Choosing)?.laptops?.forEach { laptop ->
                OutlinedButton(onClick = { remote.choose(laptop) }, modifier = Modifier.fillMaxWidth()) { Text(laptop.name) }
            }

            val log = rememberLazyListState()
            LaunchedEffect(state.log.size, state.log.lastOrNull()) {
                if (state.log.isNotEmpty()) log.scrollToItem(state.log.size - 1)
            }
            LazyColumn(state = log, modifier = Modifier.fillMaxWidth()) {
                items(state.log) { line -> Text(line, fontFamily = FontFamily.Monospace, fontSize = 11.sp) }
            }
        }
    }
}

private fun describe(phase: LinkPhase): String = when (phase) {
    LinkPhase.Off -> "not connected"
    is LinkPhase.Unavailable -> when (phase.why) {
        LinkPhase.Unavailable.Why.BLUETOOTH_OFF -> "Bluetooth is off"
        LinkPhase.Unavailable.Why.NO_PERMISSION -> "the app may not use Bluetooth (Nearby devices permission)"
        LinkPhase.Unavailable.Why.NO_BLUETOOTH -> "this phone has no Bluetooth"
    }
    LinkPhase.Looking -> "looking for a laptop"
    is LinkPhase.Choosing -> "pick a laptop"
    is LinkPhase.Connecting -> "connecting to ${phase.laptop.name}"
    is LinkPhase.Pairing -> "pairing with ${phase.laptop.name}: confirm the same number on both screens"
    is LinkPhase.Connected -> "connected to ${phase.laptop.name}, MTU ${phase.mtu}"
    is LinkPhase.Reconnecting -> "reconnecting to ${phase.laptop.name} in ${phase.inMs / 1000} s (try ${phase.attempt})"
    is LinkPhase.WaitingForBluetooth -> "Bluetooth is off; reconnecting to ${phase.laptop.name} once it is on"
    is LinkPhase.Failed -> phase.reason
}
