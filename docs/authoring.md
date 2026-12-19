# How do I write a deck that burfdeck can fit?

This guide is for anyone writing a burfdeck deck: a person in a text editor, or an AI assistant
working through burfdeck's assistant tools. It starts with a whole deck built from nothing, step
by step, then takes each subject in turn. It says how to write each thing and why; every field
of every file is listed in [file-formats.md](file-formats.md), which this guide points into
rather than repeats.

Three ideas carry everything else:

- **A deck is plain files.** A folder with a `deck.toml` and one markdown file per page. burfdeck
  reads them and draws the slides; it never keeps text of its own. To change a deck, change its
  files.
- **A page says what, never how.** It names one page type from the theme and supplies the words,
  pictures and code. The theme decides every font, size, colour, position and transition.
- **Text that runs long is fitted for you.** It steps down through the theme's sizes, then
  spills onto a second screen titled "(continued)". The extra screens exist only in burfdeck;
  they are never written into the file.

An assistant reads this guide through the `read_guide` tool, one section at a time: with no
section, it lists them. The sections are below, each under its own heading. Where this guide
says "file-formats.md, section 7", an assistant reads that with `read_guide`, `guide` set to
`file-formats` and `section` to `7`.

## From nothing to a deck

This builds a 20-minute talk, "Life in a pond", from an empty folder. An assistant does the same
steps with its own file tools and burfdeck's assistant tools; a person does them in an editor,
with burfdeck's window open beside it.

**1. Find the project.** A deck lives in a project: a folder holding `layouts/` and `themes/`,
usually a git repository. `list_decks` names the project's folder and the decks already in it.
With no project yet, the app's start screen has "Start from the sample", which copies the
sample's layouts and themes into a folder of the author's choosing. A deck outside any project has
no theme to draw with.

**2. Make the deck's folder**, anywhere below the project's folder: `pond-life/`, with a `pages/`
folder for the pages and an `images/` folder for the pictures. Names are lower case, with words
joined by hyphens.

**3. Write `deck.toml`.** It names the deck, its theme, and its pages in the order they are shown:

```toml
# pond-life/deck.toml
title = "Life in a pond"
theme = "burfdeck"
footer = "Life in a pond"

pages = [
  "title",
  "why-ponds",
  "who-eats-whom",
  "a-drop-of-water",
]
```

**4. Write the title page**, `pages/title.md`. Every name in `pages` needs a file in `pages/`
with that name and `.md`:

```markdown
---
type: title-accent
---
# Life in a pond

::: kicker
Biology for everyone · Week 2
:::

::: subtitle
A twenty-minute tour of the smallest ecosystem you can walk around
:::
```

**5. Open the deck**, so the author sees it as it grows: `open_deck` with the deck's folder, as
`list_decks` names it. The tools then work on this deck. A person opens it from burfdeck's start
screen. Pages not written yet are reported as missing until they are.

**6. Read the page types before writing the rest.** `list_page_types` says which page types the
deck's theme offers, which boxes each has, which are required, and roughly how much each holds:
"about 11 one-line points of about 108 characters". Writing to those numbers is what makes pages
fit first time: told that, an assistant writes 9 points, not 20.

**7. Write the other pages**, one file each. Most are a heading and some points:

```markdown
---
type: title-body
---
# Why ponds?

- Small enough to sample in an afternoon
- Every level of a food web, in one place
- They change with the seasons, so there is always something new

::: notes
Ask who has dipped a jar in a pond. Most hands go up; that is the point.
:::
```

**8. Check it.** `check_deck` says how every page fitted: at the largest size, smaller, or
spilled onto more screens, with each page's problems by line. It is exact and cheap. Fix what it
reports ("Reading check_deck" and "When a page spills", below), and check again.

**9. Look only where it matters.** `render_slide` draws one screen exactly as the room will see
it. Pictures cost far more than the report, so look at the pages the report flags and the ones
just changed, not every page. Then finish the talk: speaker notes and cues, a timing plan for the
presenter view, and the handouts, checked in the paper layout set (`check_deck` with
`layout_set: "paper"`).

