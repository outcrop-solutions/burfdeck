package dev.burfdeck.remote.protocol

import org.junit.Assert.assertEquals
import org.junit.Test

class PointerPacketTest {
    private fun hex(bytes: ByteArray) = bytes.joinToString(" ") { "%02X".format(it) }

    @Test
    fun theContractsExample() {
        // The pointer at 25% across and halfway down, packet number 513.
        assertEquals("01 02 01 00 00 40 00 80", hex(PointerPackets.encode(513, PointerKind.POINT, 0.25, 0.5)))
    }

    @Test
    fun offCarriesNoPosition() {
        assertEquals("07 00 00 00 00 00 00 00", hex(PointerPackets.encode(7, PointerKind.OFF, 0.7, 0.7)))
    }

    @Test
    fun theEdgesAndBeyondThem() {
        assertEquals("00 00 01 00 FF FF 00 00", hex(PointerPackets.encode(0, PointerKind.POINT, 1.0, 0.0)))
        assertEquals("00 00 01 00 FF FF 00 00", hex(PointerPackets.encode(0, PointerKind.POINT, 1.7, -0.2)))
    }

    @Test
    fun drawingCarriesItsLineAndPointingDoesNot() {
        assertEquals("02 00 02 05 00 00 00 00", hex(PointerPackets.encode(2, PointerKind.DRAW, 0.0, 0.0, stroke = 5)))
        assertEquals("02 00 03 FF 00 00 00 00", hex(PointerPackets.encode(2, PointerKind.LIFT, 0.0, 0.0, stroke = 255)))
        assertEquals("02 00 01 00 00 00 00 00", hex(PointerPackets.encode(2, PointerKind.POINT, 0.0, 0.0, stroke = 5)))
    }

    @Test
    fun theSequenceCountsUpAndWrapsAfter65535() {
        val packets = PointerPackets()
        repeat(65535) { packets.next(PointerKind.POINT) }
        assertEquals("FF FF", hex(packets.next(PointerKind.POINT).copyOf(2)))
        assertEquals("00 00", hex(packets.next(PointerKind.POINT).copyOf(2)))
        assertEquals("01 00", hex(packets.next(PointerKind.POINT).copyOf(2)))
    }
}
