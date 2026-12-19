package dev.burfdeck.remote.link

import android.Manifest
import android.app.Application
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Intent
import android.os.Handler
import android.os.Looper
import dev.burfdeck.remote.protocol.RemoteService
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.LinkPhase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/**
 * The link's reconnecting, with Robolectric standing in for Android's Bluetooth: the phone's
 * Bluetooth turned off and on, a connection Android will not start, and one the laptop never
 * answers (issue 269). Robolectric's stand-in answers every request the link makes once a
 * connection is up, so a test reaches Connected by saying the laptop answered ([answer]).
 *
 * Time moves only when a test moves [scheduler]; Android's callbacks, which the link hands over to
 * the main thread, run when a test calls [idle].
 */
@RunWith(RobolectricTestRunner::class)
class BleLinkTest {
    private val context: Application = RuntimeEnvironment.getApplication()
    private val scheduler = ManualScheduler()
    private val adapter: BluetoothAdapter = context.getSystemService(BluetoothManager::class.java).adapter
    private val device: BluetoothDevice = adapter.getRemoteDevice(ADDRESS)
    private val laptop = Laptop(ADDRESS, "jp-laptop")

    private val phases = mutableListOf<LinkPhase>()
    private val phase get() = phases.last()

    /** Every connection the link asked Android to start and Android started, in order. */
    private val gatts = mutableListOf<BluetoothGatt>()

    /** How many of the next tries Android refuses to start, as `connectGatt` giving back nothing. */
    private var refuse = 0

