package dev.burfdeck.remote.ui

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** The colours in Primitives must be the design's own, read from the exported tokens. */
class PrimitivesTest {
    private val primitives = Json.parseToJsonElement(File("../../../design/tokens/primitives.json").readText()).jsonObject

    private fun token(group: String, step: String): String =
        primitives[group]!!.jsonObject[step]!!.jsonObject["\$value"]!!.jsonPrimitive.content.uppercase()

    private fun hex(value: Long) = "#%06X".format(value and 0xFFFFFF)

    @Test
    fun eachIsItsToken() {
        assertEquals(token("red", "500"), hex(Primitives.RED_500))
        assertEquals(token("cobalt", "500"), hex(Primitives.COBALT_500))
        assertEquals(token("amber", "500"), hex(Primitives.AMBER_500))
        assertEquals(token("green", "500"), hex(Primitives.GREEN_500))
        assertEquals(token("neutral", "0"), hex(Primitives.NEUTRAL_0))
        assertEquals(token("neutral", "300"), hex(Primitives.NEUTRAL_300))
        assertEquals(token("neutral", "600"), hex(Primitives.NEUTRAL_600))
    }
}
