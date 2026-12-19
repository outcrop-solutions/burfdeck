package dev.burfdeck.remote.link

import android.os.Handler
import android.os.SystemClock

/**
 * The phone's [Scheduler]: tasks run on [handler]'s thread (the main thread), and time is
 * SystemClock.elapsedRealtime, which never jumps when the phone's clock is changed and keeps
 * counting while the phone sleeps, so the timing plan's clock stays right through both.
 */
class HandlerScheduler(private val handler: Handler) : Scheduler {
    override fun now(): Long = SystemClock.elapsedRealtime()

    override fun after(delayMs: Long, task: () -> Unit): () -> Unit {
        val runnable = Runnable(task)
        handler.postDelayed(runnable, delayMs)
        return { handler.removeCallbacks(runnable) }
    }
}
