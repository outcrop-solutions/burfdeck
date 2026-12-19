package dev.burfdeck.remote.protocol

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class JpegCheckTest {
    @Test
    fun aSlidePictureAsBurfdeckMakesItIsWhole() {
        assertNull(JpegCheck.problem(TestJpegs.slide()))
        assertNull(JpegCheck.problem(TestJpegs.made()))
    }

    @Test
    fun thePictureAPairedPixelSavedIsDamaged() {
        // 2 bytes lost at the end of each 511-byte chunk: the first loss falls in the first
        // quantization table, so the frame header's marker is not where that table's length says.
        val damaged = TestJpegs.cutAtChunkEnds(TestJpegs.slide())
        assertEquals(33101 - 64 * 2, damaged.size)
        assertEquals("has stray bytes at byte 563, where a marker must be", JpegCheck.problem(damaged))
    }

    @Test
    fun aLossInAnyOfItsOpeningPartsIsFound() {
        val slide = TestJpegs.slide()
        // Every byte of the 849 before the picture data, taken out one at a time.
        for (at in 2 until 849) {
            val damaged = slide.copyOfRange(0, at) + slide.copyOfRange(at + 1, slide.size)
            assertNotNull("byte $at lost", JpegCheck.problem(damaged))
        }
    }

    @Test
    fun aPictureCutShortOrWithoutItsEndIsDamaged() {
        val slide = TestJpegs.slide()
        assertEquals("ends inside its picture data", JpegCheck.problem(slide.copyOfRange(0, slide.size - 2)))
        assertEquals("ends inside its picture data", JpegCheck.problem(slide.copyOfRange(0, 20_000)))
        assertEquals("has a part that runs past the end", JpegCheck.problem(slide.copyOfRange(0, 600)))
        assertEquals("goes on past its end marker", JpegCheck.problem(slide + byteArrayOf(0)))
        assertEquals("does not start as a JPEG", JpegCheck.problem(ByteArray(700) { 1 }))
    }

    @Test
    fun aTableTheFrameNeedsButNeverReadIsDamage() {
        // The made-up JPEG with its one quantization table renumbered 1, so the frame's table 0
        // is never defined: what libjpeg said of the Pixel's pictures, for table 1.
        val jpeg = TestJpegs.made()
        jpeg[6] = 0x01
        assertEquals("uses quantization table 0, which it does not define", JpegCheck.problem(jpeg))
    }
}
