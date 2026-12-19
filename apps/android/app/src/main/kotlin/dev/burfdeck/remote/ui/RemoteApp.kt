package dev.burfdeck.remote.ui

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import dev.burfdeck.remote.DebugScreen
import dev.burfdeck.remote.session.Access
import dev.burfdeck.remote.session.RemoteState

/**
 * The whole app's screen: the one [screenFor] picks for [state], or the debug screen once it has
 * been opened by a long press on the app's mark or the deck's title.
 *
 * [pointer] gives the Pointer key and, while the pointer is on, what replaces the notes
 * ([pointerParts]). Left out, as in some tests, the key is drawn dimmed and does nothing.
 */
@Composable
fun RemoteApp(
    state: RemoteState,
    controls: RemoteControls,
    system: SystemActions,
    now: () -> Long,
    pointer: @Composable (RemoteState) -> PointerParts = { PointerParts(PointerKey(it.pointerStyle.colour.swatch)) },
) {
    var debug by rememberSaveable { mutableStateOf(false) }
    if (debug) {
        BackHandler { debug = false }
        DebugScreen(state, controls, system.lookForLaptop, onClose = { debug = false })
        return
    }
    val context = remember(controls, now) { LectureContext(controls, now, onDebug = { debug = true }) }
    when (val screen = screenFor(state)) {
        Screen.Looking -> LookingScreen(context.onDebug)
        is Screen.Connecting -> ConnectingScreen(screen.laptop, context.onDebug)
        is Screen.Choosing -> ChoosingScreen(screen.laptops, controls::choose, context.onDebug)
        is Screen.Approval -> ApprovalScreen(screen.laptop, screen.step, context.onDebug)
        is Screen.Stopped -> StoppedScreen(screen.why, (state.access as? Access.Welcomed)?.computer ?: laptop(state.link)?.name, system, context.onDebug)
        is Screen.Lecture -> {
            val demo = state.demo
            when {
                screen.view == Screen.View.READY -> ReadyScreen(state, screen.catchingUp, context)
                screen.view == Screen.View.DEMO && demo != null -> DemoScreen(state, demo, screen.catchingUp, context, pointer(state))
                else -> PresentingScreen(state, screen.catchingUp, context, pointer(state))
            }
        }
    }
}