    private val link by lazy {
        BleLink(
            context,
            Handler(Looper.getMainLooper()),
            scheduler,
            object : BleLink.Events {
                override fun phase(phase: LinkPhase) {
                    phases += phase
                }

                override fun message(text: String) {}
                override fun pictureChunk(chunk: ByteArray) {}
                override fun said(line: String) {}
            },
            startConnection = { to, callback ->
                if (refuse > 0) {
                    refuse--
                    null
                } else {
                    to.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE).also { gatts += it }
                }
            },
        )
    }

    @Before
    fun setUp() {
        shadowOf(context).grantPermissions(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        shadowOf(adapter).setState(BluetoothAdapter.STATE_ON)
        shadowOf(device).setName("jp-laptop")
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /** Connect is pressed and the one laptop near the phone is found; the link starts connecting. */
    private fun find() {
        link.connect()
        idle()
        assertEquals(LinkPhase.Looking, phase)
        val scan: ScanCallback = shadowOf(adapter.bluetoothLeScanner).scanCallbacks.single()
        @Suppress("DEPRECATION")
        scan.onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, ScanResult(device, null, -50, 0L))
        idle()
        scheduler.advance(BleLink.GATHER_MS)
        idle()
    }

    /** The laptop answers the newest connection, with burfdeck's service; the link sets it up. */
    private fun answer() {
        val gatt = gatts.last()
        shadowOf(gatt).addDiscoverableService(burfdeckService())
        gatt.connect()
        idle()
        assertEquals(LinkPhase.Connected(laptop, 0), (phase as? LinkPhase.Connected)?.copy(mtu = 0))
    }

    /** Android says the newest connection closed, with [status]. */
    private fun closed(status: Int) {
        val gatt = gatts.last()
        shadowOf(gatt).gattCallback.onConnectionStateChange(gatt, status, BluetoothProfile.STATE_DISCONNECTED)
        idle()
    }

    /** The phone's Bluetooth is turned off or on, and Android says so to every app listening. */
    private fun bluetooth(on: Boolean) {
        val state = if (on) BluetoothAdapter.STATE_ON else BluetoothAdapter.STATE_OFF
        shadowOf(adapter).setState(state)
        context.sendBroadcast(Intent(BluetoothAdapter.ACTION_STATE_CHANGED).putExtra(BluetoothAdapter.EXTRA_STATE, state))
        idle()
    }

    private fun listeningToBluetooth() =
        shadowOf(context).registeredReceivers.any { it.intentFilter.hasAction(BluetoothAdapter.ACTION_STATE_CHANGED) }

    private fun burfdeckService() = BluetoothGattService(RemoteService.SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply {
        for (uuid in listOf(RemoteService.COMMAND, RemoteService.POINTER)) {
            addCharacteristic(BluetoothGattCharacteristic(uuid, BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE))
        }
        for (uuid in listOf(RemoteService.STATE, RemoteService.PICTURES)) {
            addCharacteristic(
                BluetoothGattCharacteristic(uuid, BluetoothGattCharacteristic.PROPERTY_NOTIFY, 0).apply {
                    addDescriptor(BluetoothGattDescriptor(RemoteService.NOTIFICATIONS_DESCRIPTOR, BluetoothGattDescriptor.PERMISSION_WRITE))
                },
            )
        }
    }

    @Test
    fun bluetoothOffThenOnReconnectsAtOnceWithTheWaitStartedAfresh() {
        find()
        answer()
        // The laptop drops out, and the first two tries fail, so the wait between tries has grown.
        closed(8)
        assertEquals(LinkPhase.Reconnecting(laptop, 1, 1_000), phase)
        refuse = 2
        scheduler.advance(1_000)
        assertEquals(LinkPhase.Reconnecting(laptop, 2, 2_000), phase)
        scheduler.advance(2_000)
        assertEquals(LinkPhase.Reconnecting(laptop, 3, 4_000), phase)

        bluetooth(on = false)
        assertEquals(LinkPhase.WaitingForBluetooth(laptop), phase)
        val tries = gatts.size

        bluetooth(on = true)
        // At once, not after the 4 seconds that were left to wait.
        assertEquals(LinkPhase.Connecting(laptop), phase)
        assertEquals(tries + 1, gatts.size)
        answer()
        // Dropped again, the wait starts from 1 second, not from where it had got to.
        closed(8)
        assertEquals(LinkPhase.Reconnecting(laptop, 1, 1_000), phase)
    }

    @Test
    fun aConnectionAndroidWillNotStartIsTriedAgain() {
        refuse = 1
        find()
        // Before issue 269 the link stayed on Connecting here for good, waiting for an answer to a
        // connection that was never made.
        assertEquals(LinkPhase.Reconnecting(laptop, 1, 1_000), phase)
        assertTrue(gatts.isEmpty())
        scheduler.advance(1_000)
        assertEquals(1, gatts.size)
        answer()
    }

    @Test
    fun aTryTheLaptopNeverAnswersIsGivenUpAndTriedAgain() {
        find()
        assertEquals(LinkPhase.Connecting(laptop), phase)
        val unanswered = gatts.single()
        scheduler.advance(BleLink.CONNECT_TIMEOUT_MS - 1)
        assertEquals(LinkPhase.Connecting(laptop), phase)
        scheduler.advance(1)
        assertEquals(LinkPhase.Reconnecting(laptop, 1, 1_000), phase)
        assertTrue(shadowOf(unanswered).isClosed)

        scheduler.advance(1_000)
        assertEquals(2, gatts.size)
        answer()
        // Answered, the try is not given up later.
        scheduler.advance(BleLink.CONNECT_TIMEOUT_MS * 3)
        assertTrue(phase is LinkPhase.Connected)
    }

    @Test
    fun turningBluetoothOffWhileConnectedStopsTryingUntilItIsBack() {
        find()
        answer()
        val connection = gatts.last()
        // Android may say the connection closed a moment before it says Bluetooth is going off.
        shadowOf(adapter).setState(BluetoothAdapter.STATE_TURNING_OFF)
        closed(22)
        assertEquals(LinkPhase.WaitingForBluetooth(laptop), phase)
        bluetooth(on = false)
        assertEquals(LinkPhase.WaitingForBluetooth(laptop), phase)
        assertTrue(shadowOf(connection).isClosed)

        // However long Bluetooth stays off, nothing is tried.
        scheduler.advance(10 * 60_000L)
        assertEquals(1, gatts.size)
        assertEquals(LinkPhase.WaitingForBluetooth(laptop), phase)

        bluetooth(on = true)
        assertEquals(2, gatts.size)
        answer()
    }

    @Test
    fun bluetoothOffIsNoticedEvenWhenAndroidNeverSaysTheConnectionClosed() {
        find()
        answer()
        bluetooth(on = false)
        assertEquals(LinkPhase.WaitingForBluetooth(laptop), phase)
        assertTrue(shadowOf(gatts.single()).isClosed)
        bluetooth(on = true)
        answer()
    }

    @Test
    fun disconnectWhileBluetoothIsOffMeansNothingReconnects() {
        find()
        answer()
        bluetooth(on = false)
        link.disconnect()
        assertEquals(LinkPhase.Off, phase)
        assertFalse(listeningToBluetooth())

        bluetooth(on = true)
        scheduler.advance(10 * 60_000L)
        assertEquals(LinkPhase.Off, phase)
        assertEquals(1, gatts.size)
    }

    @Test
    fun startingWithBluetoothOffSaysSoAndLooksOnceItIsOn() {
        shadowOf(adapter).setState(BluetoothAdapter.STATE_OFF)
        link.connect()
        assertEquals(LinkPhase.Unavailable(LinkPhase.Unavailable.Why.BLUETOOTH_OFF), phase)
        assertTrue(listeningToBluetooth())

        bluetooth(on = true)
        assertEquals(LinkPhase.Looking, phase)
        link.disconnect()
        assertFalse(listeningToBluetooth())
    }

    @Test
    fun theListenerIsRegisteredOnceAndGoneAfterClose() {
        find()
        answer()
        closed(8)
        bluetooth(on = false)
        bluetooth(on = true)
        assertEquals(1, shadowOf(context).registeredReceivers.count { it.intentFilter.hasAction(BluetoothAdapter.ACTION_STATE_CHANGED) })
        link.close()
        assertFalse(listeningToBluetooth())
    }

    private companion object {
        const val ADDRESS = "4C:2E:5E:11:A0:3B"
    }
}
