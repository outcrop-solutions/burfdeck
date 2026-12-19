package dev.burfdeck.remote.link

/** A [Scheduler] whose clock the test moves by hand, so timeouts are tested without waiting. */
class ManualScheduler : Scheduler {
    private var time = 0L
    private val tasks = mutableListOf<Pair<Long, () -> Unit>>()

    override fun now() = time

    override fun after(delayMs: Long, task: () -> Unit): () -> Unit {
        val entry = (time + delayMs) to task
        tasks += entry
        return { tasks.remove(entry) }
    }

    /** Moves the clock on by [ms], running every task that comes due, in order. */
    fun advance(ms: Long) {
        val until = time + ms
        while (true) {
            val due = tasks.filter { it.first <= until }.minByOrNull { it.first } ?: break
            tasks.remove(due)
            time = due.first
            due.second()
        }
        time = until
    }
}
