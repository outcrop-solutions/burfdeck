package dev.burfdeck.remote

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.ui.PointerUi
import dev.burfdeck.remote.ui.RemoteApp
import dev.burfdeck.remote.ui.RemoteTheme
import dev.burfdeck.remote.ui.SystemActions
import dev.burfdeck.remote.ui.pointerParts
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    private val remote: RemoteViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        // Drawn under the status bar and the gesture bar, as the boards are; each screen keeps its
        // content clear of both. Android also turns the bars' icons light or dark to match.
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            RemoteTheme {
                val state by remote.state.collectAsStateWithLifecycle()
                KeepAwakeWhilePresenting(state.presenting.presenting)
                val look = withBluetoothPermission(onGranted = remote::connect, onRefused = remote::permissionRefused)
                val turnOn = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
                    if (result.resultCode == Activity.RESULT_OK) look()
                }
                val system = SystemActions(
                    lookForLaptop = look,
                    turnOnBluetooth = {
                        // Android's own "Allow burfdeck remote to turn on Bluetooth?". Some phones
                        // have no such question; their Bluetooth settings are the next best thing.
                        runCatching { turnOn.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)) }
                            .onFailure { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }
                    },
                    openAppSettings = {
                        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
                    },
                )

                // The boards' "This phone finds it by itself; there is nothing to type": the app
                // starts looking as it opens. Once only, not again when the phone is turned or the
                // screen rebuilt.
                var started by rememberSaveable { mutableStateOf(false) }
                LaunchedEffect(Unit) {
                    if (!started && state.link == LinkPhase.Off) look()
                    started = true
                }
                // Back from Android's settings (Bluetooth turned on, or the permission given there),
                // look again without being asked. connect() checks both itself, and says so again if
                // nothing changed, so this never asks the presenter anything.
                LifecycleResumeEffect(Unit) {
                    if (remote.state.value.link is LinkPhase.Unavailable) remote.connect()
                    onPauseOrDispose {}
                }

                val now by produceState(SystemClock.elapsedRealtime()) {
                    while (true) {
                        delay(1_000)
                        value = SystemClock.elapsedRealtime()
                    }
                }
                // The pointer goes off when the app leaves the screen: its sensor would otherwise go on
                // running, and the dot on the room's screen go on following a phone in a pocket.
                LifecycleStartEffect(Unit) { onStopOrDispose { remote.pointerOff() } }
                val pointerOn by remote.pointerOn.collectAsStateWithLifecycle()
                val pointerAt = remote.pointerAt.collectAsStateWithLifecycle()
                val drawing by remote.drawing.collectAsStateWithLifecycle()
                val ink = remote.inkLines.collectAsStateWithLifecycle()
                RemoteApp(state, remote, system, now = { now }) { current ->
                    pointerParts(
                        current,
                        PointerUi(
                            available = remote.pointerAvailable,
                            on = pointerOn,
                            // Read while drawing the dot, so 60 positions a second redraw only the dot.
                            where = { pointerAt.value },
                            toggle = remote::togglePointer,
                            recentre = remote::recentrePointer,
                            change = remote::changePointerStyle,
                            drawing = drawing,
                            press = remote::pressPointer,
                            release = remote::releasePointer,
                            // Read while drawing, as the dot is, so a growing line redraws only itself.
                            ink = { ink.value },
                            clear = remote::clearDrawing,
                        ),
                    )
                }
            }
        }
    }

    /**
     * Volume up draws while the pointer is on (issue 261), so it is caught here, before Android
     * changes the volume with it. Here rather than in a screen or in onKeyDown: a key goes first to
     * the activity's dispatchKeyEvent, then to whichever part of the screen has the focus, and only
     * after that to onKeyDown, so catching it here works whatever screen is showing and whatever
     * has the focus. A key not used up goes on as usual.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean = remote.sideKey(event) || super.dispatchKeyEvent(event)

    /**
     * Returns a function that asks for the two Bluetooth permissions when they are not yet given,
     * then calls [onGranted] or [onRefused]. Android 12 and later ask the person once for "Nearby
     * devices", which covers both.
     */
    @Composable
    private fun withBluetoothPermission(onGranted: () -> Unit, onRefused: () -> Unit): () -> Unit {
        val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.all { it }) onGranted() else onRefused()
        }
        return {
            if (BLUETOOTH.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) onGranted() else launcher.launch(BLUETOOTH)
        }
    }

    private companion object {
        val BLUETOOTH = arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
    }
}

/**
 * Keeps the phone's screen on while the deck is presented. A remote whose screen went dark in the
 * middle of a lecture would need unlocking before every press.
 */
@Composable
private fun KeepAwakeWhilePresenting(presenting: Boolean) {
    val view = LocalView.current
    DisposableEffect(presenting) {
        view.keepScreenOn = presenting
        onDispose { view.keepScreenOn = false }
    }
}