**10. Leave committing to the author.** burfdeck never commits, and every change is in a file,
so `git diff` shows exactly what was done.

## The deck folder and deck.toml

```
lectures/                 the project: holds layouts/ and themes/
  layouts/                shared by every deck
  themes/
  pond-life/              a deck: any folder below the project holding deck.toml
    deck.toml             title, theme, pages in order
    pages/                one markdown file per page
      why-ponds.md
    images/               pictures and videos
    demos/                live demos, one folder each
```

`deck.toml` needs three fields: `title`, `theme` (a folder name in the project's `themes/`) and
`pages`. **The order of the pages lives in `pages`, not in file names**, so moving a page is moving
one line, and adding one is a new file plus one line. A file in `pages/` that `pages` does not
list is only a warning, since it may be a draft; a name in `pages` with no file is a problem.

`footer` gives the words in every footer; without it the footer shows only the slide number.
`continued` changes the "(continued)" word for a deck in another language. `stream-videos` and
`[timing]` have sections of their own below. Nothing in `deck.toml` names a layout set: the same
deck gives slides, handouts and a phone copy.

All of the fields are in [file-formats.md](file-formats.md), section 6.

## Pages and page types

A page is one markdown file. Its front matter, the lines between the two `---` at the top, holds
at most two settings:

- `type`, the page type: one of the names the theme lists under `[page-types]`, and that
  `list_page_types` gives. A page without one is the theme's default page type.
- `build: true`, which brings the page's bullets in one at a time while presenting ("Builds",
  below).

Anything else in the front matter is a warning, and is ignored. **A page never carries a font, a
size, a colour, a position, a layout or a transition.** A page type is a layout (where the boxes
go) plus a look (its colours and background), so to make a page look different, choose another
page type.

The body follows five rules:

1. The first `#` heading is the title. A page has one; use `##` and `###` for headings inside
   the text.
2. `::: name` on a line, then the content, then `:::` on a line, puts the content in the box
   with that name.
3. Everything outside a `:::` box goes in the box that flows, usually the body.
4. `---` on a line of its own starts a new screen, where the author wants one.
5. `::: notes` and `::: cues` are for the presenter, never on a slide.

A long title can be broken where it reads best: a `#` line ending in `\` carries the title on to
the next line, and breaks it there.

```markdown
---
type: section-dark
---
# The food \
web

::: kicker
Part 1
:::
```

**Choosing a page type.** The sample's burfdeck theme has 13, one for each of its 8 layouts plus
5 other looks; another theme may have more or fewer, so read `list_page_types` rather than
assuming these.

| Page type | For |
|---|---|
| `title`, `title-accent` | The first page: the talk's title, a kicker above it, a subtitle below |
| `section`, `section-dark` | A break between parts: a title and a short kicker |
| `title-body`, `title-body-dark`, `title-body-accent` | A heading and points or paragraphs. Most pages |
| `two-columns` | A longer list, or two halves to compare, in two columns |
| `text-image` | Points beside a picture, with a caption under the picture |
| `full-image` | One picture across the whole slide, with a caption over it |
| `quote`, `quote-dark` | One sentence worth stopping on, and who said it |
| `code` | Code or a table under a heading |

Change a page's type freely: boxes are matched by name, so a page moved from `title-body` to
`text-image` keeps its title and points, and needs only a `figure` added. A box the new layout
does not have (a `callout`, on `text-image`) stays in the file but is not shown, and is warned
about on its line. Use the other looks sparingly, to mark a change of pace; a deck where every
page is dark has no contrast left.

A new page type is a change to the theme, which every deck using it shares, so it is the author's
to make, not a fix for one page.

The page's fields are in [file-formats.md](file-formats.md), section 7.

## Boxes

A layout names its boxes, and a page fills them by name. In the sample's presentation layouts:

| Layout | Boxes (the one that flows in bold) |
|---|---|
| `title` | `kicker`, `title`, `subtitle` |
| `section` | `kicker`, `title` |
| `title-body` | `title`, **`body`**, `callout`, `curious` |
| `two-columns` | `title`, **`body`** in two columns |
| `text-image` | `title`, **`body`**, `figure`, `caption` |
| `full-image` | `figure`, `caption` (drawn over the picture) |
| `quote` | `quote`, `caption` |
| `code` | `title`, **`code`** |

`list_page_types` gives the same for whatever theme and layouts the deck has, with which boxes
are required and how much each holds.

**The box that flows** takes everything written outside a `:::` box: points, paragraphs, `##` and
`###` headings, tables, code blocks and pictures. It is the only box that spills onto more
screens. A layout has at most one; on a layout with none (`title`, `quote`, `full-image`), text
outside a box is not drawn, and the report says so.

