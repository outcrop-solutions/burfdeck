package dev.burfdeck.remote.protocol

/**
 * Whether the bytes joined from a slide picture's chunks are a JPEG that can be drawn, without
 * drawing it (docs/remote.md, "Slide pictures").
 *
 * Why it is needed. Checking only that the bytes start and end as a JPEG's do let damaged pictures
 * through: on a paired Pixel 10 Pro, Bluetooth cut 2 bytes off the end of every chunk, so each
 * picture still began and ended rightly but had bytes missing every 509. The phone saved them,
 * Android could not draw them, and the screens showed a placeholder for every slide, for good,
 * since a saved picture is never asked for again.
 *
 * Why not simply draw it. Android's BitmapFactory is what really decides, but it exists only on a
 * phone, so a check built on it could not be tested on the computer, where every other part of
 * the conversation with burfdeck is tested. This check reads the JPEG's own structure instead,
 * which plain Kotlin can do: each part before the picture data says how long it is, so a byte lost
 * there makes the next part start in the wrong place and the walk finds no marker where one must
 * be. It also checks what a decoder will need, as the decoder's error on the damaged pictures did
 * ("Quantization table 0x01 was not defined"): every table the frame and scans name must have
 * been read, and each scan must fit its frame.
 *
 * What it cannot see. A byte lost in the middle of the compressed picture data, past the parts
 * with lengths, leaves a structure that still reads; only drawing it would show the damage. A
 * slide picture's opening parts take 849 bytes on the sample deck, more than one chunk, so damage
 * at every chunk's end, as on the Pixel, is always caught in them.
 */
