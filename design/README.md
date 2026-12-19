# The design, exported from Penpot

Where do the burfdeck theme's colours, fonts and sizes come from, and how do I change them?

They are decided in Penpot, in the "Logo" file of the BurfDeck project, and exported into this
folder. The burfdeck theme (`examples/themes/burfdeck/theme.toml`) is made from these files by
`pnpm theme`, so the theme and the design cannot drift apart. A test fails if they ever differ.

## What is here

| File | What it is |
|---|---|
| `tokens/` | The design tokens: 8 token sets, 279 tokens, in Penpot's own multi-file export layout. One JSON file per set, in the W3C design-tokens shape (`$value`, `$type`); a set called `look/dark` is `look/dark.json`. `$themes.json` holds the 5 token themes (App Light and Dark; Look Default, Dark and Accent), and `$metadata.json` the sets' order. The folder can be imported back into Penpot as it is |
| `title-art.svg` | The title layout's card stack, as Penpot exports it ("Slide theme" page, "Title art") |
| `deck-mark.svg` | The footer's three-card mark, as Penpot exports it ("Deck mark") |
| `logo/` | The BurfDeck logo, from the "Logo — Final" page: `horizontal-light.svg` and `horizontal-dark.svg` (the app icon beside the word "BurfDeck", 631 by 208), and `stacked-light.svg` and `stacked-dark.svg` (the icon above the word, 404 by 340). "Burf" is ink and "Deck" cobalt on light; cream and light cobalt on dark. Unlike the other files here, these are not Penpot's own export, which the next section explains. The burfdeck-brand theme's footer and title pictures are made the same way (`examples/themes/burfdeck-brand/`) |
| `app-icon.svg`, `app-icon-small.svg` | The app's icon, as Penpot exports them from the "Logo — Final" page: the "App icon" component (a cobalt tile with three cream slides and the JPB mark), and its "Favicon" variant (one back slide, the mark larger) for small sizes, where three slides would blur. `pnpm icons` makes the app's taskbar and AppImage icons from them (issue 154), and the phone remote's launcher icon from `app-icon.svg` (issue 233). The phone's is an adaptive icon, as on the "Phone / App icon (adaptive)" board on the "Phone remote" page: the tile's cobalt as one layer, and the slides and mark on another, at 0.69 of their size so a round, squircle or square launcher never cuts them; plus a one-colour layer for themed icons, the slides as one shape with the mark cut out and a thin gap round the two front slides. These are Android vector drawables written from the SVG's shapes (`packages/design/src/android-icon.ts`), not pictures |
| `layouts/` | The paper and phone layout sets, from the "Layouts" page: the eight layouts drawn for A4 upright (`paper/`, 794 by 1123) and for a phone held upright (`phone/`, 390 by 844), with the same layout and box names as the presentation set. Each is a wireframe: every box outlined, with its name, its role and what happens when its content is too big (shrink, spill, or a picture scaled). Every paper layout has a `notes` box at the foot of the sheet (stacked, it follows straight after the content); on a phone everything is one column. Each board is a picture (`.png`, at twice its size) and its measurements (`.json`), as for `app/`. The layout files for these sets are built from them (issues 39 and 40). `paper/stacked-sheet` shows how a handout that stacks puts several pages on one sheet: each page only as tall as its content, under a header line of its slide label and a thin rule, with the label's type and the rule's weight as tokens (`type.paper.block-label`, `paper.block.rule`, the rule's colour being the look's `slide.rule`). `paper/stacked-sheet-spec` is the note beside it, spelling out the rules (issue 129). `phone/scrolling-column` shows the phone's continuous column (`stack = "scroll"`): each page a PDF page of its own height under the same header line, its type and rule as tokens (`type.phone.block-label`, `phone.block.rule`), with no sheets and no footer; a title page is a whole screen, and a dark page sits on a panel only 8 past the margins. `phone/scrolling-column-spec` is its note (issue 136) |
| `app/` | The app's screens and components, from the "App screens" and "App components" pages: the main window in dark and light, the presenter view, and the boards of icons, buttons, fit feedback, and navigation and overlays. Then seven more screens, each in dark and light (`-dark` and `-light`): no project open, opening a project, the problems panel, the export dialog, settings, the engine restarting, and nvim missing. Each board is a picture (`.png`, at twice its size) and its measurements (`.json`): every part's position, size, colours, corners, shadows and text styles, nested as in Penpot. The icons are an SVG too. The app's panels are built from these, so their issues need no Penpot |

