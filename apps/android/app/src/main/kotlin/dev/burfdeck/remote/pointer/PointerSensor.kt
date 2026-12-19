package dev.burfdeck.remote.pointer

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import dev.burfdeck.remote.link.Scheduler
import dev.burfdeck.remote.protocol.PointerKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The pointer, on the phone's side: reads the phone's orientation while the pointer is on, turns it
 * into a place on the slide ([Aim]) and hands positions to the link at the pace [PointerPacer]
 * sets, as points or, while the presenter holds Pointer to draw, as a line ([Pen], which also keeps
 * the phone's copy of the lines in [ink]). [send] reaches burfdeck; this class knows nothing of
 * Bluetooth. [wentOff] is told each time the pointer goes off, whatever turned it off, so a hold
 * drawing a line (PenHold) knows its line has ended.
 *
 * Android's game rotation vector is the orientation from the gyroscope and the accelerometer,
 * leaving out the compass (Aim says why). Readings are asked for every 16.7 ms, 60 a second, and
 * arrive on the main thread, where the session lives.
 */
class PointerSensor(
    context: Context,
    scheduler: Scheduler,
    send: (kind: PointerKind, across: Double, down: Double, stroke: Int) -> Unit,
    ink: Ink,
    private val wentOff: () -> Unit = {},
) : SensorEventListener {
    private val sensors = context.getSystemService(SensorManager::class.java)
    private val sensor: Sensor? = sensors?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR)
    private val aim = Aim()
    private val pen = Pen(send, ink)
    private val pacer = PointerPacer(
        scheduler,
        send = { across, down ->
            _where.value = across to down
            pen.moved(across, down)
        },
        sendOff = {
            pen.reset()
            send(PointerKind.OFF, 0.0, 0.0, 0)
        },
    )

    private val _on = MutableStateFlow(false)

    /** Whether the pointer is on. */
    val on: StateFlow<Boolean> = _on.asStateFlow()

    private val _where = MutableStateFlow<Pair<Double, Double>?>(null)

    /** Where the dot is, as last sent, for the phone's own copy of it over the slide's picture. */
    val where: StateFlow<Pair<Double, Double>?> = _where.asStateFlow()

    /** False on a phone without a gyroscope, which has no game rotation vector. */
    val available: Boolean get() = sensor != null

    private var latest: Turn? = null
    private var centreOnNext = false

    fun turnOn() {
        val s = sensor ?: return
        if (_on.value) return
        _on.value = true
        // The first reading is the middle: the orientation the moment Pointer was tapped.
        centreOnNext = true
        pacer.start()
        sensors?.registerListener(this, s, SAMPLING_US)
    }

    fun turnOff() {
        if (!_on.value) return
        sensors?.unregisterListener(this)
        pacer.stop()
        _on.value = false
        _where.value = null
        latest = null
        wentOff()
    }

    fun toggle() = if (_on.value) turnOff() else turnOn()

    /** Pointer has been held: from now the positions draw a line. Nothing happens with the pointer off. */
    fun startDrawing() {
        if (_on.value) pen.down()
    }

    /** Pointer was let go: the line ends where the dot is, and the pointer goes on pointing. */
    fun stopDrawing() = pen.up()

    /** Takes the orientation now as the middle of the slide again. */
    fun recentre() {
        val now = latest
        if (now == null) centreOnNext = true else aim.centre(now)
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (!_on.value) return
        val turn = Turn.fromSensor(event.values)
        latest = turn
        if (centreOnNext) {
            aim.centre(turn)
            centreOnNext = false
        }
        val (across, down) = aim.position(turn)
        pacer.moved(across, down)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private companion object {
        /** 60 readings a second, in microseconds as Android takes it. */
        const val SAMPLING_US = 16_667
    }
}
