# Licences of the fonts and pictures burfdeck ships

May every font and picture that ships with burfdeck be given away with an MIT-licensed project?

Yes. This guide lists each one, its licence and where it came from. burfdeck's own code is under
the MIT licence (`LICENSE`). The sample project in `examples/` is copied into the AppImage, and a
person who starts from the sample copies it into their own repository, so everything in it has to
be ours to give away, or come under a licence that lets anyone pass it on.

## Fonts

All three fonts are under the **SIL Open Font Licence 1.1**. That licence lets anyone use, change,
bundle and pass on a font with any software, including software sold for money, on two
conditions: the licence text goes with the font, and a changed font must not use a name the
authors have reserved. None of these three reserves a name, and none has been changed. Each file's
licence text sits beside it, named after it (`BricolageGrotesque-OFL.txt`), and the fonts carry
the same copyright and licence notice inside them.

| Font | File | Copyright | Source |
|---|---|---|---|
| Atkinson Hyperlegible Next, version 2.001 | `examples/themes/burfdeck/fonts/AtkinsonHyperlegibleNext.ttf` | 2020–2024 The Atkinson Hyperlegible Next Project Authors (made by Applied Design Works and Letters from Sweden for the Braille Institute) | github.com/googlefonts/atkinson-hyperlegible-next |
| Atkinson Hyperlegible Mono, version 2.001 | `examples/themes/burfdeck/fonts/AtkinsonHyperlegibleMono.ttf` | 2020–2024 The Atkinson Hyperlegible Mono Project Authors (the same makers) | github.com/googlefonts/atkinson-hyperlegible-next-mono |
| Bricolage Grotesque, version 1.001 | `examples/themes/burfdeck/fonts/BricolageGrotesque.ttf` | 2022 The Bricolage Grotesque Project Authors (Mathieu Triay, Atelier Triay) | github.com/ateliertriay/bricolage |

The engine keeps its own copies of two of them, byte for byte the same files, each with its
licence text beside it:

| Font | File |
|---|---|
| Atkinson Hyperlegible Next | `packages/engine/src/fonts/AtkinsonHyperlegibleNext.ttf` |
| Bricolage Grotesque | `packages/engine/src/fonts/BricolageGrotesque.ttf` |

Those copies are what the engine's tests measure with, and the app bundles them into its window
for a deck that has no theme yet. The build copies the font files under new names and does not
copy the text files, so the AppImage carries their two licence texts separately, in its
`resources/licences/fonts/` folder (`apps/desktop/electron-builder.yml`). The theme's fonts need
nothing extra: the AppImage copies the whole theme folder, licence texts included.

The Android remote (`apps/android/`) carries its own copies of all three, byte for byte the same
files, under the names Android requires (small letters and underscores):

| Font | File |
|---|---|
| Atkinson Hyperlegible Next | `apps/android/app/src/main/res/font/atkinson_hyperlegible_next.ttf` |
| Atkinson Hyperlegible Mono | `apps/android/app/src/main/res/font/atkinson_hyperlegible_mono.ttf` |
| Bricolage Grotesque | `apps/android/app/src/main/res/font/bricolage_grotesque.ttf` |

Android allows only fonts in an app's font folder, so their licence texts go in the app's
`assets/licences/` folder instead (`AtkinsonHyperlegibleNext-OFL.txt` and so on), which Android
packs into the app with the fonts. The phone shows them in no screen yet; they travel inside the
app, as the licence asks.

## Pictures

Every picture in the sample was made for burfdeck, so it is under the MIT licence with the code.

