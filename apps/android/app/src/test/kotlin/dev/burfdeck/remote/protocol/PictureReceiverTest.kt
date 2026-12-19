package dev.burfdeck.remote.protocol

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PictureReceiverTest {
    private val set = State.Pictures("m4k2q9", 31, 720, 405, "jpeg")

    /** A picture of [size] bytes that reads as a whole JPEG. */
    private fun jpeg(size: Int, fill: Int = 0x11) = TestJpegs.made(size, fill)

    private fun chunk(slide: Int, place: Int, last: Boolean, body: ByteArray): ByteArray {
        val header = byteArrayOf(
            (slide and 0xFF).toByte(), (slide shr 8).toByte(),
            (place and 0xFF).toByte(), ((place shr 8) or (if (last) 0x80 else 0)).toByte(),
        )
        return header + body
    }

    /** [picture] cut into chunks of [size] bytes, as burfdeck sends it. */
    private fun chunks(slide: Int, picture: ByteArray, size: Int = 510): List<ByteArray> {
        val parts = picture.toList().chunked(size)
        return parts.mapIndexed { i, part -> chunk(slide, i, i == parts.size - 1, part.toByteArray()) }
    }

    @Test
    fun theContractsHeaderExample() {
        // Slide 12, its last chunk, number 97: 0C 00 61 80.
        assertArrayEquals(byteArrayOf(0x0C, 0x00, 0x61, 0x80.toByte()), chunk(12, 97, true, ByteArray(0)))
    }

    @Test
    fun chunksJoinIntoTheJpeg() {
        val receiver = PictureReceiver().apply { begin(set) }
        val picture = jpeg(50_000)
        val outcomes = chunks(12, picture).map { receiver.accept(it, 0) }
        val (slide, bytes) = outcomes.last().picture!!
        assertEquals(12, slide)
        assertArrayEquals(picture, bytes)
        assertTrue(outcomes.dropLast(1).all { it.picture == null })
        assertTrue(outcomes.all { it.again.isEmpty() })
    }

    @Test
    fun acksAfterEvery16thChunkAndEachPicturesLast() {
        val receiver = PictureReceiver().apply { begin(set) }
        // Three pictures of 10, 20 and 7 chunks: 37 chunks in all.
        val all = chunks(1, jpeg(5100)) + chunks(2, jpeg(10200)) + chunks(3, jpeg(3570))
        assertEquals(37, all.size)
        val acked = all.mapIndexedNotNull { i, c -> if (receiver.accept(c, 0).ack) i + 1 else null }
        // Every 16th chunk (16, 32), and the last of each picture (10, 30, 37).
        assertEquals(listOf(10, 16, 30, 32, 37), acked)
        assertEquals(37, receiver.chunks)
    }

    @Test
    fun chunksBeforeAnyPicturesMessageOrBeyondTheSetAreThrownAwayButCounted() {
        val receiver = PictureReceiver()
        assertNull(receiver.accept(chunk(1, 0, true, jpeg(200)), 0).picture)
        receiver.begin(set)
        assertNull(receiver.accept(chunk(32, 0, true, jpeg(200)), 0).picture)
        assertNull(receiver.accept(chunk(0, 0, true, jpeg(200)), 0).picture)
        // Counted all the same: burfdeck counts what it sent, and an uncounted chunk would hold
        // its window of 48 unacknowledged chunks shut.
        assertEquals(3, receiver.chunks)
    }

    @Test
    fun aMissingChunkAsksForThePictureAgainOnce() {
        val receiver = PictureReceiver().apply { begin(set) }
        val sent = chunks(5, jpeg(3000)) // 6 chunks
        val outcomes = sent.filterIndexed { i, _ -> i != 2 }.map { receiver.accept(it, 0) }
        assertEquals(listOf(5), outcomes.flatMap { it.again })
        assertTrue(outcomes.all { it.picture == null })
        // Sent again from its start, it joins.
        val again = jpeg(3000, fill = 0x22)
        assertArrayEquals(again, chunks(5, again).map { receiver.accept(it, 0) }.last().picture!!.second)
    }

    @Test
    fun anotherSlidesChunkInTheMiddleMeansTheFirstWasCutShort() {
        val receiver = PictureReceiver().apply { begin(set) }
        val first = chunks(3, jpeg(2000))
        receiver.accept(first[0], 0)
        receiver.accept(first[1], 0)
        val outcomes = chunks(4, jpeg(1000)).map { receiver.accept(it, 0) }
        assertEquals(listOf(3), outcomes.flatMap { it.again })
        assertEquals(4, outcomes.last().picture!!.first)
    }

    @Test
    fun thePartOfAPictureWhoseStartNeverCameIsAskedForAgain() {
        val receiver = PictureReceiver().apply { begin(set) }
        val sent = chunks(9, jpeg(2000))
        val outcomes = sent.drop(1).map { receiver.accept(it, 0) }
        assertEquals(listOf(9), outcomes.flatMap { it.again })
    }

    @Test
    fun bytesThatAreNotAJpegAreAskedForAgain() {
        val receiver = PictureReceiver().apply { begin(set) }
        val outcome = chunks(2, ByteArray(700) { 1 }).map { receiver.accept(it, 0) }.last()
        assertNull(outcome.picture)
        assertEquals(listOf(2), outcome.again)
    }

    @Test
    fun aRealSlidePictureIsKept() {
        val receiver = PictureReceiver().apply { begin(set) }
        val slide = TestJpegs.slide()
        val outcome = chunks(2, slide, size = 508).map { receiver.accept(it, 0) }.last()
        assertArrayEquals(slide, outcome.picture!!.second)
        assertNull(outcome.damaged)
    }

    @Test
    fun aPictureWithBytesLostAtEveryChunksEndIsNotKeptAndIsAskedForAgainOnce() {
        // What a paired Pixel 10 Pro received: every chunk arrived, each 2 bytes short, so the
        // joined bytes started and ended as a JPEG does but could not be drawn.
        val receiver = PictureReceiver().apply { begin(set) }
        val damaged = TestJpegs.cutAtChunkEnds(TestJpegs.slide())
        val first = chunks(2, damaged, size = 509).map { receiver.accept(it, 0) }.last()
        assertNull(first.picture)
        assertEquals(listOf(2), first.again)
        assertEquals(2, first.damaged?.first)
        assertTrue(first.ack)
        // Damaged the same way again: given up on, not asked for a third time.
        val second = chunks(2, damaged, size = 509).map { receiver.accept(it, 0) }.last()
        assertNull(second.picture)
        assertEquals(emptyList<Int>(), second.again)
        assertEquals(2, second.damaged?.first)
        // Another slide is still asked for again once.
        val other = chunks(3, damaged, size = 509).map { receiver.accept(it, 0) }.last()
        assertEquals(listOf(3), other.again)
    }

    @Test
    fun aPictureDamagedOnceIsKeptWhenItArrivesWholeTheSecondTime() {
        val receiver = PictureReceiver().apply { begin(set) }
        val slide = TestJpegs.slide()
        val first = chunks(2, TestJpegs.cutAtChunkEnds(slide), size = 509).map { receiver.accept(it, 0) }.last()
        assertEquals(listOf(2), first.again)
        val second = chunks(2, slide, size = 508).map { receiver.accept(it, 0) }.last()
        assertArrayEquals(slide, second.picture!!.second)
    }

    @Test
    fun aNewSetMayAskAgainForASlideGivenUpOnInTheLast() {
        val receiver = PictureReceiver().apply { begin(set) }
        val damaged = TestJpegs.cutAtChunkEnds(TestJpegs.slide())
        repeat(2) { chunks(2, damaged, size = 509).forEach { receiver.accept(it, 0) } }
        receiver.begin(State.Pictures("n7p1w3", 31, 720, 405, "jpeg"))
        assertEquals(listOf(2), chunks(2, damaged, size = 509).map { receiver.accept(it, 0) }.last().again)
    }

    @Test
    fun aPictureThatStopsArrivingIsAskedForAgainAfterThreeSeconds() {
        val receiver = PictureReceiver().apply { begin(set) }
        receiver.accept(chunks(6, jpeg(2000))[0], 1_000)
        assertNull(receiver.stalled(3_999))
        assertEquals(6, receiver.stalled(4_000))
        assertNull(receiver.stalled(10_000))
    }

    @Test
    fun aNewConnectionStartsTheCountAgain() {
        val receiver = PictureReceiver().apply { begin(set) }
        chunks(1, jpeg(2000)).forEach { receiver.accept(it, 0) }
        receiver.reset()
        assertEquals(0, receiver.chunks)
        assertFalse(receiver.accept(chunk(1, 0, true, jpeg(200)), 0).picture != null)
    }
}
