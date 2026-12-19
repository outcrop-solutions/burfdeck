// What an assistant is told the moment it connects to the tools: the MCP standard's "server
// instructions", sent in the answer to `initialize`, which assistants such as Claude Code put in
// front of the model before it calls a single tool (issue 256).
//
// Each tool's description already says how to use that tool, but an assistant reads them one at a
// time, and nothing in them gave the whole picture: that a deck is changed by editing its files,
// that a page carries no font or colour, that a spilled page's extra screens must never be typed
// into the markdown. An assistant found these out by trial and error, or not at all. The rules
// here are the four in CLAUDE.md that bind anyone writing a deck, said for an assistant.
//
// It is kept short, about 300 words, because it is read on every connection whether the work is
// about decks or not, and a long briefing costs every session. The detail is in the authoring
// guide, docs/authoring.md, which read_guide gives a section at a time; this says when to ask for it.
export const INSTRUCTIONS = `burfdeck makes slides from plain files. A deck is a folder holding deck.toml (its title, theme and the order of its pages) and pages/, one markdown file per page, inside a project folder that holds layouts/ and themes/. These tools look at a deck and drive the author's window; none of them changes a file.

Rules that are never broken:
- The files are the only source of truth. Change a deck by editing its files; burfdeck refits them as if the author had typed.
- A page's front matter holds \`type\` (one of the theme's page types) and, if its bullets should come in one at a time, \`build: true\`. Nothing else. A page never carries a font, size, colour, position, layout or transition: the theme decides them all.
- A page that does not fit shrinks, then spills onto more screens. Those screens exist only in burfdeck: never write them into the markdown. To break a page where you choose, type a line of \`---\`; to split it, make a second page.
- Fonts, pictures and videos come from files in the repository, never from the web. A picture's path is relative to its page: ../images/name.svg.
- The order of pages is \`pages\` in deck.toml: a new page needs its file and a line there.
- Leave committing to the author.

The working loop:
1. list_page_types before writing: the theme's page types, their boxes, and roughly how much each holds.
2. Write or edit the markdown.
3. check_deck: exact and cheap. Cut or split every page on three or more screens, and fix every problem it gives by line.
4. render_slide only for pages check_deck flags or that you changed. A picture costs far more than the report.

How to write a deck is in the authoring guide. read_guide with no section lists its sections, from a deck made from nothing to boxes, notes, demos and the timing plan; with a section, it gives that one. read_guide with guide "file-formats" gives every field of every file.`;
