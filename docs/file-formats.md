# What goes in burfdeck's files, field by field?

A burfdeck project is five kinds of plain-text file: layout sets, layouts, themes, deck files and
pages. A deck may also have live demos, each a folder with a `demo.toml` (section 9). This guide lists every field each one has, what it means and what happens when it is left
out. The reasons behind the design are in `docs/project-summary.md`; this is the reference.

This is the **first version**, written before any code reads these files (issue 3). It is expected
to change while the engine is built (milestone M1) and while the burfdeck theme is made (M3).
Every place where a change is already expected says so. When a field changes, change it here in
the same pull request; a test in `packages/format` parses every example in this file, so an
example that stops being valid fails the checks.

## Contents

1. [Where the files live](#1-where-the-files-live)
2. [Units](#2-units)
3. [Layout sets: `set.toml`](#3-layout-sets-settoml)
4. [Layouts](#4-layouts)
5. [Themes: `theme.toml`](#5-themes-themetoml)
6. [Deck files: `deck.toml`](#6-deck-files-decktoml)
7. [Pages](#7-pages)
8. [What is checked, and when](#8-what-is-checked-and-when)
9. [Demos: `demo.toml`](#9-demos-demotoml)

## 1. Where the files live

```
lectures/                       # the project: the folder holding layouts/ and themes/
  layouts/
    presentation/               # a layout set
      set.toml                  # the set's canvas
      title.toml                # one file per layout, named after the layout
      title-body.toml
      text-image.toml
    paper/
      set.toml
      title-body.toml           # the same names as in every other set
  themes/
    burfdeck/
      theme.toml
      fonts/                    # every font the theme uses, with its licence file
      backgrounds/              # SVG backgrounds
  cell-biology-01/              # a deck: any folder below the project holding deck.toml
    deck.toml
    pages/
      membranes.md              # one markdown file per page
    images/
    demos/                      # live demos, each one folder (section 9)
      osmosis-sim/
        Dockerfile              # builds the demo's sandbox
        demo.toml               # its steps
```

burfdeck finds the project by looking upward from a deck's folder for the nearest folder that holds
both `layouts/` and `themes/`. A deck uses that project's layouts and themes; nothing is fetched
from anywhere else, so presenting never needs the network.

Names — of layout sets, layouts, themes, page types, looks and pages — are lower case, with words
joined by hyphens: `two-columns`, `title-body-dark`. A layout's name is its file name without
`.toml`; a page's name is its file name without `.md`.

All files are UTF-8. The TOML files follow TOML 1.0.

## 2. Units

**Every size and length is in pixels of the canvas.** The canvas is the page's own drawing surface,
which is scaled as a whole to fit the screen, so 35 pixels means the same size of text on a laptop
and on a projector, and splits happen in the same places on both.

Each layout set gives its canvas's width and height. The presentation canvas is 1920 by 1080. The
paper canvas is A4 at 96 pixels per inch, 794 by 1123, so on paper 16 pixels is about 12 points.
The phone canvas is 390 by 844, a phone held upright.

Line heights are multiples of the font size (`1.35`). Letter spacing (`tracking`) is a fraction of
the font size (`-0.01` is one per cent tighter).

## 3. Layout sets: `set.toml`

A layout set is a folder in `layouts/` holding one layout per shape of page. Its `set.toml` says
what that shape is.

```toml
# layouts/presentation/set.toml
canvas = { width = 1920, height = 1080 }
```

```toml
# layouts/paper/set.toml
canvas = { width = 794, height = 1123 }
print = "A4"
stack = true
```

```toml
# layouts/phone/set.toml
canvas = { width = 390, height = 844 }
stack = "scroll"
```

| Field | Required | Meaning |
|---|---|---|
| `canvas` | yes | The canvas's `width` and `height` in pixels. Every size in a theme's styles for this set is on this canvas |
| `print` | no | The paper size a PDF export of this set uses: `"A4"` or `"letter"`. Without it, a PDF page is the canvas's size |
| `stack` | no | `true` stacks the set's screens down each sheet, each only as tall as its content, instead of giving every screen a whole canvas: a handout of short pages becomes a few full sheets rather than many mostly empty ones. A page is still fitted on a whole sheet, so it splits in the same places, but its text keeps its first size and spills rather than shrinking, so the type is one size through the whole handout. A page is fitted again in the room left under its label when, fitted on the whole sheet, it would run past that room; one with a picture has the picture drawn smaller first. Nothing is drawn over the sheet's footer, and the fit report says what was done. Layouts that say `whole-sheet`, and any with a box that bleeds or sits over another, still take a whole sheet. Exported, each page sits under a thin rule labelled with its slide number ("Slide 12", the number on its first slide's footer), drawn as the theme's `[set.<set>.block-label]` says; pages go down a sheet in the deck's order, and the footer numbers sheets. `"scroll"` fits and cuts pages the same way, but puts each on a PDF page of its own, only as tall as it is, with no sheets and no footer: a phone's PDF viewer then scrolls through the deck as one column. A set that scrolls cannot also have `print`. Off unless set |

Each set is fitted and drawn on its own canvas: a page viewed in the paper set is split into A4
sheets, not slides.

**Why a phone copy is a PDF, not a web page.** A web page would scroll more naturally on a phone,
but the phone's browser would then break every line itself, and a page could fall differently
from how burfdeck fitted it. A PDF keeps the lines exactly as Electron's Chromium drew them. With
`stack = "scroll"`, each PDF page is only as tall as its page of the deck, so a phone's PDF viewer
shows them one under another, as one column. Title, section and full-picture pages still take a
whole screen.

## 4. Layouts

A layout says where boxes sit and what each one holds. It never says how anything looks: no
fonts, sizes, colours or pixel positions. Those all come from the theme.

```toml
# layouts/presentation/title-body.toml
areas = """
title
body
"""

[box.title]
required = true

[box.body]
flows = true
required = true
```

```toml
# layouts/presentation/text-image.toml
areas = """
title title
body  figure
body  caption
"""
columns = "3fr 2fr"
rows = "auto 1fr auto"        # the caption as tall as its text; the figure takes the rest

[box.title]
required = true

[box.body]
flows = true
continues-as = "title-body"   # later screens drop the picture and caption

[box.figure]
required = true
```

```toml
# layouts/presentation/title.toml
# The big title, its card background and the safe area that makes room for the cards all come
# from the theme's override for this layout (section 5), not from here.
areas = """
kicker
.
title
subtitle
.
"""
rows = "auto 1fr auto auto 1fr"
footer = false

[box.kicker]
role = "caption"

[box.title]
required = true

[box.subtitle]
role = "caption"
```

```toml
# layouts/presentation/full-image.toml
# The picture runs to the canvas's edges; its caption sits in the safe area's bottom-left corner.
areas = """
figure
"""
footer = false

[box.figure]
bleed = true
required = true

[box.caption]
over = "figure"
place = "bottom-left"
```

The eight presentation layouts, as the sample project has them in
`examples/layouts/presentation/`:

| Layout | Boxes | For |
|---|---|---|
| `title` | kicker, title, subtitle | Opening a deck |
| `section` | kicker, title | A break between parts of a lecture |
| `title-body` | title, body (flows), callout, curious | A heading and bullets: most pages. Below the body, an optional highlighted callout and an optional "Curious?" pointer |
| `two-columns` | title, body (flows, two columns) | Text in two columns |
| `text-image` | title, body (flows), figure, caption | Text beside a picture; later screens use `title-body` |
| `full-image` | figure (bleeds), caption (over the figure) | A picture edge to edge |
| `quote` | quote, caption | A pull quote and who said it |
| `code` | title, code (flows) | Code or a table under a heading |

```toml
# layouts/paper/title-body.toml
# On paper, the speaker notes print beside the slide's text, for handouts.
areas = """
title title
body  notes
"""
columns = "2fr 1fr"

[box.title]
required = true

[box.body]
flows = true
required = true
```

### The layout's fields

| Field | Required | Meaning |
|---|---|---|
| `areas` | yes | A drawing of the page in text. Each word is a box's name; boxes can span several cells by repeating the name, and must be rectangles. A `.` is an empty cell. It becomes a CSS grid, so the same rules apply |
| `columns` | no | The columns' widths, as CSS grid track sizes: `"3fr 2fr"`. Without it, every column is the same width |
| `rows` | no | The rows' heights, the same way: `"auto 1fr auto"`. Without it, every row is as tall as its content (`auto`), except rows the flowing box sits in, which share the space left over (`1fr`) |
| `gap` | no | The space between this layout's boxes, in pixels of its set's canvas, in place of the theme's `gap` for the set: rows and columns alike |
| `row-gap`, `column-gap` | no | The space between rows only, or between columns only, in pixels. Each wins over `gap` in the same file; the direction a layout leaves out keeps the theme's gap. A body in two columns (`columns = 2`) puts the column gap between its columns of text too |
| `footer` | no | `false` hides the footer and the screen number on this layout. They show by default |
| `whole-sheet` | no | `true` gives this layout's screens a whole sheet each in a set that stacks its screens (`stack` in set.toml): a title page or a section page that should start a sheet of its own. No effect in a set that does not stack, where every screen has a whole canvas anyway |

The safe area the grid sits inside comes from the theme, never from the layout. So does the space
between boxes, unless the layout gives its own `gap`; the theme can still change a layout's gap in
its override for the layout (section 5), which wins over the layout's. A layout file sits in one
set's folder, so its gap is in that set's pixels.

```toml
# layouts/presentation/text-image-callout.toml
# A picture with a callout under it, beside the text. The rows sit closer than the set's gap, so
# the callout stays with its picture; the columns keep the set's gap.
areas = """
title title
body  figure
body  callout
"""
columns = "3fr 2fr"
rows = "auto 1fr auto"
row-gap = 24

[box.title]
required = true

[box.body]
flows = true

[box.callout]
role = "body"
```

### The fields of a box, `[box.<name>]`

A box needs a `[box.<name>]` table only when one of these differs from its default. A name in
`areas` with no table is a box with all the defaults.

| Field | Default | Meaning |
|---|---|---|
| `role` | the box's name, if that is a role | What kind of content the box holds: `title`, `body`, `caption`, `figure`, `quote` or `code`. The theme styles roles, so a new layout made from existing roles works with every theme. A box whose name is not a role must give one |
| `flows` | `false` | `true` makes this the box that spills onto more screens when its content does not fit at the smallest size. **At most one box in a layout may flow** (summary, section 7) |
| `columns` | `1` | For the flowing box only: fill this many columns, left to right, before spilling to the next screen. Two columns of text are one box, not two |
| `continues-as` | the same layout | For the flowing box only: the layout used for the second and later screens of a spilled page. It keeps the page type's look |
| `required` | `false` | `true` warns the author when the page leaves this box empty |
| `bleed` | `false` | `true` runs the box to the canvas's edges, past the safe area: a picture meant to fill the whole slide. It is drawn beneath the other boxes, and its place in `areas` still counts for theirs |
| `over` | | For a box that is not in `areas`: the box it is drawn on top of, such as a caption on a full-slide picture. It sits in a corner of the safe area, as big as its content, never past the safe area. It may not flow |
| `place` | `"bottom-left"` | For a box with `over`: which corner of the safe area it sits in: `"top-left"`, `"top-right"`, `"bottom-left"` or `"bottom-right"` |
| `together` | | A group name, such as `"cards"`. Every box of the group that a page fills is drawn at one size: the size of the one that needs the smallest, so cards side by side match. Not on the title or the box that flows, which are sized by rules of their own |
| `follow` | | The box above this one that it follows, such as `"body"`: on every screen, it is drawn one gap below that box's last line rather than at its place in the grid, and the space it moves up by is left below it. A box following one that is itself moved moves with it, so a callout and the line under it close up together. The box named must be above this one in `areas`, in at least one of the same columns. Not on the box that flows, nor on a box drawn `over` another |
| `height` | the box's place | `"content"` draws the box, its panel included, only as tall as what is in it, at the top of its place. The boxes in the same row of `areas` that say the same are drawn as tall as the tallest of them, so cards side by side stay level. Not on the box that flows, nor on a box drawn `over` another |

**`follow` and `height` change where a box is drawn, never how its text is fitted.** A layout's
rows are sized for the longest page of its type, so on a short page the text box is mostly empty,
and a callout under it sat at the foot of the slide. The rows, the sizes the text steps down to and
where a long page splits are all worked out exactly as without them; only once a page is fitted
are its boxes moved up and shrunk, by what each box above leaves empty on that screen. A full page
looks as it did. On a layout set that stacks its pages down a sheet (`stack` in `set.toml`), every
row is already as tall as its content, so neither field changes anything there. Each set has its
own layout files, so a set that should keep its boxes where the grid puts them leaves the fields
out of its layouts. The fit report gives each moved box's distance and each shrunk box's height.

**What happens when a box's content is too big** follows from its role and whether it flows:

| | The rule |
|---|---|
| A flowing box (usually `body` or `code`) | Steps down through its sizes, then spills onto another screen |
| `title`, `caption`, `quote`, or a `body` that does not flow | Steps down through its sizes, then reports a problem. It fits when no word runs past its edge, it is no taller than its space, and it takes no more lines than its style's `max-lines`, if it has one. These boxes are fitted before the text that flows, since a box as tall as its content takes room from it. They are then checked together: rows as tall as their content can add up to more than the safe area, and the grid then squeezes them all, so any box shown less room than its text needs steps down again, and is reported if it is still cut off at its smallest size |
| `figure` | Its picture is scaled to fill the box as far as its proportions allow, larger or smaller; never cropped |

**The letters of a box's first and last lines are drawn whole.** A font whose letters reach further
above and below than its line height allows (a title set tight) would have the tops and tails of
those letters cut off at the box's edge. A box lets them reach past its edge by as far as the font
itself says they reach, and still cuts off anything further, such as a line that does not fit.

**A page's own text needs a box that flows.** Text written outside any `:::` box goes in the box
with `flows = true`. On a layout without one, it is not drawn, and the fit report says so. A box
that flows needs room of its own: in a row that `rows` makes `auto`, as tall as its content, there
is nothing to fit the text into, and the report says that too.

**The `notes` box.** Every page may have speaker notes (`::: notes`), whatever its layout. They are
shown only if the layout has a box named `notes`, as every layout of the sample's paper set does.
Its role is `caption` unless the layout says otherwise. On a page that spills, the notes are shown
on its first screen only, where the page starts, and later screens give their room to the text;
every other box is shown on every screen. A page's `::: cues` never go in it, or anywhere on a slide or sheet: they
are for the presenter view alone, and a layout cannot have a box named `cues`.

**A box the page leaves empty.** A box that is not `required`, does not flow and is not the title
may be left empty by a page. When every cell in a row of `areas` is one of those boxes, empty, the
row is left out, with its gap, and the text has the room. When the row stays because something
else in it is filled, such as an empty callout under a picture, the empty box is not drawn at
all, so a theme's panel behind it does not show as a bare coloured bar; its place is kept, so
every other box is exactly as big as it would be with the box showing, and the page fits and
splits as it would. A box drawn over another, left empty, is not drawn either.

**A box drawn over another sits against the safe area, not the box beneath it.** The box beneath
usually bleeds, and text at the canvas's very edge can be cut off by a projector. The scrim that
keeps such a caption readable on any picture is the theme's: it is part of how a caption over a
picture looks, not of where it sits.

`bleed` belongs to a box, not to the whole layout: the Penpot spec card first put it on the
layout, which would have taken every box past the safe area, when only the picture should go
(issue 28).

## 5. Themes: `theme.toml`

A theme decides everything about how pages look: fonts, colours, sizes, backgrounds, the footer,
and which page types a page can choose. It lives in its own folder in `themes/`, with its fonts and
backgrounds beside it.

The order the theme is read in follows the four steps that decide a box's final style
(summary, section 8):

1. **the role's style** — `[role.<role>]`, for the whole theme
2. **the theme's override for the layout** — `[layout.<layout>]` and `[layout.<layout>.box.<box>]`
3. **the look** — `[look.<look>]` and `[look.<look>.role.<role>]`
4. **the look's override for the layout** — `[look.<look>.layout.<layout>.box.<box>]`

Each step can change any style property, and a later step wins over an earlier one. The page has
no step: it only picks a page type, which fixes the layout and the look.

**Anything can be narrowed to one layout set** by writing it under `[set.<set>]`: `[set.paper.role.body]`
is the body's style on paper only, and `[set.paper.layout.title]` is the title layout's override on
paper only. At each step, the one-set version wins over the all-sets version. Keeping every per-set
setting under `[set.<set>]`, rather than mixing set names in with role or box names, means a set, a
role and a box can never be mistaken for one another.

A complete small theme:

```toml
# themes/burfdeck/theme.toml
name = "burfdeck"
sets = ["presentation", "paper"]
layouts = ["title", "section", "title-body", "two-columns", "text-image", "quote", "code"]
default-page-type = "title-body"
continued = "(continued)"

[[fonts]]
family = "Bricolage Grotesque"
file = "fonts/BricolageGrotesque-Medium.ttf"
weight = 500

[[fonts]]
family = "Bricolage Grotesque"
file = "fonts/BricolageGrotesque-ExtraBold.ttf"
weight = 800

[[fonts]]
family = "Atkinson Hyperlegible Next"
file = "fonts/AtkinsonHyperlegibleNext-Regular.ttf"
weight = 400

[[fonts]]
family = "Atkinson Hyperlegible Next"
file = "fonts/AtkinsonHyperlegibleNext-Medium.ttf"
weight = 500

[[fonts]]
family = "Atkinson Hyperlegible Next"
file = "fonts/AtkinsonHyperlegibleNext-Bold.ttf"
weight = 700

[[fonts]]
family = "Atkinson Hyperlegible Mono"
file = "fonts/AtkinsonHyperlegibleMono-Regular.ttf"
weight = 400

# The default look's palette. Styles name a slot ("accent"), never a colour, so a look can
# recolour every page by changing the palette.
[colours]
bg = "#FFFDF8"
title = "#141114"
body = "#1A171A"
muted = "#5A5350"
accent = "#2F5BFF"
code-bg = "#F6EEDC"
code-text = "#141114"
rule = "#DFD5BF"

# ── Step 1: each role, once, for the whole theme ──────────────────────────────

[role.title]
font = "Bricolage Grotesque"
weight = 800
sizes = [64, 56, 48]
max-lines = 2
line-height = 1.1
tracking = -0.01
colour = "title"

[role.body]
font = "Atkinson Hyperlegible Next"
weight = 400
sizes = [35, 30, 25]
line-height = 1.35
colour = "body"
bullet = { shape = "square", colour = "accent" }

[role.caption]
font = "Atkinson Hyperlegible Next"
sizes = [24, 22, 20]
line-height = 1.35
colour = "muted"

[role.quote]
font = "Bricolage Grotesque"
weight = 500
sizes = [56, 48, 40]
line-height = 1.2
colour = "title"

[role.code]
font = "Atkinson Hyperlegible Mono"
sizes = [28, 25, 22]
line-height = 1.45
colour = "code-text"
background = "code-bg"

[footer]
font = "Atkinson Hyperlegible Next"
weight = 500
size = 20
colour = "muted"
rule = "rule"
mark = "backgrounds/deck-mark.svg"

# ── Step 2: the theme's overrides for one layout ──────────────────────────────

[layout.title.box.title]
sizes = [120, 104, 88]
line-height = 1.0

[layout.title.box.kicker]
font = "Atkinson Hyperlegible Next"
weight = 700
sizes = [24]
case = "upper"
tracking = 0.08
colour = "accent"

[layout.section.box.title]
sizes = [96, 84, 72]

# ── Step 3: looks ─────────────────────────────────────────────────────────────

[look.dark.colours]
bg = "#141114"
title = "#F6EEDC"
body = "#EDE4CF"
muted = "#A0978A"
accent = "#7C95FF"
code-bg = "#201C20"
code-text = "#F6EEDC"
rule = "#2A2529"

[look.accent.colours]
bg = "#2F5BFF"
title = "#FFFDF8"
body = "#FFFDF8"
muted = "#EDF1FF"
accent = "#141114"
code-bg = "#1C38B3"
code-text = "#FFFDF8"
rule = "#5677FF"

# ── Step 4: a look's override for one layout ──────────────────────────────────

[look.accent.layout.title.box.kicker]
colour = "title"

# ── One layout set only ───────────────────────────────────────────────────────

[set.presentation]
safe-area = { top = 96, right = 120, bottom = 120, left = 120 }
gap = 64

[set.presentation.layout.title]
background = "backgrounds/cards.svg"
safe-area = { right = 560 }

[set.paper]
safe-area = { top = 56, right = 48, bottom = 64, left = 48 }
gap = 24

[set.paper.role.title]
sizes = [24, 22, 20]

[set.paper.role.body]
sizes = [16, 15, 14]

[set.paper.footer]
size = 10

# The label above each page on a handout sheet, when paper stacks its pages (set.toml).
[set.paper.block-label]
font = "Atkinson Hyperlegible Next"
weight = 700
size = 11
tracking = 0.08
case = "upper"
colour = "muted"
rule = "rule"
rule-width = 1

# ── Page types: the only thing a page chooses ─────────────────────────────────

[page-types]
title = { layout = "title" }
title-accent = { layout = "title", look = "accent" }
section-dark = { layout = "section", look = "dark" }
title-body = { layout = "title-body" }
title-body-dark = { layout = "title-body", look = "dark" }
two-columns = { layout = "two-columns" }
text-image = { layout = "text-image" }
quote-dark = { layout = "quote", look = "dark" }
code = { layout = "code" }
```

**The burfdeck theme is partly made from the design.** Its palettes, role styles, footer, the title
and section layouts' boxes, and its safe area and gap are written by `pnpm theme` from the tokens
exported from Penpot (`design/README.md`), between two marker lines in the file. The rest is written
by hand. Any theme can be written wholly by hand: the markers matter only to `pnpm theme`.

**A theme is read again whenever it is saved**, while burfdeck runs, and every page is refitted in
it: its sizes decide where every page splits. The same goes for the layouts, and for a `deck.toml`
that names another theme. A theme or layout file saved with a mistake in it, as happens halfway
through an edit, does not throw away the theme as it last read: the app keeps drawing with that,
and says which file could not be read until the mistake is fixed.

### The theme's top-level fields

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | The theme's name, the same as its folder's |
| `sets` | yes | The layout sets the theme supports. Every page type works in every one of them |
| `layouts` | yes | The layouts the theme supports. **Each must exist in every set in `sets`**; a layout missing from one set is reported when the theme is read, and page types built on it cannot be chosen (summary, section 7) |
| `default-page-type` | yes | The page type of a page that names none |
| `continued` | no | The word added to the title on a spilled page's later screens. Defaults to `"(continued)"`. A deck file can change it, for a lecture in another language |
| `[[fonts]]` | yes | Every font the theme uses: its `family`, its `file` (a path inside the theme's folder), its `weight` (default 400) and `italic` (default `false`). **Fonts are never taken from the computer**, because a different copy of a font can wrap text differently and move every split |
| `[colours]` | yes | The default look's palette, by slot (see below) |
| `[footer]` | no | How the footer looks (see below) |
| `[demo]` | no | How live demos' terminals look (see below) |
| `[build]` | no | How a building page's bullets come in while presenting (see below) |
| `[transition]` | no | How one screen gives way to the next while presenting (see below) |
| `[marks]` | no | How the phone remote's pointer and a demo's marks look while presenting (see below) |
| `[page-types]` | yes | Every page type, by name (see below) |

### The palette

A palette is a set of named colour slots. Styles name a slot, never a colour, so that a look
recolours every page by changing the palette, and so that the checks can test text against its
background slot by slot. The slots are the ones in the Penpot `look/*` token sets:

| Slot | Used for |
|---|---|
| `bg` | the page's background |
| `title` | titles, and quotes |
| `body` | body text |
| `muted` | captions, the footer |
| `accent` | bullets, rules and marks. **Text only where the look's accent reaches 4.5:1 against its `bg`**: it does on the default and dark looks, but not on the accent look (ink on cobalt is 3.6:1), which is why the example's accent look overrides the kicker |
| `code-bg`, `code-text` | code blocks |
| `rule` | thin lines, such as the one above the footer |

Colours are written `#RRGGBB`.

**A theme can add slots of its own.** Any other name in the theme's `[colours]` becomes a slot,
such as `spark` for a second brand colour. A style, the footer, a panel, a bullet or a number
can name it, and a background or footer mark SVG can read it as `var(--colour-spark)`. A look
can change its colour, but cannot add a slot of its own: every look has to have a colour for
every slot, so new slots go in the theme's own `[colours]`.

Extra slots exist because some drawings need two brand colours on the same page. For example, a
butter bowl drawn on a page whose accent is emerald. Without a slot, the colour would be written
into the SVG, and every sibling theme would need its own copy of every drawing. A slot nobody
changes, such as an `ink` used for text on a butter panel, also keeps one colour in every look.
The contrast checks test an extra slot wherever text, bullets or numbers are drawn in it.

### Style properties

Any of these can appear in a role's style and in every override. A property left out keeps the
value from the step before.

| Property | Meaning |
|---|---|
| `font` | A family named in `[[fonts]]` |
| `weight` | 100 to 900; a file in `[[fonts]]` must provide it |
| `italic` | `true` or `false` |
| `sizes` | The size steps in pixels, largest first: `[35, 30, 25]`. A box tries each in turn. One entry is a fixed size |
| `max-lines` | For a box that shrinks rather than spills, such as a title: the most lines its text may take at a step. Its row grows with its text, so lines are what it is held to; past this at the smallest step, it is reported. Default 2 for a title |
| `optical-align` | For the title only: `true` pulls each line's first letter back by its side bearing, the blank a font leaves before a letter, so the letters themselves start on the box's edge, as print layout software does. Off unless given. See below |
| `line-height` | A multiple of the size |
| `tracking` | Letter spacing, as a fraction of the size |
| `case` | `"upper"` to show the text in capitals; `"none"` by default |
| `colour` | A palette slot |
| `background` | A palette slot. On any box but code, the whole box is drawn on a panel of this colour. On the code role, it is the panel each code block sits on |
| `padding` | How far a panel's text sits inside its edge, in pixels. The text is fitted inside the padding, so it never touches the panel's edge, and a box too full for its panel steps down and is reported like any other. On the code role, the room inside each code block's panel, on all four sides |
| `radius` | A panel's corner rounding, in pixels. On a figure box with no `background` it rounds the picture itself, as drawn: whole, centred and as large as the box allows, so usually narrower or shorter than the box (see below). On the code role, the corners of each code block's panel |
| `inline-tint` | On the code role only: how strongly the code panel's colour (the role's `background`) shows behind code written inside a sentence, from 0 (none, the default) to 1 (the panel's own colour). `0.3` gives a light wash. Inline code is always drawn in the code role's `font`; this only adds the wash |
| `bullet` | For text with bullets: `shape` (`"square"`, `"round"`, `"dash"`, `"chevron"`) and `colour` (a slot). One table is every level; a list gives one table per level, `[{ shape = "chevron" }, { shape = "dash" }]`, and any deeper level takes the last |
| `number` | For a numbered list: `shape` (`"none"` by default, `"circle"` or `"square"`, a filled shape behind the number), `background` (the shape's slot), `colour` and `weight` (the number's), `size` (the number's size as a fraction of the text's, 1 by default) and `suffix` (what follows the number, `"."` by default) |
| `[….heading]` | How headings inside the box look, such as a card's `###`: `font`, `weight`, `italic`, `size` (a fraction of the box's text size), `tracking`, `case`, `colour` and `space-before` (extra space above a heading that follows other text, a fraction of the box's text size, 0 by default). Without it, a heading is the box's font in bold |
| `[….table]` | How tables inside the box are drawn: `lines` (`"none"` by default, `"rows"` for a line under the header and under every row, or `"grid"` to box every cell), `rule` (the lines' slot, `rule` by default), `rule-width` (in pixels, 1 by default), `header-background` and `header-colour` (slots for the header row's panel and words). Without it, a table has no lines and its header is the box's colour in bold |

`padding` and `radius` are in pixels, not a fraction of the text's size. A fraction would shrink
each time the text stepped down, the panel's edges would move from one size to the next, and
fitting would have to chase them.

A heading's `size` is a fraction because the heading has to shrink with its box when the box
steps down. Its `space-before` is a fraction for the same reason. The space is added on top of the
usual gap between items, and only above a heading that follows something else: a heading at the
top of its box, of a screen, of a column or after a `---` has nothing above it to stand clear of,
and space there would only push it down from the edge. The space is counted when the page is
fitted and split, in exactly the places it is drawn.

**Code inside a sentence**, written between backticks, is drawn in the code role's `font`, at the
size of the text around it and in its weight. It wraps like the words around it, and a name too long
for its line breaks between its letters rather than running past the box. In a title it stays
whole, as a title's words do, so a title too wide for its box is stepped down or reported. A code
block is drawn as before: in the code role's own sizes, on its panel, with its lines kept.

A figure's `radius` rounds the picture as it is drawn. A picture is drawn whole and as large as its
box allows, keeping its shape, so a photo in a tall column is as wide as the column and shorter than
it. Rounding the box would round empty space beside the photo and leave the photo's own corners
square. On a stacked handout sheet the picture is as wide as its box and at most half the sheet
tall, as before; it is rounded there too. When the page with its notes would be taller than the
room on a sheet, the picture is drawn smaller, down to a quarter of the sheet, and the fit report
says so. A figure box with a `background` is the exception: there
`radius` rounds the panel, as on any other box, and the picture on it keeps its corners, so a logo
set on a rounded panel is not clipped at its own corners.

**`optical-align` lines a big title up with what is beside it.** Every letter has a little space
before its ink, which grows with the size: at 140 pixels Literata's B starts 7 pixels in from the
box, so a title stands in from a small kicker above it, whose letters are 1 or 2 pixels in. With
`optical-align = true` each line of the title moves left by its own first letter's space, so a B
line and a W line both start on the edge. It never changes where the title's lines break or what
size it takes: the title is fitted first, as always, and only then is each line moved. A letter
whose ink already starts at or before its place (W and A in Literata) stays where it is. Write it
on the title role or a layout's title box, such as `[layout.section.box.title]`; elsewhere it does
nothing.

```toml
[role.title]
font = "Literata"
weight = 600
sizes = [64, 56, 48]
optical-align = true
```

A table with lines or a header panel has its cells padded on every side, so no word touches a
line. The lines and the padding are in place before the table is measured, so a ruled table
fits, steps down and splits between rows like any other, and its header row is drawn again, with
its panel, at the top of each later screen.

A number's shape is no wider than the bullet column, so numbered text starts where bulleted text
does. Its circle is centred on the item's first line. The number is never measured, so its style
cannot move where a page splits. Two-digit numbers need a `size` below 1 to fit their circle:
0.8 does.

When styles are laid over one another, a `bullet`, `number`, `heading` or `table` changes only
the fields it gives. A look that writes one `bullet` table, such as `{ colour = "title" }`, recolours every
level and keeps each level's shape.

**Expected to change:** this list is what the Penpot theme uses. Building the burfdeck theme
showed what else is needed, and none of it is a field yet, so the engine decides it for now: the
space between paragraphs and the bullet indent (the design's 20 and 48 pixels, which the engine
already uses), hollow bullets (the design draws sub-bullets hollow; there is no hollow shape
yet). A code block's panel is its role's `background`.

A code role with `padding` puts that room inside each code block's panel, on all four sides, and
its `radius` rounds the panel's corners. The code is fitted inside the padding, so the panel stays
inside its box and is never cut off at the box's edge. A block too long for one screen is still
split between its lines, and each screen's lines sit on a panel of their own with the padding
all round; the split counts it. Without `padding`, a code block is drawn as it always was: its
panel reaches half the code's size past the text, and is rounded a little, but is cut off
wherever the code fills its box's width.

```toml
[role.code]
background = "ink"
padding = 28
radius = 12

[set.paper.role.code]
padding = 12
radius = 6
```

An example with panels, bullets by level, numbers in circles, headings in another font with space
above them, inline code on a wash, ruled tables, slots of the theme's own, a look's safe area, a
layout's own gap and a gap above the footer:

```toml
# themes/lectures/theme.toml
name = "lectures"
sets = ["presentation"]
layouts = ["title-body", "cards-4"]
default-page-type = "title-body"

[[fonts]]
family = "Fraunces"
file = "fonts/Fraunces.ttf"
weight = 600

[[fonts]]
family = "Atkinson Hyperlegible Next"
file = "fonts/AtkinsonHyperlegibleNext.ttf"
weight = 400

[[fonts]]
family = "Atkinson Hyperlegible Next"
file = "fonts/AtkinsonHyperlegibleNext.ttf"
weight = 700

[colours]
bg = "#FFFDF8"
title = "#141114"
body = "#141114"
muted = "#5A5350"
accent = "#0B6B45"
code-bg = "#F6EEDC"
code-text = "#141114"
rule = "#DFD5BF"
# The theme's own slots: a second brand colour, ink that no look changes, and the footer mark's
# two colours, which differ on the dark look.
spark = "#FFD23F"
ink = "#141114"
mark-tile = "#141114"
mark-bowl = "#FFD23F"

[look.dark.colours]
bg = "#141114"
title = "#F6EEDC"
body = "#F6EEDC"
muted = "#A0978A"
mark-tile = "#F6EEDC"
mark-bowl = "#0B6B45"

[role.title]
font = "Fraunces"
weight = 600
sizes = [64, 56, 48]
colour = "title"

[role.body]
font = "Atkinson Hyperlegible Next"
sizes = [35, 30, 25]
line-height = 1.35
colour = "body"
bullet = [
  { shape = "chevron", colour = "accent" },
  { shape = "dash", colour = "muted" },
]
number = { shape = "circle", background = "accent", colour = "bg", weight = 700, size = 0.8, suffix = "" }

[role.body.heading]
font = "Fraunces"
weight = 600
size = 1.1
colour = "title"
# A takeaway `####` after a paragraph stands clear of it: 0.8 of the text's size above it, on top
# of the usual gap. None at the top of a box or a screen.
space-before = 0.8

# Code inside a sentence, in the code font on a light wash of the code panel's colour.
[role.code]
background = "code-bg"
inline-tint = 0.3

# Tables: every cell boxed, with the header row on an accent panel.
[role.body.table]
lines = "grid"
rule-width = 2
header-background = "accent"
header-colour = "bg"

# A callout on a butter panel, in ink on every look.
[layout.title-body.box.callout]
background = "spark"
colour = "ink"
padding = 40
radius = 12

# The cards sit closer together than the slide's other boxes.
[layout.cards-4]
gap = 32

# Each card on a cream panel.
[layout.cards-4.box.c1]
background = "code-bg"
padding = 32
radius = 16

# On the dark look, numbers in butter with an ink numeral.
[look.dark.role.body]
number = { background = "spark", colour = "ink" }

# The "art" look draws on the right of the slide; every layout's text stops short of it.
[look.art]
background = "backgrounds/art.svg"
safe-area = { right = 640 }

# A full card or a long list stops 32 pixels above the footer's rule, rather than sitting on it.
[footer]
font = "Atkinson Hyperlegible Next"
colour = "muted"
rule = "rule"
gap = 32

[set.presentation]
safe-area = { top = 96, right = 120, bottom = 120, left = 120 }
gap = 64

[page-types]
title-body = { layout = "title-body" }
title-body-dark = { layout = "title-body", look = "dark" }
cards = { layout = "cards-4" }
art = { layout = "title-body", look = "art" }
```

### Overrides for a layout, `[layout.<layout>]`

| Field | Meaning |
|---|---|
| `background` | An SVG file in the theme's folder, drawn behind the page on this layout |
| `safe-area` | Changes to the safe area on this layout, merged over the theme's: `{ right = 560 }` keeps the other three sides |
| `gap`, `row-gap`, `column-gap` | The space between this layout's boxes, as in a layout file (section 4), over the layout's own and the set's. Written here it applies in every set, in pixels, so a theme with paper or phone sets usually writes it under `[set.<set>.layout.<layout>]` instead, where it is in that set's pixels. A look's override for the layout can change it again, last |
| `[layout.<layout>.box.<box>]` | Style properties for one box on this layout. Boxes are named as in the layout's `areas`, so a title layout's kicker and subtitle can differ even though both are captions |

### Looks, `[look.<look>]`

A look is a set of overrides used on any layout, such as dark. A page type without a look uses the
default look: the theme's own `[colours]` and styles, with nothing changed.

| Field | Meaning |
|---|---|
| `[look.<look>.colours]` | The look's palette. Slots left out keep the default look's colour |
| `background` | A background SVG for every layout in this look |
| `safe-area` | Changes to the safe area on every layout in this look, merged over the theme's side by side: `{ right = 640 }` keeps every layout's text short of a drawing on the right. It wins over the theme's override for one layout, on the sides it gives, and loses to the look's own override for one layout and to its version for one set |
| `[look.<look>.role.<role>]` | The look's change to a role's style, on every layout |
| `[look.<look>.layout.<layout>]` | The look's override for one layout: a `background`, a `safe-area`, a `gap` (or `row-gap` and `column-gap`), and `.box.<box>` styles |

**A look never moves boxes.** It can change fonts, colours, sizes and backgrounds. Its safe area
can narrow the boxes, but they stay where the layout puts them. Nor does it move the footer, which
stays where the set's safe area puts it (see the footer, below).

### Backgrounds

Backgrounds are SVG files in the theme's folder. They are drawn behind the page, and can use the
look's palette, so one file serves every look: inside the SVG, `var(--colour-accent)` is the
accent slot's colour, and likewise for every slot. For the palette to reach inside it, the SVG is
drawn as part of the page rather than as a picture, so anything in it that could run or reach
out is removed first: scripts, event handlers such as `onload`, embedded HTML, and links to
anything outside the file. A background is a drawing, nothing more.

### The footer, `[footer]`

| Property | Meaning |
|---|---|
| `font`, `weight`, `size`, `colour` | How the footer's words and the screen number look. `size` is one size, not steps |
| `rule` | A palette slot for a thin line across the page above the footer. Without it, no line |
| `mark` | An SVG drawn before the footer's words, 16 pixels before them, centred on them. Painted with the look's palette, as a background is |
| `mark-size` | How tall the mark is drawn, in pixels on the layout set's canvas; its width follows the SVG's proportions (its `viewBox`, or else its `width` and `height`). Without it, the mark is drawn at the `width` and `height` written in the SVG file |
| `gap` | The space, in pixels, kept clear between the boxes and the footer's rule, on layouts that show the footer. Without it, 0: a box that fills its room sits on the rule |

**How big the mark is.** Without `mark-size`, the mark is exactly as many pixels as its SVG file
says, on every layout set's canvas, whatever the footer's `size`: an SVG with `width="32"
height="32"` is 32 pixels on a 1920 by 1080 slide, and 32 pixels beside the much smaller words of
an A4 page too, where it looks far too big. Give the mark a size of its own in each set instead:

```toml
[footer]
mark = "backgrounds/footer-mark.svg"
mark-size = 32

[set.paper.footer]
size = 11
mark-size = 14
```

An SVG with a `viewBox` but no `width` and `height` should always be given a `mark-size`, since it
says nothing about its size.

The footer's words come from the deck file. The screen number counts screens, not pages, because
that is what the audience sees. A layout can hide both with `footer = false`.

The footer sits in the band below the safe area, as wide as the safe area: its words on the left,
the screen number on the right, both in the middle of the band, and the rule, when there is one,
across the top of the band. A theme that wants the footer higher or lower changes the safe area's
bottom.

**The footer is placed by the layout set's safe area only.** A look's or a layout's `safe-area`
moves the boxes, never the footer: a look that keeps text clear of a drawing on the right, or a
layout that leaves room at the bottom, still has its rule and screen number exactly where every
other page has them. Otherwise the number would jump about as the audience moves between pages of
different looks. The safe area that places the footer is the theme's, with the set's
`[set.<set>]` changes over it.

**The footer's `gap` comes out of the boxes' room, not the footer's.** The rule stays on the set's
safe area's bottom edge, and the boxes stop `gap` pixels above it: a picture, a card's panel or a
long list no longer touches the rule. The boxes are fitted in that smaller room, so a page full to
the bottom may step down or spill a little sooner than without the gap. A page whose own safe area
already stops higher, because its look or layout raises the bottom, keeps its own. A layout with
`footer = false`, such as a title page, has no rule to keep clear of and keeps all its room. Like
the rest of `[footer]`, the gap can differ for one set, `[set.<set>.footer] gap = 12`, in that
set's pixels.

### Bullets that build, `[build]`

How the bullets of a page with `build: true` come in while presenting. The page asks for the build;
the theme decides how it looks.

```toml
[build]
effect = "rise"
seconds = 0.35
```

| Property | Meaning |
|---|---|
| `effect` | `appear` (at once), `fade`, `rise` (fading in as it rises a little into place) or `fly` (in from the left of the slide). `fade` unless given |
| `seconds` | How long each bullet takes to come in, from 0 to 10. 0.35 unless given. A value out of range is reported, and 0.35 used instead. `appear` has no length: the bullet is simply there, so `seconds` does nothing with it |

A theme without `[build]` fades bullets in over 0.35 seconds. Only the room's window moves: the
presenter view shows the bullets still to come faint, and changes at once.

### Transitions, `[transition]`

How one screen gives way to the next while presenting: one transition for the deck, and any a
layout has of its own, so section pages can arrive differently. A page never names one.

```toml
[transition]
effect = "push"
seconds = 0.5

[transition.layout.section]
effect = "fade"
```

| Property | Meaning |
|---|---|
| `effect` | `none` (straight to the next screen), `fade` (the next screen fades in over the one before), `push` (the next screen pushes the one before out sideways: in from the right going forward, from the left going back), or one of three wipes, as in film, where the screen before stays still and the next is uncovered behind a moving edge: `wipe` (a straight edge sweeping left to right), `clock` (a hand sweeping round from twelve o'clock, clockwise) or `iris` (a circle opening from the middle). Going back, a wipe plays in reverse over the screen being left. `fade` unless given |
| `seconds` | How long it takes, from 0 to 10. 0.5 unless given. A value out of range is reported, and the default used |
| `[transition.layout.<layout>]` | A layout's own `effect` and `seconds`, for the screens drawn in it; what it leaves out is the deck's. The layout must be one of the theme's `layouts` |

A theme without `[transition]` goes straight from screen to screen. Going forward, a screen arrives
with its layout's transition; going back, the screen being left plays the transition that brought
it, in reverse. A spilled page's later screens arrive with the transition of the layout they are
drawn in. A bullet coming in on a page that builds, a blank screen or the return from a demo is
not a move between screens, and plays none. Only the room's window plays transitions: the presenter
view changes at once. A move made while a transition plays finishes it at once.

### Live demos' terminals, `[demo]`

A demo's terminal is drawn in the theme's `code` role: its font, line height, colour and
background. Two fields say in which look, and at what size:

```toml
[demo]
look = "dark"
size = 40
```

| Property | Meaning |
|---|---|
| `look` | The look whose code style the terminal takes, on every slide. Must be one of the theme's looks. Without it, the default look |
| `size` | The terminal's text size, on the layout set's canvas, scaled with the screen as a slide is. Without it, the code role's largest size |

**Give the terminal a size of its own.** Code on a slide sits in a box beside other text, so its
size is chosen for that; a terminal fills the screen, and has to be read from the back of a room.
On a 1920 by 1080 canvas a slide is 7.5 inches tall, so 2 pixels make a point: 28 is about 14
point, small for a room, and 40 is 20 point, about 20 rows of 70 characters.

The terminal never takes the look of the slide it is opened from. One demo often runs through many
slides of different looks, and its terminal would change colour every time the presenter opened it
from another one.

### Marks and the pointer, `[marks]`

Everything drawn over what the room sees while presenting, rather than in a page: the phone
remote's pointer (docs/remote.md, "The pointer and drawing") and the highlights a demo's `mark` and
`mark-page` steps bring in (section 9, "Marks"). A page or a step never sets any of it. Every field
is optional, and one left out, or written wrongly (reported, as any theme mistake is), takes its
default. These are the burfdeck theme's values:

```toml
[marks]
pointer-colour = "red"
pointer-size = 0.5
pointer-trail = 500
style = "box"
colour = "#F5C451"
colour-on-light = "#A86A00"
thickness = 4
effect = "draw"
seconds = 0.3
callout-placement = "margin"
callout-colour = "#1A171A"
callout-background = "#F5C451"

[marks.pointer-colours]
red = "#E0383E"
cobalt = "#2F5BFF"
amber = "#D99A00"
green = "#1F9D63"
white = "#FFFDF8"
```

| Property | Meaning |
|---|---|
| `pointer-colour` | The colour the pointer starts in: `red`, `cobalt`, `amber`, `green` or `white`. `red` unless given |
| `pointer-size` | The size it starts at, from 0 (its smallest) to 1 (its largest). 0.5 unless given |
| `pointer-size-min`, `pointer-size-max` | The dot's smallest and largest width, in pixels on a 1920 by 1080 screen, each from 4 to 200, the smallest less than the largest. 16 and 64 unless given |
| `pointer-trail` | How long the trail behind the dot lasts, in milliseconds, from 0 (none) to 2000. 300 unless given |
| `[marks.pointer-colours]` | What each of the five colours is, `#RRGGBB`. The names are fixed, because the phone offers them as five swatches and sends the one chosen by name; a sixth is reported. Each left out is the one above |
| `style` | How a demo's mark is drawn: `box` (an outline round the text), `underline`, or `highlighter` (a wash of colour over it). `box` unless given |
| `colour` | The mark's colour where what is under it is dark. `#F5C451` unless given |
| `colour-on-light` | The mark's colour where what is under it is light. `#A86A00` unless given |
| `thickness` | The line's thickness for `box` and `underline`, in pixels on a 1920 by 1080 screen, from 1 to 20. 4 unless given |
| `effect` | How a mark comes in: `appear` (at once), `fade`, or `draw` (drawn on, as a pen would). `draw` unless given |
| `seconds` | How long coming in takes, from 0 to 10. 0.3 unless given; nothing for `appear` |
| `callout-placement` | Where a mark's callout goes: `margin` (a number badge on each mark, and its words stacked in the empty margin beside the same number, covering nothing) or `under` (a bubble under the newest mark, pointing at it). `margin` unless given |
| `callout-colour`, `callout-background` | The callout's words and the panel behind them, and the number badges'. `#1A171A` on `#F5C451` unless given |

**Lines drawn from the phone** have no fields of their own. Holding the phone's Pointer key draws
in the pointer's colour, a quarter of the dot's width, so the five colours and the smallest and
largest sizes above decide how they look too (docs/remote.md, "Drawing").

**Why two mark colours.** Marks are drawn over terminals and web pages, whose background the theme
does not decide. The design's amber, `#F5C451`, stands out on a dark terminal (over 10:1), but is
all but invisible on a cream terminal like the burfdeck theme's own (1.4:1) and on a white web page
(1.6:1). So each surface draws a mark in whichever of the two colours stands out more against what
is under it. The burfdeck theme's `#A86A00` keeps at least 3.8:1 on white, cream and a dark
terminal alike.

The pointer's size, trail and colour are only where it starts: the presenter may change them from
the phone while presenting, and those changes are never written into the theme or any file. Sizes
are in pixels on a 1920 by 1080 screen, scaled with the screen as a slide is, so the pointer is the
same size on a projector and on a laptop, and smaller on the presenter view's copy of the slide.

The rest of the dot's look is fixed rather than the theme's: every dot has a white ring and a thin
dark edge round its colour, and a soft glow of its own colour, so that each of the five colours
shows on a light, a dark and a cobalt slide alike; and its trail is a row of beads of its colour,
fading and shrinking with age. A theme that could take the ring away could make a cobalt pointer
vanish on a cobalt slide, and nothing in a theme is drawn on every background but the pointer.

### One layout set only, `[set.<set>]`

Everything above can be written under `[set.<set>]` to apply to that set only. The set's own safe
area and gap are given only here, because they always depend on the canvas (a layout and the
theme's override for a layout can change them for that one layout):

| Field | Meaning |
|---|---|
| `safe-area` | The margin, in pixels, between the canvas's edges and where boxes may go: `{ top, right, bottom, left }` |
| `gap` | The space between boxes, in pixels. Without it, boxes touch (0). A layout can have its own (section 4, and `[layout.<layout>] gap` above). On a set that stacks its pages, it is also the space between the pages on a sheet, which no layout's own gap changes |
| `[set.<set>.block-label]` | The line above each page on a sheet, in a set that stacks its pages (`stack` in set.toml). See below |
| `[set.<set>.block-panel]` | The rounded panel a page in another paper colour sits on, in a set that stacks its pages. See below |

#### The block label, `[set.<set>.block-label]`

When a set stacks its pages down a sheet, each page sits under a line of its own: its label
("Slide 12", or "Slide 12, continued" for the rest of a page that spilled), then a thin rule
across the rest of the line, so a reader can tell where one page ends and the next begins, and
which slide it was. Only a set can give this table, since only a set stacks.

| Field | Meaning |
|---|---|
| `font`, `weight`, `size` | The label's type. `size` is one size, not steps |
| `tracking`, `case` | As for a role: letter spacing as a fraction of the size, and `"upper"` for capitals |
| `colour` | A palette slot for the label |
| `rule` | A palette slot for the rule |
| `rule-width` | The rule's thickness in pixels. 1 unless set |

The colours are always the theme's default look's, because the label sits on the sheet, not on a
page: a dark page stacked on a white sheet still has its label in the sheet's colours. Anything
left out is the footer's: a theme with no such table labels its pages in the footer's type and
colour, with a 1-pixel rule in the footer's rule colour.

#### The block panel, `[set.<set>.block-panel]`

A page in a look with paper of its own, such as a dark page, sits on a rounded panel when it is
stacked on a sheet. Drawn across the sheet like the other pages, it would be a band of its colour
from one edge of the paper to the other, which most printers cut off at the edge, with its title
touching the band's top. On the panel it keeps its colours and sits inside the margins like the
rest of the handout. The label line stays above the panel, on the sheet's paper.

```toml
[set.paper.block-panel]
reach = 24    # how far the panel goes past the safe area, on the left and on the right
padding = 16  # the room between the panel's top and bottom and the page's content
radius = 12   # how round the corners are
```

| Field | Meaning |
|---|---|
| `reach` | How far past the safe area the panel goes on each side, in pixels. 24 unless set |
| `padding` | The room above and below the page's content inside the panel, in pixels. 16 unless set |
| `radius` | The corners' rounding, in pixels. 12 unless set; 0 for square corners |

Which pages go on a panel is decided by colour, not by the look's name: a page whose paper colour
(`bg` in its look's colours) is not the sheet's. A look that changes only the text colours stays on
the sheet as it is. The panel's room above and below counts when pages are stacked, so a sheet with
dark pages never runs into its footer; a page that no longer fits starts the next sheet. Only a
set can give this table, since only a set stacks.

### A theme built on another, `extends`

A theme can start from another theme in the same project and change only what it writes. The
lectures change from week to week through sibling themes, Emerald and Butter one week, Cobalt and
Lime another. Siblings share every font, layout, size, page type and drawing, and differ only in a
few colours. Without `extends`, each sibling was a full copy of the theme's folder. A fix to a size
then had to be made in every copy, and the copies drifted apart.

```toml
# themes/burfdeck-lime/theme.toml
# A sibling of burfdeck: its folder holds only this file. Everything not written here, the fonts,
# drawings, sizes, looks and page types, is burfdeck's.
name = "burfdeck-lime"
extends = "burfdeck"

[colours]
accent = "#4D7A00"

[look.dark.colours]
accent = "#A4D600"
```

| Field | Meaning |
|---|---|
| `extends` | The name of another theme's folder in the project's `themes/` |

How the two are put together:

- The theme's file is laid over its parent's. Tables merge key by key, all the way down, so
  writing one colour changes that colour and keeps the rest.
- A list or a single value replaces the parent's whole. A sibling that writes `[[fonts]]` gives its
  own list, and a sibling that writes `sizes` gives all the steps.
- A sibling can add or change, but cannot take away a page type or a look its parent has.
- A file the theme names, such as a font, a background or the footer's mark, is taken from the
  theme's own folder if it is there, and from its parent's folder if not. So a sibling's folder
  can hold nothing but its `theme.toml`.
- A parent can build on another theme in turn. The nearest theme wins.
- Fonts still come only from theme folders in the project.
- Saving the parent's file, or a file in its folder, refits every page of a deck that uses the
  sibling, as saving the sibling itself does.
- A mistake is reported in the file that wrote it. A size the parent got wrong is reported on the
  parent's line.

A theme that builds on itself, on a circle of themes that comes back to it, or on a theme the
project does not have, is reported on its `extends` line. Nothing is drawn from it until that is
fixed. Ctrl K lists the parent's theme file after the sibling's.

### Page types, `[page-types]`

A page type is a layout and a look, under a name. **It is the only thing a page chooses.**

```toml
[page-types]
two-columns-dark = { layout = "two-columns", look = "dark" }
```

| Field | Required | Meaning |
|---|---|---|
| `layout` | yes | A layout from the theme's `layouts` |
| `look` | no | A look from the theme. Without it, the default look |

The same layout can appear in many page types, each with a different look. Because a look is
written once, adding a page type costs one line.

## 6. Deck files: `deck.toml`

A deck is a folder holding a `deck.toml`, its pages in `pages/`, and its pictures.

```toml
# cell-biology-01/deck.toml
title = "Cell Biology 1: Membranes"
theme = "burfdeck"
footer = "BIO 101 · Cell Biology 1: Membranes"

pages = [
  "title",
  "why-membranes",
  "bilayer",
  "transport",
  "osmosis-model",
]
```

| Field | Required | Meaning |
|---|---|---|
| `title` | yes | The deck's name, shown in the app and used for exported files |
| `theme` | yes | A theme's folder name in the project's `themes/` |
| `pages` | yes | The pages, in order, by name (the file name in `pages/` without `.md`). **Order lives here, not in file names**, so moving a page is a one-line change and git records no renames |
| `footer` | no | The words in every footer. Without it, the footer shows only the screen number |
| `continued` | no | Overrides the theme's `continued` word for this deck |
| `stream-videos` | no | `true` lets the deck's videos on the web (a YouTube link, a video file's web address) play while presenting, which needs the network in the room (section 7). Without it they are warnings, and drawn as a placeholder |
| `[timing]` | no | The lecture's timing plan, for the presenter view: see below |

### The timing plan, `[timing]`

A lecture can be given a timing plan: its sections, each starting at a page and given a number of
minutes. While presenting, the presenter view's top bar then shows the section the lecture is in,
the time left in it, and whether the lecture is ahead or behind, in whole minutes ("on time",
"2 min ahead", "3 min behind"); T shows the whole plan, each finished section ticked with how long
it took. None of it ever reaches the room's window, a slide, a handout or an export.

```toml
# cell-biology-01/deck.toml
title = "Cell Biology 1: Membranes"
theme = "burfdeck"
pages = ["title", "why-membranes", "bilayer", "transport", "osmosis-model"]

[timing]
start = "19:00"

[[timing.section]]
name = "Why membranes matter"
from = "why-membranes"
minutes = 7

[[timing.section]]
from = "bilayer"
minutes = 12

[[timing.section]]
name = "Moving things across"
from = "transport"
minutes = 15.5
```

| Field | Required | Meaning |
|---|---|---|
| `start` in `[timing]` | no | The time of day the lecture starts, on a 24-hour clock: `"19:00"`, `"9:30"`. Without it, the plan starts when its first section's page is first shown. Set aside when rehearsing more than 30 minutes from it (below) |
| `[[timing.section]]` | yes, one or more | A section, in the order of `pages` |
| `from` | yes | The page the section starts at, by name, as in `pages`. A section runs up to the next section's page; the last runs to the end of the deck |
| `minutes` | yes | How long the section is given: more than 0; `7.5` is seven and a half minutes |
| `name` | no | What the presenter view calls it. Without it, the title of its `from` page (its `#` heading) |

A section's planned start is the plan's start plus the minutes of the sections before it, so
changing one section's minutes moves every later one, and the same plan serves a lecture whatever
day or time it is given. Pages before the first section's page, such as a title slide left up while
the room fills, are in no section and never timed: until the first section's page is shown, the bar
says "Starts at slide 2", or the start time. Going back to them later does not restart anything.

The time left is the section's minutes less the time since the section was first reached. Ahead or
behind is how early or late the lecture reached its current section against the plan, less any time
it has run over: reaching a section three minutes late is "3 min behind" from that moment, and each
minute it runs over its own minutes adds one. With a start time, reaching the first section at 19:03
for 19:00 is three minutes behind; without one, the first section starts the plan. The lecture is
in the furthest section reached, so going back a few slides to answer a question does not move it
back in the plan.

A start time counts only near it, so a 7 pm lecture can be rehearsed at 2 pm without editing
`deck.toml`. When the first section's page is first shown more than 30 minutes before or after the
start time, the schedule runs as if the plan had none: from that moment, with the first section on
time. Within 30 minutes, either way, it runs from the start time: reaching the first section at
19:03 is three minutes behind, and at 19:29 twenty-nine. Before the first section's page has been
shown nothing is decided, so the bar never says "rehearsing" there: it says "Starts at 19:00" while
the start time is still to come later today (or only just past, within 30 minutes), and "Starts at
slide 2" otherwise. A title slide put up at 18:15 for 19:00 says "Starts at 19:00" the whole time;
whether the start time is used is decided the moment the first section's page is first shown. Once
it is set aside, the schedule's label says "Schedule · rehearsing", and the plan's list (T) says why, so a lecture that really does begin more
than half an hour late is never quietly shown as on time. The plan's list gives its planned times
the same way: from the start time when it is used, otherwise from when the first section began.
Elapsed still counts from when presenting began.

A section starting at a page the deck does not have, sections out of order, a `start` that is not a
time of day, or `minutes` of 0 are problems on `deck.toml`, said by `check_deck` and in the window.
The plan is then left out, and the presenter view says why; presenting is otherwise unaffected.

**The section bar.** With a plan, the presenter view also has a bar over the slide for the section
the slide on show is in: its name, the slide's number and the section's first and last slides
("Part 5 · slide 47 · 44–54"), and a progress bar of where the slide sits between them. Slides are
numbered as the footer numbers them, so a page on two screens is two slides. Each page in the
section that runs a live demo (a `::: demo` box) is marked on the bar, so a demo coming up is seen
at a glance. On a title slide before the first section there is no bar.

When a demo still to come in the section the lecture is in has a length (`minutes` in its
`demo.toml`, section 9), the bar also says how much time is left for the slides before it: the
section's time left less the demo's minutes, and how many slides that covers, counting the one on
show: "4 min for 6 slides, then the demo, 6 min". Once that runs out, it turns amber and says by how
much: "2 min short: 6 slides, then the demo, 6 min". On the demo's own page it says "The demo now,
6 min", with the time to spare or short. A demo without a length is marked, and the bar only says
which slide it is on. The plan's minutes for a section are taken to include its demo: a demo's
length never changes the plan. With more than one timed demo still to come in the section, the
minutes of all of them are kept back, the slides are counted up to the next one, and the bar says how
many demos are left: "6 min for 4 slides, then 2 demos, 14 min", or on the first one's page "2 demos
from now, 14 min, with 2 min to spare". T's list notes each section's demos and their minutes
("demo, 6 min").

The app's "New page" (Ctrl K) adds a page by inserting one line, `"<name>",`, into `pages` after the
page on show, indented like its neighbours. No other line changes, except that the page before it
gets a comma if it was the last and had none, as TOML needs. A list written on one line gets the
name added within that line. A list laid out so that neither works (two pages on one line of a
longer list, say) is left alone, and the app says to add the page by hand.

The deck file never names a layout set. The set is chosen in the app when viewing, presenting or
exporting, so one deck file and one page order serve slides, handouts and the phone alike.

**Changed from the Penpot proposal:** the title layout's kicker and subtitle ("BIO 101 · Week 3",
"Lecture 3 · 4 December 2026") are written in the title page itself, as `::: kicker` and
`::: subtitle`, rather than coming from the deck file. That keeps one rule for where any box's
content comes from: the page.

## 7. Pages

A page is one markdown file in the deck's `pages/` folder.

```markdown
---
type: text-image-dark
---
# Why cells need membranes

- Keeps the inside in
- Controls what crosses
  - Small, uncharged molecules slip through
  - Ions and sugars need a channel or a pump

---

- This bullet starts a new screen on purpose

::: figure
![Diagram of a cell membrane](../images/membrane.svg)
:::

::: caption
Figure 2. Heads face the water on both sides.
:::

::: notes
Ask who remembers osmosis from last week.
:::
```

```markdown
---
type: title-accent
---
# Cell Biology 1: Membranes

::: kicker
BIO 101 · Week 3
:::

::: subtitle
Lecture 3 · 4 December 2026
:::
```

**The front matter has two fields.** `type` names a page type from the deck's theme. Without front
matter, or without `type`, the page uses the theme's `default-page-type`. `build: true` makes the
page's bullets come in one at a time while presenting:

```markdown
---
type: title-body
build: true
---
# Three things a membrane does

- Keeps the inside in
  - and the outside out
- Lets water through
- Pumps salts against the flow
```

Each top-level bullet comes in with its sub-bullets, in the order the page is written, on → (or
the clicker); after the last, → moves on. ← takes back the last bullet shown, and going back to
the page shows it whole. The page is fitted and split with every bullet showing, so building never
changes where it splits, and the editor's window, exports and the assistant's pictures always show
every bullet. How the bullets come in is the theme's (`[build]`, below). Anything else in the front
matter is a warning: a page never carries a font, size, colour, position or layout.

**The body follows five rules** (summary, section 9):

1. The first `#` heading is the title.
2. `::: name` to `:::` puts what is between them in the box with that name.
3. Everything outside a `:::` block goes to the box that flows.
4. `---` on a line of its own forces a new screen.
5. `::: notes` is speaker notes. It never appears on a slide, only in the presenter view and in a
   layout with a `notes` box. `::: cues` is for the presenter alone: only the presenter view shows
   it (below).

**A title can break where the author chooses.** A `#` line that ends in `\` carries the title on
to the next line, and the title breaks there. Without it, the browser breaks a long title wherever
the box runs out, which can leave one word on a line of its own ("Breaking Down the / Work"):

```markdown
---
type: section
---
# Breaking Down \
the Work
```

Each line that ends in `\` carries on to the next, so a title can break more than once; the title
ends at the first line without one, or at a blank line. The break counts as a line when the title
is fitted, so a title written over two lines takes two at every size, and a "(continued)" title
adds its words after the last line. Wherever the title is shown as text (the filmstrip, the search,
the presenter view, the assistant's answers), it is one line with a space where it breaks. A
warning about the title points at its `#` line. A next line that starts a list, a code block or a
table does not carry on the title: the page reads as if the `\` were not special. `<br>` does not
work: HTML in a page is never drawn.

`::: cues` holds prompts for the presenter alone: when to ask the room something, what comes next,
a reminder to check something on the day. Notes and cues go to different places:

- **`::: notes`** go to the presenter view and to the foot of each page of a handout (the paper
  set's `notes` box), so write in them what a student reading the handout should have.
- **`::: cues`** go to the presenter view only, shown first, above the notes, and set apart. They
  are never drawn on a slide, on a handout or in any export, in any layout set.

Like notes, every page may have cues whatever its layout, and they are written in markdown the same
way: bold, lists, quotes and code are all shown in the presenter view. A page with cues and no notes
has no notes box on its handout. A layout cannot have a box named `cues`; reading one is a mistake
in the layout.

```markdown
---
type: title-body
---
# Is this the end of software engineering?

- What changed in the last two years
- What did not

::: cues
**Ask:** hands up if you think AI is taking the job.

**Next:** first, who am I to answer that?
:::

::: notes
Compilers, IDEs and Stack Overflow were each said to end the job, and each changed it instead.
:::
```

`::: demo` names the page's live demos, one a line, each a folder in the deck's `demos/` (section
9). Like notes, every page may have it whatever its layout, and it is never drawn, on a slide or in
an export. While presenting, D on the page shows its next demo in place of the slide.

```markdown
---
type: title-body
---
# Water follows salt

- Cells in salt water shrink

::: demo
osmosis-sim
tonicity-check
:::
```

Pictures use ordinary markdown, `![description](path)`, with a path relative to the page. A
picture with a web address is a warning, since it would be missing with no network.

A picture or a link can also be written by reference, as markdown allows: `![description][1]`
or `[words][1]`, with a line `[1]: path` elsewhere. The definition must be in the same part of
the page: anywhere outside the boxes for something outside them, or inside the same `:::` box,
because each part is read on its own. A reference whose definition is in another part is drawn as
the text it is. A definition draws nothing itself.

```markdown
---
type: title-body
---
# Results

![Growth over the term][growth]

[growth]: images/growth.png
```

**A video is written as a picture is**, `![description](path)`, and the file's extension says it
is a video: `.mp4`, `.m4v` or `.webm`. It goes wherever a picture would, in the box that flows or
in a `figure` box, and is fitted as a picture is, from the size of its first frame. On the slide it
is always that still frame: in the editor's window, an export, the assistant's pictures, and while
presenting. V plays it full screen in place of the slide, as D shows a demo (on a screen with
several videos, each V plays the next); K or Space pauses and resumes it, and Ctrl ] or Esc goes
back to the slide. → never starts a video. Only the room's window plays the sound; the presenter
view plays the same clip silently where the slide was, and shows how far through it is.

A part of a video is named at the end of its address, as browsers already understand:
`#t=12,40` plays from 12 seconds to 40, `#t=12` from 12 seconds to the end. The still is then the
frame at 12 seconds.

```markdown
---
type: text-image
---
# Cells dividing

- Watch the chromosomes line up

::: figure
![Mitosis under a microscope](../media/mitosis.mp4#t=12,40)
:::
```

**A video on the web** plays in a deck whose `deck.toml` says `stream-videos = true`: a YouTube
link in any form YouTube gives out (`youtube.com/watch?v=…`, `youtu.be/…`, `/shorts/…`,
`/embed/…`), or the web address of an MP4 or WebM file. It is fitted, shown beside the editor and
exported as a dark widescreen placeholder with a play mark, 960 by 540, because fetching anything
from the web while fitting is never done. While presenting, YouTube's own player (with its controls
switched off) or the file plays full screen on V, and K and Ctrl ] work as for a file of the deck. The part to play is `#t=12,40` as for a file, or YouTube's own `?t=1m30s` and `&end=…`. A
deck without `stream-videos = true` gets a warning on the video's line, and the placeholder stays
while presenting; so it does with no network in the room.

```toml
# cell-biology-01/deck.toml
title = "Cell Biology 1: Membranes"
theme = "burfdeck"
stream-videos = true
pages = ["title", "mitosis"]
```

```markdown
---
type: title-body
---
# Cells dividing

![Mitosis, from a lab's channel](https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=1m30s)
```

MP4 (H.264, HEVC or AV1) and WebM play; so do sound files of the common kinds. A QuickTime
`.mov`, an AVI, an Ogg Theora `.ogv` and a few older kinds do not, and are a warning on their line
with the `ffmpeg` command that converts one. A video or sound file that is not there is a warning
too, and is drawn as a grey box with a play mark.

## 8. What is checked, and when

**When the theme is read:**

- a layout in `layouts` that is missing from one of the theme's `sets` ("Not compatible: paper is
  missing full-image"), and a set in `sets` that has no folder with a `set.toml` in `layouts/`.
  Every folder in `layouts/` with a `set.toml` is read, and read again when saved. The window
  shows the problem in a notice that stays until it is closed; `check_deck` lists it under "The
  project:", before the pages. The page types built on a missing layout cannot be chosen:
  `list_page_types` leaves them out and names them under "Not to be used", with why
- a page type naming a layout or a look the theme does not have
- a font named in a style that is not in `[[fonts]]`, or a weight no font file provides
- a palette slot named in a style that does not exist, and a slot a look adds that the theme's
  own `[colours]` does not have
- a theme whose `extends` names itself, a theme the project does not have, or a circle of themes
  that build on each other
- a file (font, background) that is not inside the theme's folder

**When a layout is read:**

- more than one box with `flows = true`
- a box name in `areas` that is not a role and has no `role`
- `areas` whose boxes are not rectangles

**On the line, while the author writes a page:**

- a box name the page's layout does not have
- a box the layout marks `required` that the page left empty
- a second title
- a page type the theme does not have
- a page type that cannot be chosen, because its layout is missing from one of the theme's sets
  (on the `type:` line, whichever set is being viewed)
- a page type whose layout is missing from the layout set being viewed: "This page cannot be seen
  in the paper layout set", on the `type:` line
- anything in the front matter other than `type` and `build`, or a `build` that is not `true` or
  `false`
- a picture with a web address, and a video on the web in a deck without `stream-videos = true`
- a video or sound file of a kind that does not play (a QuickTime `.mov`, say), or one that is not
  there (checked by the server, which can look at the files)
- a name in `::: demo` that is not a folder in the deck's `demos/` with a `demo.toml`, or that could
  not be a folder's name

**When a demo is read:** a field `demo.toml` does not have, a step with no `run`, a `shell` that is
not one program, and a `minutes` that is not a number above 0.

**When the deck is read:** a page in `pages` with no file, and a file in `pages/` that `pages` does
not list (a warning, since it may be a draft).

**When a page is fitted,** in Chromium, as the window, the exports and the assistant's pictures
draw it:

- a title too long for its box even at the smallest size, or cut off by the room the boxes around
  it leave
- a box other than the one that flows (a caption, a callout) whose text does not fit it even at its
  smallest size, on its own or in the room the boxes around it leave
- text outside any `:::` box on a layout with no box that flows, which is not drawn; and text in a
  box that flows but sits in an `auto` row, which cannot be fitted
- one row of a table, one line of code, or another block too tall for a whole screen even at the
  smallest size: it is given a screen of its own
- a picture too tall for the box, drawn smaller to fit
- a code block too wide for its box even at the smallest code size, whose long lines are wrapped.
  A block a little too wide is drawn at a smaller code size first, without a word, as text that
  steps down is
- a table too wide for its box, whose cells' words are broken where they must be to fit

## 9. Demos: `demo.toml`

A live demo is a folder in the deck's `demos/`, named as everything is named: lower case, words
joined by hyphens. It holds a `Dockerfile`, which copies the demo's code into an image and sets it
up, and a `demo.toml`, which says what the terminal opens and lists the steps. Anything else the
Dockerfile copies in sits beside them. The design is in the summary, section 11, "Demos".

```toml
# cell-biology-01/demos/osmosis-sim/demo.toml
title   = "Osmosis, simulated"
minutes = 4
shell   = "bash"
network = false

[[step]]
run  = "python sim.py --cells 10"
note = "Ask what they expect before pressing Enter."

[[step]]
run  = '''
python sim.py --cells 10 \
  --salt 0.9
'''
note = "Same cells, saltier water."
```

| Field | What it is | Left out |
|---|---|---|
| `title` | The demo's name in the presenter view | The folder's name |
| `minutes` | How long the demo takes in the lecture, more than 0 (`6`, `2.5`). With a timing plan, the presenter view's section bar uses it to say how much time is left for the slides before the demo (section 6, "The timing plan") | The demo is marked on the section bar, but no time is kept for it |
| `shell` | The program the terminal opens in the container, with no arguments | `"bash"`. Use `"sh"` for an image without bash, such as Alpine |
| `network` | Whether the container may reach the network while it runs | `false`: the container has no network at all |
| `[[ask]]` | A question Setup asks the presenter, before the container starts. See "What a demo needs from the presenter" below | No questions |
| `question` in an ask | The question, as the Setup dialog shows it | Required |
| `default` in an ask | The answer offered the first time | An empty answer |
| `mount` in an ask | The answer is a file or folder on the presenter's computer, shown read-only inside the container at this path, which starts with `/`. `~/` in the answer is their home folder | Give `mount` or `env`, not both |
| `env` in an ask | The answer is text, given to the container in this environment variable | Give `mount` or `env`, not both |
| `[[setup]]` | A command run at Setup, once the container has started, in a terminal the presenter types in: to unlock a key, or log in | No setup commands |
| `run` in setup | The command. The setup commands run in order, and stop at the first that fails | Required |
| `[[prepare]]` | A command run at Setup and at Reset, after the setup and the cleanup commands, in the same terminal, to stand up what the demo works on outside its container: a repository, its issues, a board | No prepare commands |
| `run` in prepare | The command. The prepare commands run in order, and stop at the first that fails, which fails the demo | Required |
| `[[step]]` | One step, in the order they are stepped through: a command, a web page to open, the demo browser shown again, or a highlight. A demo may have none, and is then just a terminal | No steps |
| `run` in a step | The command put on the terminal's input line. The app never presses Enter; the presenter does | A step has exactly one of `run`, `open`, `show-browser`, `mark` and `mark-page` |
| `open` in a step | A web address (`http://` or `https://`) opened in the demo browser when the presenter presses Enter on the step, or as soon as it is stepped to while the demo browser is on show | One of the five is required |
| `show-browser` in a step | `true`: Enter on the step shows the demo browser again exactly as Ctrl ] left it, the same page, not loaded again. For a demo where something in the terminal changes the page the browser has open | One of the five is required |
| `mark` in a step | Text to highlight when the presenter presses Enter on the step: its first match in the output of the last command run, while the terminal is on show, or in the page, while the demo browser is. One line, not empty. See "Marks" below | One of the five is required |
| `mark-page` in a step | A CSS selector naming the part of the demo browser's page to highlight, for text that is not unique on the page or a part that is not text, such as a button. Not empty | One of the five is required |
| `callout` in a step | Words the room reads beside the mark, on a `mark` or `mark-page` step only. Where they go is the theme's (section 5, `[marks]`) | No words: the mark alone |
| `note` in a step | What to say about it, beside the step in the presenter view only | No note |
| `page` in a step | The page this step belongs to, by its file name without `.md`, as `deck.toml` lists it; the steps after it belong to the same page until another step names one. The presenter view then lists only the page on show's steps, and says when they have all been run. For a demo that runs through several slides. It must be a page of the deck | Every step is listed on every page naming the demo |
| `[[cleanup]]` | A command run out of sight to undo what the demo did outside its container, such as a repository it made on GitHub | No cleanup |
| `run` in cleanup | The command. Every cleanup command runs, even when one before it failed | Required |

**A step over several lines** is written between `'''` marks, and lands on the input line whole,
still waiting for Enter. Its last line break is dropped, since it would be an Enter. Use `'''`
rather than `"""`: between `"""` marks TOML joins a line ending in a backslash to the next, so the
shell would never see the backslash.

**The image is built from the demo's folder**, with the folder as Docker's build context, so the
Dockerfile copies files from beside it (`COPY sim.py .`). The terminal starts in the image's working
directory (`WORKDIR`). Nothing from the author's computer is shared with the container while it
runs: what the demo needs is copied in when the image is built.

### What a demo needs from the presenter, and what it leaves behind

A demo that works with GitHub needs things that cannot be in the deck, because the deck goes into
git: where the presenter's SSH key is on their computer, its passphrase, a login. And it leaves
things outside its container that throwing the container away does not remove, such as the
repository it made. This demo makes a repository for the simulation's results, shows it, and
deletes it again:

```toml
# cell-biology-01/demos/share-results/demo.toml
title   = "Sharing the results"
network = true

[[ask]]
question = "Where is your SSH key for GitHub?"
default  = "~/.ssh/id_ed25519"
mount    = "/root/.ssh/id_ed25519"

[[ask]]
question = "Your GitHub user name?"
env      = "GITHUB_USER"

[[setup]]
run = "ssh-agent -a /tmp/ssh-agent.sock > /dev/null"

[[setup]]
run = "ssh-add /root/.ssh/id_ed25519"

[[step]]
run  = "gh repo create $GITHUB_USER/osmosis-results --public --clone"
note = "A new repository for the simulation's results."

[[step]]
open = "https://github.com/"
note = "And there it is, on GitHub."

[[cleanup]]
run = '''
if gh repo view $GITHUB_USER/osmosis-results > /dev/null 2>&1; then
  gh repo delete $GITHUB_USER/osmosis-results --yes
fi
'''
```

Its Dockerfile installs git, gh and the ssh tools, and sets `ENV SSH_AUTH_SOCK=/tmp/ssh-agent.sock`,
so the shell the steps run in finds the agent the setup commands started.

**Questions** are asked at Setup, in a dialog, before the containers start: a file can only be shown
to a container as it starts. The answers are kept on the presenter's computer
(`~/.config/burfdeck/demo-answers.json`), never in the deck, and the dialog comes back only for a
question never answered there, or one whose answer stopped working (the key file moved). "Change
demo answers" in Ctrl K asks them all again. A file is shown read-only. An `env` answer can be read
by anyone with Docker on the computer, so it is for names, never for passwords or tokens: those are
typed into a setup command.

**Setup commands** run at Setup, once the container has started, and again after Reset, in a
terminal in a dialog that only the presenter sees. Whatever they ask, such as ssh-add's passphrase
or `gh auth login`, is typed there. A key unlocked there stays unlocked while the container runs,
which is until burfdeck closes or Reset. Stop setup, or Ctrl ] as in a demo, stops them and leaves
the demo not ready until Setup runs again. There is no browser in the container: give the image
`ENV GH_BROWSER=echo` and `gh auth login --web` prints the address to open in your own browser.
The dialog helps with that. Every web address the commands print gets a button under the terminal
that opens it in your own browser, and so does clicking it in the terminal. A one-time code, such
as GitHub's `4B2C-8D1E` after "code:", goes on the clipboard as soon as it is printed. Ctrl Shift C
copies what is selected in the terminal and Ctrl Shift V pastes, for a code a login wants pasted
back (`claude` asks for one); the Copy and Paste buttons do the same.

**Cleanup commands** run out of sight at three moments: at Setup, after the setup commands, so a
login is in place, and before the prepare commands; on Reset, before the container is thrown away; and when burfdeck closes, or
when "Clean up the demos now" in Ctrl K does the same without closing. Not when presenting ends, since Esc in the middle of a lecture must not delete what the rest of it needs.
They run at Setup in case the last run never reached its end (burfdeck crashed, the battery died),
so a repository left over from a rehearsal never makes `gh repo create` fail in front of the room.
So write each one to succeed when there is nothing to clean up, as the `if` above does: a cleanup
command that fails is reported, with why, in a notice that stays. Every one runs, even after one
that failed. Deleting a repository with gh needs a login allowed to delete (`gh auth refresh -s
delete_repo`).

**Prepare commands** stand up what a demo works on before the lecture, such as a repository with
its issues and a board. They run at Setup and at Reset, after the setup commands and after the
cleanup commands, so what they make is not deleted straight away, as it was when made in a setup
command. Setup is setup, cleanup, prepare; Reset is cleanup, a fresh container, setup, prepare
(with no container running, Reset cleans up after the setup commands instead, as Setup does). They
run in the setup terminal, which stays open from the setup commands to the last prepare command,
so the presenter sees each step. One that fails stops the rest and fails the demo, which is not
shown until Setup or Reset runs again. What they make is undone by the cleanup commands, so write
those to take it down, and closing burfdeck takes it down even if the demo was never shown:

```toml
[[prepare]]
run = "standup"

[[cleanup]]
run = "teardown"
```

**A browser step** (`open`) opens its page in the demo browser when the presenter presses Enter on
it: Google Chrome, full screen on the presenter's own screen, over the presenter view, so they can
drive it without turning round. The room sees a live copy in place of the terminal, with a dot where
the presenter's mouse is. Ctrl ] in the browser comes back to the terminal and leaves the browser
running, hidden, with its page as it was: its place on the page, what the page is connected to and
what its scripts are doing. Ctrl Shift B in the terminal, or a `show-browser` step, shows it again,
not loaded again; an `open` step goes to its own address, as always. While the browser is on show
the steps move it too: stepping to another `open` step goes straight to that page in the same
browser, with no Enter and no trip back to the terminal, and stepping to a `run` step comes back to
the terminal with the command on its input line, as Ctrl ] would, ready for Enter.

In Chrome, Page Down, Page Up and Enter belong to the demo, as they do on the terminal, not to the
page: Page Down and Page Up move between steps, and Enter runs the step on show (opens an `open`
step's page, marks a `mark` or `mark-page` step's text on the page in place). A clicker works there
too. The page keeps the arrow keys, Space and the mouse wheel for scrolling, and these keys pressed
with Shift, Ctrl or Alt. So Enter never reaches the page during a demo: click a form's button
instead of pressing Enter in it. Enter on a command does nothing in Chrome, since the command would
run in a terminal the room cannot see; Ctrl ] goes back to it first. The browser opened to sign in
(below) leaves every key to the page. The browser closes when the
presenter closes it (Alt F4, or "Close browser" in the presenter view), at Reset, when presenting
ends, when another demo opens a page, and when burfdeck closes. While hidden it is not slowed down,
so a page that keeps a connection open, such as Penpot connected to Claude Code in the terminal, is
still connected when it is shown again:

```toml
[[step]]
open = "https://design.penpot.app/"
note = "Open the file, then MCP → Connect. Ctrl ] back to the terminal."

[[step]]
run  = 'claude -p "List the pages and boards in the open Penpot file."'

[[step]]
show-browser = true
note = "The same file, still connected."
```

**Marks** highlight what the room is looking at, so the presenter never has to turn round and
point: a tool's name in a command's output, a line on a web page. Each is a step of its own, put
on the input line with Page Down like any other and brought in with Enter, which highlights the
text rather than running anything. Marks build up, so three steps can highlight three things
together; the next step of another kind (a command run, or a page opened), or leaving the demo,
clears them. A mark stays with its text, moving when the terminal or page scrolls. When the text is not there, the room sees nothing, and the
presenter view (and the phone) says "not found". These are the steps the sample lecture's demo
runs after listing its tools:

```toml
[[step]]
run  = "mcp tools/list"
note = "The menu the model reads."

[[step]]
mark    = "list_cards"
callout = "The tool's name"

[[step]]
mark    = "List the cards in one column of the board."
callout = "What it does, in the words the model reads"

[[step]]
mark    = '"required": ["column"]'
callout = "What it needs"
```

`mark` is matched as written, in the output of the last command only, so write it as the command
prints it; when it appears more than once, the first is marked, and a longer piece of text picks
another. On the terminal it must sit on one line. Write text with quotes in it between `'` marks,
as above.

On the terminal, "the output of the last command" is what was printed after the line the last
command was typed on (the last time Enter reached the shell), up to the prompt waiting for the
next: the command line itself and the prompt are never marked. A line too long for the terminal
is wrapped onto the next row, and text wrapped across two rows is not found, so mark a shorter
piece of it. When the text was printed above what the screen shows, both windows scroll back to
it. Nothing is marked while a full-screen program (vim, or Claude Code's own screen) is on the
terminal. Callouts are numbered 1, 2, 3 in the order their marks came in, counting only marks
that were found.

`mark-page` names a part of the demo browser's page by a CSS selector, for text the page has more
than once, or a part that is not text at all. It is only for the page. With the demo browser left
running behind the terminal (Ctrl ] from Chrome), Enter on it shows the page again, marked, as a
`show-browser` step would. With the page on show, Page Down and then Enter in Chrome mark it in
place, with no trip back to the terminal. With no page open for the demo, it finds nothing.

```toml
[[step]]
open = "https://github.com/your-name/demo-board"

[[step]]
mark-page = "#readme h2"
callout   = "The README's first heading"
```

On the page, the mark is drawn in the page itself, so the presenter's Chrome and the room's copy
of it show the same thing, and it stays on its part as the page scrolls or rearranges itself. It
never moves anything on the page or catches a click: a click on a mark lands on the page under it.
A few things work a little differently from the terminal:

- `mark` is matched against the page's text as it reads on the screen: every run of spaces and
  line breaks counts as one space, and curly quotes (’ “ ”) match the straight ones typed in
  demo.toml. Text across a link or bold words is found too.
- The first match that is on show is marked, for `mark` and `mark-page` alike: a page often has
  hidden copies of its text, such as a menu for small screens, and a mark on one would show nothing.
- A part still arriving is waited for, up to three seconds, so a mark step straight after the step
  that opened the page works. A mark that is out of sight scrolls the page to it.
- `margin` callouts go level with their mark at the edge of the browser's window, on whichever side
  of the mark has more room, where a page's margin usually is.

**A step says what to mark, never how.** The box, underline or highlighter, its colour and how it
comes in, and where the callouts go, are the theme's (section 5, "Marks and the pointer,
`[marks]`"), so every demo in a deck marks things the same way.

The demo
browser keeps a profile of its own in burfdeck's settings folder, separate from the presenter's
everyday Chrome, so they sign in there once ("Sign in in the demo browser" in Ctrl K) and it stays
signed in. That opens a tab for each site the deck's `open` steps go to, at the site's home page,
so every login can be checked before the lecture. It needs Google Chrome or Chromium installed; `BURFDECK_BROWSER` names another.
A browser step needs the network, like a demo with `network = true`.
