package dev.burfdeck.remote.link

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RequestQueueTest {
    private val scheduler = ManualScheduler()
    private val started = mutableListOf<String>()
    private val abandoned = mutableListOf<String>()
    private val queue = RequestQueue(scheduler).apply { open() }

    private fun request(name: String, answer: Answer = Answer.WRITE, result: Started = Started.WAITING, steps: Int = 1) =
        object : Request(name, answer) {
            var left = steps
            override fun start(): Started {
                started += name
                return result
            }

            override fun answered(status: Int): Boolean {
                left--
                if (left > 0) started += "$name again"
                return left == 0
            }

            override fun abandoned() {
                abandoned += name
            }
        }

    @Test
    fun oneRequestAtATime() {
        queue.enqueue(request("a"))
        queue.enqueue(request("b"))
        assertEquals(listOf("a"), started)
        queue.answered(Answer.WRITE, 0)
        assertEquals(listOf("a", "b"), started)
        queue.answered(Answer.WRITE, 0)
        assertFalse(queue.busy)
    }

    @Test
    fun aRequestWithNoAnswerTimesOutAndTheQueueMovesOn() {
        queue.enqueue(request("a"))
        queue.enqueue(request("b"))
        scheduler.advance(Request.DEFAULT_TIMEOUT_MS - 1)
        assertEquals(listOf("a"), started)
        scheduler.advance(1)
        assertEquals(listOf("a", "b"), started)
        assertEquals(listOf("a"), abandoned)
    }

    @Test
    fun anAnswerOfAnotherKindDoesNotFinishTheRequest() {
        queue.enqueue(request("mtu", Answer.MTU))
        queue.enqueue(request("b"))
        // A late write answer, from a request that already timed out, must not finish the MTU request.
        queue.answered(Answer.WRITE, 0)
        assertEquals(listOf("mtu"), started)
        queue.answered(Answer.MTU, 0)
        assertEquals(listOf("mtu", "b"), started)
    }

    @Test
    fun aRequestOfSeveralStepsHoldsTheQueueUntilItsLast() {
        queue.enqueue(request("message", steps = 3))
        queue.enqueue(request("b"))
        queue.answered(Answer.WRITE, 0)
        queue.answered(Answer.WRITE, 0)
        assertEquals(listOf("message", "message again", "message again"), started)
        queue.answered(Answer.WRITE, 0)
        assertEquals("b", started.last())
    }

    @Test
    fun eachStepGetsItsOwnTimeout() {
        queue.enqueue(request("message", steps = 2))
        scheduler.advance(2_000)
        queue.answered(Answer.WRITE, 0)
        scheduler.advance(2_000)
        assertTrue(abandoned.isEmpty())
        scheduler.advance(1_000)
        assertEquals(listOf("message"), abandoned)
    }

    @Test
    fun requestsAnsweredAtOnceOrRefusedDoNotHoldTheQueue() {
        queue.enqueue(request("priority", result = Started.DONE))
        queue.enqueue(request("refused", result = Started.REFUSED))
        queue.enqueue(request("c"))
        assertEquals(listOf("priority", "refused", "c"), started)
        assertEquals(listOf("refused"), abandoned)
    }

    @Test
    fun theNewestPointerPacketWins() {
        queue.enqueue(request("command"))
        queue.pointer(request("pointer 1"))
        queue.pointer(request("pointer 2"))
        queue.pointer(request("pointer 3"))
        queue.answered(Answer.WRITE, 0)
        queue.answered(Answer.WRITE, 0)
        assertEquals(listOf("command", "pointer 3"), started)
        assertFalse(queue.busy)
    }

    @Test
    fun aPointerPacketGoesAheadOfCommandsButNeverTwiceWhileOneWaits() {
        queue.enqueue(request("first"))
        queue.enqueue(request("command"))
        queue.pointer(request("pointer 1"))
        queue.answered(Answer.WRITE, 0) // first done: the pointer goes ahead of the command
        queue.pointer(request("pointer 2"))
        queue.answered(Answer.WRITE, 0) // pointer 1 done: the command's turn, though pointer 2 waits
        queue.answered(Answer.WRITE, 0) // command done
        assertEquals(listOf("first", "pointer 1", "command", "pointer 2"), started)
    }

    @Test
    fun pointerPacketsFollowEachOtherWhenNothingElseWaits() {
        queue.pointer(request("pointer 1"))
        queue.pointer(request("pointer 2"))
        queue.answered(Answer.WRITE, 0)
        assertEquals(listOf("pointer 1", "pointer 2"), started)
    }

    @Test
    fun pairingGivesTheWaitingRequestLonger() {
        queue.enqueue(request("subscribe", Answer.DESCRIPTOR))
        scheduler.advance(2_000)
        queue.extend(120_000)
        scheduler.advance(100_000)
        assertTrue(abandoned.isEmpty())
        queue.answered(Answer.DESCRIPTOR, 0)
        assertFalse(queue.busy)
    }

    @Test
    fun aClosedConnectionDropsEverythingAndWaitsToOpenAgain() {
        queue.enqueue(request("a"))
        queue.enqueue(request("b"))
        queue.pointer(request("pointer"))
        queue.clear()
        assertEquals(listOf("a", "b"), abandoned)
        assertEquals(0, queue.queued)
        queue.enqueue(request("later"))
        assertEquals(listOf("a"), started)
        queue.open()
        assertEquals(listOf("a", "later"), started)
        // The dropped request's timeout does not fire into the new connection.
        scheduler.advance(Request.DEFAULT_TIMEOUT_MS - 1)
        assertEquals(listOf("a", "b"), abandoned)
    }
}
