package dev.burfdeck.remote.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp

// Cues and notes arrive as the markdown the author wrote in the page's `::: cues` and `::: notes`
// boxes (docs/remote.md, "slide"), and the phone draws them in its own way, for its own screen.
//
// The phone shows only what a presenter glances at mid-sentence: paragraphs, bullet and numbered
// lists, headings, quotes, code, and bold, italic and code inside a line. A full markdown library
// was not added for this: notes are a few lines, the rules below cover what authors write in them,
// and anything else (a table, a picture) still shows as its plain text rather than disappearing,
// so nothing the author wrote is ever hidden from the presenter.

/** One piece of a line: its text and how it is set. */
data class Run(val text: String, val bold: Boolean = false, val italic: Boolean = false, val code: Boolean = false)

/** One block of cues or notes, in the order written. */
sealed interface Block {
    data class Paragraph(val runs: List<Run>) : Block

    data class Heading(val runs: List<Run>) : Block

    /** A bullet, or a numbered item when [number] is given. [depth] is 0 at the margin. */
    data class Item(val runs: List<Run>, val depth: Int, val number: Int? = null) : Block

    data class Quote(val runs: List<Run>) : Block

    /** A fenced code block, kept line for line. */
    data class Code(val text: String) : Block
}

private val HEADING = Regex("""^#{1,6}\s+(.*?)\s*#*\s*$""")
private val BULLET = Regex("""^(\s*)[-*+]\s+(.*)$""")
private val NUMBERED = Regex("""^(\s*)(\d{1,9})[.)]\s+(.*)$""")
private val QUOTE = Regex("""^\s*>\s?(.*)$""")
private val FENCE = Regex("""^\s*(```|~~~)""")

/** Splits [markdown] into blocks. Never fails: what it does not recognise is a paragraph. */
fun parseMarkdown(markdown: String): List<Block> {
    val blocks = mutableListOf<Block>()
    val paragraph = mutableListOf<String>()
    var quote = mutableListOf<String>()
    var item: Triple<Int, Int?, MutableList<String>>? = null

    fun flush() {
        if (paragraph.isNotEmpty()) blocks += Block.Paragraph(parseInline(paragraph.joinToString(" ")))
        paragraph.clear()
        if (quote.isNotEmpty()) blocks += Block.Quote(parseInline(quote.joinToString(" ")))
        quote = mutableListOf()
        item?.let { (depth, number, lines) -> blocks += Block.Item(parseInline(lines.joinToString(" ")), depth, number) }
        item = null
    }

    val lines = markdown.replace("\r\n", "\n").split('\n')
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        i++
        val fence = FENCE.find(line)
        if (fence != null) {
            flush()
            val code = mutableListOf<String>()
            while (i < lines.size && !lines[i].trimStart().startsWith(fence.groupValues[1])) code += lines[i++]
            i++ // the closing fence, or the end
            blocks += Block.Code(code.joinToString("\n"))
            continue
        }
        if (line.isBlank()) {
            flush()
            continue
        }
        val heading = HEADING.matchEntire(line)
        if (heading != null) {
            flush()
            blocks += Block.Heading(parseInline(heading.groupValues[1]))
            continue
        }
        val bullet = BULLET.matchEntire(line)
        val numbered = NUMBERED.matchEntire(line)
        when {
            bullet != null -> {
                flush()
                item = Triple(bullet.groupValues[1].length / 2, null, mutableListOf(bullet.groupValues[2]))
            }
            numbered != null -> {
                flush()
                item = Triple(numbered.groupValues[1].length / 2, numbered.groupValues[2].toInt(), mutableListOf(numbered.groupValues[3]))
            }
            QUOTE.matchEntire(line) != null -> {
                if (paragraph.isNotEmpty() || item != null) flush()
                quote += QUOTE.matchEntire(line)!!.groupValues[1]
            }
            // A line straight after a list item, indented or not, carries on that item, as
            // markdown reads it.
            item != null -> item!!.third += line.trim()
            quote.isNotEmpty() -> quote += line.trim()
            else -> paragraph += line.trim()
        }
    }
    flush()
    return blocks
}

/**
 * Reads bold (`**` or `__`), italic (`*` or `_`), code (backticks) and links (`[words](address)`,
 * shown as their words) inside one line. A marker with no partner is kept as written.
 */
