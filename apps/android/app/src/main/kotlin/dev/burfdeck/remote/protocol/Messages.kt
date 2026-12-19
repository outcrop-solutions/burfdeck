package dev.burfdeck.remote.protocol

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.put
import kotlin.math.roundToInt

// Every JSON message between the phone and burfdeck, as Kotlin types (docs/remote.md, "From the
// phone" and "To the phone"). The guide is the contract: a change to a message here changes the
// guide in the same pull request.
//
// Messages are written and read through JSON's tree rather than generated code, so the rules the
// contract sets are visible here: a message whose `type` this app does not know is ignored, and so
// is a field it does not know. That is what lets either side add to the contract without breaking
// an older other side. A field the app needs but that is missing or of the wrong kind drops the
// whole message rather than guessing; the laptop resends the whole of its part the next time it
// changes, so a dropped message is put right then.

// ── Shared parts ────────────────────────────────────────────────────────────────────────────────

/** The five colours the pointer can be. The theme says what each one is. */
enum class PointerColour(val wire: String) {
    RED("red"),
    COBALT("cobalt"),
    AMBER("amber"),
    GREEN("green"),
    WHITE("white");

    companion object {
        fun fromWire(text: String?): PointerColour? = entries.firstOrNull { it.wire == text }
    }
}

/**
 * How the pointer's dot looks. [size] runs from 0 to 1, between the theme's smallest and largest
 * dot; [trail] is how long its trail lasts, in milliseconds, from 0 to 2000. Values out of range
 * are brought into range, as burfdeck does with them.
 */
data class PointerStyle(val size: Double, val trail: Int, val colour: PointerColour) {
    init {
        require(size in 0.0..1.0 && trail in 0..MAX_TRAIL) { "use PointerStyle.of to bring values into range" }
    }

    companion object {
        const val MAX_TRAIL = 2000

        fun of(size: Double, trail: Int, colour: PointerColour) = PointerStyle(
            size = if (size.isNaN()) 0.0 else size.coerceIn(0.0, 1.0),
            trail = trail.coerceIn(0, MAX_TRAIL),
            colour = colour,
        )
    }
}

/** The keys a phone can press in the presenting windows (`PRESENTING_ACTIONS` in burfdeck). */
enum class PresentingAction(val wire: String) {
    /** B: blanks the room's screen, or brings it back. */
    BLANK("blank"),

    /** T: shows or hides the timing plan in the presenter view. */
    TIMING("timing"),

    /** D: shows the page's next live demo in place of the slide. */
    DEMO("demo"),

    /** V: plays the slide's next video in place of it. */
    VIDEO("video"),

    /** K: pauses the video, or plays it on. */
    PAUSE("pause"),

    /** Ctrl ]: back from a demo or video to the slide, or from the demo browser to the terminal. */
    CLOSE("close"),

    /** Page Down: puts the demo's next step on its input line, or moves the demo browser on. */
    DEMO_NEXT_STEP("demo-next-step"),

    /** Page Up: puts the previous step on the input line. */
    DEMO_PREVIOUS_STEP("demo-previous-step"),

    /** Enter: runs the step on the input line, or opens its web page. */
    DEMO_RUN_STEP("demo-run-step"),
}

// ── From the phone ──────────────────────────────────────────────────────────────────────────────

/** A message the phone writes to Command. */
sealed interface Command {
    fun toJson(): JsonObject

    /** The message as the text written into frames. */
    fun encode(): String = toJson().toString()

    /**
     * The first message after subscribing, on every connection. [phone] is the 16 hex digits the
     * app made the first time it ran; [pictures] says which slide pictures the phone already has,
     * so burfdeck sends only the others.
     */
    data class Hello(
        val app: String,
        val phone: String,
        val pictures: PicturesHave? = null,
        val protocol: Int = RemoteService.PROTOCOL,
    ) : Command {
        override fun toJson() = buildJsonObject {
            put("type", "hello")
            put("protocol", protocol)
            put("app", app)
            put("phone", phone)
            if (pictures != null && pictures.have.isNotEmpty()) {
                put("pictures", buildJsonObject {
                    put("set", pictures.set)
                    put("have", buildJsonArray {
                        for (range in pictures.have) add(buildJsonArray { add(JsonPrimitive(range.first)); add(JsonPrimitive(range.last)) })
                    })
                })
            }
        }
    }