**Every other box** is written as `::: name` … `:::`. These boxes shrink to fit but never spill, so
keep them short: a kicker is a few words, a callout one sentence, a caption a line or two. A
box the page leaves empty is not drawn, and the text has its room.

On `title-body`, `callout` is the one sentence to take away, highlighted under the text, and
`curious` is a pointer for those who want to read further:

```markdown
---
type: title-body
---
# Who eats whom

- **Algae** make food from sunlight
- **Water fleas** graze the algae
- **Dragonfly nymphs** hunt the water fleas
- **Herons** take the nymphs, and the frogs

::: callout
Take away the algae, and everything above them goes too.
:::

::: curious
Look up "trophic cascade": what happens when the top of a food web goes.
:::
```

**Two columns are one box**, filled down the left column and then the right. The author never
says where a column ends; `###` headings keep a heading with what follows it:

```markdown
---
type: two-columns
---
# Spring and autumn

### In spring

- Frogspawn in the shallows
- Algae bloom as the water warms

### In autumn

- Leaves sink and rot
- Nymphs grow fat for the winter
```

**A quote** goes in its own box, and who said it in the caption. The `#` title is not drawn on a
layout without a title box, but it still names the page in the filmstrip, the presenter view and
the tools' answers, so give every page one:

```markdown
---
type: quote-dark
---
# A world in a drop

::: quote
In a drop of pond water there are more living things than people in a city.
:::

::: caption
Said in every first-year biology lab
:::
```

**Code and tables** go in the box that flows, as ordinary fenced code blocks and markdown tables.
On a `code` page they have the whole slide; on `title-body` they sit among the points. A code
block steps down a size before its long lines wrap; a code block or table too tall for one
screen is split between its lines or rows.

How each layout's boxes behave is in [file-formats.md](file-formats.md), section 4.

## Cues and notes

Every page may have both, whatever its layout. Neither is ever drawn on a slide.

- **`::: notes`** is what the speaker will say. It shows in the presenter view, and is printed
  under the page on a handout (the paper layout set), so write it for a reader too.
- **`::: cues`** is for the presenter alone: when to ask the room something, what comes next, a
  thing to check on the day. It shows first in the presenter view, set apart, and never on a
  handout or in any export.

Both are markdown: bold, lists and code show in the presenter view.

```markdown
---
type: title-body
---
# Ponds change with the seasons

- Spring: frogspawn, and algae blooming
- Summer: dragonflies leave the water
- Autumn: leaves sink and rot
- Winter: life slows under the ice

::: cues
**Ask:** which season has the most going on? Wait for two answers.

**Next:** the jar of pond water on the desk.
:::

::: notes
Ice floats, so a pond freezes from the top down, and the water under the ice stays just above
freezing. That is why the fish survive the winter.
:::
```

Detail cut from a crowded slide often belongs in its notes: the slide keeps the point, the
handout keeps the detail.

## Builds

`build: true` in the front matter brings the page's bullets in one at a time while presenting,
each top-level bullet with its sub-bullets, on → or the clicker:

```markdown
---
type: title-body
build: true
---
# Three ways a pond fills up

- Rain
- A stream running in
  - and out again, in a healthy pond
- Water rising from the ground
```