The token sets are `primitives` (the raw colours), `app/light` and `app/dark` (the app's own
screens), `look/default`, `look/dark` and `look/accent` (a slide's palette in each look), `type`
(fonts, and the size steps of every kind of text), and `space & shape` (the safe area, gaps and
corner rounding). The sizes, safe area and gaps come once for each layout set: `size.slide.*` and
`slide.*` for presentation, `size.paper.*` and `paper.*` for paper, `size.phone.*` and `phone.*`
for the phone. `pnpm theme` writes all three, the paper and phone ones as the theme's
`[set.paper]` and `[set.phone]`: each set's safe area and gap, and only the sizes of each kind of
text, since fonts, weights and spacing stay as the slides have them. For a set with a
`type.<set>.block-label` token (paper and phone), it also writes `[set.<set>.block-label]`: the label above
each page on a stacked sheet, in that type, and the rule beside it, `<set>.block.rule` thick.

## How the logo files are made

Penpot's SVG export keeps the wordmark as text in Bricolage Grotesque. Anywhere the font is not
installed, such as a browser reading the file, a README on GitHub, or the slides' backgrounds,
which burfdeck draws without the system's fonts, the word comes out in some other font. Penpot's
"flatten" does not help: on text it gives an empty rectangle, not the letters' outlines.

So the files were written by hand from Penpot's numbers. The icon is Penpot's own shapes, copied
from its export (ten shapes: the tile, three cards and the mark's strokes), with the export's
clipping masks left out, because their names would clash when two logos sit in one page. The
word is outlined from the theme's own `BricolageGrotesque.ttf`, laid out as Penpot lays it out:
weight 800, the font's default optical size (12, whatever the size of the text, which is what
Penpot draws), letter spacing of -1.5% of the size, and a line height of 1. At size 84, in the
horizontal logo, the word is then 383 pixels wide, as in Penpot. The outlining used fontTools and
HarfBuzz from Python, in a one-off script that is not in the repository; each file was checked
against Penpot's PNG export of the same board, and they differ only along the letters' edges.

If the logo changes in Penpot, make the files again the same way: the icon's shapes from its SVG
export, the word outlined from the font.

## Changing the theme's colours, fonts or sizes

1. Change the tokens in Penpot.
2. Export them into `design/tokens/`: in Penpot's Tokens panel, export as multiple files, and
   replace this folder's contents. (The files here were first exported through the Penpot
   plugin, in the same layout.)
3. Run `pnpm theme`. It rewrites the part of `theme.toml` between its two marker lines, then
   checks that every text colour of every page type is readable against its background, at
   least 4.5:1 for text and 3:1 for marks such as bullets. It stops with the pairings that are
   too faint.

Everything else in `theme.toml` is written by hand: the font files, the page types, and the
choices the tokens do not hold, such as the title page's kicker taking the title's colour on
the accent look.

## Changing the app's own colours

The app's screens use the `app/light` and `app/dark` token sets, in light or dark as the
system is set. They are not made by `pnpm theme`: they are the block of variables at the top of
`apps/desktop/src/view/view.css`, one a token, each holding its light and its dark colour. After
exporting the tokens again, change that block to match. A test (`apps/desktop/src/colours.test.ts`)
reads both and fails, listing every difference, until they agree.

The pictures are copies of the design. The theme draws its own versions, painted with the look's
colours (`examples/themes/burfdeck/backgrounds/`), so they are not regenerated: if the design's
pictures change, export them again and update the theme's copies to match.
