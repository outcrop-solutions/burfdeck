package dev.burfdeck.remote.ui

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * The colours in AppColours must be the design tokens' own. Reads the token files exported from
 * Penpot, looks each colour up in the primitives, and compares, so tokens exported again without
 * this app's colours following fail here.
 */
class AppColoursTest {
    /** The tests run in apps/android/app; the tokens are at the repository's root. */
    private val tokens = File("../../../design/tokens")

    private fun read(name: String) = Json.parseToJsonElement(File(tokens, name).readText()).jsonObject

    private val primitives = read("primitives.json")

    /** Every token in [file] as (name, "#RRGGBB"), its reference to a primitive followed. */
    private fun colours(file: String): Map<String, String> {
        val out = mutableMapOf<String, String>()
        fun walk(o: JsonObject, path: String) {
            for ((key, value) in o) {
                val node = value as? JsonObject ?: continue
                val name = if (path.isEmpty()) key else "$path.$key"
                val raw = node["\$value"]?.jsonPrimitive?.content
                if (raw == null) {
                    walk(node, name)
                    continue
                }
                val ref = Regex("""\{(\w+)\.(\w+)}""").matchEntire(raw)
                out[name] = if (ref == null) raw else primitives[ref.groupValues[1]]!!.jsonObject[ref.groupValues[2]]!!.jsonObject["\$value"]!!.jsonPrimitive.content
            }
        }
        walk(read(file), "")
        return out
    }

    /** `text.on-accent` is the property `textOnAccent`. */
    private fun property(token: String): String {
        val parts = token.split('.', '-')
        return parts.first() + parts.drop(1).joinToString("") { it.replaceFirstChar(Char::uppercase) }
    }

    private fun check(file: String, set: AppColours) {
        val expected = colours(file)
        val actual = expected.keys.associateWith { token ->
            val value = AppColours::class.java.getMethod("get" + property(token).replaceFirstChar(Char::uppercase)).invoke(set) as Long
            "#%06X".format(value and 0xFFFFFF)
        }
        assertEquals(expected.mapValues { it.value.uppercase() }, actual)
        // And no colour here that the tokens no longer have.
        assertEquals(AppColours::class.java.declaredFields.count { it.type == Long::class.javaPrimitiveType }, expected.size)
    }

    @Test
    fun theLightSetIsTheTokens() = check("app/light.json", AppColours.LIGHT)

    @Test
    fun theDarkSetIsTheTokens() = check("app/dark.json", AppColours.DARK)
}
