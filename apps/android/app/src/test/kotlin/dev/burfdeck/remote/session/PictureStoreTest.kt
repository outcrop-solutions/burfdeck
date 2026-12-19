package dev.burfdeck.remote.session

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PictureStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun rangesForHello() {
        assertEquals(listOf(1..12, 15..15), ranges((1..12).toList() + 15))
        assertEquals(listOf(3..3, 5..6), ranges(listOf(6, 5, 3)))
        assertEquals(emptyList<IntRange>(), ranges(emptyList()))
    }

    @Test
    fun picturesOnDiskOutlastTheApp() {
        val dir = folder.newFolder("pictures")
        DiskPictureStore(dir).apply {
            begin("m4k2q9")
            put(1, byteArrayOf(1, 2, 3))
            put(7, byteArrayOf(4))
        }
        val reopened = DiskPictureStore(dir)
        assertEquals("m4k2q9", reopened.set)
        assertEquals(setOf(1, 7), reopened.all().keys)
        assertEquals(listOf<Byte>(1, 2, 3), reopened.all()[1]?.toList())
    }

    @Test
    fun aNewSetThrowsTheOldAway() {
        val store = DiskPictureStore(folder.newFolder("pictures"))
        store.begin("one")
        store.put(1, byteArrayOf(1))
        store.begin("one")
        assertEquals(1, store.all().size)
        store.begin("two")
        assertTrue(store.all().isEmpty())
        assertEquals("two", store.set)
    }

    @Test
    fun aSetNameThatIsNotAPlainNameIsNeverAFolder() {
        val dir = folder.newFolder("pictures")
        val store = DiskPictureStore(dir)
        store.begin("../escape")
        store.put(1, byteArrayOf(1))
        assertNull(store.set)
        assertTrue(dir.parentFile!!.listFiles()!!.none { it.name == "escape" })
    }
}