    /** The picture set the phone has, and which of its slides, as ranges with both ends included. */
    data class PicturesHave(val set: String, val have: List<IntRange>)

    /** As → while presenting: a bullet at a time on a page that builds, else the next screen. */
    data object Next : Command {
        override fun toJson() = buildJsonObject { put("type", "go"); put("move", "next") }
    }

    /** As ← while presenting. */
    data object Previous : Command {
        override fun toJson() = buildJsonObject { put("type", "go"); put("move", "previous") }
    }

    /** Goes to a slide by the number its footer shows, counting every screen from 1. */
    data class GoTo(val slide: Int) : Command {
        override fun toJson() = buildJsonObject { put("type", "go"); put("slide", slide) }
    }

    /** As P in the author's window: from the slide on show, unless [slide] names one. */
    data class StartPresenting(val slide: Int? = null) : Command {
        override fun toJson() = buildJsonObject {
            put("type", "start-presenting")
            if (slide != null) put("slide", slide)
        }
    }

    /** As Esc while presenting. */
    data object StopPresenting : Command {
        override fun toJson() = buildJsonObject { put("type", "stop-presenting") }
    }

    /** One of the presenting windows' keys. */
    data class Press(val action: PresentingAction) : Command {
        override fun toJson() = buildJsonObject { put("type", "press"); put("action", action.wire) }
    }

    /**
     * How the pointer should look. Sent when the presenter changes it, and as soon as `welcome`
     * arrives when a look is saved from an earlier lecture: never before `welcome`, since
     * burfdeck refuses everything but `hello` from a phone not yet allowed.
     */
    data class SetPointerStyle(val style: PointerStyle) : Command {
        override fun toJson() = buildJsonObject {
            put("type", "pointer-style")
            put("size", style.size)
            put("trail", style.trail)
            put("colour", style.colour.wire)
        }
    }

    /** Removes the lines drawn from the phone. For drawing (issue 242). */
    data object ClearDrawing : Command {
        override fun toJson() = buildJsonObject { put("type", "clear-drawing") }
    }

    /** How many picture chunks the phone has received on this connection, counting every picture. */
    data class Ack(val chunks: Int) : Command {
        override fun toJson() = buildJsonObject { put("type", "ack"); put("chunks", chunks) }
    }

    /** Asks for one slide's picture again, when its chunks did not join up into a JPEG. */
    data class PictureAgain(val slide: Int) : Command {
        override fun toJson() = buildJsonObject { put("type", "picture-again"); put("slide", slide) }
    }
}

// ── To the phone ────────────────────────────────────────────────────────────────────────────────

/** Why a phone that said `hello` is not (yet) welcomed. */
enum class AccessState(val wire: String) {
    /** burfdeck's window is asking the presenter whether to allow this phone. */
    ASKING("asking"),

    /** The presenter said no; burfdeck disconnects the phone next. */
    REFUSED("refused"),

    /** This app speaks an older version of the contract than burfdeck can talk to. */
    UPDATE_PHONE("update-phone"),

    /** This app speaks a newer version of the contract than burfdeck on the laptop. */
    UPDATE_BURFDECK("update-burfdeck"),
}

/** One live demo a slide's `::: demo` box names. */
data class DemoName(val name: String, val title: String, val ready: Boolean)

/** One step of a live demo, as the presenter view lists it. */
data class DemoStep(
    /** Counts from 1 in the whole demo, as the presenter view numbers steps. */
    val number: Int,
    /** `run`, `open`, `show-browser`, `mark` or `mark-page`, kept as written so a newer kind still shows. */
    val kind: String,
    /** The command, the web address, the text or selector to mark; null for `show-browser`. */
    val text: String?,
    val note: String?,
    val ran: Boolean,
    /** Only on a mark step that has run: false when its text was not on the page. */
    val found: Boolean?,
)