| Picture | File | What it is |
|---|---|---|
| Deck mark | `examples/themes/burfdeck/backgrounds/deck-mark.svg` | The small burfdeck mark in a slide's footer, drawn in the Penpot design |
| Title cards | `examples/themes/burfdeck/backgrounds/title-cards.svg` | The stack of cards in the corner of a title page in the accent look, drawn in the Penpot design |
| No background | `examples/themes/burfdeck/backgrounds/none.svg` | An empty picture, for a look with no background |
| Footer logo | `examples/themes/burfdeck-brand/backgrounds/footer-logo.svg` | The BurfDeck logo (its icon and wordmark) in the footer of the burfdeck-brand theme, made from the Penpot design (`design/logo/`) |
| Title logo | `examples/themes/burfdeck-brand/backgrounds/title-logo.svg` | The title page's cobalt-to-violet gradient and stack of cards, with the BurfDeck logo on the front card, for the burfdeck-brand theme |
| Accent gradient | `examples/themes/burfdeck-brand/backgrounds/gradient-accent.svg` | The burfdeck-brand theme's accent look: cobalt into violet, with a coral glow |
| Dark glow | `examples/themes/burfdeck-brand/backgrounds/glow-dark.svg` | The burfdeck-brand theme's dark look: deep navy with a cobalt and a coral glow |
| Side B | `examples/themes/burfdeck-brand/backgrounds/side-b.svg` | The B of the BurfDeck mark, drawn huge down the right edge of the burfdeck-brand theme's text-only pages, as the lectures' theme draws it |
| Corner glow | `examples/themes/burfdeck-brand/backgrounds/corner-glow.svg` | The burfdeck-brand theme's cream pages: a soft glow in one corner and a coral bar over the title |
| Agent work | `examples/mcp-lecture/images/deckhands-agent-work.svg` | A drawing of an agent-work screen: a week of tasks, and what each cost |
| Meeting recording | `examples/mcp-lecture/images/deckhands-meeting-recording.svg` | A drawing of a recorded call with two people and two AI agents |
| Meeting on a phone | `examples/mcp-lecture/images/deckhands-meeting-phone.svg` | A drawing of the same call on a phone |
| The app | `examples/what-is-burfdeck/images/the-app.png` | A screenshot of burfdeck's own window, open on its own "What is BurfDeck?" deck |
| Fit, then spill | `examples/what-is-burfdeck/images/fit-then-spill.png` | Four slides exported by burfdeck from a made-up page at three lengths, labelled in Atkinson Hyperlegible Next |
| A demo on two screens | `examples/what-is-burfdeck/images/demo-two-screens.png` | Two screenshots of burfdeck presenting a live demo of the Git lecture's history: the room's screen, and the presenter view with the demo's steps |
| A deck in git, shown live | `examples/what-is-burfdeck/images/demo-deck-in-git.png` | A screenshot of the same demo's terminal, in place of the slide |
| One deck, three shapes | `examples/what-is-burfdeck/images/one-deck-three-shapes.png` | Two of the deck's own pages exported by burfdeck as a slide, an A4 handout sheet and a phone column, labelled the same way |
| A picture | `examples/getting-started/images/a-picture.svg` | A drawing of a slide with text beside a picture, for the walk-through's page on pictures |

The three lecture drawings stand in for screenshots of the DeckHands product, which were not ours
to give away: one showed real people's faces and names. A course logo was dropped for the same
reason. Neither was ever published in burfdeck's public repository. The
drawings keep the screenshots' shapes, two wide and one as tall as a phone, so the pages they sit
on are laid out as before, and they hold no words, so they look the same on every computer. The
logo was simply removed: the title page's layout has no picture box, so it had never been drawn.

The five PNGs of "What is BurfDeck?" are burfdeck's own output, made from the sample's theme and
its fonts, whose licence allows pictures drawn with them to be shared freely. Their text is ours.

The logo's wordmark is set in Bricolage Grotesque, the burfdeck theme's title font, under the Open
Font Licence (above). The logo files hold the letters as outlines rather than as text in the font,
and the licence allows that: what is drawn with an OFL font may be shared under any licence.

The lecture's text is its author's own, and is shared under the MIT licence with the rest of the
repository.

The pictures in `design/` are exports of burfdeck's own Penpot design, kept as references for
the people building it (`design/README.md`). They are not shipped in the AppImage.

## Adding a font or picture

Add only what may be passed on with an MIT project: something made for burfdeck, or something
under a licence such as the Open Font Licence, CC0 or CC BY that allows it, with any credit the
licence asks for. Put a font's licence text beside it, named after the font file. Then add a row
to the tables above. A test reads this guide and fails when a font or picture in `examples/` or
in the engine's fonts is missing from it, or a font has no licence text beside it
(`packages/format/src/licences.test.ts`).
