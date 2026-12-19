package dev.burfdeck.remote.link

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Handler
import android.os.ParcelUuid
import dev.burfdeck.remote.protocol.Command
import dev.burfdeck.remote.protocol.FrameReader
import dev.burfdeck.remote.protocol.FrameWriter
import dev.burfdeck.remote.protocol.RemoteService
import dev.burfdeck.remote.session.Laptop
import dev.burfdeck.remote.session.LinkPhase
import dev.burfdeck.remote.session.LinkPort
import java.util.UUID

/**
 * The Bluetooth link to burfdeck on the laptop: finding it, connecting, pairing the first time,
 * and moving bytes (docs/remote.md, "Finding the laptop and connecting").
 *
 * The phone is the Bluetooth *central*: it scans for a laptop advertising burfdeck's service and
 * connects. Then, in this order, each request only after the last has answered (RequestQueue says
 * why): ask for packets of 517 bytes (the MTU), for the 2M radio mode and the fastest connection
 * interval, find the service, and subscribe to State and Pictures. Only then is the link
 * Connected and the session says `hello`; it must come after the MTU is granted, because burfdeck
 * learns the phone's packet size from the writes that follow.
 *
 * **Pairing.** burfdeck's characteristics need an encrypted, paired link, so the first subscribe
 * to a laptop the phone has never paired with is refused, and Android starts pairing by itself:
 * both screens show a six-digit number for the presenter to confirm. While that waits on a person,
 * the request is given two minutes rather than three seconds. Once Android says the two are
 * paired, the refused subscriptions are made again. A pairing the presenter turns down stops the
 * link with a reason, rather than reconnecting into the same question again and again.
 *
 * **After a drop**, the link connects again by itself, straight to the same laptop, waiting 1, 2,
 * 4, 8, 16 and then 30 seconds between tries, until it connects or the presenter presses
 * Disconnect. Nothing on the room's screen depends on the phone, so there is no hurry that would
 * justify draining the phone's battery with faster tries. A try counts as failed when Android
 * will not start it (`connectGatt` gives back nothing, as it does while Bluetooth is off) or when
 * the laptop has not answered within [CONNECT_TIMEOUT_MS]; either way the next try is booked.
 * Before both were counted, one try made while Bluetooth was off left the link waiting for an
 * answer that could never come, and the phone never reconnected (issue 269).
 *
 * **The phone's own Bluetooth.** While the link is wanted, it listens for Bluetooth being turned
 * off and on. Off, it stops trying, since no try can work, and says so
 * ([LinkPhase.WaitingForBluetooth]); on again, it connects to the same laptop at once, with the
 * wait between tries started afresh, rather than up to 30 seconds later. The listener is there
 * only while the link is wanted, so a phone that was told to disconnect does not reconnect when
 * Bluetooth comes back.
 *
 * Everything runs on the main thread: Android's Bluetooth callbacks arrive on a thread of their
 * own and are handed over through [handler] before touching anything here.
 *
 * The Bluetooth permissions are asked for by the activity before [connect]; every call below that
 * needs them is reached only after [connect] has checked they were given, hence MissingPermission.
 */
