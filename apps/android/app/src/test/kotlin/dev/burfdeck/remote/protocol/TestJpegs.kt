package dev.burfdeck.remote.protocol

import java.io.ByteArrayOutputStream

/** JPEGs for the tests: a real slide picture, made-up ones of any size, and damage done to them. */
object TestJpegs {
    /**
     * Slide 2 of the sample deck examples/getting-started, as burfdeck's measurer drew it for the
     * phone: 720 by 405, quality 90, 33,101 bytes, with Chromium's colour profile in its opening
     * parts, which make it 849 bytes long before the picture data.
     */
    fun slide(): ByteArray =
        checkNotNull(TestJpegs::class.java.getResourceAsStream("/pictures/slide-2.jpg")) { "The test picture is missing." }
            .use { it.readBytes() }

    /** The smallest size [made] can be. */
    const val SMALLEST = 140

    /**
     * A JPEG of [size] bytes whose structure is whole, as [JpegCheck] reads it: one table of each
     * kind, a one-colour frame and scan, then [fill] bytes of picture data to make up the size. It
     * would not draw, but every part says its length rightly and names tables it has.
     */
    fun made(size: Int = 400, fill: Int = 0x11): ByteArray {
        require(size >= SMALLEST) { "A made-up JPEG is at least $SMALLEST bytes." }
        require(fill != 0xFF) { "0xFF in the picture data would read as a marker." }
        val out = ByteArrayOutputStream()
        fun bytes(vararg each: Int) = each.forEach { out.write(it) }
        bytes(0xFF, 0xD8)
        // A quantization table, number 0: its 64 values all 1.
        bytes(0xFF, 0xDB, 0x00, 0x43, 0x00)
        repeat(64) { bytes(1) }
        // The frame: 8 bits, 1 by 1 pixels, one component using table 0.
        bytes(0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00)
        // A DC and an AC Huffman table, number 0, each of one code.
        for (kind in listOf(0x00, 0x10)) {
            bytes(0xFF, 0xC4, 0x00, 0x14, kind, 0x01)
            repeat(15) { bytes(0) }
            bytes(0x00)
        }
        // The scan of that one component, then the picture data and the end.
        bytes(0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00)
        repeat(size - out.size() - 2) { bytes(fill) }
        bytes(0xFF, 0xD9)
        return out.toByteArray()
    }

    /**
     * [jpeg] as a phone received it when Bluetooth cut [lost] bytes off the end of every chunk:
     * burfdeck put [each] bytes of picture in each chunk, and the phone kept all but the last [lost]
     * of each except the last chunk. What a paired Pixel 10 Pro saved, with 511 and 2.
     */
    fun cutAtChunkEnds(jpeg: ByteArray, each: Int = 511, lost: Int = 2): ByteArray {
        val out = ByteArrayOutputStream()
        for (from in jpeg.indices step each) {
            val to = minOf(jpeg.size, from + each)
            out.write(jpeg, from, if (to == jpeg.size) to - from else to - from - lost)
        }
        return out.toByteArray()
    }
}