The page asks only that it builds. How the bullets come in (fading, rising, flying in) is the
theme's `[build]`, the same for every page that builds. Building never changes where a page
splits: it is fitted with every bullet showing, and the editor's window, the exports and the
tools' pictures always show every bullet.

Transitions between screens are the theme's alone (`[transition]`); a page never names one.

## Pictures and video

A picture is ordinary markdown, `![what it shows](path)`, with the path relative to the page's own
file, so a picture in the deck's `images/` folder is `../images/name.svg`. Write the
description as words for someone who cannot see the picture: what it shows, not its file name.

```markdown
---
type: text-image
---
# A drop of pond water

- Algae, in green threads and single cells
- Rotifers, with a crown of beating hairs
- Water fleas, big enough to see by eye

::: figure
![A drop of pond water under a microscope, with algae, rotifers and a water flea](../images/drop.svg)
:::

::: caption
Drawn from a sample taken in March.
:::
```

**Pictures come from the deck's folder, never from the web.** A picture linked from a web address
is a warning, and is not shown: the lecture hall may have no network, and presenting never needs
it. Save the picture into `images/` and link the file. Draw charts and diagrams as SVG, so they
stay sharp on a projector. A picture is scaled to fill its box as far as its shape allows, never
cropped; one too tall for its box is drawn smaller, and the report says so.

Pictures go in a `figure` box on `text-image` and `full-image`, or among the points in the box
that flows. The text beside a picture has less room than on `title-body`, so a `text-image`
page holds fewer points.

**A video is written as a picture is**, with a `.mp4`, `.m4v` or `.webm` file. On the slide it is
its first frame, a still; while presenting, V plays it full screen. `#t=12,40` at the end of its
path plays seconds 12 to 40:

```markdown
---
type: full-image
---
# Water fleas feeding

::: figure
![Water fleas filtering algae, under a microscope](../images/water-fleas.mp4#t=12,40)
:::
```

