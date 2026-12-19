package dev.burfdeck.remote.link

/**
 * Runs code later. On the phone it is a Handler on the main thread; in the tests, a clock the
 * test moves by hand, so a timeout can be tested without waiting for it.
 */
interface Scheduler {
    fun now(): Long

    /** Runs [task] after [delayMs]; the returned function cancels it if it has not run. */
    fun after(delayMs: Long, task: () -> Unit): () -> Unit
}

/** Which of Android's Bluetooth callbacks answers a request. */
enum class Answer {
    /** onMtuChanged */
    MTU,

    /** onPhyUpdate */
    PHY,

    /** onServicesDiscovered */
    DISCOVERY,

    /** onDescriptorWrite: subscribing */
    DESCRIPTOR,

    /** onCharacteristicWrite: a frame on Command, or a pointer packet */
    WRITE,
}

/** What happened when a request was started. */
enum class Started {
    /** Android took it; its answer comes in a callback. */
    WAITING,

    /** Android took it and gives no answer (asking for the fastest connection interval). */
    DONE,

    /** Android refused it at once. */
    REFUSED,
}

/**
 * One Bluetooth request. [start] asks Android; the answer arrives later through
 * [RequestQueue.answered]. A request may take several steps, each with its own answer (a message
 * written as several frames): [answered] returns true when the whole request is done, or false
 * when it has started its next step and is waiting again.
 */
abstract class Request(
    val name: String,
    val answer: Answer,
    val timeoutMs: Long = DEFAULT_TIMEOUT_MS,
    /** Not logged when refused: a pointer packet now and then refused is expected and harmless. */
    val quiet: Boolean = false,
) {
    abstract fun start(): Started

    open fun answered(status: Int): Boolean = true

    /** No answer came in time, or the connection closed with the request still waiting. */
    open fun abandoned() {}

    companion object {
        /**
         * How long a request may wait for its answer. Android answers in milliseconds; three
         * seconds means the answer is not coming, as happens when a request crosses a dropped
         * connection, and the queue must move on rather than stop for good.
         */
        const val DEFAULT_TIMEOUT_MS = 3_000L
    }
}

/**
 * Sends Bluetooth requests one at a time.
 *
 * Android drops a second Bluetooth request started before the first has answered, without saying
 * so, so a phone that wrote a command while its last pointer packet was still on its way would
 * lose the command. Every request therefore goes through this one queue and starts only after the
 * last has answered, or after its [Request.timeoutMs] has passed with no answer.
 *
 * Pointer packets are different from everything else: a position is out of date 16 ms later. So
 * there is one place for the next pointer packet rather than a line of them, and a newer packet
 * replaces one not yet sent; the newest position is always the next to go. It goes ahead of other
 * requests, since a late position is a stutter on the room's screen, but never twice in a row
 * while another request waits, so 60 positions a second cannot hold a command up indefinitely.
 *
 * Everything here runs on one thread (the main thread on the phone): Android's callbacks are
 * handed to that thread before reaching [answered].
 */
class RequestQueue(private val scheduler: Scheduler, private val log: (String) -> Unit = {}) {
    private val waiting = ArrayDeque<Request>()
    private var pointer: Request? = null
    private var current: Request? = null
    private var cancelTimeout: () -> Unit = {}
    private var lastWasPointer = false

    /** False while the connection is not ready for requests; they wait until [open]. */
    private var open = false

    val busy: Boolean get() = current != null

    /** Requests not yet started, pointer packet included; for tests and the debug screen. */
    val queued: Int get() = waiting.size + (if (pointer != null) 1 else 0)

    fun open() {
        open = true
        pump()
    }

    fun enqueue(request: Request) {
        waiting.addLast(request)
        pump()
    }

    /** The next pointer packet, replacing one not yet sent. */
    fun pointer(request: Request) {
        pointer = request
        pump()
    }

    /**
     * Android answered with [answer] and [status]. An answer of a different kind from the request
     * waiting is a late answer to one that already timed out, and is ignored, so it cannot finish
     * the wrong request.
     */
    fun answered(answer: Answer, status: Int) {
        val request = current ?: return
        if (request.answer != answer) return
        cancelTimeout()
        if (request.answered(status)) {
            current = null
            pump()
        } else {
            armTimeout(request)
        }
    }

    /**
     * Gives the request waiting longer, from now. Used while Android pairs with the laptop, which
     * waits on the presenter confirming a number on two screens.
     */
    fun extend(timeoutMs: Long) {
        val request = current ?: return
        cancelTimeout()
        armTimeout(request, timeoutMs)
    }

    /** The connection closed: every request is dropped, and the queue waits for [open] again. */
    fun clear() {
        open = false
        cancelTimeout()
        val dropped = listOfNotNull(current) + waiting
        current = null
        pointer = null
        waiting.clear()
        lastWasPointer = false
        dropped.forEach { it.abandoned() }
    }

    private fun pump() {
        while (open && current == null) {
            val request = takeNext() ?: return
            current = request
            when (request.start()) {
                Started.WAITING -> {
                    armTimeout(request)
                    return
                }
                Started.DONE -> current = null
                Started.REFUSED -> {
                    if (!request.quiet) log("${request.name} was refused by Android")
                    current = null
                    request.abandoned()
                }
            }
        }
    }

    private fun takeNext(): Request? {
        val next = pointer
        if (next != null && (!lastWasPointer || waiting.isEmpty())) {
            pointer = null
            lastWasPointer = true
            return next
        }
        lastWasPointer = false
        return waiting.removeFirstOrNull()
    }

    private fun armTimeout(request: Request, timeoutMs: Long = request.timeoutMs) {
        cancelTimeout = scheduler.after(timeoutMs) {
            if (current === request) {
                log("${request.name} got no answer in ${timeoutMs / 1000} s; going on")
                current = null
                request.abandoned()
                pump()
            }
        }
    }
}
