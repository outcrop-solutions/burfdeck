# What does the sample project hold?

Three decks written with burfdeck, the burfdeck theme (and a branded copy of it), and the three layout sets: slides
(presentation), A4 handouts (paper) and a column to read on a phone (phone). It is what a newcomer
opens first: the app's "Start from the sample" copies `layouts/`, `themes/` and the three decks
into a folder they choose, and opens the walk-through (the README's getting-started guide). The
lecture is also what the engine was judged on in milestone M1, and what the picture tests and the
app's tests draw.

## The walk-through: `getting-started/`

"Getting started with BurfDeck", 23 pages, and the deck "Start from the sample" opens. It teaches
by doing: each page explains one thing, and on most a callout ("Try it: …") asks the reader to do
it there and then, in the copy they just made. They turn the pages from the keyboard, edit the page
they are reading and watch it change, learn the five words BurfDeck uses (deck, layout, theme,
page type, layout set), change a page's type, make it spill and undo it, find its
speaker notes on the handout, present it, add a page with Ctrl K, break a page type on purpose to
see the warning, run a live demo, export, and commit it to git. The last pages point at an
assistant, show how a project is laid out, and start their own deck.

Its live demo, `demos/first-demo/`, is the smallest a demo can be: Alpine's shell and one text
file, three steps, to try D, Page Down, Enter and Ctrl ] while presenting. Building it needs
Docker, and fetches Alpine once.

## Why burfdeck: `what-is-burfdeck/`

"What is BurfDeck?", 29 pages: a talk to give, or to send out, or to read, for people who already
write in a text editor and keep their work in git. After what burfdeck is, a screenshot of its
window and a page on fitting and spilling, it has three parts, one for each thing it does that other
slide tools do not: a deck is a git repository, live demos run inside the deck, and any AI assistant
can see the slides it changes, through the MCP server the app serves while it is open (MCP is the
open standard agents use for tools). Connecting one is a single small file in the deck's
repository, which the deck shows. It ends with the three shapes a deck comes in, who burfdeck is
for (and is not for yet), and how to try it.

It has no live demo of its own, because it is made to be sent to people who do not have
burfdeck yet, and a live demo runs only in burfdeck. Its demos are screenshots instead, of
burfdeck presenting the Git lecture's history from the lectures repository, where the Innovation
Sprint Lab is written in burfdeck: a reviewer's change to a slide word by word, and the lecture
renumbered from 1 to 2 in `deck.toml`. That demo replayed five real commits with their real
subjects and dates, and the real text of five of the lecture's 62 pages; it is in this
repository's history (commit 4f38d13) if it is wanted again.

Its pages on a deck as a folder, a slide change as a diff and a demo file show the same lectures
repository: its real folders, a real one-line change from a review, and part of the Git lecture's
own demo.

Its five pictures were made by burfdeck itself: the screenshot is the app open on this deck, with
nvim and git in the title bar; two show the git demo being presented, the room's screen alone and
beside the presenter view; the other two are exported slides, put together and labelled
(`docs/licences.md`).

It is the one deck here that carries the BurfDeck logo: it uses the burfdeck-brand theme, which
puts the logo in every footer and on the title page. Its prose writes the name as the logo does,
BurfDeck.

This folder is a burfdeck project: `layouts/` and `themes/` sit here, beside the decks
(`docs/file-formats.md`, section 1).

## The lecture: `mcp-lecture/`

"Shipping Code in the Age of AI – MCP: how AI assistants get hands", given on 1 December 2026.
It was first built as a LibreOffice deck by a script, finished in Google Slides, and converted to
burfdeck pages from the final deck for issue 4. **The text is the lecture's own, word for word**;
only its structure changed, and one doubled word ("on on" in the agenda) was corrected.
Thirty-five pages, with tables, code, speaker notes, a title page and three pictures in `images/`,
ending with the "Putting This Semester Together" section that closed the course. The pictures are
drawings made for burfdeck, standing in for the screenshots and course logo the lecture first
used, which were not ours to give away (`docs/licences.md`).

The original deck used four things the burfdeck layouts do not have yet. They are kept, so
nothing was lost, in the form the layouts will need:

- **Callouts**, the highlighted line under a slide's content, are `::: callout` boxes, and
  **"Curious?" lines**, the pointer at the foot of some slides, are `::: curious` boxes. Both are
  boxes of the title-body layout, below the text, which the theme styles.
- **Flow diagrams** (text in, the model, text out) were drawn as shapes, not pictures. They are a
  line of text with arrows until they are drawn as pictures.
- **Cards**, three side by side or four in a grid, are bullets with a bold heading.

Code samples keep their content, but not the original's yellow highlighting of the parts to read,
because the code role has no highlighting yet.

