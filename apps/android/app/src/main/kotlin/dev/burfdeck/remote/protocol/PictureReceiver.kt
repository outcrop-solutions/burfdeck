package dev.burfdeck.remote.protocol

import java.io.ByteArrayOutputStream

/**
 * Joins the chunks arriving on Pictures back into one JPEG per slide (docs/remote.md, "Slide
 * pictures").
 *
 * A chunk is a 4-byte header, then part of a JPEG. The header names the slide (2 bytes) and the
 * chunk's place in that slide's picture (the low 15 bits of the next 2 bytes), with the top bit
 * set on the picture's last chunk; both lowest byte first. Naming the slide in every chunk, rather
 * than counting chunks across the whole set, is what lets burfdeck send the slide on show first
 * wherever the presenter is.
 *
 * burfdeck always finishes one picture before starting the next, so a chunk for another slide, or
 * a chunk out of its place, means the picture being built lost a chunk. Its part is thrown away
 * and the picture asked for again with `picture-again`, once, rather than left half-drawn. The
 * same happens when a picture stops arriving part-way ([stalled]).
 *
 * A picture whose chunks all arrived can still be damaged: on a paired Pixel 10 Pro, Bluetooth
 * cut 2 bytes off every chunk, and every picture was saved broken and shown as a placeholder. So
 * a finished picture is kept only when [JpegCheck] finds it whole. One that is not is thrown away
 * and asked for once more; if the second copy is damaged too, the slide is given up on for this
 * set, since asking again and again would only fill the link with pictures that break the same
 * way, ahead of the slides that might arrive whole.
 *
 * A chunk shorter than the one before it, before a picture's last, is not taken as damage:
 * burfdeck makes its chunks smaller part-way through a picture when a phone with a smaller link
 * joins, and the Bluetooth cutting seen on the Pixel made every chunk the same length, so that
 * check would refuse good pictures and still miss the damage seen.
 *
 * The receiver also counts every chunk that arrives on the connection, used or not, for `ack`:
 * burfdeck keeps at most 48 chunks unacknowledged, so a chunk received but not counted would
 * slowly close that window until pictures stopped. One receiver per connection: [reset] on every
 * new one, since the count is per connection.
 */
class PictureReceiver {
    /** What one chunk asks the phone to do. */
    data class Outcome(
        /** Send `ack` now: after every 16th chunk, and after the last chunk of each picture. */
        val ack: Boolean = false,
        /** A whole picture arrived: its slide and its JPEG. */
        val picture: Pair<Int, ByteArray>? = null,
        /** Ask for these slides' pictures again with `picture-again`. */
        val again: List<Int> = emptyList(),
        /**
         * A finished picture was thrown away because it does not read as a JPEG: its slide and
         * why, for the debug log. Its slide is in [again] unless it was damaged a second time.
         */
        val damaged: Pair<Int, String>? = null,
    )

    /** Every chunk received on this connection, the number `ack` carries. */
    var chunks = 0
        private set

    private var set: State.Pictures? = null
    private var slide = 0
    private var expected = 0
    private val building = ByteArrayOutputStream()
    private var lastChunkAt = 0L

    /**
     * Slides asked for again and not yet started afresh. A slide is asked for once per break; its
     * later chunks from the broken send are thrown away quietly, until its chunk 0 comes back.
     */
    private val asked = mutableSetOf<Int>()

    /** Slides of this set whose finished picture did not read once already; a second time, they are given up on. */
    private val unreadable = mutableSetOf<Int>()

    /** A `pictures` message arrived: chunks from now on belong to [pictures]'s set. */
    fun begin(pictures: State.Pictures) {
        if (set?.set != pictures.set) {
            asked.clear()
            unreadable.clear()
            dropPart()
        }
        set = pictures
    }

    /** One notification from Pictures, at [now] milliseconds. */
    fun accept(chunk: ByteArray, now: Long): Outcome {
        if (chunk.size < HEADER) return Outcome()
        chunks++
        lastChunkAt = now
        val number = (chunk[0].toInt() and 0xFF) or ((chunk[1].toInt() and 0xFF) shl 8)
        val place = (chunk[2].toInt() and 0xFF) or ((chunk[3].toInt() and 0x7F) shl 8)
        val last = chunk[3].toInt() and 0x80 != 0
        val ackDue = chunks % ACK_EVERY == 0 || last

        // Chunks before any `pictures` message, or for a slide beyond the set, are thrown away.
        val pictures = set
        if (pictures == null || number < 1 || number > pictures.slides) return Outcome(ack = ackDue)

        val again = mutableListOf<Int>()
        if (slide != 0 && (number != slide || place != expected)) {
            // The picture being built lost a chunk: this chunk is another slide's, or out of place.
            again += broke(slide)
        }
        if (slide == 0) {
            if (place != 0) {
                // The middle of a picture whose start never came.
                if (number !in asked) again += broke(number)
                return Outcome(ack = ackDue, again = again)
            }
            slide = number
            expected = 0
            asked.remove(number)
        }
        building.write(chunk, HEADER, chunk.size - HEADER)
        expected++
        if (!last) return Outcome(ack = ackDue, again = again)

        val jpeg = building.toByteArray()
        val done = slide
        dropPart()
        val problem = JpegCheck.problem(jpeg)
        if (problem != null) {
            // Not kept, so it is never saved, and asked for once more unless this was that once.
            if (!unreadable.add(done)) return Outcome(ack = true, again = again, damaged = done to "$problem, again")
            return Outcome(ack = true, again = again + broke(done), damaged = done to problem)
        }
        return Outcome(ack = true, picture = done to jpeg, again = again)
    }

    /**
     * Whether a picture stopped arriving part-way: nothing for [STALL_MS] while one is being
     * built. Its part is then thrown away and the slide returned, to ask for again. A dropped
     * connection is not a stall; it resets the receiver, and the next `hello` leaves the slide out.
     */
    fun stalled(now: Long): Int? {
        if (slide == 0 || now - lastChunkAt < STALL_MS) return null
        return broke(slide)
    }

    /** A new connection: the count starts again, and any part-built picture is thrown away. */
    fun reset() {
        chunks = 0
        set = null
        asked.clear()
        unreadable.clear()
        dropPart()
    }

    private fun broke(which: Int): Int {
        if (which == slide) dropPart()
        asked += which
        return which
    }

    private fun dropPart() {
        slide = 0
        expected = 0
        building.reset()
    }

    companion object {
        const val HEADER = 4

        /** How often the phone acknowledges, in chunks; the number the research check used. */
        const val ACK_EVERY = 16

        /**
         * How long a part-built picture may wait for its next chunk. A picture takes well under a
         * second to send, so three seconds of silence in the middle of one means its chunks are
         * not coming.
         */
        const val STALL_MS = 3_000L
    }
}
