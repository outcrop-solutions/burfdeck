package dev.burfdeck.remote.link

/** What [ServiceDiscovery] needs from Android's connection to the laptop. */
interface DiscoveryPort {
    /** Asks Android to list the laptop's services; false when Android refused at once. */
    fun discover(): Boolean

    /**
     * Throws away the list of the laptop's services Android remembers from earlier connections,
     * so the next [discover] asks the laptop afresh. False when this Android cannot.
     */
    fun forget(): Boolean

    /** Whether the list Android has now holds burfdeck's service with all its characteristics. */
    fun hasService(): Boolean
}

/**
 * Finds burfdeck's service on the laptop, through [queue] like every other Bluetooth request.
 *
 * Android remembers each laptop's list of services from the last time it connected, and on a
 * paired laptop it can answer a request to list them from that memory instead of asking the
 * laptop. So a phone that once connected to the laptop while burfdeck was not running is told,
 * later, that burfdeck's service is not there, though it is: seen on a real phone, and cleared only
 * by turning the phone's Bluetooth off and on. Telling the presenter that burfdeck is missing, or
 * out of date, would then be wrong and leave them stuck.
 *
 * So when the service is missing, the remembered list is thrown away once (Android's own `refresh`,
 * which apps may call but which is not in its published interface), and after a short wait, which
 * gives Android time to finish forgetting, the laptop is asked again. Only if the service is still
 * missing then does [missing] run. Once only: a laptop that really has no burfdeck would otherwise
 * be asked for ever.
 *
 * A new ServiceDiscovery is made for each connection; [cancel] stops one whose connection closed
 * during the wait.
 */
class ServiceDiscovery(
    private val queue: RequestQueue,
    private val scheduler: Scheduler,
    private val port: DiscoveryPort,
    /** The service and its characteristics are there. */
    private val found: () -> Unit,
    /** Still missing after the one retry. */
    private val missing: () -> Unit,
    /** Android never answered a request to list the services. */
    private val unanswered: () -> Unit,
    private val log: (String) -> Unit = {},
) {
    private var retried = false
    private var cancelled = false
    private var cancelWait: () -> Unit = {}

    fun start() = queue.enqueue(listing())

    fun cancel() {
        cancelled = true
        cancelWait()
    }

    private fun listing() = object : Request("finding the service", Answer.DISCOVERY) {
        override fun start(): Started = if (port.discover()) Started.WAITING else Started.REFUSED

        override fun answered(status: Int): Boolean {
            if (port.hasService()) {
                found()
            } else if (!retried) {
                retried = true
                retry()
            } else {
                missing()
            }
            return true
        }

        override fun abandoned() {
            if (!cancelled) unanswered()
        }
    }

    private fun retry() {
        log("burfdeck's service is not in Android's list; asking the laptop afresh")
        queue.enqueue(object : Request("forgetting the laptop's services", Answer.DISCOVERY) {
            // Android gives no answer to this one, so it finishes as soon as it is asked.
            override fun start(): Started {
                if (!port.forget()) log("Android would not forget the laptop's services; asking again anyway")
                cancelWait = scheduler.after(FORGET_WAIT_MS) { if (!cancelled) queue.enqueue(listing()) }
                return Started.DONE
            }
        })
    }

    companion object {
        /**
         * How long to wait after forgetting before asking again. Android forgets on a thread of its
         * own and says nothing when done; half a second is the wait commonly used for this.
         */
        const val FORGET_WAIT_MS = 500L
    }
}