fun parseInline(text: String): List<Run> {
    val runs = mutableListOf<Run>()
    val plain = StringBuilder()
    var bold = false
    var italic = false

    /** Adds [run], joined to the last one when they are set alike. */
    fun add(run: Run) {
        val last = runs.lastOrNull()
        if (last != null && !last.code && !run.code && last.bold == run.bold && last.italic == run.italic) {
            runs[runs.size - 1] = last.copy(text = last.text + run.text)
        } else {
            runs += run
        }
    }

    fun emit() {
        if (plain.isNotEmpty()) add(Run(plain.toString(), bold, italic))
        plain.clear()
    }

    var i = 0
    while (i < text.length) {
        val c = text[i]
        when {
            c == '\\' && i + 1 < text.length && text[i + 1] in "\\`*_[]()#+-.!>~" -> {
                plain.append(text[i + 1])
                i += 2
            }
            c == '`' -> {
                val end = text.indexOf('`', i + 1)
                if (end < 0) {
                    plain.append(c)
                    i++
                } else {
                    emit()
                    add(Run(text.substring(i + 1, end), bold, italic, code = true))
                    i = end + 1
                }
            }
            c == '[' -> {
                val close = text.indexOf("](", i + 1)
                val end = if (close < 0) -1 else text.indexOf(')', close + 2)
                if (close < 0 || end < 0) {
                    plain.append(c)
                    i++
                } else {
                    // The link's words, read for their own bold and italic; the address is left out.
                    emit()
                    parseInline(text.substring(i + 1, close)).forEach {
                        add(it.copy(bold = it.bold || bold, italic = it.italic || italic))
                    }
                    i = end + 1
                }
            }
            (c == '*' || c == '_') && text.startsWith("$c$c", i) -> {
                val marker = "$c$c"
                if (if (bold) closes(text, i) else opens(text, i, 2) && hasPartner(text, i + 2, marker)) {
                    emit()
                    bold = !bold
                } else {
                    plain.append(marker)
                }
                i += 2
            }
            c == '*' || (c == '_' && wordEdge(text, i)) -> {
                if (if (italic) closes(text, i) else opens(text, i, 1) && hasPartner(text, i + 1, "$c")) {
                    emit()
                    italic = !italic
                } else {
                    plain.append(c)
                }
                i++
            }
            else -> {
                plain.append(c)
                i++
            }
        }
    }
    emit()
    return runs
}

/** An underscore inside a word (snake_case) is a letter, not italics. */
private fun wordEdge(text: String, i: Int): Boolean {
    val before = text.getOrNull(i - 1)
    val after = text.getOrNull(i + 1)
    return before == null || !before.isLetterOrDigit() || after == null || !after.isLetterOrDigit()
}

/** A marker opens only with a letter straight after it: "5 * 3" is a sum, not italics. */
private fun opens(text: String, i: Int, width: Int): Boolean = text.getOrNull(i + width)?.isWhitespace() == false

/** A marker closes only with a letter straight before it. */
private fun closes(text: String, i: Int): Boolean = text.getOrNull(i - 1)?.isWhitespace() == false

/**
 * Whether [marker] comes again from [from] on, able to close: after a letter, and for a single
 * marker not as half of a double one.
 */
private fun hasPartner(text: String, from: Int, marker: String): Boolean {
    var j = from + 1
    while (j < text.length) {
        if (text.startsWith(marker, j)) {
            val double = marker.length == 1 && (text.getOrNull(j + 1) == marker[0] || text.getOrNull(j - 1) == marker[0])
            if (!double && closes(text, j)) return true
        }
        j++
    }
    return false
}

/** [runs] as one styled string; code in the monospaced font, on its own faint background. */
fun styled(runs: List<Run>, codeBackground: Color): AnnotatedString = buildAnnotatedString {
    for (run in runs) {
        val style = SpanStyle(
            fontWeight = if (run.bold) FontWeight.Bold else null,
            fontStyle = if (run.italic) FontStyle.Italic else null,
            fontFamily = if (run.code) AtkinsonMono else null,
            background = if (run.code) codeBackground else Color.Unspecified,
        )
        withStyle(style) { append(run.text) }
    }
}

/** Draws [markdown] in [style] and [colour], a block under a block. */
@Composable
fun Markdown(markdown: String, style: TextStyle, colour: Color, modifier: Modifier = Modifier) {
    val app = LocalAppColours.current
    val blocks = remember(markdown) { parseMarkdown(markdown) }
    val codeBackground = app.bgInset.colour
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (block in blocks) {
            when (block) {
                is Block.Paragraph -> Text(styled(block.runs, codeBackground), style = style, color = colour)
                is Block.Heading -> Text(styled(block.runs, codeBackground), style = style.copy(fontWeight = FontWeight.Bold), color = colour)
                is Block.Quote -> Row {
                    Text("▍", style = style, color = app.borderStrong.colour)
                    Text(styled(block.runs, codeBackground), style = style.copy(fontStyle = FontStyle.Italic), color = colour)
                }
                is Block.Item -> Row(Modifier.padding(start = (block.depth * 16).dp)) {
                    Text(
                        block.number?.let { "$it." } ?: "•",
                        style = style,
                        color = app.textMuted.colour,
                        modifier = Modifier.width(if (block.number != null) 24.dp else 16.dp),
                    )
                    Text(styled(block.runs, codeBackground), style = style, color = colour)
                }
                is Block.Code -> Text(
                    block.text,
                    style = Type.command,
                    color = colour,
                    modifier = Modifier.padding(start = 8.dp),
                )
            }
        }
    }
}