/** The live demo on show in place of the slide, with the slide's steps. */
data class DemoOnShow(
    val name: String,
    val title: String,
    /** The demo browser is on show in place of the terminal. */
    val browsing: Boolean,
    /** The number of the step on the input line, or null before one is put there. */
    val line: Int?,
    /** How many steps the whole demo has. */
    val total: Int,
    /** How many steps belong to slides before this one, and after it. */
    val before: Int,
    val after: Int,
    val steps: List<DemoStep>,
)

/**
 * Where the lecture is in its timing plan, as the laptop sent it. [left] and [late] are seconds
 * at the moment the message was sent; the phone keeps the clock itself from there (see
 * dev.burfdeck.remote.session.TimingClock).
 */
data class TimingPlace(
    val sections: Int,
    /** The section the lecture is in, or null before the first section's page has been shown. */
    val section: String?,
    val index: Int?,
    val left: Int?,
    val late: Int?,
)

/** A message the laptop sends on State. Each replaces everything the phone knew about its part. */
sealed interface State {
    data class Access(val phone: String, val state: AccessState, val protocol: Int?) : State

    data class Welcome(val phone: String, val protocol: Int, val burfdeck: String, val computer: String) : State

    /** The deck the phone is driving. */
    data class Deck(val title: String) : State

    /** The slide on show, whole. */
    data class Slide(
        /** The footer's number, from 1, of how many in the deck. */
        val slide: Int,
        val slides: Int,
        /** The page's file name without `.md`, its place in the deck from 1, and its title. */
        val page: String,
        val number: Int,
        val title: String,
        /** Which of the page's screens this is, from 1, of how many. */
        val screen: Int,
        val screens: Int,
        /** The page's `::: cues` and `::: notes` boxes, in markdown as the author wrote them. */
        val cues: String,
        val notes: String,
        val demos: List<DemoName>,
        /**
         * How many videos V plays on the screen on show (0 while not presenting). Null from a
         * burfdeck too old to say, which leaves Video lit as before, rather than dimming a key
         * that may work.
         */
        val videos: Int? = null,
    ) : State

    /** Whether the deck is being presented, and what the room sees. */
    data class Presenting(
        val presenting: Boolean,
        val presenterView: Boolean,
        val blank: Boolean,
        /** On a page that builds, how many bullets are showing; null when all are. */
        val build: Int?,
        /** Null while the slide is on show; otherwise whether the video playing in its place is paused. */
        val videoPaused: Boolean?,
        /** The live demo shown in place of the slide, or null. */
        val demo: String?,
    ) : State {
        companion object {
            val NOT_PRESENTING = Presenting(false, false, false, null, null, null)
        }
    }

    data class Demo(val demo: DemoOnShow?) : State

    data class Timing(val timing: TimingPlace?) : State

    /** A set of slide pictures is coming on Pictures. */
    data class Pictures(val set: String, val slides: Int, val width: Int, val height: Int, val format: String) : State

    /**
     * How the pointer looks now. [colour] is null when the laptop names a colour this app does not
     * know, which leaves the colour as it was, as burfdeck does with an unknown colour.
     */
    data class PointerStyleNow(val size: Double, val trail: Int, val colour: PointerColour?) : State

    /** Why a command did nothing, in words for the presenter. */
    data class Note(val text: String) : State