A video on the web (YouTube, or a video file's web address) plays only in a deck whose `deck.toml`
says `stream-videos = true`, and needs the network in the room; it is drawn as a placeholder
everywhere else. QuickTime `.mov`, AVI and Ogg Theora files do not play; the warning on their line
gives the command that converts them.

Pictures and video are in [file-formats.md](file-formats.md), section 7.

## Live demos

A live demo is a terminal that takes the slide's place while presenting, in a container made for
it, with the commands to run listed in order. The presenter puts each one on the input line with
Page Down and runs it with Enter, so nothing has to be typed in front of the room.

A demo is a folder in the deck's `demos/`, named as everything is named, holding a `Dockerfile`
that copies the demo's files into an image, and a `demo.toml` with its steps:

```toml
# pond-life/demos/food-web/demo.toml
title   = "A food web, simulated"
minutes = 5
shell   = "sh"

[[step]]
run  = "python3 web.py --years 5"
note = "Ask what happens to the herons if the algae fail."

[[step]]
run  = "python3 web.py --years 5 --no-algae"
note = "Everything above the algae goes."

[[step]]
mark    = "herons: 0"
callout = "No algae, no herons"
```

The author builds the demo's image before presenting, with the Demos button in burfdeck's title
bar; it needs Docker. A page shows a demo by naming it in a `::: demo` box, one name a line. The box is never drawn;
while presenting, D shows the page's next demo:

```markdown
---
type: title-body
---
# What if the algae fail?

- Run the pond for five years
- Then run it again with no algae

::: demo
food-web
:::
```

**Each step is one of five kinds:**

- `run`: a command, put on the input line. burfdeck never presses Enter; the presenter does. A
  command over several lines goes between `'''` marks.
- `open`: a web page, opened in the demo browser on Enter. It needs the network.
- `show-browser = true`: the demo browser again, as it was left.
- `mark`: text to highlight in the output of the last command, or in the page the demo browser
  shows. It runs nothing. Write it exactly as the command prints it, on one line.
- `mark-page`: a part of the demo browser's page to highlight, by a CSS selector, for text the
  page has more than once, or a button.

**Mark steps** point at what the room should look at, so the presenter never turns round to
point. Marks build up, so three mark steps highlight three things together, until a command
runs or a page opens. A `callout` on a mark step gives words the room reads beside it. How a mark looks
(a box, an underline, a highlighter) is the theme's, never the step's.

Every step may have a `note`, shown beside it in the presenter view only, and a `page`, for a
demo whose steps run across several slides. `minutes` is how long the demo takes; with a timing
plan, the presenter view keeps that much of its section for it. A demo has no network unless it
says `network = true`, and that is the author's choice to make, since a demo may be about talking
to a site.

A demo that needs things the deck cannot hold (where the presenter's SSH key is, a login) asks
for them at setup (`[[ask]]`, `[[setup]]`), and one that leaves things behind outside its
container cleans them up (`[[cleanup]]`). All of it is in [file-formats.md](file-formats.md),
section 9.

## The timing plan

A timing plan gives the lecture's sections, each starting at a page and given a number of
minutes. While presenting, the presenter view shows the section the lecture is in, the time left
in it, and whether the lecture is ahead or behind. None of it reaches the room's screen or any
export.

```toml
# pond-life/deck.toml
title = "Life in a pond"
theme = "burfdeck"
pages = ["title", "why-ponds", "who-eats-whom", "a-drop-of-water"]

[timing]
start = "10:00"

[[timing.section]]
name = "Why ponds"
from = "why-ponds"
minutes = 5

[[timing.section]]
from = "who-eats-whom"
minutes = 10

[[timing.section]]
name = "Under the microscope"
from = "a-drop-of-water"
minutes = 5
```

Sections go in the order of `pages`, and each runs to the next one's page; `from` must be a page
of the deck. A section without a `name` is called by its page's title. Pages before the first
section, such as a title slide left up while the room fills, are not timed. `start` is optional:
without it, the plan starts when the first section's page is first shown.

Make the minutes add up to the talk's length, demos included: a section's minutes include any
demo in it. Every field is in [file-formats.md](file-formats.md), section 6.

## Layout sets

The same pages make slides, A4 handouts and a column to read on a phone. Each is a layout set: a
folder in `layouts/` holding the same layouts, drawn on another canvas.

| Layout set | Canvas | What it is |
|---|---|---|
| `presentation` | 1920 × 1080 | Slides |
| `paper` | A4 | Handouts: pages stacked down each sheet, with their speaker notes |
| `phone` | 390 wide | One column, to scroll through as a PDF |

The deck file never names a set. The author chooses one in the app, when viewing, presenting or
exporting, and the tools take one as `layout_set` (`presentation` unless given). Each set fits
and splits the pages on its own canvas, so a page that fits a slide may take two screens on a
phone.

On paper, text keeps its first size and spills rather than shrinking, so the type is one size
through the handout, and every page's `::: notes` is printed under it. Writing notes as full
sentences makes a handout worth reading.

Check the sets the author will use: `check_deck` and `render_slide` with `layout_set: "paper"` or
`"phone"`. The theme lists which sets it supports. Layout sets are in
[file-formats.md](file-formats.md), section 3.

## Reading check_deck

`check_deck` reports how every page fitted, in one layout set. On the pond deck, halfway through
writing it, it might start with this line of totals:

```
Life in a pond, presentation layouts: 4 pages, 5 screens. 2 fit at the largest size, 1 shrank, 1 spilled onto a second screen, 0 spilled onto three or more (probably bad slides). 1 page has problems.
```

Problems with the project as a whole come next, under "The project:", such as a layout missing
from one of the theme's sets. Then one entry per page, in the deck's order, such as these two:

```
3. who-eats-whom: shrank. 1 screen. Title 64px, body 30px (size 2 of 3). Text box 97% full.
   Fits, smaller: body at 30px.
4. a-drop-of-water: spilled. 2 screens. Title 64px, body 25px (size 3 of 3). Text box 95%, 40% full.
   Spilled onto a second screen, body at 25px. Fine if the page is meant to be long; cut it if not.
   Line 14: The text-image layout has no `callout` box, so what is in it is not shown. Its other boxes are `figure`, `caption`.
```

Each page's verdict is one of four:

- **fits**: at the largest size. Nothing to do.
- **shrank**: it fits, at a smaller size; "size 2 of 3" says how far down. Fine. A page at the
  smallest size is full: adding to it will spill it.
- **spilled**: onto a second screen, titled "(continued)". Fine for a page meant to be long, such
  as a reading list; otherwise cut it ("When a page spills").
- **TOO LONG, probably a bad slide**: spilled onto three or more screens. It still fits, but no
  one reads three screens of one slide. Always fix it.

"Text box 60% full" says how much of the body each screen uses; a page at 20% may look empty.
"2 parts made with ---" means the author asked for those screens, which is not spilling.
"Placed:" says where boxes that follow the text were moved.

**Problems are by line**, and each says what to do: a box the layout does not have, a required
box left empty, a page type the theme does not have, a second `#` title, a picture from the web,
a title too long for its box even at its smallest size. Every problem is worth fixing; the page is
drawn as well as it can be meanwhile.

The report ends with the pages worth a picture: "Worth fixing, then a look with render_slide".
Nothing is an error: every page fits one way or another. The report says how.

## When a page spills

A page that spilled is drawn on two or more screens, and the extra screens are worked out by
burfdeck every time the page changes. **Never write them into the markdown**: no copying the
second half into a new file and leaving the first, no "(continued)" typed into a title. The file
stays one page; burfdeck keeps it split, and joins it again when it gets shorter.

What to do depends on the page:

- **It is meant to be long** (a glossary, a list of reading): leave it. Two screens is fine.
- **It says one thing at too much length**: cut. A slide holds the points; the detail goes in
  `::: notes`, where it reaches the handout. Shorter points also fit more per screen.
- **It says two things**: split it into two pages. Write a second file, add its name to `pages`
  in `deck.toml` after the first, and give each page its own title.
- **The split falls in the wrong place**: type a line of `---` where the new screen should
  start. The page is then fitted in parts, each on its own screens.
- **It is a long list of short points**: `two-columns` holds about twice as many as one column.

A page on three or more screens always needs cutting, or splitting into pages. After any fix,
check again: a shorter page may now fit at a larger size.

Two things look like fixes and are not. Do not make text smaller, or change a layout or the
theme, to squeeze one page: the theme serves every page of every deck that uses it. And do not
copy burfdeck's own split into two files just because that is where it fell: split where the
ideas divide, or the next edit leaves the split in the wrong place.

## The rules that are never broken

These hold for every deck, and for every tool and assistant working on one.

1. **The files are the only source of truth.** A deck is its files and nothing else. An assistant
   changes a deck by editing its markdown and TOML files, as a person would; burfdeck refits them
   as if they had been typed. No assistant tool changes a file.
2. **Computed screens are never written into a page.** When a page spills, its extra screens
   exist only in burfdeck. A break the author wants is a line of `---`; anything else is a
   second page.
3. **A page never overrides the theme.** Its front matter holds `type` and, optionally,
   `build: true`; nothing else. No font, size, colour, position, layout or transition, in the
   front matter or anywhere in the text: HTML in a page is never drawn.
4. **Presenting never needs the network.** Fonts come from the theme's folder, pictures and videos
   from the deck's folder, never from the web or the system. The exceptions are the author's to
   make: a demo with `network = true`, and a deck with `stream-videos = true`.
5. **Text is measured only by the thing that draws it.** Whether a page fits is decided by
   burfdeck, in the same Chromium that draws the slides. Do not count characters to decide a page
   is fine: write to `list_page_types`' rough amounts, then trust `check_deck`.
6. **The author commits.** burfdeck never commits, and an assistant should not either unless the
   author asks.
