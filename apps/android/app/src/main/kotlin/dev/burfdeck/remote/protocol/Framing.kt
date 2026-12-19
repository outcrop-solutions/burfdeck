package dev.burfdeck.remote.protocol

import java.io.ByteArrayOutputStream

// How a JSON message travels as one or more frames (docs/remote.md, "How a JSON message is
// written"). Most messages fit in one Bluetooth packet, but a slide's notes can run to several
// kilobytes, so each message is cut into frames: one header byte, then up to MTU − 4 bytes of the
// message's UTF-8 text. The header's top bit (0x80) says more frames follow; its low seven bits
// are the message's number, the same in every frame of one message, counting up from 0 on each
// new connection and wrapping from 127 back to 0.

/** Bluetooth's own bytes in every packet, plus the frame's header byte. */
private const val FRAME_OVERHEAD = 4
private const val MORE = 0x80
private const val NUMBER = 0x7F

/**
 * Cuts the phone's messages into frames, numbering each message one more than the last.
 *
 * One writer per connection: the laptop expects the numbers to start again from 0 when the phone
 * reconnects, so [reset] is called on every new connection.
 */
class FrameWriter {
    private var next = 0

    /**
     * The frames for one message, in order, numbered with the next message number. [mtu] is the
     * link's granted packet size; a frame carries up to [mtu] − 4 bytes of the text.
     */
    fun frames(text: String, mtu: Int): List<ByteArray> {
        val bytes = text.toByteArray(Charsets.UTF_8)
        val room = maxOf(1, mtu - FRAME_OVERHEAD)
        val number = next
        next = (next + 1) and NUMBER
        val count = maxOf(1, (bytes.size + room - 1) / room)
        return List(count) { index ->
            val from = index * room
            val to = minOf(bytes.size, from + room)
            val last = index == count - 1
            val frame = ByteArray(1 + (to - from))
            frame[0] = (number or (if (last) 0 else MORE)).toByte()
            bytes.copyInto(frame, 1, from, to)
            frame
        }
    }

    fun reset() {
        next = 0
    }
}

/**
 * Joins the laptop's frames back into messages.
 *
 * The bytes are joined before being turned into text, because a frame may end in the middle of a
 * letter written in two or more bytes (an accented letter, a dash): decoding each frame on its own
 * would break that letter. A frame whose number differs from the message being built means the
 * rest of that message was lost, so the part built is thrown away and building starts again from
 * the new frame. Over a working connection that never happens; the number is a check, not a repair.
 */
class FrameReader {
    private val building = ByteArrayOutputStream()
    private var number = -1

    /** Adds one frame; returns the whole message's text when this frame was its last, else null. */
    fun accept(frame: ByteArray): String? {
        if (frame.isEmpty()) return null
        val header = frame[0].toInt() and 0xFF
        val frameNumber = header and NUMBER
        if (number != frameNumber) {
            building.reset()
            number = frameNumber
        }
        building.write(frame, 1, frame.size - 1)
        if (header and MORE != 0) return null
        val text = building.toByteArray().toString(Charsets.UTF_8)
        building.reset()
        number = -1
        return text
    }

    fun reset() {
        building.reset()
        number = -1
    }
}
