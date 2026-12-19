package dev.burfdeck.remote.link

import org.junit.Assert.assertEquals
import org.junit.Test

class ServiceDiscoveryTest {
    private val scheduler = ManualScheduler()
    private val queue = RequestQueue(scheduler).apply { open() }
    private val said = mutableListOf<String>()

    /** Stands in for Android: answers "listed" from [lists], one per request, in order. */
    private inner class Laptop(vararg lists: Boolean, val canForget: Boolean = true) : DiscoveryPort {
        private val answers = ArrayDeque(lists.toList())
        private var now = false

        override fun discover(): Boolean {
            said += "discover"
            now = answers.removeFirstOrNull() ?: false
            return true
        }

        override fun forget(): Boolean {
            said += "forget"
            return canForget
        }

        override fun hasService() = now
    }

    private fun discovery(port: DiscoveryPort) = ServiceDiscovery(
        queue,
        scheduler,
        port,
        found = { said += "found" },
        missing = { said += "missing" },
        unanswered = { said += "unanswered" },
    )

    /** Android answers the request waiting. */
    private fun listed() = queue.answered(Answer.DISCOVERY, 0)

    @Test
    fun aServiceListedAtOnceIsFoundWithNoRetry() {
        discovery(Laptop(true)).start()
        listed()
        assertEquals(listOf("discover", "found"), said)
    }

    @Test
    fun aServiceMissingFromAndroidsRememberedListIsFoundAfterForgettingIt() {
        discovery(Laptop(false, true)).start()
        listed()
        assertEquals(listOf("discover", "forget"), said)
        // Nothing more until Android has had time to forget.
        scheduler.advance(ServiceDiscovery.FORGET_WAIT_MS - 1)
        assertEquals(listOf("discover", "forget"), said)
        scheduler.advance(1)
        assertEquals(listOf("discover", "forget", "discover"), said)
        listed()
        assertEquals(listOf("discover", "forget", "discover", "found"), said)
    }

    @Test
    fun aServiceStillMissingAfterOneRetryIsMissing() {
        discovery(Laptop(false, false)).start()
        listed()
        scheduler.advance(ServiceDiscovery.FORGET_WAIT_MS)
        listed()
        assertEquals(listOf("discover", "forget", "discover", "missing"), said)
        scheduler.advance(10_000)
        assertEquals(4, said.size)
    }

    @Test
    fun itAsksAgainEvenWhenAndroidWillNotForget() {
        discovery(Laptop(false, true, canForget = false)).start()
        listed()
        scheduler.advance(ServiceDiscovery.FORGET_WAIT_MS)
        listed()
        assertEquals(listOf("discover", "forget", "discover", "found"), said)
    }

    @Test
    fun theRetryGoesThroughTheQueueBehindARequestAlreadyWaiting() {
        discovery(Laptop(false, true)).start()
        val other = object : Request("command", Answer.WRITE) {
            override fun start(): Started {
                said += "command"
                return Started.WAITING
            }
        }
        queue.enqueue(other)
        listed()
        // The command was waiting before the retry was asked for, so it goes first.
        assertEquals(listOf("discover", "command"), said)
        queue.answered(Answer.WRITE, 0)
        assertEquals(listOf("discover", "command", "forget"), said)
    }

    @Test
    fun aClosedConnectionStopsTheRetry() {
        val discovery = discovery(Laptop(false, true))
        discovery.start()
        listed()
        discovery.cancel()
        queue.clear()
        queue.open() // the next connection
        scheduler.advance(ServiceDiscovery.FORGET_WAIT_MS)
        assertEquals(listOf("discover", "forget"), said)
    }

    @Test
    fun aListingThatNeverAnswersIsSaid() {
        discovery(Laptop(true)).start()
        scheduler.advance(Request.DEFAULT_TIMEOUT_MS)
        assertEquals(listOf("discover", "unanswered"), said)
    }
}