object JpegCheck {
    /** Why [bytes] cannot be a whole JPEG, in a few words for the debug log, or null when it looks whole. */
    fun problem(bytes: ByteArray): String? {
        val size = bytes.size
        fun at(index: Int) = bytes[index].toInt() and 0xFF
        fun word(index: Int) = (at(index) shl 8) or at(index + 1)

        if (size < 4 || at(0) != 0xFF || at(1) != SOI) return "does not start as a JPEG"
        // The numbers of the tables read so far: quantization tables, and the two kinds of Huffman
        // table, one for each block's first number (DC) and one for the rest (AC).
        val quantization = mutableSetOf<Int>()
        val dc = mutableSetOf<Int>()
        val ac = mutableSetOf<Int>()
        // The frame's components: their number, and the quantization table each uses.
        var components: Map<Int, Int>? = null
        var frameMarker = 0
        var scans = 0
        var place = 2

        while (true) {
            if (place >= size) return "ends without its end marker"
            if (at(place) != 0xFF) return "has stray bytes at byte $place, where a marker must be"
            while (place < size && at(place) == 0xFF) place++
            if (place >= size) return "ends without its end marker"
            val marker = at(place)
            place++
            when {
                marker == EOI -> return when {
                    scans == 0 -> "ends before any picture data"
                    place != size -> "goes on past its end marker"
                    else -> null
                }
                marker == SOI -> return "starts a second time at byte ${place - 2}"
                marker == TEM -> continue
                marker in RST0..RST7 -> return "has a restart marker outside its picture data"
            }
            if (place + 2 > size) return "ends inside a marker"
            val length = word(place)
            if (length < 2 || place + length > size) return "has a part that runs past the end"
            val start = place + 2
            val end = place + length
            place = end

            when (marker) {
                DQT -> {
                    var table = start
                    while (table < end) {
                        val precision = at(table) shr 4
                        val number = at(table) and 0x0F
                        if (precision > 1 || number > 3) return "has a quantization table it cannot name"
                        table += 1 + 64 * (precision + 1)
                        quantization += number
                    }
                    if (table != end) return "has a quantization table of the wrong length"
                }
                DHT -> {
                    var table = start
                    while (table < end) {
                        if (table + 17 > end) return "has a Huffman table of the wrong length"
                        val kind = at(table) shr 4
                        val number = at(table) and 0x0F
                        if (kind > 1 || number > 3) return "has a Huffman table it cannot name"
                        var codes = 0
                        for (index in 1..16) codes += at(table + index)
                        table += 17 + codes
                        if (kind == 0) dc += number else ac += number
                    }
                    if (table != end) return "has a Huffman table of the wrong length"
                }
                in SOF0..SOF15 -> if (marker != DHT && marker != JPG && marker != DAC) {
                    if (components != null) return "has two frame headers"
                    if (length < 8) return "has a frame header of the wrong length"
                    val count = at(start + 5)
                    if (count == 0 || length != 8 + 3 * count) return "has a frame header of the wrong length"
                    if (word(start + 1) == 0 || word(start + 3) == 0) return "has no size"
                    components = (0 until count).associate { index ->
                        at(start + 6 + 3 * index) to (at(start + 8 + 3 * index) and 0x0F)
                    }
                    frameMarker = marker
                }
                SOS -> {
                    val frame = components ?: return "has picture data before its frame header"
                    val count = if (length >= 3) at(start) else 0
                    if (count == 0 || length != 6 + 2 * count) return "has a scan header of the wrong length"
                    if (scans == 0) {
                        val missing = frame.values.firstOrNull { it !in quantization }
                        if (missing != null) return "uses quantization table $missing, which it does not define"
                    }
                    // Which of each block's 64 numbers the scan holds, from `first` to `last`,
                    // and whether it refines an earlier scan's. A plain JPEG has them all in
                    // each scan, refining nothing; a progressive one some of them.
                    val first = at(start + 1 + 2 * count)
                    val last = at(start + 2 + 2 * count)
                    val refining = at(start + 3 + 2 * count) shr 4
                    val plain = frameMarker == SOF0 || frameMarker == SOF1
                    if (plain && (first != 0 || last != 63 || at(start + 3 + 2 * count) != 0)) return "has a scan header that does not fit its frame"
                    if (frameMarker == SOF2 && (last > 63 || first > last || (first == 0 && last != 0))) return "has a scan header that does not fit its frame"
                    for (index in 0 until count) {
                        if (at(start + 1 + 2 * index) !in frame) return "has a scan of a component it does not have"
                        val tables = at(start + 2 + 2 * index)
                        // The Huffman tables the scan names. A plain JPEG, as burfdeck makes,
                        // needs both kinds in every scan; a progressive one, a DC table for a
                        // first scan of the DC numbers and an AC table for a scan of the rest.
                        // Other kinds of JPEG are not checked this far.
                        if (plain || frameMarker == SOF2) {
                            val progressive = frameMarker == SOF2
                            val needsDc = first == 0 && (!progressive || refining == 0)
                            val needsAc = !progressive || first > 0
                            if (needsDc && (tables shr 4) !in dc) return "uses a Huffman table it does not define"
                            if (needsAc && (tables and 0x0F) !in ac) return "uses a Huffman table it does not define"
                        }
                    }
                    scans++
                    // The compressed picture data runs to the next marker. Inside it a 0xFF byte
                    // is always followed by 0x00 or a restart marker; anything else ends it.
                    while (true) {
                        if (place >= size) return "ends inside its picture data"
                        if (at(place) != 0xFF) {
                            place++
                            continue
                        }
                        if (place + 1 >= size) return "ends inside its picture data"
                        val next = at(place + 1)
                        when {
                            next == 0x00 || next in RST0..RST7 -> place += 2
                            next == 0xFF -> place++
                            else -> break
                        }
                    }
                }
            }
        }
    }

    private const val SOI = 0xD8
    private const val EOI = 0xD9
    private const val SOS = 0xDA
    private const val DQT = 0xDB
    private const val DHT = 0xC4
    private const val JPG = 0xC8
    private const val DAC = 0xCC
    private const val TEM = 0x01
    private const val RST0 = 0xD0
    private const val RST7 = 0xD7
    private const val SOF0 = 0xC0
    private const val SOF1 = 0xC1
    private const val SOF2 = 0xC2
    private const val SOF15 = 0xCF
}
