package dev.burfdeck.remote.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class MarkdownTest {
    private fun plain(text: String) = listOf(Run(text))

    @Test
    fun paragraphsJoinTheirLinesAndSplitAtBlankLines() {
        assertEquals(
            listOf(Block.Paragraph(plain("Water moves towards the side with more in it.")), Block.Paragraph(plain("Then pause."))),
            parseMarkdown("Water moves towards\nthe side with more in it.\n\nThen pause."),
        )
    }

    @Test
    fun listsHeadingsQuotesAndCode() {
        assertEquals(
            listOf(
                Block.Heading(plain("Before the demo")),
                Block.Item(plain("Ask who has seen a raisin swell"), depth = 0),
                Block.Item(plain("and why"), depth = 1),
                Block.Item(plain("Count to three"), depth = 0, number = 1),
                Block.Quote(plain("A quotation")),
                Block.Code("git log\n  --oneline"),
            ),
            parseMarkdown("## Before the demo\n- Ask who has seen\n  a raisin swell\n  * and why\n1. Count to three\n\n> A quotation\n\n```sh\ngit log\n  --oneline\n```"),
        )
    }

    @Test
    fun boldItalicCodeAndLinksInsideALine() {
        assertEquals(
            listOf(
                Run("A "),
                Run("bold", bold = true),
                Run(" and "),
                Run("slanted", italic = true),
                Run(" "),
                Run("git", code = true),
                Run(" link to the guide."),
            ),
            parseInline("A **bold** and _slanted_ `git` [link to the guide](https://example.org)."),
        )
    }

    @Test
    fun markersWithNoPartnerAndUnderscoresInWordsStayAsWritten() {
        assertEquals(plain("5 * 3 is list_cards, and 2 ** 8"), parseInline("5 * 3 is list_cards, and 2 ** 8"))
        assertEquals(plain("a *literal* star"), parseInline("a \\*literal\\* star"))
    }

    @Test
    fun nothingIsLost() {
        // A table is not drawn as one, but its words are all still there.
        val blocks = parseMarkdown("| a | b |\n|---|---|\n| 1 | 2 |")
        assertEquals(listOf(Block.Paragraph(plain("| a | b | |---|---| | 1 | 2 |"))), blocks)
    }
}
