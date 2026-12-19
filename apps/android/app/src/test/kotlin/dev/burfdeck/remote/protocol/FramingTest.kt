package dev.burfdeck.remote.protocol

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FramingTest {
    private fun hex(bytes: ByteArray, count: Int = bytes.size) = bytes.take(count).joinToString(" ") { "%02X".format(it) }

    @Test
    fun aShortMessageIsOneFrameWithItsNumberAndNoMoreBit() {
        val writer = FrameWriter()
        repeat(5) { writer.frames("{}", 517) }
        val frames = writer.frames("""{"type":"press","action":"blank"}""", 517)
        assertEquals(1, frames.size)
        // The contract's example: header 0x05, then the text's bytes.
        assertEquals("05 7B 22 74 79 70 65 22 3A 22 70 72 65 73 73 22", hex(frames[0], 16))
    }

    @Test
    fun aLongMessageSplitsIntoFramesOfMtuLessFour() {
        val writer = FrameWriter()
        repeat(6) { writer.frames("{}", 517) }
        val text = "x".repeat(1200)
        val frames = writer.frames(text, 517)
        // The contract's example: three frames, 0x86 (513 bytes), 0x86 (513), 0x06 (the last 174).
        assertEquals(listOf(0x86, 0x86, 0x06), frames.map { it[0].toInt() and 0xFF })
        assertEquals(listOf(514, 514, 175), frames.map { it.size })
    }

    @Test
    fun framesJoinBackIntoTheMessage() {
        val writer = FrameWriter()
        val reader = FrameReader()
        val text = """{"type":"slide","notes":"${"n".repeat(2000)}"}"""
        val frames = writer.frames(text, 100)
        val out = frames.map { reader.accept(it) }
        assertEquals(List(frames.size - 1) { null } + text, out)
    }

    @Test
    fun aLetterCutBetweenTwoFramesComesBackWhole() {
        // "é" is two bytes, and "—" three; at MTU 23 a frame carries 19 bytes, so some are cut.
        val text = "é—".repeat(40)
        val writer = FrameWriter()
        val reader = FrameReader()
        val joined = writer.frames(text, RemoteService.SMALLEST_MTU).map { reader.accept(it) }.last()
        assertEquals(text, joined)
    }

    @Test
    fun anInterruptedMessageIsThrownAwayAndTheNextReadWhole() {
        val writer = FrameWriter()
        val reader = FrameReader()
        val first = writer.frames("a".repeat(50), 23)
        val second = writer.frames("""{"type":"deck","title":"Cell biology 1"}""", 517)
        // Only the first frame of the first message arrives, then the second message.
        assertNull(reader.accept(first[0]))
        assertEquals("""{"type":"deck","title":"Cell biology 1"}""", reader.accept(second[0]))
    }

    @Test
    fun messageNumbersWrapFrom127ToZero() {
        val writer = FrameWriter()
        repeat(127) { writer.frames("{}", 517) }
        assertEquals(127, writer.frames("{}", 517)[0][0].toInt() and 0x7F)
        assertEquals(0, writer.frames("{}", 517)[0][0].toInt() and 0x7F)
        assertEquals(1, writer.frames("{}", 517)[0][0].toInt() and 0x7F)
    }

    @Test
    fun theReaderFollowsNumbersAcrossTheWrap() {
        val writer = FrameWriter()
        val reader = FrameReader()
        repeat(127) { writer.frames("{}", 517) }
        val a = writer.frames("a".repeat(30), 23) // number 127, two frames
        val b = writer.frames("b".repeat(30), 23) // number 0, two frames
        assertEquals(listOf(null, "a".repeat(30)), a.map { reader.accept(it) })
        assertEquals(listOf(null, "b".repeat(30)), b.map { reader.accept(it) })
    }

    @Test
    fun numbersStartAgainFromZeroOnANewConnection() {
        val writer = FrameWriter()
        repeat(9) { writer.frames("{}", 517) }
        writer.reset()
        assertArrayEquals(byteArrayOf(0x00, '{'.code.toByte(), '}'.code.toByte()), writer.frames("{}", 517)[0])
    }
}