The lecture's "Demo" page has a live demo, `demos/mcp-board/`, added for burfdeck's demos. The
lecture itself showed an assistant moving cards on a real GitHub board, which needs the network
and an account, and a presenter cannot count on either in a lecture hall. The demo stands in for
it with no network at all: a small MCP server written in plain Python keeps a made-up board in a
file inside its container, and a command, `mcp`, sends it one request at a time and prints the
request and the answer. The presenter plays the assistant's part. Its five steps ask the server
which tools it has, list the cards in Planning, try to move a card to Done (the server refuses,
with the lecture's own sentence on why: Done follows a merge), move the card to Backlog instead,
and list Backlog to show it arrived. Press the title bar's Demos button once before presenting to
build it; it needs Docker.

## The test deck: `spill-tests/`

Eight pages that spill, because the lecture above was fitted by hand for its original slides
and none of its pages runs long enough to. **Every page reuses the
lecture's own text**, rearranged so each one exercises a rule from `docs/project-summary.md`,
section 4: one long list, sub-bullets a split falls between, one point with too many sub-points,
headings near a screen's end, lines that lead into a list, a forced `---` break, and a code block
and a table too big for any screen, which are split between lines and rows (issue 79). Only the
page titles and the few lead-in lines are new.

To see how each page splits, run `pnpm preview examples/spill-tests` and open
`preview/spill-tests/index.html`; the same works for `examples/mcp-lecture`.

They were first made for judging the splits on real material (issue 17), and are kept as the
deck the tests run on: the app's measurer, the server, the window and the nvim plugin are all
tested on a copy of it. A change to these pages can change what those tests expect.

## The layouts: `layouts/`

Three layout sets, each with the same eight layouts, one file each: title, section, title-body,
two-columns, text-image, full-image, quote and code. Each file says what the layout is for, and
each set's `set.toml` says what the set is. `docs/file-formats.md`, sections 3 and 4, explains
every field.

- **`presentation/`**: slides, 1920 by 1080, as the Penpot "Layouts" page draws them (issue 28).
- **`paper/`**: A4 handouts. Pages are stacked down each sheet, each as tall as its content, under
  its slide number, with its speaker notes. The lecture takes 16 sheets.
- **`phone/`**: 390 pixels wide. The pages scroll as one column, each as tall as its content, and
  the export is a PDF a phone scrolls through. On the phone, the lecture's JSON examples are too
  wide for the column even at the smallest code size, so their long lines wrap, and the app says
  so; and the page with two pictures side by side stacks them, so the second goes on a screen of
  its own.

## The theme: `themes/burfdeck/`

The look of every deck here, in all three sets: `theme.toml`, its three font families with their
licences in `fonts/`, and the title page's cards and the footer's mark in `backgrounds/`. A page's
`type` is one of its 13 page types: one per layout (`two-columns`), and the five looks the Penpot
design draws on some of them (`title-accent`, `section-dark`, `title-body-dark`,
`title-body-accent`, `quote-dark`). The page type picks the layout, from whichever set is being
viewed, and the look (default, dark or accent) that colours it. The app, the exports and
`pnpm preview` all draw with it. Every font and picture here may be passed on with the project
(`docs/licences.md`).

Its colours, fonts and sizes come from the Penpot design through `pnpm theme`
(`design/README.md`); the rest of the file is written by hand.

## BurfDeck's own brand: `themes/burfdeck-brand/`

The burfdeck theme dressed up for decks about burfdeck itself, the ones sent to people who have
never seen it. It names `extends = "burfdeck"`, so it keeps that theme's fonts, sizes, layouts
and page types, and changes how slides look:

- the BurfDeck logo in every footer, and on the title page's front card;
- a second brand colour, coral, for bullets, and for the kickers on dark pages;
- the accent look on a cobalt-to-violet gradient, and the dark look in deep navy with a cobalt and
  a coral glow;
- the cream pages with a soft glow in one corner and a coral bar over the title;
- the B of the logo's mark, huge, down the right edge of a page of words, as the lectures' own
  theme draws it;
- two page types of its own: `section-accent`, a part page on the gradient, which "What is
  BurfDeck?" gives its part on live demos, and `title-body-side`, a page of words beside the B,
  which it gives the 6 pages that have nothing else to look at.

Handouts and the phone column keep the burfdeck theme's plain backgrounds: a glow cut to an
upright sheet looks like a smudge, and a printer wastes ink on it.

It is a separate theme so that the burfdeck theme, the one people start their own decks from,
stays free of burfdeck's logo and its marketing colours. The logo comes from the Penpot design
(`design/README.md`); the gradients and coral are this theme's own, not yet in the design.
