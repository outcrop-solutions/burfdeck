# burfdeck

Presentation software for people who work in a text editor and git. You write slides in markdown,
one file per page, in nvim. A theme decides every font, size and colour. Text that is too long
shrinks, then spills onto a second screen by itself. The same pages become slides, A4 handouts or
a copy to read on a phone, and you present them with no internet.

This page takes you from nothing to a first deck of your own in about ten minutes. The design
behind it, and why each choice was made, is in [docs/project-summary.md](docs/project-summary.md).

## 1. What you need

- **Linux.** burfdeck is Linux only for now.
- **nvim 0.9 or newer** on your path (`nvim --version`). burfdeck edits your pages in its own nvim
  panel. It starts nvim with its own small settings, so your nvim configuration is left alone.

## 2. Get the app

burfdeck is one file, an AppImage. Each version is published on the repository's
[Releases page](https://github.com/outcrop-solutions/burfdeck/releases): download
`burfdeck-<version>.AppImage`, make it executable and run it. It needs only nvim.

```sh
chmod +x burfdeck-*.AppImage && ./burfdeck-*.AppImage
```

Beside each AppImage is a `.sha256` file; `sha256sum -c burfdeck-<version>.AppImage.sha256` checks
the download arrived whole.

To drive a lecture from an Android phone (13 or newer), over Bluetooth, the same page carries the
phone app, `burfdeck-remote-<version>.apk`. Open it on the phone to install it;
[docs/remote.md](docs/remote.md), "Installing the app", says more.

You can also make the AppImage yourself from this repository, or run the app straight from it. Both need Node 24 or newer, pnpm, and what it takes to
compile a small native part: make, a C++ compiler and Python.

```sh
git clone https://github.com/outcrop-solutions/burfdeck.git
cd burfdeck
pnpm install
```

Then either:

- **Make the AppImage** (needs Docker): `pnpm appimage`. It is written to
  `apps/desktop/dist/release/`. Copy it wherever you like, make it executable and run it:
  `chmod +x burfdeck-*.AppImage && ./burfdeck-*.AppImage`. From then on it needs only nvim.
- **Or run it from here:** `pnpm test:install` once, which downloads the Electron the app runs in,
  and then `pnpm app` each time.

## 3. Start from the sample

The app opens on a start screen. Choose **Start from the sample**, then a folder, such as your
home folder. burfdeck copies the sample there as `burfdeck-sample/` and opens its walk-through,
"Getting started with BurfDeck": 23 pages, most asking you to try one thing, on the page itself.
It takes about ten minutes, and covers everything below.

The sample holds two more decks: "What is BurfDeck?", a talk on why burfdeck works the way it does,
and a real lecture, "MCP: how AI assistants get hands", 35 pages long. Look around:

- **nvim is on the left, the slide on the right.** Move the cursor and the slide follows it. Type
  and the slide changes as you type, before you save. It works the other way too: move to another
  page in the window, with the arrow keys or the filmstrip, and nvim opens that page.
- **Move between them without the mouse.** In nvim, Ctrl W then → gives the keyboard to the slide,
  where ← and → turn the pages; Ctrl W then ← goes back to nvim. A frame shows which side has the
  keyboard, with a reminder of its keys.
- **Try making a page too long.** Paste a few more bullets into a page. The text steps down a size
  at a time, and when the smallest size no longer fits, the page spills onto a second screen
  titled "(continued)". Delete them and it flows back. The extra screen is never written into your
  file: git only ever sees what you typed.
- **The switcher above the slide** shows the same deck as slides, as A4 handouts with the speaker
  notes, or as a column to read on a phone.
- **The fit report** says how each page fitted, and nvim marks anything that needs your attention
  on its line.

## 4. Make your own deck

A burfdeck project is a folder holding `layouts/` and `themes/`, and any number of decks beside
them. `burfdeck-sample/` is one already, so your own deck can go right next to the sample's decks:

```
burfdeck-sample/
  layouts/          # where each kind of page puts its title, text and pictures
  themes/burfdeck/  # the fonts, sizes, colours and backgrounds
  getting-started/  # the walk-through
  what-is-burfdeck/ # why burfdeck works the way it does
  mcp-lecture/      # the sample lecture
  my-talk/          # your deck: make this folder
    deck.toml
    pages/
      title.md
      why.md
```

`my-talk/deck.toml` names the deck, its theme and its pages, in order:

```toml
# my-talk/deck.toml
title = "My first talk"
theme = "burfdeck"
footer = "My first talk"

pages = [
  "title",
  "why",
]
```

Each page is one markdown file in `pages/`. Its first lines name its **page type**, and that is all
a page ever says about how it looks. `my-talk/pages/title.md`:

```markdown
---
type: title-accent
---
# My first talk

::: subtitle
Your name · 9 December 2026
:::
```

`my-talk/pages/why.md`:

```markdown
---
type: title-body
---
# Why this matters

- The first thing to say
- The second thing to say
  - A detail under it

::: notes
What to say out loud. Speaker notes show in the presenter view and on handouts, never on a slide.
:::
```

Now open it: click the burfdeck mark at the left of the title bar to go back to the start screen,
choose **Open a deck or project…**, and pick `my-talk/`.

The burfdeck theme has 13 page types: `title`, `section`, `title-body`, `two-columns`, `text-image`,
`full-image`, `quote` and `code`, and darker or brighter versions of some: `title-accent`,
`section-dark`, `title-body-dark`, `title-body-accent` and `quote-dark`. A page without a type is
`title-body`. Inside a page, `::: name` … `:::` puts text in a box of its layout (a `figure`, a
`caption`, a `callout`), a line of `---` starts a new screen, and pictures are ordinary markdown
pictures saved in the deck's folder. [docs/file-formats.md](docs/file-formats.md) lists every field
of every file.

## 5. Write, present, export

- **Add a page:** Ctrl K, type the new page's name, and choose "New page". burfdeck writes the file
  and adds one line to `pages` in `deck.toml`, after the page on show. Ctrl K also opens any page,
  `deck.toml`, the theme or a layout in nvim.
- **Present:** P presents from the page on show, full screen. With a second display plugged in, the
  presenter view (the next screen, your notes and timers) opens on the screen the burfdeck window
  is on, and the slides go to the other one, whichever your system calls primary. → or Space moves
  on, ← goes back, B blanks the screen, Esc ends. Shift P presents the slides alone; Ctrl P, with
  the presenter view even on one screen, over the slides, to rehearse at a desk.

  A tiling script (Karousel on KDE, for example) places every new window itself, and can send
  both windows to the same screen. Tell it to leave burfdeck's two presenting windows floating.
  In Karousel's settings, add this to its window rules:

  ```json
  { "caption": "burfdeck · (presenting|presenter view)", "tile": false }
  ```
- **Export:** the Export button in the title bar makes a PDF or pictures of the deck as slides,
  handouts or the phone column, into an `exports/` folder beside the deck that keeps itself out of
  git.
- **Keep it in git:** `git init` in `burfdeck-sample/` and commit. Every file is plain text or a
  font or picture you chose, so an old commit is the talk exactly as you gave it.

## What makes it different

- **Text that fits or spills by itself.** Other markdown slide tools either cut long text off or
  leave the splitting to you.
- **No one-off layouts.** Every page uses a named page type. If none suits, you add a layout to the
  project, and it works with every theme.
- **Layouts and themes are separate.** A layout places boxes and says what each holds. A theme
  styles those kinds of content, in every layout.
- **Everything is text in one repository.** Pages, layouts, themes and fonts. Presenting never
  needs the network: fonts and pictures come from your files, never from the web.
- **An AI assistant can check its own work.** It can list the page types, get a report of how each
  page fitted, and look at a picture of any screen. [docs/assistant.md](docs/assistant.md) shows
  how to connect Claude Code.

## More

- [examples/README.md](examples/README.md): what the sample holds.
- [docs/file-formats.md](docs/file-formats.md): every field of the deck, theme, layout and page
  files.
- [docs/project-summary.md](docs/project-summary.md): the design, and the reasons for it.
- [docs/assistant.md](docs/assistant.md): the assistant tools.
- [CLAUDE.md](CLAUDE.md): working on burfdeck itself, with every build, test and run command.
- [CONTRIBUTING.md](CONTRIBUTING.md): reporting a bug, and how a change you send reaches a
  release. [SECURITY.md](SECURITY.md): reporting a security problem privately.

## Licence

MIT. See [LICENSE](LICENSE). The fonts shipped with the burfdeck theme keep their own licence, the
SIL Open Font Licence; [docs/licences.md](docs/licences.md) lists every font and picture shipped.
