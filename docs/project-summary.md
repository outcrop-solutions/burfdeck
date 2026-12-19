# burfdeck project summary

What is burfdeck, why is it being built, and what has been decided so far?

This is the full record of the design as of 4 December 2026. Nothing is built
yet. Where a decision is still open, it says so.

## Contents

1. [What it is](#1-what-it-is)
2. [The problem](#2-the-problem)
3. [Why existing tools do not solve it](#3-why-existing-tools-do-not-solve-it)
4. [The core idea: fit, then spill](#4-the-core-idea-fit-then-spill)
5. [Screens are computed, not written](#5-screens-are-computed-not-written)
6. [The four layers](#6-the-four-layers)
7. [Layouts](#7-layouts)
8. [Themes](#8-themes)
9. [Pages](#9-pages)
10. [Decks, projects and git](#10-decks-projects-and-git)
11. [The app](#11-the-app)
12. [Working with an AI assistant](#12-working-with-an-ai-assistant)
13. [What was rejected, and why](#13-what-was-rejected-and-why)
14. [Risks and hard parts](#14-risks-and-hard-parts)
15. [Build order](#15-build-order)
16. [Decisions and what is still open](#16-decisions-and-what-is-still-open)
17. [Words used here](#17-words-used-here)

## 1. What it is

burfdeck is presentation software for someone who works in a text editor and
git. Slides are written in markdown. A fixed set of layouts arranges them, a
theme styles them, and the app presents them on the local machine with no
internet needed. Everything is plain text in a GitHub repository.

It is aimed at plain, readable lecture slides: a few good backgrounds and
layouts, filled in quickly. It has what a lecture needs to move and play
(transitions, bullets that come in one at a time, video and sound, section 11),
always decided by the theme and never at the cost of what fits; it is not aimed
at decks built around animation.

## 2. The problem

The motivating case is a lecturer who uses an AI assistant to outline and lay
out lectures for university students. Two things go wrong.

**The assistant cannot see the slide.** It writes the content blind, so it
cannot tell that a list is two bullets too long or that a title wraps badly.
The author finds out afterwards and moves things around by hand, every time.

**The slides live outside the daily workflow.** The finished deck ends up in
Google Drive, while everything else the author does happens in a terminal,
nvim and git. There is no history worth the name, no diff, and no way for the
assistant to work on the deck the way it works on code.

## 3. Why existing tools do not solve it

Markdown slides, git-friendly files and presenting from a browser all exist
already. What does not exist is a text box that shrinks within limits and then
continues on a new slide. This was checked on 3 December 2026.

| Tool | What it does about content that is too long |
|---|---|
| Marp | Auto-scales headings, code blocks and maths only, and only sideways. Ordinary bullets that run too long are cut off with no warning. |
| Slidev | Nothing automatic. The advice is to split by hand or zoom the slide. |
| reveal.js, Quarto | Nothing automatic. Someone asked the Quarto forum for automatic splitting in 2023 and the search showed no working answer. |
| Touying (Typst) | The closest. Extra content flows to the next page and overflow can raise an error. Nothing was found on repeating the title or shrinking within limits. |
| PowerPoint | Has "split text between two slides" with the same title, but as a button the author presses. |

Sources:
[Marp fitting header](https://marp.app/docs/guide/fitting-header),
[Marp Core](https://github.com/marp-team/marp-core),
[Quarto forum thread](https://forum.posit.co/t/how-to-split-an-overflow-slide-content-to-multiple-slides-automatically-using-revealjs-in-qmd/159641),
[Touying layout docs](https://touying-typ.github.io/docs/tutorials/layout),
[PowerPoint: split body text between two slides](https://support.microsoft.com/en-us/powerpoint/split-body-text-between-two-slides).

So the new part of burfdeck is small and specific: the fitting behaviour, and
making it visible to an assistant. The rest is assembly.

## 4. The core idea: fit, then spill

A text box has size limits. For example, body text starts at 35px and may not
go below 25px.

What happens as content is added:

1. The text is drawn at the largest size.
2. If it does not fit, the size steps down: 35, then 30, then 25.
3. If it still does not fit at the smallest size, the page spills. It becomes
   two screens, and the second repeats the title with "(continued)" after it.
4. The content is spread evenly over the screens, and the size goes back up as
   far as it can.

The same thing happens in reverse when content is deleted.

Sizes move in **steps**, not smoothly. With three steps the text changes size
at most twice while typing. A smooth range would resize on almost every
keystroke, and would leave every slide in the deck at a slightly different
size.

The slide is drawn on a fixed canvas, such as 1920 by 1080, and the whole
canvas is scaled to the screen. A pixel size therefore means the same thing on
a laptop and on a projector.

### How a spilled page is divided

Decided: fewest screens first, then even, then one size.

1. **Fewest screens.** Find the smallest number of screens that holds the
   content at the smallest size.
2. **Even.** Spread the items over that many screens as evenly as possible,
   keeping their order. Evenness is measured by height, not by count, because a
   three-line bullet takes more room than a one-line bullet. Eight similar
   bullets become four and four, never seven and one.
3. **One size.** Use the largest size step at which every screen fits, and use
   it on every screen of the page.

This has a visible effect while typing. Text shrinks from 35 to 30 to 25 as a
screen fills. At the moment the page spills, the items rebalance across two
screens and the text usually jumps back up to 35.

Things that are kept together. These are agreed, but have not yet been tried on
a real lecture:

- A bullet, paragraph, table, code block or picture is never split, unless it
  is too tall for a whole screen at the smallest size. Then a table is split
  between rows, and its header row is shown again at the top of each later
  screen (unless the header is empty). Its columns keep the same widths on every
  screen. A code block is split between lines, with nothing repeated. A picture
  is never split: it is drawn smaller, to fit the screen, and reported.
- A sub-bullet stays with its parent. If a parent has too many sub-bullets for
  one screen, the split falls between sub-bullets and the parent is repeated at
  the top of the next screen.
- A sub-heading, or a line that introduces a list, is never the last thing on a
  screen. It moves with the item after it.
- A typed `---` is a fixed boundary. Content is never rebalanced across it.
- Anything still too big for a whole screen at the smallest size, such as one
  table row with a very long cell, is reported and given a screen of its own.
- A code line is never cut off at the side. Code keeps its lines as written, so
  a line wider than the box would run past its edge. Such a block steps down
  through the theme's code sizes until its widest line fits; the rest of the
  page keeps its size. If it is still too wide at the smallest code size, its
  long lines wrap, each continuation two characters further in than its line,
  and it is reported. On a phone, the sample lecture's JSON examples wrap.

- A table never runs out of its box at the side either. A browser narrows a
  table only as far as its longest word in each column, so a four-column table
  on a phone ran off the page's edge. Such a table has the words in its cells
  broken where they must be, and is reported.

Tables were first never split at all. On the first page that tried it, a table
too tall for any screen could then only be cut off at the foot of its screen,
which no rule allows. Splitting it between rows, as a long list is split
between sub-bullets, keeps every row readable.

### Boxes are fitted where they are drawn

The other boxes (a title, a kicker, a callout, cards) shrink rather than spill,
and each is fitted on its own. But many sit in rows as tall as their content,
and those rows can add up to more than the slide has; the grid then squeezes
all of them, and each shows less than it holds. The lectures found it twice: a
three-line title on the title page that needed 902 pixels of rows and gaps in
864, and four boxes of a heading and a sentence each, the fourth cutting the
others' second lines. Both were reported as fitting, because each box had
fitted while the others were still empty. So once every box is drawn, they are
checked together: any box with less room than its text needs steps down again,
and a box still cut off at its smallest size is reported.

Boxes that belong together, such as four cards in a row, can be put in a group
in the layout (`together = "cards"`), and the group is drawn at one size: the
size of the card that needs the smallest. Fitted apart, the card with least to
say stayed largest, which reads as a mistake.

A box does not cut off its letters either. A font can reach further above and
below than its line height (Literata at a title's tight line height), and the
box clipped the tail of a g on its last line while the report said it fitted.
A box now lets letters reach past its edge as far as the font says they do.

### The continued title

Decided: later screens of a spilled page show the title followed by
"(continued)". There is no count such as "2 of 3".

Two details follow from that:

- **The title keeps one size across the page.** The added word makes the title
  longer, so its size is chosen for the longer version and used on every
  screen. Otherwise a title could be one size on the first screen and smaller
  on the second.
- **The deck file can change the word.** It is text the audience reads, so a
  lecture in another language needs its own. The theme decides how it looks.

## 5. Screens are computed, not written

This is the decision the rest depends on.

When a page spills, the extra screens are worked out by the app. They are never
written into the markdown file. The file holds one page with fourteen bullets;
the app shows it as two screens. A word processor does the same thing with
paragraphs and pages.

The obvious alternative is for the app to write a real second slide into the
file when the first one fills up. That fails as soon as the author edits:

- Deleting three bullets from the first slide would mean merging the second
  slide back into it.
- An edit near the top of a deck would rewrite every slide below it.
- Git would record the app's rearranging, not the author's writing.

With computed screens, text flows forward as you type and back as you delete,
and git only ever sees what was written.

Two consequences:

- **A screen number is not a place in the file.** The editor's cursor sync and
  the assistant's tools refer to "page 7, screen 2 of 3".
- **A deliberate break is something the author types.** A line containing only
  `---` forces a new screen, like a manual page break.

## 6. The four layers

| Layer | Owns | Stored as |
|---|---|---|
| Layout | The boxes for one canvas shape, where they sit, each box's role, which one box spills | One small text file per layout, grouped into a layout set per canvas shape |
| Theme | Which layout sets it supports, and which layouts in each. Per role: font, colour, size steps, with overrides for each layout, for each layout set. Looks, and the page types built from a layout and a look. Also backgrounds and the look of page numbers and footers | A folder: a text file, backgrounds, fonts |
| Page | The words and pictures, and which page type it uses | One markdown file |
| Deck file | Title, course, date, page order, and the theme the pages are shown with | One text file per presentation |

### Roles join layouts to themes

A layout never says "35px grey text here". It says "this box holds *body*
text". The theme says what body text looks like.

The roles are a short fixed list: title, body, caption, figure, quote, code.

This is what keeps layouts and themes independent. A new layout built from
existing roles is styled by every theme with no extra work. Only adding a new
role means going back to each theme.

### No one-off layouts

A page always uses a named page type, and every page type is built on a named
layout. If none suits the content, the answer is to add a page type to the
theme, or a layout to the project, never to nudge one slide by hand.

Presentation software today allows one-offs everywhere, which is why decks
drift. Forbidding them has three effects:

- Every deck in a project looks consistent.
- The fitting behaviour is predictable, because every box is declared.
- An assistant can read the complete set of page types before writing anything.

Starter set, about eight: title, section break, title and body, two columns,
text and picture, full picture, quote, table or code.

## 7. Layouts

A layout is a small picture in text:

```toml
# layouts/presentation/text-image.toml
areas = """
title title
body  figure
"""
columns = "3fr 2fr"

[box.body]
flows = true                  # the one box that spills
continues-as = "title-body"   # later screens drop the picture
```

The `areas` block is a drawing of the slide: the title runs across the top,
the body sits bottom left and the figure bottom right. This maps directly onto
CSS grid, which the browser already implements. There is no layout engine to
write.

### Layout sets: one per canvas shape

Layouts come in sets, one set for each shape of page: a 1920 by 1080 screen,
A4 upright for printed handouts, perhaps a tablet. Each set has its own version
of each layout, drawn for that shape. The canvas size belongs to the set.

Names match across sets. Every set's two-column layout is called `two-columns`
and every picture box is called `figure`. That is what lets the same page be
shown on a projector and printed, unchanged. A page type such as
`two-columns-dark` names its layout, `two-columns`, and the theme gives it a
style for each layout set it supports. Presenting uses the presentation set's
`two-columns` with the presentation style; printing uses the paper set's
`two-columns` with the paper style. The page's `::: figure` finds a `figure`
box in both.

A paper layout can include boxes a presentation layout leaves out. Speaker
notes are already a named box, so a handout layout with a `notes` box prints
the notes beside each slide with no special feature.

**A handout can stack its pages.** Slides are short, so a page on a sheet of
its own is mostly white: on the sample lecture, 34 of 35 pages filled under
two fifths of their text box on A4. A layout set can say it stacks
(`stack = true` in its set.toml). Each page is still fitted on a whole sheet,
so it splits where it would anyway, but it is then drawn only as tall as its
content, and the pages go down each sheet in the deck's order, each under a
thin rule labelled with the slide number the audience saw ("Slide 12"). A page
that does not fit in the room left starts the next sheet; a page is never cut
between sheets. A picture in a page is at most half the sheet tall, and drawn
smaller, down to a quarter, when the page with its notes would otherwise be
taller than a sheet; a text page that fills its whole sheet, with no room for
the label above it, continues on the next sheet. Nothing is drawn over the
sheet's footer, and the fit report says when a picture was made smaller or,
rarely, a page still too tall was cut short. Its text keeps one size and spills rather than shrinking, so
the whole handout reads at one size. A title or section page can still take a
sheet of its own (`whole-sheet`). The sheets, like spilled screens, exist only
in the app and its exports. The label and its rule are the theme's, like the
footer (`[set.<set>.block-label]`), and always in the theme's default look,
since they sit on the sheet rather than on a page. The sample project's paper
set stacks, with the title, section and full-image pages on sheets of their
own and quotes stacked with the pages around them. The sample lecture's handout
went from 35 sheets to 16.

**On a phone, the pages scroll as one column.** The phone set stacks the same
way, but without sheets (`stack = "scroll"`): each page, cut to its content
under its slide label, is a PDF page of its own, only as tall as it is, so a
phone's PDF viewer scrolls through the deck as through a web page. Stacking it
onto phone-sized sheets would have brought back pages to turn on a device people
scroll. An HTML export would scroll better still, but the phone's browser would
break the lines itself, and only Electron's Chromium decides where text falls.
Chromium prints a PDF whose pages each have their own height (CSS named pages),
which a test keeps checking (issue 137). In the sample lecture's phone copy,
the pages after the title are 285 to 810 pixels tall, most under 600, where
each used to fill a whole 844-pixel screen.

A stacked page in a look with paper of its own, such as dark, sits on a rounded
panel inside the margins. Drawn across the sheet like the rest, it was a band
from one edge of the paper to the other, which printers cut off, with its title
touching the band's top. Three ways were compared on one sheet: the band, an
inset panel, and every page in the default look. The panel keeps the slide's
look and sits inside the margins with everything else. Its sizes are the
theme's (`[set.<set>.block-panel]`), and its room above and below counts when
pages are stacked.

**A layout must exist in every set the theme supports.** The check happens when
a layout is brought into a theme. If the theme supports presentation, paper and
phone, and the paper set has no `full-image`, the app says so then: these sets
are not compatible, because paper is missing `full-image`. Until the paper set
has one, no page type built on `full-image` can be chosen by a page. The
problem is caught once, while the theme is built, and not page by page.

If a page still ends up using such a page type, for example because the theme
later adds a set, the page is shown with a warning that it cannot be seen in
that set.

### Every box has a rule for content that is too big

| Rule | Used for | When the content is too big |
|---|---|---|
| Spill | The main text box | Steps down through the sizes, then continues on a new screen |
| Shrink | Title, caption | Steps down through the sizes, then reports a problem |
| Scale | Chart, picture | Shrinks to fit the box, keeps its proportions, never crops |

The rule can come from the box's role, so most layouts need not state it.

### Only one box may spill

If two boxes could spill, they would run out at different points. The second
screen would then pair leftover text from one box with an empty space where the
other had been.

Two columns of text are therefore one box with two columns, filled left, then
right, then the next screen. A layout with two separately named text boxes,
such as a comparison, has at most one that spills.

### What the other boxes do on later screens

By default they repeat: the title (with "(continued)" added), the background
and the picture. For a chart
with text beside it this is usually right, because the text is about the chart
and the audience is still looking at it.

A layout can name a different layout for later screens with `continues-as`.
The example above drops the picture and gives later screens full-width text.
Later screens keep the page type's look, so the continuation of a dark page is
dark too.

### Boxes a page leaves empty

A box that is optional may be left empty. A row of `areas` holding only empty
optional boxes is left out, so its gap goes back to the text. A row that stays,
because something else in it is filled, keeps the empty box's place but does
not draw it: a callout under a picture, left empty, would otherwise show as a
bare panel in the theme's colour. Its place is kept rather than given to the
boxes around it, so a page fits and splits exactly as it did before, and the
picture beside an empty callout is the same size on every page of that type.

### Short pages close up

A layout's rows are sized for the longest page of its type, so a short page
leaves most of its text box empty. A callout in the row under the text then sat
at the foot of the slide, under a band of nothing, and two cards with a line
each were two tall panels, empty below the line.

Making the rows fit each page's content would break the fitting: the text box's
row is the room the text is fitted into and split by, and a box sized to its
text has no room to fit anything into. So the grid stays as the layout draws
it, and a layout box can ask to be placed differently once the page is fitted.
`follow = "body"` draws a box one gap under the last line of the box above, on
each screen, leaving the space below it; a chain of followers closes up
together. `height = "content"` draws a box, panel and all, only as tall as its
content, and boxes in the same row that say the same take the tallest of them,
so cards stay level. Neither changes a size or a split, so a full page looks
exactly as before, and a set whose layouts leave the fields out keeps its boxes
where the grid puts them. Both are measured when the page is fitted and carried
with its screens, so the window, presenting and the exports place the boxes
without measuring again.

A preferred size that steps up for short pages was the other way to fill the
band. It was not chosen: type that changes size from slide to slide of one page
type looks careless, and it would not have fixed the cards.

### The space between boxes

The theme gives each layout set one gap between boxes. A layout may give its
own, for rows and columns together or apart, and the theme's override for the
layout may change it again: a title page can keep its kicker tight to its title
and its logos well clear of it. The space between pages stacked on a handout
sheet stays the set's, since a sheet belongs to no one layout.

## 8. Themes

A theme first lists the layout sets it supports, such as presentation, paper
and phone, and which layouts it supports in each. Then it gives each role its
font, colour and size steps, for example `sizes = [35, 30, 25]` for body text
in presentation. Every style below can have a different value in each layout
set: body text is 35px in presentation and much smaller on paper or a phone.

**Size limits belong to the theme, not the layout.** Whether 25px is readable
depends on the font. A narrow font and a wide one need different limits, and
only the theme knows which font is in use.

**Sizes belong to the theme for a second reason: the same deck has more than
one use.** A deck may be shown on a projector, printed as handouts, or read on
a phone. Each wants different sizes. The theme holds the sizes for each, so
switching from presentation to paper changes all of them at once, and no page
is edited.

**Styles are inherited inside the theme.** A theme sets each role's style once
for the whole theme: font, colour and size steps. It can then override any of
those for one layout. The title is 64, 56 and 48px everywhere, for example, but
on the title layout the theme makes it 120, 104 and 88px and adds its own
background. Anything the theme does not override for a layout uses the
theme-wide style.

This is also how a big title is handled. There is no separate "big title" role;
the theme's override for the title layout makes the title role bigger. The role
list stays short.

**A theme can build on another theme in the same project.** It names its
parent with `extends` and writes only what it changes; everything else, down to
the fonts and drawings in the parent's folder, is the parent's. A lecturer who
varies their slides from week to week with sibling themes, the same design in
new colours, then keeps one theme and several short files, rather than several
full copies that drift apart as each is fixed separately. The parent must be in
the same project's `themes/` folder, so presenting still needs nothing from
outside the repository.

**Looks are sets of overrides the theme reuses,** such as "dark" or "whimsy".
A look applies to every layout the theme supports, with its own per-layout
overrides where one layout needs something different. So "dark" is written
once, not once per layout.

**Page types are what a page chooses.** A page type is one layout, named, plus
one look, under a name: `two-columns-dark`, `two-columns-whimsy`, `quote-dark`.
The theme lists its page types and gives each a style for every layout set it
supports, so `two-columns-dark` works in presentation, on paper and on a phone
alike. The same layout can appear in several page types, each styled
differently, and because a look is written once, adding another page type costs
a line. Every theme has a default page type, used when a page names none.

**Pages never override the theme.** A page names one page type and supplies the
words and pictures. Nothing else. It does not name a layout, because the page
type already fixes that. A page file holds no font, size, colour or position.
Allowing a page to restyle itself would be a one-off under another name, the
same reason one-off layouts are not allowed.

The order, from first to last, is:

1. the theme's style for the role
2. the theme's override for the layout
3. the look
4. the look's override for the layout

All four are read for the layout set in use. The page has no step in it. It
only picks the page type, which fixes the layout and the look.

**Layout and style work happens once, while the theme is built.** Every page
type is defined in the one theme. The app can therefore show every page type
side by side while the theme is being made. Once the theme is done, the author
never lays anything out again; they only choose from what it offers.

**Backgrounds take up space, so the theme declares a safe area.** A background
with a band across the top or a logo in a corner uses room that text must stay
out of. This is the one place where styling leaks into layout. The fix is that
the theme states its safe area and layouts place boxes inside it, never in raw
pixels. A theme's override for one layout can bring its own background and its
own safe area. On the title layout, for example, a picture down the right-hand
side narrows the safe area, and the title box narrows with it.

A look can have a safe area too, for every layout at once. A look that draws on
the right of every slide needs every layout's text to stop short of the drawing;
without this, the theme would need one nearly identical table per layout. The
look's safe area follows the four steps above: it wins over the theme's
override for one layout, on the sides it gives, and loses to the look's own
override for one layout.

**A theme can add colour slots of its own.** Besides the eight every theme
gives (background, title, body and so on), any other name in the theme's colours
becomes a slot, such as a second brand colour. Some drawings need two brand
colours on one page, such as a butter shape on a page whose accent is emerald.
Without their own slots, those colours would be written into the drawings, and
every sibling theme would need its own copy of each. A look can recolour an
extra slot but cannot add one, so every look has a colour for every slot.

**Code blocks sit on a panel of the code role's.** Its `background` is the
panel's colour, its `padding` the room between the code and the panel's edge,
and its `radius` the panel's corners. The room is inside the block, so the
code is fitted inside it and the panel never runs past its box. It was first
drawn as a shadow around the block instead, so that a block's height stayed the
sum of its lines, which is how a long block is split between screens; but a box
cuts off whatever runs past its edge, so code that filled the box's width
touched both sides of its panel. Now each screen's piece of a split block is
drawn on its own padded panel, and the split adds the padding of each end it
cuts.

**A look never moves boxes.** It may change anything the theme styles: fonts,
colours, sizes, backgrounds and its safe area. A safe area can narrow the boxes,
as on the title layout, but the boxes stay where the layout put them. A look
that could rearrange boxes would be a layout, and belongs in the layout set.

**Changing a page's type can change how it splits.** A page type with a
different layout, or a look with larger sizes, holds a different amount. The
same page may become two screens with one type and one screen with another. The
fit report shows this, as it does for any other change.

**Page numbers and footers are split three ways.** The theme decides how they
look and where they sit. The deck file supplies the words, such as the course
name and date. A layout can switch them off, as a title page would. The number
counts screens, not pages, because that is what the audience sees. The footer
sits by the layout set's safe area, never by a look's or a layout's: a look that
keeps text clear of a drawing narrows the boxes, but the rule and the number stay
where they are on every other page, so they do not jump as the slides change.
A theme can keep a gap between the boxes and the footer's rule. The gap comes
out of the boxes' room, never the footer's, so the rule still does not move, and
the boxes are fitted in the room they are drawn in.
The footer's mark is drawn at the size its SVG file gives, or at a height the
theme gives for each layout set (`mark-size`), since a mark the right size
beside a slide's footer is far too big beside a handout's.

**Fonts are stored with the theme.** Text wraps differently in different
fonts, so a missing font on the lecture-hall machine would change where slides
split. Keeping the font files in the repo makes the projector match the laptop
and lets a deck present offline.

**The small things inside a box are the theme's as well.** Code written inside
a sentence is drawn in the theme's code font, at the size of the words around
it, wrapping as they do, and on a light wash of the code panel's colour if the
theme asks. A heading that follows a paragraph can have space above it, a share
of the text's size, but none at the top of a box or a screen, where it would
only push the heading down; the space is counted when a page is fitted and
split, exactly where it is drawn. A figure's corner rounding rounds the picture
itself, as drawn whole and centred in its box, not the box, which is usually
wider or taller than the picture (unless the figure sits on a panel, whose
corners are then the ones rounded). Each of these changes how a page looks without
a page saying anything about it.
**A variable font's optical size follows the size it is drawn at.** Fonts such
as Literata (and Bricolage Grotesque, the burfdeck theme's) carry letters drawn
for small sizes and for large ones, and the browser picks between them by the
size. A title at 120 pixels and one at 48 are drawn with different letters, of
different widths. That is safe because the measurer, the window, the presenting
windows and the exports all draw a page with the same code in Electron's
Chromium, which picks the same way everywhere; nothing in burfdeck turns it off
or sets it differently in one place.

**A big title can be lined up by its letters, not by the space before them.**
Every letter has a little space before its ink, which grows with the size, so a
140-pixel title stands 7 pixels in from a small kicker above it. A theme can ask
for optical alignment on the title, as print layout software does: each line
moves left by its first letter's space. It is applied only after the title has
been fitted, and moves only what is drawn, so it never changes where the title
breaks or what size it takes. Off unless the theme asks, since it moves titles.

## 9. Pages

One markdown file per page.

```markdown
---
type: text-image-dark   # the page type, which decides how the page looks
---
# Why cells need membranes

- Keeps the inside in
- Controls what crosses

---

- This bullet starts a new screen on purpose

::: figure
![Diagram of a cell membrane](images/membrane.svg)
:::

::: notes
Ask who remembers osmosis from last week.
:::
```

The five rules:

1. **The first `#` heading is the title.**
2. **`::: name` to `:::` puts that content in the box with that name.**
3. **Everything unmarked goes to the box that spills.**
4. **`---` on a line of its own forces a new screen.** With one file per page
   it is not needed as a page separator, so it is free for this.
5. **`::: notes` is speaker notes.** It exists on every layout and never
   appears on the slide. `::: cues` is the same for prompts meant for the
   presenter alone, which are also kept off handouts (section 11, "Cues are for
   the presenter alone").

**A title can break where the author says.** A `#` line ending in `\` carries
the title on to the next line, and the title breaks there, so "Breaking Down /
the Work" need not come out as "Breaking Down the / Work". A markdown heading is
one line, so this is burfdeck's own reading of the backslash, the same one
markdown gives a line ending in `\` inside a paragraph. `<br>` is not used for
it, because HTML in a page is never drawn. Shown as text, in the app or to the
assistant, the title is one line with a space at the break.

**The front matter has two settings.** `type` names the page type, and
`build: true` makes the page's bullets come in one at a time while presenting
(section 11, "Transitions, builds, video and sound"). Nothing else: how the page
looks, and how its bullets come in, are the theme's.

**`::: audio` holds the page's sound clips**, one a line, written as pictures
are. Like notes and demos, the box is on every layout and never drawn. A video
is written as a picture is, in the box it shows in.

Most pages need no markers at all: a heading and some bullets.

**`::: demo` names the page's demos.** One name per line, each a folder in the
deck's `demos/` (section 11, "Demos"). Like notes, the box exists on every
layout and is never drawn: not on the slide, not in an export. It is a box and
not a setting in the front matter, because the front matter holds only the page
type and whether it builds; a list of demos is content the page carries, in the
order it will be shown.

**Why `:::`.** It is an existing convention, used by Pandoc and Quarto, so
parsers already exist. The content inside is still ordinary markdown, so an
editor highlights it normally.

**Why boxes are matched by name and not by position.** The alternative is "the
second chunk goes in the second box". That breaks when a layout's boxes are
rearranged, and it forces the author to write boxes in a fixed order. With
names, order in the file does not matter.

Consistent names also make switching page types cheap. If the picture box is
always called `figure`, changing a page from `text-image-dark` to
`image-text-dark` is a one-word edit, and the content moves with it.

**What the app checks.** These appear as warnings on the line in the editor:

- a box name the layout does not have
- a box the layout requires that the page left empty
- a second title
- a page type the theme does not have
- a page type whose layout is missing from the layout set being viewed
- anything in the front matter other than the page type and `build`
- a video or sound file that is missing, linked from the web, or of a kind
  that does not play

**Charts are pictures**, preferably SVG so they stay sharp on a projector. See
the risk about chart labels in section 14.

## 10. Decks, projects and git

A project is a repository. Each presentation is a folder in it. Layouts and
themes sit at the top and are shared.

```
lectures/                 # one repo = one project
  layouts/                # shared by every presentation
    presentation/         # a layout set: 1920 by 1080
    paper/                # a layout set: A4 upright
    phone/                # a layout set: a phone held upright
  themes/
    university/           # supports all three sets
  cell-biology-01/        # a presentation = any folder with a deck file
    deck.toml
    pages/membranes.md
    images/
    demos/                # live demos, each a Docker image (section 11)
      osmosis-sim/
```

```toml
# cell-biology-01/deck.toml
title  = "Cell Biology 1: Membranes"
course = "BIO 101"
theme  = "university"

pages = [
  "intro",
  "membranes",
  "transport",
]
```

**Page order lives in the deck file, not in file names.** Numbered file names
mean renaming ten files to insert one page, and git records all ten renames. A
list in the deck file makes reordering a one-line move. The list also doubles
as the outline, which is where a lecture starts.

**The same pages give slides, handouts or a reading copy.** The pages hold only
content; the deck file attaches them to a theme. The layout set decides the
output: the presentation set for presenting, the paper set for printed
handouts, the phone set for reading on a phone. The theme and every page type
stay the same, and nothing in the pages changes.

The layout set is chosen in the app, when viewing, presenting or exporting. It
is not written in the deck file, so one deck file and one page order serve
every output, and the slides and the handout cannot drift apart.

Attaching the same pages to a different theme gives a different design, such as
a conference version of a lecture. If the new theme lacks page types the pages
name, the app reports every missing one, so the theme can add them. It does not
guess a substitute.

**Every commit is a complete lecture.** Layouts, themes and fonts live in the
same repo as the decks, so checking out an old commit gives that lecture
exactly as it was presented. The cost is that changing a shared layout changes
every current deck in the project.

**No second history.** The files on disk are the working copy while a deck is
being built, and commits are the long-term history. The app does not keep
versions of its own. A "checkpoint" in the app is an ordinary commit.

**Offline.** Presenting never touches the network, because everything a deck
needs is in the repo. The app should flag any picture linked from the web,
since it would be missing in the lecture hall. Demos keep to the same rule by
doing their downloading earlier: building a demo's image may fetch a base image,
so that happens in Setup, before the lecture, and presenting only starts images
already on the machine.

## 11. The app

A desktop application with two panels: an editor on the left and the live
slides on the right. You type in a box and watch it shrink, then spill.

**It is written in TypeScript throughout, and the window is Electron.** The
code that fits text has to run inside Chromium whatever else is chosen, so
that part was always going to be TypeScript. Using it for the server too means
one language, and the code that reads a page is written once and runs in both
places. The cost is that it is not the language the author's other work is in.

Electron was chosen because it ships its own Chromium. The alternative, Tauri,
is smaller and written in Rust, but on Linux it uses the system's WebKit
(checked against Tauri's documentation on 3 December 2026). WebKit can wrap
text differently from Chromium, so a page could split one way in the app and
another way in an exported picture.

**The editor panel is a terminal running nvim.** It is not an imitation of
vim. Building an editor is a large amount of work for a worse nvim; embedding a
terminal gets the real one.

It runs burfdeck's own nvim configuration, not the author's (decided 7 December
2026): core nvim with a few writing comforts (wrapped lines, spell checking,
lists that continue on Enter), the burfdeck plugin, and colours matching the
app. It keeps its data apart from any nvim configuration the author has, so it
never reads or changes theirs. A full configuration (LazyVim, say) brought a
dashboard, popups, a file explorer and markdown linters that crowded the panel
and competed with the app, which chooses pages and page types itself, and it
made the panel different for everyone. An author who wants their own plugins,
keys and look uses their own nvim with the burfdeck plugin, beside the app's
window, as before.

**Ctrl K opens any file of the deck in that nvim, and adds pages** (decided 8
December 2026). A search box in the title bar lists every page by name and
title, the deck file, the theme and the layouts; picking one opens it in the
editor panel. Moving or removing a page is an edit to the deck file's `pages`
list, which Ctrl K opens on the line of the page on show. Its last item adds a
new page after the one on show. This is the one place the app writes a file,
and it writes only what the author would have typed: the new page's file, and
one line in the deck file's list, made to the text itself so the author's
comments and spacing stay as they were. Reading the deck file and writing it
out again was rejected: git would show the whole file rewritten.

**Started on its own, the app opens a project, the sample, or a recent deck**
(decided 8 December 2026). With no deck named, it shows a start screen:
open a deck or project folder, start from a copy of the sample lecture in a
folder the author chooses, or pick one of the last eight decks opened. The app
then runs the server itself, as a child process in Electron's own runtime, so
the AppImage needs nothing else installed. Before this, only the command line
could start the server, and the app could not be opened by double-clicking it.
Copying the sample starts no git repository: what the author does in git is
theirs. The burfdeck mark in the title bar goes back to the start screen, to
open another deck; nvim is asked to quit first, and asks about unsaved pages,
since closing the window would end nvim and lose them.

**The slide panel is Chromium, and it is the only thing that measures text.**
Whether text fits depends on the font, the wrapping and the renderer. Only the
thing that draws the text knows the answer. So the same engine draws the live
view, the exported pictures and the presentation itself, and the splits are
identical in all three.

**A switcher shows the page in each layout set.** If the theme supports
presentation, paper and phone, the slide panel can show the page being edited
as any of the three with one click. Because the page type has a style for each
set, nothing in the file changes; the author just sees how the same page splits
and looks in each. The fit report follows the switcher, since a page can fit on
one screen in presentation and need two on a phone.

The switcher lists only the sets the theme supports and the project has
layouts for, so it offers what the files provide and nothing else; with a
single set there is no switcher. The choice holds for the whole app, not one
panel: the filmstrip, the screen numbers, the warnings in nvim and presenting
all follow it. The Export dialog starts on the set on view and offers the same
sets, so slides and handouts are exported from the same window; on the command
line, export names its set instead (`pnpm export --set paper`).

**The engine is a local server.** It reads the files, works out the screens and
serves them. The window is a thin wrapper around it. The editor sends each
keystroke to the server, so the view updates as you type and not only on save.

Because the engine is separate, the same experience is available without the
window: nvim on one side of the desktop and a browser tab on the other.

**P presents; Shift P shows just the slides.** P opens two windows: the slides,
full screen on another screen (a projector first), and the presenter view, with
notes, timers and the next slide, on the screen the author is working on. That
is right for a talk, and in the way for a quick look at how a deck presents from
the desk. So Shift P (or Shift-click on Present, or "Present the slides only" in
Ctrl K) opens the slides alone, full screen on the author's own screen, with no
presenter view; the keys are the same, and Esc comes back. On the author's own
screen rather than the other, because it is a check, not a talk: the author is
looking at their own screen, and nobody may be looking at the other.

**Ctrl P forces the presenter view.** With one screen, P opens the slides alone
unless burfdeck was started with `--presenter`, and nothing in the window says
how it was started. A lecturer rehearsing at a desk, wanting the notes, timers
and a demo's steps, pressed P and got the slides, with no way to ask for more
short of restarting burfdeck, which also starts every live demo over. Ctrl P (or
Ctrl-click on Present, or "Present with the presenter view" in Ctrl K) asks for
the presenter view whatever the screens: on one screen it opens as a window over
the full-screen slides, as `--presenter` does. P and Shift P are unchanged.

**The notes are drawn as written.** A lecturer's notes use markdown as the rest
of a page does: a bold label to find a section, a bulleted summary, a quoted line
to say word for word, a command in `code`. The presenter view draws all of it,
lists with their bullets and sub-lists indented, through the same engine code
that draws a box's items on a slide and the notes at the foot of a handout, so
the notes keep the same things everywhere rather than being read by a second
markdown reader that could disagree. They keep the presenter view's own type and
colours, sized to read at a glance, not the theme's. A link is shown as text and
opens nothing, and pictures in notes are left out.

**Cues are for the presenter alone.** A page's notes serve two readers: the
presenter at the lectern, and the student reading the handout, where the notes
print at the foot of each page. The prompts a lecturer wants while presenting
("**Ask:** hands up if…", "**Next:** …", a reminder to check something on the
day) mean nothing to a student, so they go in a second box, `::: cues`. The
presenter view shows the cues first, above the notes and in the same pane, so ↑
and ↓ scroll both together. They are set apart by a cobalt bar and a "Cues"
label, and formatted exactly as the notes are. Cues are never drawn anywhere
else: not on a slide, not on a handout, not in any export, and not in the
room's window. A page with only cues has no notes box on its handout, as a page
with no notes has none. Like notes, every page may have cues whatever its
layout; a layout may not have a box named `cues`, so no theme can print them by
mistake.

**The presenter view says whether the lecture is on time.** Elapsed and Clock
are true, but mid-lecture the question is "am I on time?", and answering it
from them means remembering when each part should start and doing the sum while
talking. So a deck can give its lecture a timing plan in `deck.toml`
(`[timing]`, `docs/file-formats.md`, section 6): its sections, each starting at
a page and given some minutes, and optionally the time of day it starts. The
times are not written on the slides ("be here by 7:07"), because they are wrong
as soon as a lecture starts at another time or a part's minutes change; the
deck knows its pages and their order, so it does the sums. With a plan, the top
bar adds the section the lecture is in, by name, with the time left in it (and
how far over, once it runs over), and how far ahead or behind the lecture is,
in whole minutes: "on time", "2 min ahead", "3 min behind". Running over or
being behind by more than a minute changes the timer's colour, so it is seen at
a glance without flickering at every planned change. T shows the whole plan in
place of the next screen: each section with its minutes and planned start, the
finished ones ticked with how long they took, the current one marked. It takes
the next screen's place, not a place of its own, so the notes and cues keep all
their room.

The plan starts at its time of day, or without one when its first section's
page is first shown, not when presenting begins: a lecturer often puts the
title slide up while the room fills, and a schedule counting from then would be
behind before a word was said. Pages before the first section are never timed.
The start time counts only when the first section is reached within 30 minutes
of it, either way; further off, the lecturer is rehearsing, and the schedule
runs from the first section as if there were no start time, with "rehearsing"
on the schedule's label. That was chosen over a rehearse switch, one more thing
to forget on the night, and over editing `deck.toml` for each rehearsal. It is
decided when the first section's page is first shown, never from the clock on
the title slide: until then the bar gives the start time if it is still to come
today, so a title put up at 18:15 for 19:00 says "Starts at 19:00" throughout
rather than "rehearsing" until 18:30.
Each section is timed from when it was first reached: being late to a section
is behind from that moment, and each minute it runs over adds one. The lecture
is in the furthest section reached, so going back a few slides to answer a
question moves nothing back. A plan with a mistake (a page the deck does not
have, sections out of order) is a problem on `deck.toml`, said by `check_deck`
and in the window; the presenter view then shows no timing and says why.
Nothing about timing reaches the room's window, a slide, a handout or an export.

"4 minutes left" still cannot be turned into a pace without knowing how many
slides remain, and slides are not equal: a live demo takes several minutes
where most slides take one, so running behind in a section that ends in a demo
means rushing the slides before it to save the demo. So with a plan, a section
bar sits over the slide: the section's name, the slide's number and the
section's first and last ("Part 5 · slide 47 · 44–54", numbered as the footer
numbers them), and a progress bar with each demo's page marked on it. A demo's
`demo.toml` may give its length (`minutes = 6`); when one still to come in the
current section has one, the bar says how long the slides before it have: the
section's time left less the demo's minutes ("4 min for 6 slides, then the
demo, 6 min"), in amber once that runs out. With several timed demos still to
come, all their minutes are kept back ("6 min for 4 slides, then 2 demos, 14
min"), since keeping back only the next one's would offer the later demos'
time to the slides. The plan's minutes are taken to
include the demo, so its length never moves the plan; T's list notes each
section's demos. The bar sits over the slide rather than across the window,
because the slide's pane is limited by its width and has height to spare,
while the notes and cues use every line of theirs. Demos are the only slides
marked for now, but each mark carries its kind, so others can be added.

### Transitions, builds, video and sound

**The problem.** Lecturers coming from other presentation software expect four
things burfdeck did not have: a transition as one slide gives way to the next,
bullets that come in one at a time as the lecturer reaches them, a video on a
slide, and a sound clip. Without them a lecture that relies on any of the four
cannot move to burfdeck. These were left out of the first version (section 15)
and designed on 10 December 2026.

**Why they cannot simply be added as they are elsewhere.** In other software
the slide says how each thing moves: a page carries its own transition, its own
fly-in for each bullet, its own timings. Here a page never carries how it looks
(section 8), and text is measured only by what draws it (section 4). A bullet
that moved the others as it arrived would change what fits, and so where the
page splits. So each of the four is fitted to those two rules.

**Nothing that moves ever moves the text.** A page is fitted and split with
every bullet showing, exactly as now. A build hides the bullets still to come
in place, keeping their room, and shows each in turn; the page's screens, its
sizes and its exports are the same with building on or off.

**A transition is the theme's.** The theme names one for the deck (none, a
fade, a push, where the new screen slides in from the side it comes from, or one
of a film's wipes: a straight edge, a clock hand or an opening circle)
and how long it takes, and may give a layout its own, so section pages can
arrive differently. A page never names one, as it never names a colour. A
spilled page's later screens follow the same transition unless the theme says
otherwise. Pressing ← plays it backwards. The presenter view never animates:
it changes at once, because the presenter reads it at a glance.

**A page asks for a build with one line.** `build: true` in its front matter,
beside `type`, makes its bullets come in one at a time while presenting. This
is the only setting other than the page type, chosen over two alternatives.
A theme-wide switch would build every list and leave no slide shown all at
once. Building page types (`title-body-build` beside `title-body`) would keep
the page type the only setting, but double the page types for every layout and
every look. Whether a slide builds is the lecturer's pacing, not how it looks,
so it is written on the page; how bullets come in (appearing, fading, rising,
flying in from the left) and how fast is the theme's.

Each top-level bullet is one build, its own sub-bullets with it, in the order
the page is written, across every box on the screen. A spilled page builds each
of its screens in turn. → shows the next build, and moves to the next screen
only when the screen is complete; ← hides the last one shown, and going back to
an earlier screen shows it complete. The presenter view shows the screen as it
will be after the next press, and how many builds are left; on the screen on
show, the bullets still to come are drawn faint, for the presenter only. The window where the
page is written, every export and the assistant's pictures always show every
bullet.

**Video and sound are files in the repository, as pictures are.** A video is
written as a picture is, `![Cells dividing](media/mitosis.mp4)`, and the file's
extension says it is a video. It sits in a box with the picture rule (section
7): shrunk to fit and never cropped, measured from the video's own size. Sound
goes in a `::: audio` box, one clip a line written the same way. Like notes and
demos the box exists on every layout and is never drawn: a clip takes no room on
the slide. WebM, MP4, MP3, Ogg, WAV and similar files play as Electron's
Chromium plays them.

**A video on the web streams only when the deck says so.** A YouTube link, or a
video file's web address, written as any video is, plays while presenting in a
deck whose `deck.toml` says `stream-videos = true`; in any other deck it is a
warning on its line, saying how to allow it. This was chosen over downloading
the video at Setup to play offline, which keeps the offline rule but needs a
downloader for YouTube and goes against YouTube's terms for videos the lecturer
does not own. Streaming needs the network in the room, so it is the deck's
choice, said once, as a demo's `network = true` is. The rule that slides never
need the network still holds for every deck that does not say it, and for
everything but those videos in one that does: fitting and exports never reach
the network. A web video is fitted, shown beside the editor and exported as a
dark widescreen placeholder with a play mark, since fetching even a thumbnail
would need the network; while presenting, V plays it full screen, in YouTube's
own player or as the file. Without a network in the room the placeholder stays,
and V leaves it out.

YouTube's player shows its title and its mark while it plays; its controls,
related videos and notes are switched off. It plays from youtube-nocookie.com,
which sets no tracking cookies until a video plays. A YouTube link's own
`?t=1m30s` (and `&end=`) gives the part to play, as `#t=` does for a file.

**V plays a video full screen, in place of the slide, as D shows a demo.** The
slide shows the video's first frame, in its box, and nothing starts by itself,
so the lecturer can introduce a clip before it plays. V plays the screen's video
over the whole screen (on a screen with several, each V the next); K or Space
pauses and resumes it, and Ctrl ] (or Esc) goes back to the slide, stopping it.
→ never starts a video: it moves on as on any slide. A part of a clip can be
shown by naming it in the address, as browsers already understand:
`media/mitosis.mp4#t=12,40` plays from 12 seconds to 40.

The first version played the video inside its box on the slide, started by →
as a step after the page's bullets. Seen in use, a clip a third of the screen
wide was small for a lecture hall, and playing full screen was the better
picture. It is also the only way a YouTube video can play at all: the slide is
drawn again on every key press, and YouTube's player, which is a frame of its
own, starts again from the beginning whenever it is moved in the page. Shown
full screen, the player sits in a part of the window that is not redrawn while
it plays. Sound clips are still to come, started by → after the bullets.

**Only the room's window makes a sound.** The presentation window plays the clip
with its sound; the presenter view shows the same video without sound in the
slide's place, started, paused and stopped with the room's, and how far through
the clip it is. The two
are not pulled back together if they drift apart, which over a short clip they
do not noticeably. A sound clip shows nothing to the room, and its title and
time in the presenter view.

**A video is measured as a picture.** The engine draws a video as a still of
its first frame (or of the start of the part named), made in the window that
draws it. Measuring, splitting, the editor's window and the exports therefore
treat it exactly as a picture of the video's size, and so does the slide while
presenting, until V plays the video full screen. Drawing a playing video instead
would have left its size unknown until its file loaded, in every place that
waits for pictures, and printed as a blank box in a PDF. A file that cannot be
loaded is drawn as a small grey box with a play mark, beside the warning that
says why.

**What an export shows.** A video becomes a still of its first frame (or of the
start of the part named), so a handout shows what the slide showed before it
played. A sound clip leaves nothing. Builds and transitions do not exist in an
export: every bullet is there.

**Video in git.** A video in the repository makes the repository large, and git
keeps every version of it. Git's large-file support (Git LFS) keeps the files on
disk as usual, so burfdeck needs nothing for it; the checks may later suggest it
for a large clip.

### Demos

**The problem.** A live demo in a lecture usually means a second small
repository for the demo code, kept apart from the slides and drifting out of
step with them. Running it means leaving the presentation for the desktop:
setting the machine up, closing windows that show private things to the room,
and copying commands out of a notepad, typos included.

**What a demo is.** A folder in the deck's `demos/`: a Dockerfile that copies in
the demo's code and sets it up, and a `demo.toml` listing the commands to run,
in order. The demo lives and is committed beside the pages that show it, so an
old commit gives the lecture and its demos as they were.

```toml
# cell-biology-01/demos/osmosis-sim/demo.toml
title   = "Osmosis, simulated"
shell   = "bash"    # what the terminal opens in the container; "sh" for an image without bash
network = false     # true lets the container reach the network while it runs

[[step]]
run  = "python sim.py --cells 10"
note = "Ask what they expect before pressing Enter."

[[step]]
run  = "python sim.py --cells 10 --salt 0.9"
note = "Same cells, saltier water."
```

A page names its demos in a `::: demo` box (section 9). A page may name more
than one.

**Setup, before the lecture.** One button, Demos in the window's title bar,
builds every demo's image for the deck and starts one fresh container for each.
Building may download a base image, so Setup is the step that needs the
network, and it can be run any time beforehand: the night before, or in the
corridor. Running Setup again throws the containers away and starts new ones,
so a rehearsal leaves nothing behind for the lecture. The button's dot is green
when every demo is ready. Each image carries a fingerprint of the folder it was
built from, so a demo whose folder has changed since is noticed without
building anything. When presenting starts, the window says if any demo is not
ready (never built, changed since, failed to build, or Docker not running), and
the presenter view keeps saying so, with a Set up now button for presenting
without the window (`pnpm present`). The problem shows before the lecture, not
at the slide. A container that has stopped is simply started again from its
image when its demo is shown, which needs no network.

**A sandbox, thrown away afterwards.** The demo's code is copied into its image
when it is built; nothing on the author's disk is shared with the container.
Containers run with no network unless the demo's `network = true` says
otherwise, and are removed when they stop. They run until the app closes or
Setup runs again; ending a presentation does not stop them, so a lecture can be
paused and picked up again. A container runs its image's own command, kept
alive by a terminal of its own, so a Dockerfile can start a service the demo
talks to (a web server, a database); the shell the author types in is a second
program beside it.

**The server holds the terminals; the windows only draw them.** There are two
presenting windows, the audience's and the presenter view, and both must show
one terminal and agree on which step is next. The server also runs as long as
the app does. So the server opens the shell in the container, keeps what it has
written, and sends it to whichever windows show the demo; a window that opens it
later is sent everything so far first. The audience's window decides the
terminal's size in characters, from the theme's code size scaled to the screen
as a slide is; the presenter view draws the same characters smaller, and never
resizes it, because two windows sizing one terminal would fight.

**Presenting a demo.** On a page with demos, D replaces the slide with a
terminal logged into the demo's container, full screen in the presentation
window. The desktop never appears. The terminal is drawn in the theme's code
font and colours, never a page's, in the look the theme's `[demo]` names (the
default look without one), and at the size it gives: the code size suits code in
a box on a slide, and is too small for a terminal the room reads from its back
row (28 on a 1080-high canvas is about 14 point). It is the same on every slide: it first took the
look of the slide it was opened from, and a demo running through a lecture
turned cream, green and yellow as the slides' looks changed.

The first step is already on the input line, not yet run. The author talks
about it and presses Enter. Page Down puts the next step on the input line,
Page Up the one before; either replaces whatever is on the line and never runs
anything, so Enter is always the author's. A step on one line is typed in, as
the author would type it. A step over several lines is sent as pasted text, so
its line breaks land on the input line rather than pressing Enter; not every
step is pasted, because bash draws pasted text highlighted, and the room would
see every step lit up. A presentation clicker sends Page
Down and Page Up, so a demo can be stepped through from across the room. The
shell is real: the author can type anything, and the up arrow is the shell's
own history.

While the terminal is showing, every key goes to it except Page Down, Page Up
and Ctrl ], which puts the slide back. Esc, B and the arrows belong to whatever
is running in the terminal, such as vim. Leaving a demo keeps its session; going
back to it finds it as it was left. On the slide, D opens the page's next demo
after the last one shown.

A step can print more than a screen, so the terminal scrolls back: Shift ↑ and
Shift ↓ a line at a time, Shift Page Up and Shift Page Down a screen at a time,
and the mouse wheel or trackpad, in either window. Only plain Page Down and Page
Up step, so a clicker never scrolls. The two windows scroll together: a scroll
in one is sent through the server to the other, so the room reads the lines the
presenter is reading. A key typed into the shell, or a step, brings both back
to the bottom. A program on the alternate screen, such as vim, less or Claude
Code (whose main screen is drawn there), keeps no lines above the screen; there
the wheel and the scroll keys go to the program as turns of the wheel, from
either window, and it scrolls itself.

**The presenter view drives demos too.** It lists the page's demos, each a
button that opens it; the demo's steps, with the one on the input line marked
and each step's `note` beside it, any of which can be clicked to put that step
on the input line, to jump around; a button to go back to the slide; and Reset,
which throws away that demo's container and starts a fresh one from its image,
for when a demo has gone wrong mid-lecture.

**One demo through a whole lecture.** A demo can run through a dozen slides, a
few steps on each, as a lecture on git builds one repository from the first
commit to the merged pull request. Forty steps in one list left the presenter
hunting for where they were, and with no way to tell that a slide's steps were
finished before turning back to the room. So a step can name its slide, with
`page`, and the steps after it belong to the same slide until another names a
different one. The presenter view then lists only the slide on show's steps,
numbered as in the whole demo, with a count of those for earlier and later
slides. A step is ticked once the presenter has pressed Enter on it (stepping
past it with Page Down does not count), and when every step of the slide's is
ticked a green line says so, and that Ctrl ] goes back to the slide. Page Down
still moves on into the next slide's steps, for a presenter who wants to run
ahead. A step naming a page the deck does not have is reported with the demo's
other problems, since its steps would otherwise never be listed. Under the
slide, beside where the presenter is in the deck, a marker names each demo the
page has, with how many of its steps have run; the Next label says when the
next slide has a demo.

**Why the steps are typed in by the app, and not by a program in the
container.** A stepping program inside the container would have to copy the
shell: keep `cd` and variables between steps, and stand aside for interactive
programs. It would also need installing in every image. Typing the step onto a
real shell's input line needs nothing in the image, works in any of them, and
leaves the shell behaving as a shell. The up arrow was the first choice for the
next step, and was rejected because it would take the shell's own history away
just when rerunning a command is wanted.

**What a demo needs from the presenter.** A demo that works with GitHub needs
things that can never be in the deck, because the deck goes into git: where the
presenter's SSH key is on their computer, its passphrase, a login. So a demo's
`demo.toml` can ask. Its questions (`[[ask]]`) are asked by Setup in a dialog,
before the containers start, since a file can only be shown to a container as it
starts; a file named in an answer is shown inside the container read-only. The
answers are kept on the presenter's computer, in burfdeck's settings folder,
never in the deck, and asked again only when one stops working, so a lecture
needs no typing beyond the first time on each computer. Its setup commands
(`[[setup]]`) then run in the container in a terminal in that dialog, where the
presenter types what they ask, such as a key's passphrase; the room is still
looking at the slides. A login in a container cannot open a browser, so it
prints an address and a code instead. The dialog offers each address printed as
a button that opens it in the presenter's own browser, outside the container,
and puts a one-time code on the clipboard as it appears; Ctrl Shift C and V copy
and paste, for a code a login wants pasted back. Typing them across by hand is
slow and goes wrong: Claude's login address is hundreds of characters long and
wraps over several lines of the terminal. Every other key in that terminal is the commands', Esc included,
so the way out is Stop setup, or Ctrl ] as in a demo, which leaves the demo not
ready until Setup runs again. They run again after Reset, since Reset starts from a
fresh container.

**Cleaning up after a demo.** Throwing a container away removes everything
inside it, but not what the demo did outside it, such as a repository it made
on GitHub. A demo's cleanup commands (`[[cleanup]]`) undo that, out of sight.
They run when burfdeck closes, on Reset, and at Setup too: the end of the last
run may never have come (burfdeck crashed, the battery died), and a repository
left from a rehearsal would make the same demo fail in front of the room. They
do not run when presenting ends, because Esc in the middle of a lecture must not
delete what the rest of it needs. Every cleanup command runs even after one that
failed, and a failure is reported, with why. "Clean up the demos now" in Ctrl K
does at once what closing does, without closing: the demos' terminals end, their
cleanup runs and their containers go, so the lecture's leftovers can be removed
straight after it. The demos then need Setup again before they are shown.

**Standing up what a demo works on.** Some demos need something to exist before
the lecture: a repository with its issues and a board, for a demo about
planning. It cannot be made in a setup command, because Setup runs the cleanup
right after the setup commands (the cleanup needs their login), which deleted it
straight away; and Reset runs the two the other way round. So a demo has prepare
commands (`[[prepare]]`) as well, run at Setup and at Reset after both the setup
and the cleanup commands, in the same terminal the presenter watched the setup
commands in, so progress and failures show. One that fails fails the demo, as a
setup command does. What they make is undone by the cleanup as anything else is:
on Reset before it is made again, and when burfdeck closes, even if the demo was
never shown.

**Showing a web page from a demo.** A step can open a web page (`open`) in place
of a command, such as the repository the demo has just made. Enter on it opens
the page in Google Chrome itself, full screen in Chrome's kiosk mode, on the
presenter's own screen, over the presenter view, so they can click and scroll
without turning to the projector. The room sees a live copy in place of the
terminal: Chrome sends a picture of the page each time it changes, and the
windows draw it, with a dot where the presenter's mouse is. Ctrl ] in the
browser comes back to the terminal.

The phone's pointer is drawn inside the page itself, by the same script that
draws a demo's marks there, so the presenter's Chrome and the room's copy both
show it; the room's window draws no dot of its own over the copy. The server
sends each position into the page as it arrives; one arriving while the page is
still taking the last replaces any waiting, so a slow page skips positions rather
than falling behind. The copy keeps up: in a test with a dot moving
across a 1920 by 1080 page at 60 positions a second, Chrome sent 43 to 60
pictures a second (a picture every 16 to 19 ms at the median), and putting a
position into the page took under a millisecond at the median.

Coming back leaves the browser running, hidden, rather than closing it. In some
demos an agent in the terminal works through the page the browser has open:
Claude Code changing a design in Penpot can reach Penpot only through a tab
connected to it. Closing Chrome ended that connection, and the next browser step
opened a fresh Chrome that had to be connected again in front of the room. So
Chrome stays full screen with its page as it was, and the presenter view, which
minimised itself to show Chrome, comes back over it with the keyboard; Ctrl Shift
B or a `show-browser` step shows Chrome again without loading it. Chrome itself
was first told to minimise, and on KDE Plasma it stayed over the presenter view:
whether a desktop minimises a full-screen window is the desktop's choice, while
minimising and restoring burfdeck's own ordinary window always works. Chrome is
started so that a covered page is not slowed down; otherwise its timers are held back, the connection's
heartbeat goes stale and the site counts the tab as gone. It closes when the
presenter closes it, at Reset, when presenting ends, when another demo opens a
page, and when burfdeck closes.

While Chrome is on show, stepping moves it as well. Two pages in a row used to
mean Ctrl ] back to the terminal, a step, and Enter to bring Chrome back for the
next page; from a phone remote there is no Ctrl ] at all. So a step to another
`open` step loads that page in the same Chrome and counts it as run, and a step
to a `run` step hides Chrome, as Ctrl ] does, and puts the command on the input
line without running it. Enter in the hidden terminal would run a command nobody
can see, so a remote's run-step key is refused for a command while Chrome is on
show, and works for a page.

In Chrome, Page Down, Page Up and Enter drive the demo as they do on the
terminal. At first every key but Ctrl ] was the page's, so that its forms and
buttons worked as usual; but Page Down then scrolled the page instead of moving
to the next step, and marking the page meant Ctrl ] back to the terminal, a step
there, and Enter to bring the page back marked. The script burfdeck puts in every
page Chrome shows, which already caught Ctrl ], now keeps these three keys from
the page too, pressed alone, and burfdeck presses the same key in the presenter
view, as it does for the phone's step keys, so the presenter view, the room and
the phone all follow. The page keeps the arrow keys, Space, the wheel, and these
keys with Shift, Ctrl or Alt held. A form that needs Enter is clicked instead.
The browser opened to sign in leaves every key to the page.

Presenting on one screen, as when rehearsing at a desk, there is no presenter
view: the slides' own full-screen window is the only presenting window, and
Chrome opens over it. Nothing brought that window back, so after Ctrl ] or a
step back to a command Chrome stayed in front, though burfdeck had gone back to
the terminal behind it. When it has no presenter view beside it, the slides'
window now makes way for Chrome and comes back over it as the presenter view
does. Restored from minimised, it came back as an ordinary window with the
desktop's panel across the top, so it is made full screen again; KDE Plasma
dropped the first request while still restoring it, so it is asked once more a
moment later. The room sees the terminal while it is hidden:
seeing the page change while the presenter types (a split view, say) is not
built.

Why the real Chrome, and why a profile of its own: a browser inside burfdeck
would have none of the presenter's logins, and some sites refuse to sign in
inside an app. The presenter's everyday Chrome cannot be used either: a second
start of Chrome on a profile already open only hands the address to the running
Chrome, which opens an ordinary tab, and since Chrome 136 another program may not
steer Chrome on the everyday profile. So the demo browser keeps a profile in
burfdeck's settings folder; the presenter signs in there once ("Sign in in the
demo browser" in Ctrl K, which opens a tab for each site the deck's demos open,
at the site's home page, so every login is checked before the lecture; no site
is built in) and it stays signed in, and the room never sees
the presenter's own history, tabs or accounts. burfdeck steers it over a pipe
between the two programs rather than a network port, which any program on the
computer could use to steer a browser signed in to the presenter's accounts.
Why not a copy of the whole screen, or opening Chrome on the projector: a copy of
the presenter's screen would show the room the presenter view, notes included,
and a browser on the projector can only be driven by looking up at it.

**Demos and the network.** The slides always present offline: fonts, pictures
and every screen come from the deck's folder (a video on the web is the one
exception a deck may choose, "Transitions, builds, video and sound"). A demo may use the network, when
its author says so with `network = true` or a browser step, because then talking
to GitHub is what the demo is for, and Setup, an hour before the lecture, shows
whether it answers. Recording a demo at Setup to replay offline was considered
and rejected: recording it means running it for real, effects and all (a
repository made, pushed to and deleted again), and what it replays is a
recording that stops matching as soon as the presenter types something else.

**Docker.** Demos need Docker installed; it is not inside the AppImage. A deck
with no demos never needs it. Browser steps need Google Chrome or Chromium.

### The phone remote

(Decided 18 December 2026.) To move between slides the presenter stands at the
laptop, or uses a web page on a phone that reaches burfdeck through a program on
the laptop and the assistant tools' address (section 12). To point at the
projector they turn their back to the room. In a lecture hall that ties them to
the lectern, and the room loses them each time they turn. So burfdeck has a
remote of its own: an Android app, in this repository, that drives the lecture,
shows the presenter what the presenter view shows, and points at the room's
screen when the phone is tilted. Every message between the two is in
[remote.md](remote.md), which both sides are built to.

**Bluetooth, not the network.** The phone and the laptop talk over Bluetooth Low
Energy. The laptop offers a Bluetooth service, through BlueZ, Linux's Bluetooth
service; the phone finds it and connects, with nothing typed. Three obvious
routes fail. A web page on the phone over Wi-Fi gets the phone's motion sensor
only over HTTPS, which a page served from a laptop does not have without
certificate trouble; campus and venue Wi-Fi often stop two devices on it from
reaching each other; and burfdeck would have to listen beyond the laptop, which
section 12 rules out. The assistant tools set up a fresh set of tools for every
call and wait for the presenting window to answer a press, which suits a press
but not 60 pointer positions a second, and they can only answer, never tell, so a
phone would have to keep asking whether the slide changed. So the address for
programs on this computer stays exactly as it was, and presenting still needs no
network.

**One service for the laptop, in the app.** burfdeck runs one server per open
deck, and a laptop can offer only one burfdeck service, so the service lives in
the Electron app's main process, beside the assistant tools' address, not in each
deck's server. Like the assistant tools, it acts on the deck in the window the
presenter used last, and passes each message to that deck's server. It is
offered whenever a deck is open, so the phone can start presenting as well as
drive it. Offering it only while presenting would shorten the time anyone nearby
can see it, but a phone the presenter has not allowed can do nothing either way,
and the presenter would have to start each lecture at the laptop.

**A small set of messages of its own.** The remote's messages are not the
messages burfdeck's own parts pass each other, which change with nearly every
pull request and include editing pages, which a remote must never do. From the
phone: next and previous (exactly as → and ← while presenting, bullets and
transitions included), going to a slide by its footer number, starting and
stopping, every key `presenting_action` presses, pointer positions and drawn
lines. To the phone, the moment they change, never when asked: the slide on show,
its cues and notes as the author wrote them, whether it is presenting or blank,
the timing plan's state, and the demo on show with its steps, run or not. Small
JSON messages for all of it except the two fast streams: the pointer, 8 bytes a
position, and the slide pictures, which are JPEG bytes already.

**Allowing a phone.** The service requires an encrypted link with a phone paired
with the laptop, the pairing confirmed by the same six-digit number on both
screens, so BlueZ refuses any other phone before burfdeck sees it. Paired is not
the same as trusted to drive a lecture, so the first time a paired phone
connects, burfdeck's window asks the presenter whether to allow it, and remembers
the answer in burfdeck's settings. A phone not allowed can press nothing and read
nothing.

**Slide pictures are sent ahead.** When presenting starts, the measurer draws
every screen as a phone-sized JPEG, about 720 pixels wide, exactly as the exports
draw them, and they are sent in the background: the slide on show and the next
few first, then the rest. Sending each picture as the slide changed would leave
the phone blank for the second or two each takes. A deck is not edited while it
is presented, so they are made once per presentation. The phone acknowledges
every 16 chunks and burfdeck keeps at most 48 unacknowledged, so it never fills
BlueZ's queue; a 40-slide deck arrives in about 25 seconds.

**Marks are drawn by each surface.** A mark is anything drawn over what the room
sees from the phone or a demo's steps: the pointer, a demo's planned highlights
(mark steps in `demo.toml`), and lines drawn from the phone. The presenting
windows draw them over the slide, the terminal and the video, and a script inside
the demo browser's page draws them on the page, so each is fixed to what it
marks and moves when a terminal or page scrolls. A see-through window over
everything was rejected. The desktop decides which window is on top, and KDE
Plasma put a full-screen Chrome above one asking to stay on top; such a window
knows only screen pixels, so a highlight stays put when the text under it
scrolls; and on two screens the room sees a copy of the demo browser made from
the page itself, which would not include it. Marks exist only while presenting:
never in a page, a file or an export. How they look is the theme's, except that
the presenter may change the pointer's look from the phone while presenting.
The presenter view draws the pointer too, over its copy of the slide or terminal,
so the presenter sees where the room sees it: the phone's positions are fractions
of what is shown (of a terminal, its characters), which each window turns into
its own pixels.

**Drawing from the phone.** Tapping Pointer turns the pointer on and off; pressing
and holding it while it is on, for a quarter of a second, draws a line where the
pointer goes, and letting go ends the line. Held while the pointer is off, it
only turns the pointer on, so a line never starts before the presenter can see
where the dot is. Holding the phone's volume-up key while the pointer is on draws
too, for hands that find it hard to keep a thumb on the screen while aiming; it
is the only physical key the remote uses, and only while the pointer is on, so
otherwise both volume keys change the volume as usual. A line is the pointer's
colour, a quarter of the dot's width, with a faint dark edge so it shows on any
slide, and the phone shows it over its own copy of the slide too. Unlike a
demo's mark, a freehand line has nothing in the slide, terminal or page to be
fixed to, so it is fixed to the screen; when
what is under it changes (another slide or screen, a demo step, a terminal or
page scrolling) it would be over the wrong thing, so it is taken away rather than
left there. Otherwise lines stay until the phone's Clear: they do not fade,
because a circle that fades while the presenter is still talking about it has to
be drawn again. Lines that stay with a slide, kept for the next time it is shown,
are not built: they would have to be stored somewhere, and nothing presenting
does is written to a file.

**The app.** Kotlin with Jetpack Compose, built with the Gradle wrapper, in
`apps/android/`, for Android 13 and later. It is installed from the APK attached
to each release, not the Play Store. Its buttons are taps on the screen, not the
volume keys, except that volume up draws while the pointer is on (see "Drawing
from the phone"). The pointer is a toggle: tap Pointer on, and the phone's
orientation, from its gyroscope and accelerometer, moves the dot, ignoring the
compass so a steel lectern does not make it jump, with about 20 degrees either
way reaching the slide's edge; tap again to turn it off. Swinging the top left or
right and twisting the phone about its own long axis both move the dot across
(raising the right edge moves it left), and tipping the top moves it up and down. A toggle rather than a
button held down leaves the thumb free while pointing, so while the pointer is on
the phone shows its controls: the dot's size, how long a trail it
leaves, five colours (red, cobalt, amber, green and white, each with a white ring
and a thin dark edge so it shows on light, dark and cobalt slides), and
Re-centre, which takes the phone's orientation at that moment as the slide's
middle. The theme gives the starting look and what each colour is; the phone
changes it live and remembers it between lectures, and burfdeck keeps it only
while presenting, never in a file. An iPhone app is
not planned; the web remote through the assistant tools keeps working for any
phone.

**What was measured.** On 18 December 2026, a Pixel 10 Pro on Android 17 and the
development laptop with BlueZ 5.88: the largest packet size (MTU 517), the faster
2M radio mode and the fastest connection interval were all granted. 900 of 900
pointer positions at 60 a second arrived, about 15 ms from phone to laptop, in
15 ms slots, the longest gap 31 to 32 ms; so the dot glides towards the newest
position each frame rather than jumping. Pictures went at 74 to 80 KB a second
with none lost, the same at about 20 feet. Not verified: pairing and encryption,
other laptops' Bluetooth adapters, a large hall, and Android before 17.

## 12. Working with an AI assistant

**The files stay the only source of truth.** An assistant that can reach the
files edits the markdown directly, and the app reflows it the same way it does
when a person types. Where an assistant cannot reach the files, a tool on the
server accepts text and writes it to those same files. Text is never held only
inside the app, because that would be a second copy of the deck that is not in
git.

An MCP server gives the assistant tools that look at the deck (and, further
on, some that move what the author sees):

| Tool | Returns |
|---|---|
| `list_page_types` | Each page type the theme offers: its layout's boxes, their size limits, and roughly how many lines each holds, for each layout set |
| `check_deck` | Per page, for a chosen layout set: the size it settled on, how full each box is, how many screens it became |
| `render_slide` | A PNG of one screen, in a chosen layout set |
| `render_overview` | One image of thumbnails for the whole deck, in a chosen layout set |

`list_page_types` matters as much as the pictures. An assistant that knows the
body box holds about eight lines before it writes will fit most pages first
time.

**The routine.** Read the page types, write the pages, read the text report, then
look at pictures only for pages that were flagged or changed.

**Why the text report comes first.** It is exact and costs almost nothing to
read. A picture costs far more, and judging a few pixels of overflow by eye is
less reliable than a number.

**What the pictures are for.** They catch what the report cannot: a slide that
fits but looks lopsided, a title that wraps badly, a picture crowding the text,
half a slide left empty, chart labels too small to read.

**Spilling changes what the report means.** Nothing "fails to fit" any more, so
the report is information, not an error list. A page that became three screens
at the smallest size fits, but is probably a bad slide. The assistant should
cut or restructure it, not treat a successful spill as finished.

This closes the "does not fit" gap. It narrows the gap in taste but does not
close it; the author will still move things occasionally.

**Telling an assistant how burfdeck works.** The tools' descriptions each say
how to use one tool, but an assistant reads them one at a time, and none gave
the whole picture: that a deck is changed by editing its files, that a page
carries no font or colour, that a spilled page's screens are never typed into
the markdown. So the tools brief an assistant the moment it connects, in the
MCP standard's server instructions: the rules above and the routine, in about
300 words, read on every connection, so kept short. The rest is the authoring
guide (`docs/authoring.md`), the same document a person reads, which a
`read_guide` tool gives a section at a time, so an assistant fixing one page
reads one section. The guides are offered as resources too, and two prompts,
`new_deck` and `review_deck`, start the most common jobs. The guide is built
into the app, so the AppImage's tools give it with no network. A tool and not
only resources, because every assistant calls tools and not every one reads
resources.

**Going through a deck together.** The author and the assistant often review a
deck side by side: "open slide 15", "next slide", "this one is too busy". So the
assistant can also move what the author sees, though never what the files say.
`show_slide` brings a slide up in the author's window and takes nvim to its
text, exactly as clicking it in the filmstrip does; `current_slide` says which
slide is on show, so the author can say "this one" without a number.
`start_presenting` and `stop_presenting` present the deck as P does, for a
rehearsal the assistant steps through; ending it brings the window and nvim to
the slide it had got to, since that is the one about to be changed.
`list_decks` and `open_deck` find a deck in the project and open the app on it,
and a deck opened that way becomes the one every tool works on.

`presenting_action` presses the presenting windows' other keys while presenting:
blank the screen, the timing plan, a page's live demo and its steps, a slide's
video, and back to the slide. With it, a remote control (a dashboard on a phone,
relayed by a program on the presenting computer) drives a whole lecture through
the same tools. Moving between slides stays in the server, which knows where the
presentation is; these presses are handed to one presenting window instead,
because only the windows know whether the screen is blank, which demo was shown
last, and which videos the screen holds. Asking both windows would press a
toggle twice. The presenter view is asked when there is one, since only it has
the timing plan, and it tells the room's window, as it does for a key.
A remote can show the presenter the page's cues and notes too: `show_slide` and
`current_slide` give them, when asked, as the author wrote them, taken from the
lines of the page's text so nothing is rewritten on the way. While a demo is on
show, the same answers say which, and list the slide's steps as the presenter
view lists them (stepsForPage, shared by both), so a phone can show the demo's
commands in place of the slide; `presenting_action`'s `demo-run-step` presses
Enter on the demo's input line. burfdeck's own phone remote does not go through
these tools: it talks to the app over Bluetooth, with messages of its own
(section 11, "The phone remote"), because the tools can only answer and a remote
needs to be told when the slide changes.

These tools move the author's own burfdeck, never one the tools started for
themselves, which has no window. Slides are named by the number in their
footer, as the author reads it off the screen, rather than by page and screen,
which the author cannot see.

**How an assistant reaches the tools.** The app serves them over HTTP at
`http://127.0.0.1:7331/mcp` while it is open, with or without a deck, so an
assistant connects with one line of configuration and no copy of burfdeck's
source. Penpot's MCP server works the same way. The obvious alternative,
putting the standard-input program in the AppImage, would still have every
author write the AppImage's path and a deck's folder into each repository's
configuration, and tie each connection to one deck. The tools are there only
while the app is open; an assistant started first shows burfdeck as failed until
it reconnects.

One address serves every deck the app has open. A call is about the deck in the
window the author used last, since that is the one "this slide" means; with
several open, every answer starts by naming its deck, and with none open, the
tools say to open one and `open_deck` opens it in the app. The tools' names and
arguments are the same either way.

The address is for programs on this computer working with the person at it,
never for anything remote: it listens on 127.0.0.1 only, and refuses a request
that names another host or comes from a web page (an `Origin` other than its own
address), as the MCP standard asks of local servers. A phone reaches burfdeck
over Bluetooth instead, never through this address. There is no sign-in. A
second copy of the app finds the port taken, says so in its status bar, and
otherwise works; `BURFDECK_MCP_PORT` moves the port. Without the app, the
standard-input program (`scripts/mcp.sh`) still serves one deck, starting a
server of its own.

## 13. What was rejected, and why

| Rejected | Why |
|---|---|
| Writing spilled slides into the markdown | Edits would need merging back, and git would record the app's rearranging. See section 5. |
| Measuring text outside the browser | A separate measurement has to agree exactly with what the browser draws, and it will not. Measure in the thing that draws. |
| Building a vim-style editor into the app | A large amount of work for a worse nvim. A terminal panel runs the real one. |
| Text held in the app and pushed in by an assistant | A second copy of the deck that is not in git. |
| Matching boxes by position | Breaks when a layout is rearranged. |
| Numbered file names for page order | Inserting a page renames every file after it. |
| Two boxes that both spill | They run out at different points and leave half-empty screens. |
| Looks that move boxes | A layout under another name. It belongs in the layout set. |
| Variants chosen separately from the layout | A page type joins the layout and the look into one name, so a page makes one choice. |
| A page naming its layout | The page type already fixes the layout. A page naming both could disagree with its own type. |
| A separate theme for print | One theme supports several layout sets, so the slides and the handout share every page type and cannot drift apart. |
| Size limits in the layout | Readable sizes depend on the font, which only the theme knows. |
| Pages overriding the theme's styles | A one-off under another name. Once the theme is set, no page should need laying out. |
| Extra roles for big titles, such as "hero" | The theme's override for the title layout does the same thing, and the role list stays short. |
| Smooth text resizing | Text would change size on almost every keystroke. |
| Moving a lone picture into the figure box automatically | Saves two lines, but moves pictures that were meant to sit in the text. May be revisited. |
| Building on Typst | It is written in Rust and already flows content across pages. But backgrounds are easier in CSS, and transitions and step-by-step bullets are far easier in a browser. |
| A separate version history in the app | Git already is one. |
| Tauri for the window | Uses the system's WebKit on Linux, which can wrap text differently from the Chromium that draws the exported pictures. |
| A Rust server, or Rust compiled to WASM for the fitting | The fitting has to run in Chromium, where TypeScript is the natural fit. A Rust server would add a second language, and WASM would make every change to the split rules wait on a build. |
| Filling each screen before starting the next | Earlier screens would stay still while typing, but the last screen could hold a single bullet. |
| A different text size on each screen of one page | Fuller-looking screens, but the size would change as the lecturer moves through one page. |
| A count on the title, such as "2 of 3" | The author preferred the plain word "(continued)". |
| A program inside each demo's container that steps through its commands | It would have to copy a shell's behaviour and be installed in every image. The app types each step onto a real shell's input line instead. See section 11, "Demos". |
| The up arrow for a demo's next step | It would take away the shell's own history. Page Down and Page Up step, as a clicker sends them. |
| A page listing its demos in the front matter | The front matter holds only the page type. A `::: demo` box carries the list, as `::: notes` carries notes. |
| A phone remote as a web page over Wi-Fi | The phone's motion sensor needs HTTPS, campus Wi-Fi often keeps devices apart, and burfdeck would listen beyond the laptop. Bluetooth instead. See section 11, "The phone remote". |
| A see-through window over everything for the pointer and marks | The desktop decides what is on top, a mark could not follow text that scrolls, and the room's copy of the demo browser would not show it. Each surface draws its own marks. See section 11, "The phone remote". |

## 14. Risks and hard parts

**The split rules are untested.** The mechanism is a few hundred lines. The
rules in section 4 are the real work, and they were written before any real
lecture was run through them. Expect them to change during step 1.

**The jump when a page spills.** Because screens are balanced, the first screen
gives up items and the text grows at the moment a page spills. This is the
right result on the finished slide, but it may feel abrupt while typing. It has
not been tried.

**Different versions of Chromium.** Until the Electron window exists, the live
view and the exported pictures could come from two different copies of
Chromium, which might wrap a line differently in rare cases. The engine should
open its own copy for the live view, the same one that makes the pictures.

**Things that cannot be split.** A picture that does not fit at the smallest
size is drawn smaller and reported. A table or code block is split between rows
or lines instead, which leaves only a single row or line too tall for a screen
to report. None of these may be hidden or cropped.

**Chart labels.** The labels inside a picture of a chart shrink with the
picture, and the size limits cannot protect them. A chart drawn for a full
slide and squeezed into a half-width box can become unreadable, and the text
report will not notice. The defences are to draw each chart at the size of its
box, which `list_page_types` provides, and to check the picture.

**Layout sprawl.** "Add a layout when none fits" can end in forty layouts that
are nearly the same. The starter set of eight and consistent box names help,
but the rule needs watching.

**A shared layout change reaches every deck.** This is the price of having no
one-offs. Git protects old lectures, but only if the author checks out the old
commit.

**Speed while typing.** Refitting on every keystroke means measuring text many
times a second. One page at a time this should be fine, but it has not been
measured.

**Font licences.** Storing font files in the repo needs a licence that allows
it, which matters if a project is ever made public. Freely licensed fonts avoid
the question.

## 15. Build order

1. **The engine**, in TypeScript, with nvim sending each keystroke to a browser
   window the engine opens. Start with one layout and one real lecture, and
   judge whether the splits look right. This is the part that might not work,
   so it comes first. The exact fields of the deck, theme and layout files are
   written down as part of this step.
2. **The MCP server**, so an assistant can read layouts, check a deck and see
   pictures.
3. **The window**, an Electron app wrapping the engine with the two panels.

Step 1 already delivers the experience of typing and watching the slide fit
and spill. Everything after it is plumbing around a proven engine.

The first version is planned in [mvp-plan.md](mvp-plan.md). Its scope is wider
than these three steps: a shareable demo with the Electron app, all three
layout sets, presenting and export, and the assistant tools. The engine still
comes first. One change follows from Electron being in the first version: from
the live loop onward, Electron's own Chromium is the only one that measures
text, so the live view, exports and the assistant's pictures always agree.

Slide transitions, bullets that appear one at a time, video and sound were
left out of the first version and designed on 10 December 2026 (section 11,
"Transitions, builds, video and sound"). They are built after it, in that order
or as they are needed: builds first, since a lecture leans on them most.

## 16. Decisions and what is still open

### Decided on 3 December 2026

| Question | Decision | Where |
|---|---|---|
| Language for the engine and server | TypeScript throughout | Section 11 |
| The window | Electron | Section 11 |
| How a continued title is marked | "(continued)" after the title, no count. One title size across the page, and the deck file can change the word | Section 4 |
| How a spilled page is divided | Fewest screens, then even, then one size | Section 4 |
| What stays together when a page splits | The five keep-together rules | Section 4 |
| File formats | TOML for the deck, theme and layout files; YAML at the top of each page | Below |
| Sharing themes between projects | Not in the first version | Below |
| Charts drawn from data | Not in the first version | Below |

**File formats.** TOML for the deck, theme and layout files. YAML at the top of
each page, which is the usual place for settings in a markdown file. The exact
fields are still open; see below.

**Sharing themes between projects.** For now a theme lives inside one project.
When sharing comes, a shared theme is copied into the project and never fetched
at presentation time. Copying keeps every commit a complete lecture and keeps
presenting offline.

**Charts drawn from data.** For now charts are pictures. The way in later is a
fenced code block with a name, such as a block marked `chart`. It is worth
doing eventually, because a chart drawn by the app can be drawn at the size of
its box with the theme's fonts, which solves the chart-label risk in section 14
properly.

### Decided on 4 December 2026

| Question | Decision | Where |
|---|---|---|
| Who sets text sizes and styles | The theme. It sets each role once and can override it for one layout. Pages cannot override anything | Section 8 |
| What a page chooses | One page type, nothing else. A page type is a named layout plus a look, defined in the theme | Section 8 |
| Alternative looks, such as dark | Looks, written once in the theme and applied across all its layouts | Section 8 |
| Printed and on-device decks | Separate layout sets, one per canvas shape, with matching layout and box names. A theme supports one or more sets, and each page type has a style for each | Section 7 |
| One set of pages, several uses | The pages hold content only. Choosing the layout set gives slides, handouts or a reading copy from the same pages and theme | Section 10 |
| Where the layout set is chosen | In the app, when viewing, presenting or exporting. Not in the deck file | Section 10 |
| A layout missing from one set | Caught when the layout is brought into the theme: the sets are reported as not compatible, and page types built on it cannot be chosen until every set has it | Section 7 |
| Pages moved to a theme lacking their page types | Every missing page type is reported; nothing is substituted | Section 10 |
| What the first version is | A shareable demo: the Electron app, all three layout sets, presenting and export, and the assistant tools `list_page_types`, `check_deck` and `render_slide` | [mvp-plan.md](mvp-plan.md) |
| Which Chromium measures text | Electron's own, from the live loop onward, including exports and the assistant's pictures | Section 15 |
| Platforms | Linux only. The first version ships as an AppImage | [mvp-plan.md](mvp-plan.md) |
| Licence | MIT. Bundled fonts keep their own Open Font License | [mvp-plan.md](mvp-plan.md) |
| Paper size | A4 upright. The phone canvas was chosen on 7 December 2026: 390 by 844, upright | Section 7 |
| A table or code block too tall for any screen | Split between rows or lines; a table's header row is shown again on later screens, and its columns keep their widths. A table or code block that fits a screen is still never split | Section 4 |
| A picture too tall for a screen | Drawn smaller to fit, and reported. Never split or cut off | Section 4 |

### Decided on 5 December 2026

| Question | Decision | Where |
|---|---|---|
| A picture edge to edge, with a caption on it | The figure box bleeds to the canvas's edges; the caption is drawn over it, in a corner of the safe area, never past it. The scrim behind the caption is the theme's | [file-formats.md](file-formats.md), section 4 |
| Callouts and "Curious?" lines, as the lecture uses them | Boxes on the title-body layout, `callout` (role body) and `curious` (role caption), below the text; the theme styles each. A page that writes neither gets neither | [file-formats.md](file-formats.md), section 4 |

### Decided on 7 December 2026

| Question | Decision | Where |
|---|---|---|
| Which burfdeck server the assistant tools ask | The one the author has running for the same deck, so the assistant sees unsaved typing too; otherwise one the tools start for themselves, on a free port, and stop when they stop. The tools never fit or draw anything themselves | [assistant.md](assistant.md) |
| How Claude Code starts the tools | `sh <burfdeck>/scripts/mcp.sh <deck folder>`, over stdio, one deck per connection. Now the second way: see the next row | [assistant.md](assistant.md) |
| Pressing the presenting keys from outside | One tool, `presenting_action`, with the key as an enum (`blank`, `timing`, `demo`, `video`, `pause`, `close`, `demo-next-step`, `demo-previous-step`, `demo-run-step`), answered with what happened and the slide on show. The server hands each press to one presenting window, the presenter view first, which does what the key does and tells the other; running the step on a demo's input line (Enter) was added later, for a phone driving a demo, and still never moves on to the next step | Section 12, [assistant.md](assistant.md) |
| Cues and notes for a remote | `notes: true` on `show_slide` and `current_slide`, rather than a tool of their own: the remote already asks where the presentation is, and the notes belong to that slide. They come as the author's own markdown lines, each box in a part of the answer starting `Cues:` or `Notes:`, rather than drawn or rewritten, so a phone draws them for its own screen | Section 12, [assistant.md](assistant.md) |
| How an assistant reaches the tools | The app serves them over HTTP at `http://127.0.0.1:7331/mcp` while it is open (`BURFDECK_MCP_PORT` moves it), one address for every deck it has open. Only the app's main process serves them, never the measurer, the presenting windows or the exports. Localhost only; foreign `Host` and `Origin` refused; no sign-in. A taken port is said in the status bar and the app opens as usual. A call is about the deck in the window used last, named in every answer when several are open | Section 12, [assistant.md](assistant.md) |
| Which nvim the app's editor panel runs | burfdeck's own configuration (`packages/nvim/app/`): core nvim, writing comforts, the plugin and the app's colours, isolated with `NVIM_APPNAME=burfdeck`. A few personal settings can go in `~/.config/burfdeck/init.lua`. For a full configuration, the author's own nvim with the plugin, beside the window | Section 11; [packages/nvim/README.md](../packages/nvim/README.md) |
| The phone canvas | 390 by 844 pixels, upright: the width a common modern phone gives a web page, so text sized for it reads at a normal size on most phones. The height matters less, since a phone copy is read by scrolling from screen to screen | [file-formats.md](file-formats.md), section 3 |
| A handout of short pages | Stack them down each sheet at their own height, in the deck's order, each under its slide label, rather than a sheet per page or fixed half-sheet slots: fixed slots fail for a page that needs one and a half. Chosen per layout set (`stack`) | Section 7 |
| What the paper and phone layouts change | Only where boxes go, never their names. Every paper layout has a `notes` box, under the page's content, so a handout carries what was said as well as what was shown. A full picture stays inside the paper's margins, which most printers cannot print past, with its caption under it. On a phone everything is one column: `two-columns` fills one, and `text-image` stacks its picture above its text. The sizes for each set are tokens in Penpot (`size.paper.*`, `size.phone.*`, `paper.*`, `phone.*`): body text is 16 on paper (12 points) and 17 on a phone | [design/README.md](../design/README.md) |
| How the burfdeck theme follows the Penpot design | The token sets are exported into `design/tokens/`; `pnpm theme` writes the tokens' share of `theme.toml` between two marker lines, each colour naming its token, and leaves the hand-written rest (page types, font files) alone. A test fails if the theme and the tokens differ, or if any page type's text falls below 4.5:1 (marks 3:1) | [design/README.md](../design/README.md) |

### Decided on 8 December 2026

| Question | Decision | Where |
|---|---|---|
| How the app starts with no deck named | A start screen: open a deck or project folder, copy the sample into a folder chosen, or a recent deck (the last eight). The app runs the server as its own child process, in Electron's runtime, so the AppImage needs only nvim besides. The screen is built from the design system until Penpot has a board for it (#55) | Section 11 |
| A look whose drawing covers part of every slide | The look gives a safe area for every layout at once, laid over the theme's side by side, in the four-step order: over the theme's override for one layout, under the look's own (#138) | Section 8 |
| Sibling themes, the same design in new colours | A theme may build on another in the same project with `extends`, writing only what it changes. Tables merge key by key; a list or value replaces the parent's. Files are taken from the nearest folder in the chain, and a mistake is reported in the file that wrote it (#139) | Section 8 |
| Two brand colours on one page | A theme may add colour slots of its own in its colours; a look may recolour them but not add any. Styles, panels, bullets, numbers and drawings use them as they do the eight (#138) | Section 8 |
| Where the footer sits on a page whose look or layout narrows the safe area | By the layout set's safe area only. A look's or layout's safe area moves the boxes; the rule and the screen number stay put on every page (#144) | Section 8 |
| A dark page on a stacked handout sheet | A rounded panel inside the margins, rather than a band to the paper's edges or the page redrawn in the default look. Chosen by paper colour, not look name; sizes from `[set.<set>.block-panel]` (#142) | Section 7 |
| A phone copy of a deck | One continuous column: each page a PDF page as tall as its content, under its slide label (`stack = "scroll"`), rather than phone-sized screens or sheets. A PDF, not a web page, so the lines fall as Chromium drew them; title, section and full-picture pages keep a whole screen (#136) | Section 7 |
| How an author opens the deck's other files and adds a page in the app | Ctrl K, the title bar's search box: pages, the deck file, the theme and the layouts open in the editor panel's nvim. "New page" writes the page's file and inserts one line in the deck file's `pages` list, leaving every other line alone; a list it cannot add to that way is left for the author to change by hand. The app writes nothing else | Section 11 |

### Decided on 9 December 2026

| Question | Decision | Where |
|---|---|---|
| Live demos | A folder per demo in the deck's `demos/`: a Dockerfile and a `demo.toml` of steps. A page names its demos in a `::: demo` box, never drawn or exported. Setup (the title bar's Demos button) builds the images and starts fresh containers ahead of time; presenting needs no network. The server holds each demo's terminal and both presenting windows draw it. D shows the demo's terminal in place of the slide, Page Down and Page Up put a step on the input line without running it, Ctrl ] goes back. Sessions keep their state until the app closes or Setup runs again; Reset in the presenter view starts one demo fresh. Docker only | Section 11 |
| What a demo needs from the presenter, and what it leaves behind | A demo may ask questions at Setup (`[[ask]]`, a file shown read-only or a value in a variable), answered once on each computer and kept there, never in the deck; run setup commands (`[[setup]]`) in a terminal only the presenter sees, for passphrases and logins; and run cleanup commands (`[[cleanup]]`) out of sight at Setup, on Reset and when burfdeck closes, never when presenting ends, each one whatever happened to the one before | Section 11 |
| Showing a web page from a demo | A step may open a page (`open`): Enter opens it in Google Chrome, in kiosk mode on the presenter's own screen, with a profile of burfdeck's own that is signed in once; the room sees a live copy, with the pointer, in place of the terminal. Not a browser inside burfdeck (no logins), not the everyday profile (Chrome will not open it full screen or let it be steered), not a copy of the screen (it would show the presenter view) | Section 11 |
| One demo through many slides | A step may name its slide (`page`), and the steps after it belong to the same slide. The presenter view lists only the slide on show's steps, ticks each once Enter has run it, and says when they are all done; a marker under the slide names the page's demos and how many of their steps have run. Chosen over one long list, where the presenter lost their place among forty steps, and over stopping Page Down at the slide's last step, which would stop a presenter running ahead on purpose | Section 11 |
| Scrolling back through a demo's terminal | Shift with ↑ and ↓ or with Page Up and Page Down, and the mouse wheel, in either presenting window; the two windows keep one scroll position, passed through the server, and typing or a step brings both back to the bottom. Chosen over leaving each window's scrolling its own, where the class would not see what the presenter reads, and over plain Page Up, which a clicker sends to step | Section 11 |
| How a demo's terminal looks | The theme's `code` role, in the look the theme's `[demo]` names, or the default look, at the `size` it gives, or the code role's largest; the same on every slide. Chosen over the look of the slide the demo is opened from, which changed the terminal's colours from slide to slide, and over the app's own fixed dark colours, which would take a colour away from the theme | Section 11 |
| A code line too wide for its box | The block steps down through the code sizes, apart from the rest of the page, until it fits; if it is too wide even at the smallest, its long lines wrap, each continuation two characters past its line's own indent, and it is reported. Never cut off at the side, as it was until then without a word (#151) | Section 4 |

### Decided on 10 December 2026

| Question | Decision | Where |
|---|---|---|
| Slide transitions | The theme's: one for the deck (none, fade or push) and its length, and a layout may have its own. A page never names one. Played backwards on ←; never in the presenter view | Section 11 |
| Bullets that come in one at a time | A page asks with `build: true` in its front matter, beside `type`; the theme decides how they come in and how fast. Each top-level bullet is one build. Builds hide bullets in place, so a page fits and splits exactly as with every bullet showing, and exports show them all. Chosen over a theme-wide switch, which leaves no slide shown at once, and over building page types, which double the page types | Sections 9, 11 |
| Video | Written as a picture, in the box it shows in, and drawn everywhere as a still of its first frame, so it is fitted by the picture rule from the video's own size. V plays it full screen in place of the slide, as D shows a demo; K or Space pauses, Ctrl ] goes back. → never starts it. Chosen over playing it in its box on → (built first): a clip in a box is small for a lecture hall, and YouTube's player cannot be kept in a slide that is redrawn on every key. Sound only from the room's window; the presenter view plays it silent, started and paused with it. An export shows its first frame | Section 11 |
| Video on the web | A YouTube link or a video file's web address streams while presenting in a deck that says `stream-videos = true`, and is a warning in any other. Fitted and exported as a placeholder, so only the presenting windows reach the network, and only for those videos. Chosen over downloading at Setup, which needs a downloader for YouTube and goes against its terms | Section 11 |
| Sound | Clips in a `::: audio` box, never drawn, each started by → after the page's bullets. Nothing in an export | Sections 9, 11 |
| Whether the assistant can move what the author sees | Yes, never what the files say: it can bring up a slide in the author's window and take nvim there, present and stop, and open the app on a deck of the project, which then becomes the deck its tools work on. Slides are named by their footer's number. Only the author's own burfdeck is moved, never one the tools started for themselves | Section 12, [assistant.md](assistant.md) |
| Logins in a demo's setup commands | Each web address the setup terminal prints becomes a button that opens it in the presenter's own browser, outside the container, and clicking it in the terminal does the same; a one-time code is put on the clipboard as it appears; Ctrl Shift C and V copy and paste. Only in the setup terminal, which only the presenter sees: in a demo's terminal, the room's, a click never opens anything. Only http and https addresses are opened | Section 11 |

### Decided on 11 December 2026

| Question | Decision | Where |
|---|---|---|
| Presenting without the presenter view | Shift P (or Shift-click on Present, or "Present the slides only" in Ctrl K) presents the slides alone, full screen on the screen the author's window is on, with no presenter view, for a quick look at how a deck presents from the desk. P is unchanged: the presenter view on the author's screen and the slides on another. On the author's own screen rather than the other one, because it is a check, not a talk, and there may be nobody looking at the other | Section 11 |
| What the fit report may call fitting | Only what is drawn whole: the title and the other boxes are checked again together once all are drawn, since rows as tall as their content can be squeezed by the grid; a box's letters reach past its edge as far as the font says; a table too wide for its box has its cells' words broken and is reported; a page's text on a layout with no box that flows, or a box that flows in an `auto` row, is reported | Section 4 |
| Boxes that match in size | A layout may put boxes in a group (`together = "cards"`); every filled box of the group takes the step of the one that needs the smallest size. Not the title or the box that flows | Section 4 |
| A full box touching the footer's rule | `[footer] gap`: the boxes stop that far above the rule, which stays on the set's safe area's bottom edge. The gap comes out of the boxes' room, so they are fitted in the space they are drawn in; a page whose own safe area already stops higher keeps it, and a layout with no footer keeps all its room. Chosen over moving the rule down into the footer's band, which would move the footer on every page | Section 8 |
| A gap of a layout's own | `gap`, `row-gap` and `column-gap` on a layout file, and on the theme's override for a layout (for every set, for one set, and in a look), laid over the set's gap in that order. The set's gap still spaces pages stacked on a handout sheet | Section 7 |
| An empty optional box in a row that stays | Not drawn, panel and all, but its place kept (`visibility: hidden`), so no other box changes size and no page fits or splits differently. Chosen over taking it out of the grid, which would let the boxes beside it grow and move splits in decks nobody touched | Section 7 |
| A rounded picture | A figure box's `radius` rounds the picture as drawn: the picture is drawn at its fitted size, whole and centred, rather than as an element the box's size with the picture shrunk inside it, so the rounding falls on its corners. Chosen over rounding the box, which rounds the empty space beside a picture of another shape, and over cropping the picture to fill the box, which pictures never are. A figure box on a panel (`background`) keeps rounding the panel only, so a logo set on a rounded panel is not clipped at its corners | Section 8 |
| Code inside a sentence | In the code role's font, at the size and weight of the text around it, wrapping like it and breaking a long name between its letters rather than running past the box (but kept whole in a title, which steps down instead). A light wash of the code panel's colour behind it only when the theme gives `inline-tint`. Code blocks unchanged | Section 8 |
| Space above a heading inside the text | A heading style's `space-before`, a share of the text's size, added above a heading that follows something else and left off one at the top of a box, screen or column. Kept out of the heading's own measured height and added by the split where the heading is not first on its screen, so what is measured is what is drawn. Chosen over always adding it, which would leave a gap at the top of a screen that starts with a heading | Section 8 |
| Choosing where a title breaks | A `#` line ending in `\` carries the title on to the next line, broken there; each further line ending in `\` breaks again. The break counts as a line when the title is fitted. Shown as text, the title has a space at the break. Chosen over `<br>`, which would be the first HTML a page could draw | Section 9 |
| Big titles lined up by their letters | A theme can turn on `optical-align` for the title: once the title is fitted, each line moves left by its first letter's side bearing, measured in Chromium at the size drawn. Only what is drawn moves, so line breaks and sizes are unchanged, and if a break ever did move the title is drawn unaligned. Each line by its own letter, not the whole title by the first, which pushed a line starting with W or A past the box's edge, where it was cut off. Off unless the theme asks | Section 8 |
| A variable font's optical size | Left to the browser, which draws each size with the letters made for it. Safe because measuring, the window, presenting and exports all draw in the same Chromium with the same code, and nothing sets it differently anywhere; a test checks the size is applied to a drawn title, and that the measuring of bearings sees the same letters | Section 8 |
| The footer mark's size | The SVG's own width and height unless the theme gives `mark-size`, the mark's height on the set's canvas, with its width from the SVG's proportions; each set can give its own | Section 8 |
| Room around a code block's text | The code role's `padding`, inside each block's panel, and its `radius` for the corners. The code is fitted inside the padding; a split block's pieces each have it at both ends, and the split counts it. A theme without `padding` draws code as before, its panel a shadow around the text | Section 8 |
| Making what a demo works on before the lecture | Prepare commands (`[[prepare]]`) in `demo.toml`, run at Setup and at Reset after the setup and the cleanup commands, in the setup terminal; one that fails fails the demo. Chosen over making it in a setup command, which the cleanup that follows at Setup deleted, and over moving the cleanup before the setup commands, which need to log in first | Section 11 |
| Going back from the demo browser to the terminal | Ctrl ] brings the presenter view back over Chrome, which goes on running full screen behind it, its page not slowed down (the presenter view minimises itself to show Chrome, and is restored; Chrome told to minimise stayed on top on KDE Plasma); Ctrl Shift B, or a `show-browser` step, shows it again as it was. Chrome closes at Alt F4, Reset, the end of presenting, another demo's page, and burfdeck closing. Chosen over closing it, as before, which ended whatever the page was connected to (Penpot's link to Claude Code). Ctrl Shift B rather than B, which the presenter types in the terminal | Section 11 |
| The demo's keys in the demo browser | Page Down, Page Up and Enter pressed alone in Chrome step through the demo and run the step on show, as on the terminal, kept from the page by burfdeck's script in it and pressed in the presenter view as the phone's step keys are. The page keeps the arrows, Space, the wheel and the keys with Shift, Ctrl or Alt; a form is clicked rather than sent with Enter; the browser opened to sign in keeps every key. Chosen over leaving every key to the page, which made Page Down scroll the page and took three keys and a trip to the terminal to mark it | Section 11 |

### Decided on 13 December 2026

| Question | Decision | Where |
|---|---|---|
| The empty band on a short page | A layout box may follow the box above (`follow = "body"`), drawn one gap under its last line on each screen, and may be only as tall as its content (`height = "content"`), level with the boxes in its row that say the same. Worked out once the page is fitted, so sizes and splits are unchanged and a full page looks as before; not on a set that stacks its pages. Chosen over a preferred text size that steps up on short pages, which changes type size from slide to slide and leaves cards as tall as before | Section 7 |

### Decided on 17 December 2026

| Question | Decision | Where |
|---|---|---|
| A stacked page taller than a sheet, with its picture and notes | Its picture is drawn smaller, by as much as the page is too tall, down to a quarter of the sheet; the notes are not split, since they are one box and a page is read in one piece. A text page that fills its whole sheet is fitted again in the room a page has under its label, so it continues on the next sheet. Judged by where the content ends, so a layout's empty last row is not counted. A page still too tall is cut at the room, and reported, rather than drawn over the footer (#212) | Section 7 |
| Prompts for the presenter that a handout should not print | A second box, `::: cues`, on every layout, shown only in the presenter view, first and set apart, above the notes. A layout may not have a `cues` box, so nothing else can draw them. Notes stay where they were: the presenter view and the foot of a handout | Section 11 |
| Whether the lecture is on time | A timing plan in `deck.toml` (`[timing]`): sections from a page each, with minutes, and an optional start time. The presenter view's top bar shows the section, its time left and ahead or behind in whole minutes, warning past a minute; T shows the whole plan with what each finished section took. Timed from the first section's page (or the start time, when the first section is reached within 30 minutes of it; further off is a rehearsal, timed as if there were none), not from when presenting begins, so a title slide left up while the room fills is not counted; each section from when it was first reached, so lateness shows on arrival, and going back moves nothing. Chosen over times written on the slides, wrong whenever a lecture moves, and over reading the schedule off the clock alone, which could not show a late section until it had run past its planned end. Never shown to the room | Section 11 |
| How far through a section, and whether the demo still fits | A section bar over the slide in the presenter view: the section's slide numbers, a progress bar with its demos marked, and, for a demo with `minutes` in its `demo.toml`, the time left for the slides before it (the section's time left less the demo's). Chosen over a row under the timers across the window, which would cost the notes and cues a line, and over adding demo lengths to the plan's minutes, which already include them. Never shown to the room | Section 11 |

### Decided on 18 December 2026

| Question | Decision | Where |
|---|---|---|
| How a phone remote reaches burfdeck | Bluetooth Low Energy, the laptop offering a service through BlueZ over D-Bus and the phone connecting to it. No Wi-Fi and nothing listening beyond the laptop, so the assistant tools' address stays for programs on this computer. Chosen over a web page over Wi-Fi (the motion sensor needs HTTPS, campus Wi-Fi keeps devices apart) and over the assistant tools (a fresh set of tools per call, a wait for the window's answer, and no way to tell the phone the slide changed) | Section 11, [remote.md](remote.md) |
| Where the Bluetooth service runs | One service for the laptop, in the Electron app's main process beside the assistant tools' address, acting on the deck in the window used last as the tools do, and passing each message to that deck's server. Not in each deck's server: there is one server per open deck, and a laptop can offer only one burfdeck service | Section 11 |
| When the Bluetooth service is offered | Whenever a deck is open, so the phone can start presenting. Chosen over only while presenting, a shorter time for anyone nearby to see it, because a phone not allowed can do nothing either way | Section 11, [remote.md](remote.md) |
| What the remote and burfdeck say to each other | A small, stable set of messages of their own, in [remote.md](remote.md), not the messages between burfdeck's own parts, which change with nearly every pull request and include editing pages. JSON for presses and state, framed across Bluetooth packets; binary for the pointer (8 bytes a position) and the slide pictures (a 4-byte header naming the slide and chunk). State is sent the moment it changes, never asked for | [remote.md](remote.md) |
| Which phones may drive a lecture | Only one paired with the laptop over an encrypted link, the pairing confirmed by a six-digit number on both screens (BlueZ's `encrypt-authenticated` flags), and allowed by the presenter in burfdeck's window the first time it connects; allowed phones are remembered in burfdeck's settings. A phone not allowed can press nothing and read nothing | Section 11, [remote.md](remote.md) |
| The pointer's controls | A toggle, not a button held down: tap Pointer on, tap again off. While it is on, the phone changes the dot's size, its trail (none to 2 seconds) and its colour (one of five, red, cobalt, amber, green and white, each ringed in white with a thin dark edge so it shows on any slide) live, and Re-centre takes the phone's orientation as the middle, on the phone alone. The theme gives the starting look, the smallest and largest sizes and the five colours; the phone's changes are presenting-only state, sent as `pointer-style`, remembered by the phone between lectures and by burfdeck only while it is open, never written to a page or any file. Chosen over holding a Laser button down to point (the first design), which keeps the thumb on that button and leaves it no way to reach the controls | Section 11, [remote.md](remote.md) |
| Next and previous from the phone | While presenting, exactly what → and ← do: a bullet at a time on a page that builds, and the theme's transition between screens. Chosen over stepping a screen, as the assistant tools' `show_slide` does, which would skip a page's bullets | [remote.md](remote.md) |
| Slide pictures on the phone | Drawn by the measurer when presenting starts, every screen at about 720 pixels wide as a JPEG, and sent ahead in the background, the slide on show and the next few first. Acknowledged every 16 chunks, with at most 48 unacknowledged, the numbers measured to lose nothing. Made once per presentation, since a deck is not edited while presented. Chosen over sending each slide's picture when it comes up, which leaves the phone blank for a second or two | Section 11, [remote.md](remote.md) |
| How a demo's marks look | A step says only what to mark (`mark`, text in the last command's output or on the page, or `mark-page`, a CSS selector) and, if it likes, a `callout`, words for the room. The rest is the theme's `[marks]`, beside the pointer's starting look: a box, underline or highlighter, its thickness and how it comes in, and where callouts go (`margin`, numbered badges with the words stacked in the empty margin, or `under`, a bubble under the newest mark). Two mark colours, one for dark backgrounds and one for light, each surface using the one that stands out more, because the design's amber suits a dark terminal and vanishes on a cream terminal or a white page. Chosen over a colour or style per step, which would let every demo mark things differently | [file-formats.md](file-formats.md), sections 5 and 9 |
| Where marks are drawn | The pointer, a demo's mark steps and lines drawn from the phone are drawn by each surface: the presenting windows over what they show, a script inside the demo browser's page over the page. A demo's mark is fixed to what it marks and moves when it scrolls; the pointer and lines drawn from the phone, which mark nothing in particular, are fixed to the screen, and the lines go when what is under them moves. Never in a page, a file or an export; how they look is the theme's. Chosen over a see-through window over everything, which the desktop may put underneath, which knows only screen pixels, and which the room's copy of the demo browser would not show | Section 11 |
| Drawing from the phone | Press and hold Pointer while it is on, for a quarter of a second, to draw; let go to end the line. Held while the pointer is off, it only turns the pointer on. While the pointer is on, holding volume up draws too, at once, and its press does not change the volume; with the pointer off, the volume keys keep their own job. Both held together make one line. Chosen because holding a thumb on the screen while aiming is hard for large hands, and a side key leaves the grip steady. Lines in the pointer's colour, a quarter of the dot's width, over a faint dark edge, in both presenting windows, in the demo browser's page and on the phone's copy of the slide. They stay until the phone's Clear, another slide or screen, another demo step, or what is under them moving (a terminal's lines, a page scrolling); they do not fade. Chosen over lines that fade, which vanish while the presenter is still talking about them, and over lines left in place when the slide or page moves, which would then circle the wrong thing | Section 11, [remote.md](remote.md) |
| The phone app | Android, Kotlin with Jetpack Compose and the Gradle wrapper, in `apps/android/`, for Android 13 and later, installed from the APK attached to each release. Taps on the screen only, not the volume keys, except volume up drawing while the pointer is on. The pointer is turned on and off with a tap, and moved by the game rotation vector (gyroscope and accelerometer, no compass). No iPhone app; the web remote through the assistant tools keeps working for any phone | Section 11 |
| How the phone aims the pointer | Chosen on 18 December 2026, on a phone. Across counts two motions one for one: the swing of the phone's top (top to the right, dot to the right) and its twist about its own long axis (right edge up, dot to the left). Down is how high the top points. About 20 degrees either way reaches the edge. Chosen over the turn about the upright alone (the first version), which a presenter twisting the wrist felt at under half strength and the other way round, and over the twist the other way, which tried on the phone did not draw as the hand expected. Its cost: a motion that is both a twist and a swing moves the dot more the more steeply the phone points, without limit straight up | Section 11, [remote.md](remote.md) |
| How an assistant learns to write a deck | The tools send server instructions when an assistant connects (the rules and the routine, about 300 words), and a `read_guide` tool gives the authoring guide, `docs/authoring.md`, a section at a time, split at its headings; the same guides are MCP resources, and `new_deck` and `review_deck` are prompts. The guide's text is built into the app for the AppImage. A test reads every example in the guide as burfdeck does. Chosen over a long briefing with everything in it, which every session would pay for, and over resources alone, which not every assistant reads (#256) | Section 12, [assistant.md](assistant.md) |

### Still open

- **The exact fields** of the deck file, theme file and layout file. The
  first version is written down in [file-formats.md](file-formats.md) (4
  December 2026). It is expected to change while the engine and the burfdeck
  theme are built, because making a real theme is what shows which fields are
  needed.
- **Whether a lone picture should move into the figure box automatically.**
  Rejected for now; see section 13.
- **More transitions.** A theme can choose none, fade, push, or a film's
  wipe, clock wipe or iris, and builds appear, fade, rise or fly in from the
  left (both built 10 December 2026).
  Others are added when a lecture needs them.
- **Whether lines drawn from the phone fade after a few seconds or stay until
  cleared.** Decided when drawing is planned; if both are wanted, it is a theme
  setting.
- **Whether a clip can loop, or start by itself.** Not in the design of 10
  December 2026: every clip starts on →. Added if a lecture needs it, as a
  setting on the clip, not the page.

## 17. Words used here

| Word | Meaning |
|---|---|
| Project | One git repository holding layouts, themes and presentations |
| Deck | One presentation: a folder with a deck file, pages and images |
| Page | One markdown file. What the author writes |
| Screen | What the audience sees. One page becomes one or more screens |
| Layout | A named arrangement of boxes for one canvas shape |
| Layout set | All the layouts for one canvas shape, such as a 1920 by 1080 screen or A4 upright |
| Box | A region of a layout that takes content |
| Role | What kind of content a box holds: title, body, caption, figure, quote, code |
| Theme | The layout sets it supports, the styling for every role with per-layout overrides, looks, page types, backgrounds and fonts |
| Look | A set of style overrides the theme applies across all its layouts, such as dark or whimsy. Never moves boxes |
| Page type | A named layout plus a look, with a style for each layout set, such as `two-columns-dark`. The only thing a page chooses |
| Safe area | The part of the slide a theme's background leaves free for content |
| Spill | Content continuing onto a new screen when its box is full at the smallest size |
| Demo | A Docker image built from a folder in the deck's `demos/`, shown as a terminal in place of a slide while presenting |
| Demo browser | Google Chrome, with a profile of burfdeck's own, opened by a demo's browser step on the presenter's screen; the room sees a copy |
| Build | One thing → shows while presenting before it moves to the next screen: a top-level bullet, with its sub-bullets, on a page with `build: true`, or a video or sound clip on any page |
| Step | One command in a demo's `demo.toml`, put on the terminal's input line for the author to run, or a web page to open in the demo browser |
| Remote | burfdeck's Android app, which drives a lecture over Bluetooth and shows the presenter each slide, its notes and the demo's steps |
| Mark | Something drawn over what the room sees while presenting, never in a file: the pointer, a demo's planned highlight, a line drawn from the phone |
