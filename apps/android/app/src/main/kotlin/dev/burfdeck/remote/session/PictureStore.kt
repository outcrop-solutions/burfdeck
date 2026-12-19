package dev.burfdeck.remote.session

import java.io.File

/**
 * Where the phone keeps the slide pictures of the one set it has (docs/remote.md, "pictures").
 *
 * Kept on disk, in the app's cache folder, so they outlast the app being closed: a phone that
 * restarts during a lecture names in its `hello` the pictures it already has, and burfdeck sends
 * only the others rather than the whole deck again. A cache folder because Android may empty it
 * when the phone runs short of space, which costs only a resend.
 */
interface PictureStore {
    /** The set the stored pictures belong to, or null when there are none. */
    val set: String?

    /** Starts keeping [set]'s pictures, throwing away another set's. Keeps them if it is the same. */
    fun begin(set: String)

    fun put(slide: Int, jpeg: ByteArray)

    /** Every stored picture, by slide number. */
    fun all(): Map<Int, ByteArray>
}

/** Pictures in memory only, for tests. */
class MemoryPictureStore : PictureStore {
    override var set: String? = null
        private set
    private val pictures = mutableMapOf<Int, ByteArray>()

    override fun begin(set: String) {
        if (set != this.set) pictures.clear()
        this.set = set
    }

    override fun put(slide: Int, jpeg: ByteArray) {
        pictures[slide] = jpeg
    }

    override fun all(): Map<Int, ByteArray> = pictures.toMap()
}

/**
 * Pictures as files: `<folder>/<set>/<slide>.jpg`. The set's name comes from the laptop, so it is
 * checked to be a plain name before it becomes a folder: a name such as `../x` would otherwise
 * write outside the app's own folder.
 */
class DiskPictureStore(private val folder: File) : PictureStore {
    override var set: String? = folder.listFiles()?.firstOrNull { it.isDirectory && safe(it.name) }?.name
        private set

    override fun begin(set: String) {
        if (!safe(set) || set == this.set) return
        folder.listFiles()?.forEach { it.deleteRecursively() }
        File(folder, set).mkdirs()
        this.set = set
    }

    override fun put(slide: Int, jpeg: ByteArray) {
        val current = set ?: return
        val dir = File(folder, current).apply { mkdirs() }
        // Written beside its final name and renamed, so a picture cut off by the app closing is
        // never read back as a whole one.
        val part = File(dir, "$slide.part")
        part.writeBytes(jpeg)
        part.renameTo(File(dir, "$slide.jpg"))
    }

    override fun all(): Map<Int, ByteArray> {
        val current = set ?: return emptyMap()
        return File(folder, current).listFiles().orEmpty()
            .filter { it.name.endsWith(".jpg") }
            .mapNotNull { file -> file.name.removeSuffix(".jpg").toIntOrNull()?.let { it to file.readBytes() } }
            .toMap()
    }

    private fun safe(name: String) = name.isNotEmpty() && name.length <= 64 && name.all { it.isLetterOrDigit() || it == '-' || it == '_' }
}

/** Slide numbers as ranges with both ends included, the shape `hello` names them in: 1–12, 15. */
fun ranges(slides: Collection<Int>): List<IntRange> {
    val sorted = slides.toSortedSet()
    val out = mutableListOf<IntRange>()
    var start = -1
    var end = -1
    for (n in sorted) {
        if (start != -1 && n == end + 1) {
            end = n
            continue
        }
        if (start != -1) out += start..end
        start = n
        end = n
    }
    if (start != -1) out += start..end
    return out
}