@SuppressLint("MissingPermission")
class BleLink(
    private val context: Context,
    private val handler: Handler,
    private val scheduler: Scheduler,
    private val events: Events,
    /**
     * Starts a connection to the laptop: Android's `connectGatt`, which gives back nothing when
     * Android will not start one. Replaced only in tests, which cannot make Android's give back
     * nothing.
     */
    private val startConnection: (BluetoothDevice, BluetoothGattCallback) -> BluetoothGatt? = { device, callback ->
        // Android 17 replaces this with a form taking BluetoothGattConnectionSettings, which
        // Android 13 to 16 do not have; this form still works on 17, and is the one the research
        // check connected with.
        @Suppress("DEPRECATION")
        device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
    },
) : LinkPort {
    interface Events {
        fun phase(phase: LinkPhase)
        fun message(text: String)
        fun pictureChunk(chunk: ByteArray)
        fun said(line: String)
    }

    private val manager = context.getSystemService(BluetoothManager::class.java)
    private val queue = RequestQueue(scheduler) { events.said(it) }
    private val writer = FrameWriter()
    private val reader = FrameReader()

    /**
     * True from Connect to Disconnect: whether to reconnect by itself after a drop. The phone's
     * Bluetooth is listened to only while this or [lookWhenOn] is true (watchBluetooth).
     */
    private var wanted = false
        set(value) {
            field = value
            watchBluetooth()
        }

    /**
     * The presenter asked to look for a laptop while Bluetooth was off, or it went off before a
     * laptop was picked: look as soon as it is on again. Not [wanted], because there is no laptop
     * yet to reconnect to, and because [connect] must still be able to start looking itself.
     */
    private var lookWhenOn = false
        set(value) {
            field = value
            watchBluetooth()
        }

    private var phase: LinkPhase = LinkPhase.Off

    private var scanning = false
    private val found = LinkedHashMap<String, Pair<Laptop, BluetoothDevice>>()
    private var stopLooking: () -> Unit = {}
    private var cancelReconnect: () -> Unit = {}
    private var attempt = 0

    /** Gives up a connection the laptop has not answered (see [open]); cancelled once it answers. */
    private var cancelConnectTimeout: () -> Unit = {}
    private var watchingBluetooth = false

    private var laptop: Laptop? = null
    private var device: BluetoothDevice? = null
    private var gatt: BluetoothGatt? = null
    private var mtu = RemoteService.SMALLEST_MTU
    private var commandCharacteristic: BluetoothGattCharacteristic? = null
    private var pointerCharacteristic: BluetoothGattCharacteristic? = null
    private val subscribed = mutableSetOf<UUID>()
    private val subscribing = mutableSetOf<UUID>()
    private var resubscribes = 0
    private var ready = false
    private var discovery: ServiceDiscovery? = null

    /** Whether this phone has been Connected to [laptop] since Connect was pressed. */
    private var wasConnected = false

    // ── What the app asks for ───────────────────────────────────────────────────────────────────

    /** Looks for a laptop offering burfdeck and connects; reconnects by itself from now on. */
    fun connect() {
        if (wanted && phase !is LinkPhase.Failed && phase !is LinkPhase.Choosing) return
        val adapter = manager?.adapter
        when {
            adapter == null -> return show(LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_BLUETOOTH))
            !permitted() -> return show(LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_PERMISSION))
            // The screen tells the presenter to turn Bluetooth on, and that the phone then looks
            // by itself: this is what makes that true, however Bluetooth is turned on.
            !adapter.isEnabled -> return lookOnceOn()
        }
        // Wanted first, so the listener for Bluetooth stays registered through the change.
        wanted = true
        lookWhenOn = false
        wasConnected = false
        attempt = 0
        look()
    }

    /** Connects to the laptop the presenter picked from the list of several. */
    fun choose(address: String) {
        val (picked, pickedDevice) = found[address] ?: return
        // Wanted first, so the listener for Bluetooth stays registered through the change.
        wanted = true
        lookWhenOn = false
        wasConnected = false
        attempt = 0
        open(picked, pickedDevice)
    }

    /** Disconnects, and stops reconnecting. */
    fun disconnect() {
        wanted = false
        lookWhenOn = false
        stopScan()
        cancelReconnect()
        drop()
        show(LinkPhase.Off)
    }

    /** The session heard an answer that will not change by asking again (RemoteSession says which). */
    override fun stop() = disconnect()

    /** The app is closing for good. */
    fun close() {
        disconnect()
        runCatching { context.unregisterReceiver(bondReceiver) }
    }

    override fun send(message: () -> Command) {
        if (!ready) return
        queue.enqueue(MessageRequest(message))
    }

    override fun pointer(packet: ByteArray) {
        if (!ready) return
        queue.pointer(object : Request("pointer", Answer.WRITE, quiet = true) {
            override fun start(): Started {
                val g = gatt ?: return Started.REFUSED
                val c = pointerCharacteristic ?: return Started.REFUSED
                return started(g.writeCharacteristic(c, packet, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE))
            }
        })
    }

    // ── Finding the laptop ──────────────────────────────────────────────────────────────────────

    private fun look() {
        val scanner = manager?.adapter?.bluetoothLeScanner ?: return lookOnceOn()
        found.clear()
        show(LinkPhase.Looking)
        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(RemoteService.SERVICE)).build()
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        scanning = true
        scanner.startScan(listOf(filter), settings, scanCallback)
        stopLooking = scheduler.after(SCAN_MS) {
            stopScan()
            if (found.isEmpty()) {
                wanted = false
                show(LinkPhase.Failed("No laptop is offering burfdeck. Is burfdeck open with a deck, and Bluetooth on?"))
            }
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            handler.post { foundOne(result) }
        }

        override fun onScanFailed(errorCode: Int) {
            handler.post {
                // A scan already stopped (Bluetooth went off, say) has nothing left to fail.
                if (!scanning) return@post
                stopScan()
                wanted = false
                show(LinkPhase.Failed("Android could not look for laptops (error $errorCode). Try again in a moment."))
            }
        }
    }

    private fun foundOne(result: ScanResult) {
        if (!scanning) return
        val address = result.device.address
        if (address in found) return
        val name = result.scanRecord?.deviceName ?: result.device.name ?: address
        found[address] = Laptop(address, name) to result.device
        events.said("found $name ($address) at ${result.rssi} dBm")
        if (found.size == 1) {
            // Wait a moment for a second laptop before deciding, so a phone near two laptops
            // running burfdeck lists both instead of connecting to whichever answered first.
            stopLooking()
            stopLooking = scheduler.after(GATHER_MS) { decide() }
        }
    }

    private fun decide() {
        stopScan()
        val laptops = found.values.toList()
        val again = laptops.firstOrNull { it.first.address == laptop?.address }
        when {
            again != null -> open(again.first, again.second)
            laptops.size == 1 -> open(laptops[0].first, laptops[0].second)
            else -> show(LinkPhase.Choosing(laptops.map { it.first }))
        }
    }

    private fun stopScan() {
        stopLooking()
        if (!scanning) return
        scanning = false
        runCatching { manager?.adapter?.bluetoothLeScanner?.stopScan(scanCallback) }
    }

    // ── Connecting ──────────────────────────────────────────────────────────────────────────────

    /**
     * One try at connecting to [to]. A try that cannot start, or that the laptop does not answer
     * within [CONNECT_TIMEOUT_MS], is counted as failed, and [dropped] books the next. Without
     * that, a try made while Bluetooth was off waited for an answer for ever (issue 269).
     */
    private fun open(to: Laptop, toDevice: BluetoothDevice) {
        stopScan()
        cancelReconnect()
        drop()
        laptop = to
        device = toDevice
        // A try booked before Bluetooth went off, or before Android said it had: no try can
        // work now, so wait for Bluetooth instead of failing over and over.
        if (!bluetoothOn()) return waitForBluetooth()
        show(LinkPhase.Connecting(to))
        events.said("connecting to ${to.name}")
        val opened = startConnection(toDevice, gattCallback)
            ?: return dropped("Android would not start a connection to the laptop")
        gatt = opened
        cancelConnectTimeout = scheduler.after(CONNECT_TIMEOUT_MS) {
            if (gatt === opened) dropped("the laptop did not answer within ${CONNECT_TIMEOUT_MS / 1000} seconds")
        }
    }

    /** Forgets the connection: every waiting request, and the half-read message. */
    private fun drop() {
        // The connection is forgotten before the waiting requests are dropped, so a request told
        // it was abandoned can tell a closed connection (nothing to do) from a timeout.
        val old = gatt
        gatt = null
        ready = false
        cancelConnectTimeout()
        cancelConnectTimeout = {}
        discovery?.cancel()
        discovery = null
        queue.clear()
        subscribed.clear()
        subscribing.clear()
        old?.let {
            runCatching { it.disconnect() }
            runCatching { it.close() }
        }
        commandCharacteristic = null
        pointerCharacteristic = null
    }

    /** The connection closed, or a try at one failed, for the reason [why]: try again by itself. */
    private fun dropped(why: String) {
        events.said(why)
        drop()
        val to = laptop
        val toDevice = device
        if (!wanted || to == null || toDevice == null || phase is LinkPhase.Failed) {
            if (phase !is LinkPhase.Failed) show(LinkPhase.Off)
            return
        }
        // Android may close the connection a moment before it says Bluetooth is going off.
        if (!bluetoothOn()) return waitForBluetooth()
        attempt++
        val wait = minOf(MAX_BACKOFF_MS, 1000L shl minOf(attempt - 1, 5))
        show(LinkPhase.Reconnecting(to, attempt, wait))
        cancelReconnect = scheduler.after(wait) { if (wanted) open(to, toDevice) }
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            handler.post {
                if (g !== gatt) return@post
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    began()
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
                    dropped("disconnected (status $status)")
                }
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, granted: Int, status: Int) {
            handler.post {
                if (g !== gatt) return@post
                if (status == BluetoothGatt.GATT_SUCCESS) mtu = granted
                events.said("MTU $granted (status $status)")
                queue.answered(Answer.MTU, status)
            }
        }

        override fun onPhyUpdate(g: BluetoothGatt, txPhy: Int, rxPhy: Int, status: Int) {
            handler.post {
                if (g !== gatt) return@post
                events.said("radio: send ${phy(txPhy)}, receive ${phy(rxPhy)}")
                queue.answered(Answer.PHY, status)
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            handler.post { if (g === gatt) queue.answered(Answer.DISCOVERY, status) }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            handler.post { if (g === gatt) queue.answered(Answer.DESCRIPTOR, status) }
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            handler.post { if (g === gatt) queue.answered(Answer.WRITE, status) }
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
            val uuid = characteristic.uuid
            handler.post {
                if (g !== gatt) return@post
                when (uuid) {
                    RemoteService.STATE -> reader.accept(value)?.let { events.message(it) }
                    RemoteService.PICTURES -> events.pictureChunk(value)
                }
            }
        }
    }

    /** Connected: the requests that set the link up, in the contract's order. */
    private fun began() {
        cancelConnectTimeout()
        cancelConnectTimeout = {}
        events.said("connected")
        mtu = RemoteService.SMALLEST_MTU
        writer.reset()
        reader.reset()
        resubscribes = 0
        queue.open()
        queue.enqueue(simple("MTU", Answer.MTU) { it.requestMtu(RemoteService.WANTED_MTU) })
        queue.enqueue(object : Request("2M radio", Answer.PHY, timeoutMs = PHY_TIMEOUT_MS) {
            override fun start(): Started {
                val g = gatt ?: return Started.REFUSED
                g.setPreferredPhy(BluetoothDevice.PHY_LE_2M_MASK, BluetoothDevice.PHY_LE_2M_MASK, BluetoothDevice.PHY_OPTION_NO_PREFERRED)
                return Started.WAITING
            }
        })
        // Android gives no answer to this one, so it finishes as soon as it is asked.
        queue.enqueue(object : Request("fastest interval", Answer.WRITE) {
            override fun start(): Started {
                val granted = gatt?.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH) ?: false
                events.said("fastest connection interval: ${if (granted) "asked" else "refused"}")
                return Started.DONE
            }
        })
        discovery = ServiceDiscovery(
            queue,
            scheduler,
            object : DiscoveryPort {
                override fun discover() = gatt?.discoverServices() == true

                override fun forget() = gatt?.let(::forgetServices) ?: false

                override fun hasService(): Boolean {
                    val service = gatt?.getService(RemoteService.SERVICE)
                    commandCharacteristic = service?.getCharacteristic(RemoteService.COMMAND)
                    pointerCharacteristic = service?.getCharacteristic(RemoteService.POINTER)
                    return service != null && commandCharacteristic != null && pointerCharacteristic != null
                }
            },
            found = {
                subscribe(RemoteService.STATE)
                subscribe(RemoteService.PICTURES)
            },
            missing = {
                // Reconnecting to a laptop this phone was connected to, the service can be
                // missing for a moment while burfdeck opens its next deck: that is worth trying
                // again. The first time, it means the laptop is not running a burfdeck this app
                // can talk to.
                if (wasConnected) {
                    dropped("burfdeck's service is missing for now")
                } else {
                    fail("This laptop does not offer burfdeck's remote service as this app knows it. Is burfdeck up to date?")
                }
            },
            unanswered = { if (gatt != null) fail("The laptop did not list its Bluetooth services.") },
            log = { events.said(it) },
        ).also { it.start() }
    }

    /**
     * Makes Android forget the laptop's services it remembers, through BluetoothGatt's `refresh`.
     * Android has it but leaves it out of the interface apps are given, so it is reached by name,
     * and anything that goes wrong (a later Android without it, or one that refuses) is taken as
     * "could not", never as a crash. ServiceDiscovery says why it is needed.
     */
    private fun forgetServices(g: BluetoothGatt): Boolean = runCatching {
        g.javaClass.getMethod("refresh").invoke(g) as? Boolean ?: false
    }.getOrDefault(false)

    private fun subscribe(uuid: UUID) {
        if (uuid in subscribed || uuid in subscribing) return
        subscribing += uuid
        queue.enqueue(object : Request("subscribing", Answer.DESCRIPTOR, timeoutMs = SUBSCRIBE_TIMEOUT_MS) {
            override fun start(): Started {
                val g = gatt ?: return Started.REFUSED
                val c = g.getService(RemoteService.SERVICE)?.getCharacteristic(uuid) ?: return Started.REFUSED
                val d = c.getDescriptor(RemoteService.NOTIFICATIONS_DESCRIPTOR) ?: return Started.REFUSED
                g.setCharacteristicNotification(c, true)
                return started(g.writeDescriptor(d, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE))
            }

            override fun answered(status: Int): Boolean {
                subscribing -= uuid
                when {
                    status == BluetoothGatt.GATT_SUCCESS -> {
                        subscribed += uuid
                        if (subscribed.size == 2) connected()
                    }
                    status in NOT_PAIRED -> notPaired(uuid)
                    else -> fail("The laptop refused this phone's subscription (status $status).")
                }
                return true
            }

            override fun abandoned() {
                subscribing -= uuid
            }
        })
    }

    private fun connected() {
        if (ready) return
        val to = laptop ?: return
        ready = true
        wasConnected = true
        attempt = 0
        show(LinkPhase.Connected(to, mtu))
    }

    /**
     * A subscription was refused because the phone and laptop are not paired. Android has
     * usually started pairing already; if not, it is started here. When they are paired already
     * (the answer and Android's news of the pairing crossed), the subscription is simply made
     * again, a few times at most, so a laptop that keeps refusing does not loop for ever.
     */
    private fun notPaired(uuid: UUID) {
        val d = device ?: return
        when (d.bondState) {
            BluetoothDevice.BOND_BONDED -> if (resubscribes++ < MAX_RESUBSCRIBES) {
                subscribe(uuid)
            } else {
                fail("The laptop keeps refusing this phone although they are paired. Remove the pairing on both and connect again.")
            }
            BluetoothDevice.BOND_BONDING -> pairing()
            else -> {
                pairing()
                if (!d.createBond()) fail("Android would not start pairing with the laptop.")
            }
        }
    }

    private fun pairing() {
        laptop?.let { show(LinkPhase.Pairing(it)) }
        queue.extend(PAIRING_TIMEOUT_MS)
    }

    private val bondReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            val changed = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java) ?: return
            if (changed.address != device?.address || gatt == null) return
            val now = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)
            val before = intent.getIntExtra(BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE, BluetoothDevice.ERROR)
            events.said("pairing: $before → $now")
            when (now) {
                BluetoothDevice.BOND_BONDING -> pairing()
                BluetoothDevice.BOND_BONDED -> {
                    laptop?.let { if (!ready) show(LinkPhase.Connecting(it)) }
                    subscribe(RemoteService.STATE)
                    subscribe(RemoteService.PICTURES)
                }
                BluetoothDevice.BOND_NONE -> if (before == BluetoothDevice.BOND_BONDING) {
                    fail("The pairing was not confirmed. Press Connect to try again, and confirm the same number on the phone and the laptop.")
                }
            }
        }
    }

    init {
        // Registered here, after bondReceiver above is made: Kotlin sets properties up in order.
        // A protected broadcast, which only Android's Bluetooth service can send, so exporting
        // the receiver lets no other app reach it.
        context.registerReceiver(bondReceiver, IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED), null, handler, Context.RECEIVER_EXPORTED)
    }

    // ── The phone's own Bluetooth ───────────────────────────────────────────────────────────────

    /**
     * Listens for Bluetooth being turned off and on while the link has something to do then: a
     * laptop to reconnect to ([wanted]) or a laptop to look for ([lookWhenOn]). Called whenever
     * either changes; it registers or unregisters only when that changes, so the receiver is
     * never registered twice or left behind after Disconnect or [close].
     */
    private fun watchBluetooth() {
        val should = wanted || lookWhenOn
        if (should == watchingBluetooth) return
        watchingBluetooth = should
        if (should) {
            // A protected broadcast, which only Android's Bluetooth service can send, as the
            // pairing one below is. Android 12 and later deliver it only to an app holding
            // BLUETOOTH_CONNECT, which connect() has checked before anything here is wanted.
            context.registerReceiver(bluetoothReceiver, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), null, handler, Context.RECEIVER_EXPORTED)
        } else {
            runCatching { context.unregisterReceiver(bluetoothReceiver) }
        }
    }

    private val bluetoothReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
                // Turning off as well as off: the connection is already going, and a try made in
                // between would only fail.
                BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> bluetoothWentOff()
                BluetoothAdapter.STATE_ON -> bluetoothCameOn()
            }
        }
    }

    private fun bluetoothWentOff() {
        if (!wanted) return
        events.said("Bluetooth went off on this phone")
        stopScan()
        cancelReconnect()
        drop()
        when (phase) {
            // No laptop picked yet: look again from the start once Bluetooth is back.
            LinkPhase.Looking, is LinkPhase.Choosing -> lookOnceOn()
            else -> waitForBluetooth()
        }
    }

    private fun bluetoothCameOn() {
        if (phase is LinkPhase.WaitingForBluetooth || lookWhenOn) events.said("Bluetooth is on again")
        // The permission is checked again before Bluetooth is used: an app may not take it for
        // granted that what was allowed at Connect still is.
        if ((wanted || lookWhenOn) && !permitted()) {
            wanted = false
            lookWhenOn = false
            return show(LinkPhase.Unavailable(LinkPhase.Unavailable.Why.NO_PERMISSION))
        }
        val to = laptop
        val toDevice = device
        when {
            wanted && phase is LinkPhase.WaitingForBluetooth && to != null && toDevice != null -> {
                // Straight away, and counted as a first try, since every earlier one failed only
                // because Bluetooth was off.
                attempt = 0
                open(to, toDevice)
            }
            lookWhenOn -> connect()
        }
    }

    /**
     * Bluetooth is off with a laptop to go back to: no tries until it is on again. The laptop is
     * kept, so [bluetoothCameOn] reconnects to it, and so is what the phone last showed.
     */
    private fun waitForBluetooth() {
        cancelReconnect()
        attempt = 0
        val to = laptop ?: return lookOnceOn()
        show(LinkPhase.WaitingForBluetooth(to))
    }

    /** Bluetooth is off before a laptop was picked: say so, and look once it is on. */
    private fun lookOnceOn() {
        lookWhenOn = true
        wanted = false
        show(LinkPhase.Unavailable(LinkPhase.Unavailable.Why.BLUETOOTH_OFF))
    }

    private fun bluetoothOn() = manager?.adapter?.isEnabled == true

    /** Stops for good, with a reason the presenter must act on. */
    private fun fail(reason: String) {
        events.said(reason)
        wanted = false
        cancelReconnect()
        show(LinkPhase.Failed(reason))
        drop()
    }

    // ── Writing ─────────────────────────────────────────────────────────────────────────────────

    /**
     * One JSON message written to Command, frame after frame, each with a response. All its
     * frames go as one request, so no other request can come between two frames of a message,
     * and the message is numbered when its first frame goes, so numbers follow the order messages
     * reach the laptop.
     */
    private inner class MessageRequest(private val message: () -> Command) : Request("command", Answer.WRITE) {
        private var frames: List<ByteArray> = emptyList()
        private var next = 0

        override fun start(): Started {
            frames = writer.frames(message().encode(), mtu)
            next = 0
            return writeNext()
        }

        override fun answered(status: Int): Boolean {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                // 8 is burfdeck refusing a command from a phone it has not allowed.
                events.said("burfdeck refused a command (status $status)")
                return true
            }
            if (next >= frames.size) return true
            return writeNext() != Started.WAITING
        }

        private fun writeNext(): Started {
            val g = gatt ?: return Started.REFUSED
            val c = commandCharacteristic ?: return Started.REFUSED
            return started(g.writeCharacteristic(c, frames[next++], BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT))
        }
    }

    private fun simple(name: String, answer: Answer, ask: (BluetoothGatt) -> Boolean) = object : Request(name, answer) {
        override fun start(): Started = if (gatt?.let(ask) == true) Started.WAITING else Started.REFUSED
    }

    private fun started(status: Int) = if (status == BluetoothStatusCodes.SUCCESS) Started.WAITING else Started.REFUSED

    private fun show(next: LinkPhase) {
        phase = next
        events.phase(next)
    }

    private fun permitted() = listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        .all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    private fun phy(value: Int) = when (value) {
        BluetoothDevice.PHY_LE_2M -> "2M"
        BluetoothDevice.PHY_LE_1M -> "1M"
        BluetoothDevice.PHY_LE_CODED -> "coded"
        else -> value.toString()
    }

    companion object {
        /** How long to look for a laptop before saying none was found. */
        const val SCAN_MS = 15_000L

        /** After the first laptop is found, how long to wait for a second before deciding. */
        const val GATHER_MS = 1_500L

        const val MAX_BACKOFF_MS = 30_000L

        /**
         * How long a try at connecting may go unanswered before it counts as failed. Android's
         * own limit on a direct connection is about 30 seconds, and it may never answer at all
         * when Bluetooth goes off in between; a laptop in the same room answers within a second
         * or two, so 10 seconds gives a slow one room without leaving the presenter waiting long.
         */
        const val CONNECT_TIMEOUT_MS = 10_000L

        /** Some phones never answer the 2M request when the radio already runs at 2M. */
        const val PHY_TIMEOUT_MS = 1_500L

        /** Subscribing may start pairing, which first waits for Android to bring its question up. */
        const val SUBSCRIBE_TIMEOUT_MS = 30_000L

        /** Pairing waits on a person comparing a six-digit number on two screens. */
        const val PAIRING_TIMEOUT_MS = 120_000L

        const val MAX_RESUBSCRIBES = 3

        /**
         * The answers that mean "pair first": insufficient authentication (5), insufficient
         * encryption (15), and Android's own authentication failure (137).
         */
        val NOT_PAIRED = setOf(5, 15, 137)
    }
}
