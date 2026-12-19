package dev.burfdeck.remote.protocol

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/** What a pointer packet says the pointer is doing (docs/remote.md, "The pointer and drawing"). */
enum class PointerKind(val wire: Int) {
    /** The pointer is hidden. Sent once when the pointer is turned off. */
    OFF(0),

    /** The dot is at the packet's position. */
    POINT(1),

    /** The pen is at the position, on the packet's line. For drawing (issue 242). */
    DRAW(2),

    /** The packet's line ends at the position. For drawing (issue 242). */
    LIFT(3),
}

/**
 * Makes the 8-byte packets written to Pointer, about 60 a second while the pointer is on.
 *
 * Fixed bytes rather than JSON because a packet must always fit in one Bluetooth packet at any
 * link size, and there is nothing for the laptop to parse 60 times a second. The layout is
 * sequence (2 bytes), kind, stroke, across (2 bytes), down (2 bytes), every number lowest byte
 * first as Bluetooth's own are. Across and down are fractions of what the room's window shows,
 * sent as round(fraction × 65535), so the dot lands in the same place however the slide is fitted
 * to each screen.
 *
 * The sequence counts every packet, wrapping from 65535 to 0. The laptop ignores a packet that is
 * not newer than the last it acted on, so one held up and handed over late never moves the dot
 * backwards.
 */
class PointerPackets {
    private var sequence = 0

    fun next(kind: PointerKind, across: Double = 0.0, down: Double = 0.0, stroke: Int = 0): ByteArray {
        val packet = encode(sequence, kind, across, down, stroke)
        sequence = (sequence + 1) and 0xFFFF
        return packet
    }

    companion object {
        /** One packet. Fractions outside 0 to 1 are brought to the nearest edge. */
        fun encode(sequence: Int, kind: PointerKind, across: Double, down: Double, stroke: Int = 0): ByteArray {
            val hidden = kind == PointerKind.OFF
            return ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
                .putShort((sequence and 0xFFFF).toShort())
                .put(kind.wire.toByte())
                .put((if (kind == PointerKind.DRAW || kind == PointerKind.LIFT) stroke and 0xFF else 0).toByte())
                .putShort((if (hidden) 0 else fraction(across)).toShort())
                .putShort((if (hidden) 0 else fraction(down)).toShort())
                .array()
        }

        private fun fraction(value: Double): Int =
            if (value.isNaN()) 0 else (value.coerceIn(0.0, 1.0) * 65535).roundToInt()
    }
}