    companion object {
        /**
         * Reads one whole message. Null when it is not JSON, has a `type` this app does not know,
         * or lacks a field the app needs.
         */
        fun decode(text: String): State? {
            val root = try {
                Json.parseToJsonElement(text)
            } catch (_: IllegalArgumentException) {
                return null
            } as? JsonObject ?: return null
            return try {
                read(root)
            } catch (_: Missing) {
                null
            }
        }

        private fun read(o: JsonObject): State? = when (o.string("type")) {
            "access" -> AccessState.entries.firstOrNull { it.wire == o.string("state") }?.let {
                Access(o.need { string("phone") }, it, o.int("protocol"))
            }
            "welcome" -> Welcome(
                phone = o.need { string("phone") },
                protocol = o.need { int("protocol") },
                burfdeck = o.string("burfdeck") ?: "",
                computer = o.string("computer") ?: "",
            )
            "deck" -> Deck(o.need { string("title") })
            "slide" -> Slide(
                slide = o.need { int("slide") },
                slides = o.need { int("slides") },
                page = o.string("page") ?: "",
                number = o.int("number") ?: 0,
                title = o.string("title") ?: "",
                screen = o.int("screen") ?: 1,
                screens = o.int("screens") ?: 1,
                cues = o.string("cues") ?: "",
                notes = o.string("notes") ?: "",
                demos = o.objects("demos").mapNotNull { d ->
                    val name = d.string("name") ?: return@mapNotNull null
                    DemoName(name, d.string("title") ?: name, d.bool("ready") ?: false)
                },
                videos = o.int("videos"),
            )
            "presenting" -> {
                Presenting(
                    presenting = o.need { bool("presenting") },
                    presenterView = o.bool("presenterView") ?: false,
                    blank = o.bool("blank") ?: false,
                    build = o.int("build"),
                    videoPaused = (o["video"] as? JsonObject)?.let { it.bool("paused") ?: false },
                    demo = o.string("demo"),
                )
            }
            "demo" -> Demo((o["demo"] as? JsonObject)?.let(::readDemo))
            "timing" -> Timing((o["timing"] as? JsonObject)?.let { t ->
                TimingPlace(
                    sections = t.int("sections") ?: 0,
                    section = t.string("section"),
                    index = t.int("index"),
                    left = t.int("left"),
                    late = t.int("late"),
                )
            })
            "pictures" -> Pictures(
                set = o.need { string("set") },
                slides = o.need { int("slides") },
                width = o.int("width") ?: 0,
                height = o.int("height") ?: 0,
                format = o.string("format") ?: "jpeg",
            )
            "pointer-style" -> PointerStyle.of(
                o.need { number("size") },
                o.need { int("trail") },
                PointerColour.WHITE,
            ).let { PointerStyleNow(it.size, it.trail, PointerColour.fromWire(o.string("colour"))) }
            "note" -> Note(o.need { string("text") })
            else -> null
        }

        private fun readDemo(d: JsonObject) = DemoOnShow(
            name = d.need { string("name") },
            title = d.string("title") ?: d.need { string("name") },
            browsing = d.bool("browsing") ?: false,
            line = d.int("line"),
            total = d.int("total") ?: 0,
            before = d.int("before") ?: 0,
            after = d.int("after") ?: 0,
            steps = d.objects("steps").mapNotNull { s ->
                val number = s.int("number") ?: return@mapNotNull null
                DemoStep(
                    number = number,
                    kind = s.string("kind") ?: "run",
                    text = s.string("text"),
                    note = s.string("note"),
                    ran = s.bool("ran") ?: false,
                    found = s.bool("found"),
                )
            },
        )
    }
}

// ── Reading fields leniently ────────────────────────────────────────────────────────────────────

/** Thrown inside [State.decode] when a field the app needs is missing; never escapes it. */
private class Missing : RuntimeException()

private inline fun <T> JsonObject.need(read: JsonObject.() -> T?): T = read() ?: throw Missing()

private fun JsonObject.primitive(key: String): JsonPrimitive? =
    (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }

private fun JsonObject.string(key: String): String? = primitive(key)?.takeIf { it.isString }?.content

private fun JsonObject.number(key: String): Double? = primitive(key)?.takeIf { !it.isString }?.doubleOrNull

/** A whole number; a number with a fraction (312.4 seconds) is rounded rather than refused. */
private fun JsonObject.int(key: String): Int? = number(key)?.takeIf { it.isFinite() }?.roundToInt()

private fun JsonObject.bool(key: String): Boolean? = primitive(key)?.takeIf { !it.isString }?.booleanOrNull

private fun JsonObject.objects(key: String): List<JsonObject> =
    (this[key] as? JsonArray)?.filterIsInstance<JsonObject>() ?: emptyList()

/** For tests and the debug screen: a message's JSON tree, to compare regardless of key order. */
fun parseJson(text: String): JsonElement = Json.parseToJsonElement(text)
