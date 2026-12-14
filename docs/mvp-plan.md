# burfdeck MVP plan

What has to be built for a first version someone else can try, in what order,
and how we know each part is done?

Written 4 December 2026. The design it builds is in
[project-summary.md](project-summary.md); this document does not repeat it.

## Contents

1. [What the MVP is](#1-what-the-mvp-is)
2. [What is in and what is not](#2-what-is-in-and-what-is-not)
3. [How the code is split](#3-how-the-code-is-split)
4. [The milestones](#4-the-milestones)
5. [Design work alongside the code](#5-design-work-alongside-the-code)
6. [How it is tested](#6-how-it-is-tested)
7. [Risks](#7-risks)
8. [Decisions still needed](#8-decisions-still-needed)

## 1. What the MVP is

A **shareable demo**: someone other than the author downloads burfdeck, opens
the sample lecture, and sees the whole idea work. Decided on 4 December 2026,
along with the scope below.

It is done when all of these are true:

1. It installs on Linux from a downloaded AppImage and opens the sample project
   with no other setup than having nvim installed.
2. Editing a page in the app's nvim panel shows the slide fit, shrink and spill
   as you type, within about a tenth of a second.
3. The switcher shows any page as presentation, paper or phone.
4. The deck presents full screen, with a presenter view on a second screen,
   with the network switched off.
5. The deck exports as a PDF of slides, a PDF of A4 handouts, and PNGs.
6. An assistant connected over MCP can list the page types, check the deck,
   look at a slide, and fix a page the report flagged.
7. A newcomer can start a new deck from the sample by following the README, in
   about ten minutes.

## 2. What is in and what is not

**In:**

- The fit-then-spill engine with the five keep-together rules and the
  "(continued)" title.
- The full theme model: roles, per-layout overrides, looks, page types, and
  the checks that go with them.
- Three layout sets, presentation, paper and phone, each with the eight
  starter layouts, and the switcher between them.
- One finished theme, "burfdeck", built from the Penpot design system.
- The Electron app: nvim panel, slide panel, fit report, problems, filmstrip,
  status bar, presenter view.
- Export to PDF and PNG for any layout set.
- The MCP tools `list_page_types`, `check_deck` and `render_slide`.
- A sample project: one real lecture, written with the tool.
- A Linux AppImage.

**Not in:**

- Transitions and bullets that appear one at a time. Designed afterwards, with video and sound
  (summary, section 11, "Transitions, builds, video and sound").
- Charts drawn from data. Charts are pictures.
- Sharing themes between projects.
- `render_overview`. It is useful but `render_slide` covers the demo.
- Any editor other than nvim getting live keystrokes. Other editors work, but
  the view updates only when the file is saved.
- Writing to git. The app shows the branch and what changed; committing is done
  the usual way.
- A theme editor. Themes are written as text and checked in the app.
- Auto-update, accounts, anything online.

## 3. How the code is split

One TypeScript repository with pnpm workspaces. Proposed packages:

| Package | Does | Runs in |
|---|---|---|
| `format` | Reads deck, theme and layout files and page markdown. Checks them. Works out each box's final style using the four-step order | Node and Chromium |
| `engine` | Places boxes, measures text, steps sizes down, splits pages into screens | Chromium only |
| `server` | Watches the files, takes keystrokes from nvim, runs the engine, serves screens and reports | Node |
| `mcp` | The assistant tools, talking to the server | Node |
| `nvim` | A small Lua plugin: sends the buffer as you type, shows the server's warnings on their lines, follows the cursor | nvim |
| `desktop` | The Electron app | Electron |

Three choices follow from the design:

- **`format` is shared.** Your notes require that the code that reads a page
  exists once. The server uses it to check files; the engine uses it to lay
  them out.
- **The split rules are a plain function.** The engine measures each item's
  height in Chromium, then hands the list of heights to a function that picks
  the screens. That function has no browser in it, so the rules in section 4 of
  the summary can be tested quickly and thoroughly.
- **Electron's Chromium is the only one that measures.** From milestone 2 on,
  the live view, the exports and the assistant's pictures all come from the
  same Electron build. Without the app open, the server starts Electron with no
  window to do the measuring. A browser tab can still show the slides, but it
  never decides where they split.

The libraries, confirmed on 4 December 2026 (issue 2) at their current
versions, all still maintained:

| For | Library | Version |
|---|---|---|
| Pages | unified, remark-parse, remark-gfm (tables) | 11, 11, 4 |
| Deck, theme and layout files | smol-toml | 1.9 |
| Page front matter | yaml | 2.9 |
| The server's connections to the window and nvim | ws | 8 |
| The nvim panel | @xterm/xterm, node-pty | 6, 1.1 |
| The assistant tools | @modelcontextprotocol/sdk | 1.32 |
| The app and its installer | electron, electron-builder | 45, 26 |
| Tests | Vitest, @playwright/test | 5, 1.65 |
| Checks | TypeScript, ESLint, typescript-eslint | 6.0, 10, 8.74 |

remark keeps every item's line number, which the warnings and cursor following
need. unified and remark change rarely because they are stable, not because they
are abandoned.

**The `:::` boxes are found by `format` itself, not by remark-directive** (issue
7). remark-directive reads `::: figure`, with the space Pandoc and burfdeck
write, as an ordinary paragraph; it only accepts `:::figure`. Boxes are flat and
open and close on lines of their own, so a short line scanner finds them, and
remark reads the markdown inside each.

**TypeScript is pinned to 6.0, not the current 7.0.** typescript-eslint, which
lets ESLint read types, works only with TypeScript below 6.1: it calls
TypeScript's JavaScript API, which the native 7.0 rewrite does not offer yet.
Move to 7 when typescript-eslint supports it.

Only the checking tools are installed so far. Each package adds its own
libraries in the issue that first uses them, so nothing is downloaded before it
is needed; Electron in particular arrives with the bare window in M2.

## 4. The milestones

Each milestone ends with something that can be tried. Sizes are relative:
S is days, M is about a week or two, L is longer.

```
M0 setup ─ M1 engine ─ M2 live loop ─ M3 theme model ─┬─ M4 layout sets ─┐
                                                      ├─ M5 present/export┤
                                                      └─ M6 assistant ────┴─ M7 app ─ M8 demo
design track (section 5):  D1 paper and phone layouts (before M4) · D2 app details (before M7)
```

M4, M5 and M6 all depend on M3 but not on each other, so they can run in any
order or side by side.

### M0 · Setup (S)

- The repository layout above, pnpm workspaces, TypeScript settings, Vitest,
  linting, and CI running the tests on every push.
- The MIT `LICENSE` file (added 4 December 2026).
- A first written version of the four file formats: deck file, theme file,
  layout file, page front matter. It starts from the proposals in Penpot and
  is expected to change in M1 and M3.
- The sample project skeleton, with the real lecture that M1 will be judged on.

**Done when:** CI is green on an empty package of each kind, and the file
formats are written down in `docs/`.

### M1 · The engine: fit and spill (L)

The part that might not work, so it comes first. One layout set
(presentation), one layout (`title-body`), one look.

- Read a page: title, `:::` boxes, the body, `---` breaks, notes.
- Turn a layout file into a CSS grid inside the safe area.
- Fit the body: try each size step, measure, step down.
- Split: fewest screens, then even by height, then one size on every screen.
- The keep-together rules: items never split, sub-bullets stay with their
  parent and repeat it, headings never end a screen, `---` is fixed, an item
  too big for any screen is reported.
- The "(continued)" title, sized for the longer version on every screen.
- The title shrinks within its steps, then reports.

**Done when:** the real lecture goes through, the author judges the splits
right, and the split function has tests for every rule. The rules are expected
to change here; the summary is updated when they do.

### M2 · The live loop (M)

- The server: watches the project, keeps pages in memory, refits the page being
  edited and sends new screens to the view.
- The nvim plugin: sends the buffer on every change, shows warnings on their
  lines, and tells the view which page and screen the cursor is in.
- A bare Electron window that shows the current page's screens. No panels yet.
- Saving from any other editor, or an assistant editing a file, updates the view
  too, through the file watcher.

**Done when:** typing in nvim updates the slide within about a tenth of a
second on one page, measured, and the jump when a page spills has been tried
and judged acceptable (risk in section 14 of the summary).

### M3 · The theme model and the burfdeck theme (L)

- All eight presentation layouts, including `continues-as`.
- Role styles, per-layout overrides, looks with their own per-layout overrides,
  page types, and the four-step order, all read for the layout set in use.
- Backgrounds with their own safe area (the title card art), footers, screen
  numbers counting screens, the "(continued)" word from the deck file.
- Fonts loaded from the theme folder only, never from the system.
- All the checks: unknown box, empty required box, second title, unknown page
  type, anything else in the front matter.
- The burfdeck theme as files: values exported from the Penpot tokens, fonts,
  backgrounds as SVG painted with CSS variables, looks default, dark and accent.

**Done when:** every page type in the theme renders correctly in the
presentation set, and the sample lecture uses at least six of them.

### M4 · Paper and phone (M–L)

Needs D1 from the design track.

- The paper (A4 upright) and phone layout sets, with the same layout and box
  names as presentation, and the paper layouts' `notes` box.
- The theme's styles for each set.
- The compatibility check when a layout is brought into a theme, and page types
  that cannot be chosen until every set has their layout.
- The "cannot be seen in this set" warning.
- The switcher in the view. The fit report follows it.

**Done when:** every page of the sample lecture shows correctly in all three
sets, and a deliberately missing layout produces the right messages.

### M5 · Presenting and export (M)

- Full-screen presenting from any screen. Arrow keys move by screen; B blanks
  the screen; G goes to a page; Esc ends.
- Presenter view on a second display: current and next screen, notes, elapsed
  time and clock, progress counted in screens.
- Export to PDF and PNG for any layout set, through Electron's own printing, so
  the pages split exactly as on screen. In the app, the title bar's Export
  button opens a dialog for it; the files go to an `exports/` folder beside the
  deck unless another place is chosen, and that folder keeps itself out of git
  with a `.gitignore` of its own, so the author's repository sees only what
  they wrote.
- The warning for pictures linked from the web.

**Done when:** the sample lecture presents on a projector, or a second monitor,
with the network off, and the paper PDF prints correctly on A4.

### M6 · The assistant tools (M)

- An MCP server with `list_page_types`, `check_deck` and `render_slide`. Each
  takes a layout set.
- Instructions for connecting Claude Code to it.

**Done when:** an assistant given only the tools and the files writes a new
page that fits first time, and fixes a page that `check_deck` flags, without
help.

### M7 · The app (L)

Needs D2 from the design track. Built from the Penpot app screens.

- The two panels: nvim in an embedded terminal, the slide panel with the
  switcher, page type and screen, and the fit report.
- The filmstrip, with spilled pages grouped; the problems list; the status bar
  with git branch and changes, engine state and assistant connection.
- Opening a project, and the screen shown when no project is open.
- Light and dark for the app itself, following the system.

**Done when:** the whole demo in section 1 can be done inside the app, without
a terminal of its own.

### M8 · Ready to share (M)

- The AppImage, built by CI on every push to `main` and published as a release when asked
  (`.github/workflows/appimage.yml`), from the public repository, which each release reaches as
  one commit made by `pnpm promote` (`CLAUDE.md`, "Two repositories").
- The sample project finished and checked in all three sets.
- A README that gets a newcomer from download to their own first deck.
- A check that every font and picture in the sample may be shipped under the
  project's MIT licence, with each font's own licence alongside it.
- A run through the full list in section 1 by someone who did not build it.

**Done when:** every item in section 1 is true.

## 5. Design work alongside the code

These run in Penpot while the code above is being built.

- **D1 · Paper and phone layout sets.** The eight layouts drawn for A4 upright
  and for a phone, with the same names, and the burfdeck theme's sizes for
  each. Needed before M4. Can start any time.
- **D2 · App details not yet drawn.** The problems list as a panel, the
  no-project screen, opening a project, the export dialog, settings, and what
  the app shows when the engine is restarting or nvim is missing. Needed before
  M7.
- **D3 · Theme files from Penpot.** A repeatable way to turn the Penpot tokens
  into the theme file, with a contrast test.
  Needed in M3.

## 6. How it is tested

- **Unit tests** for `format`: reading files, the checks, the four-step style
  order.
- **Unit tests for the split function**, one or more for every rule, using made
  up item heights. This is where most of the behaviour lives.
- **Picture tests**: the sample lecture rendered in Electron and compared with
  approved pictures, so a change that moves a line break is noticed.
- **A speed test**: refitting one page must stay inside the M2 budget.
- **End-to-end tests** of the app with Playwright's Electron support: open the
  sample, type, see the spill, switch sets, export.

## 7. Risks

The risks in section 14 of the summary all still apply. These are new or
larger because of the MVP's scope.

- **Three layout sets triple the layout and theme work.** Mitigation: the code
  treats sets generically from M3, so M4 is mostly layout files and theme
  values; D1 starts early.
- **The embedded terminal.** node-pty is native code and must be rebuilt for
  each Electron version. Mitigation: prove it inside the AppImage in M7's first
  days, not at the end.

  Proven on 7 December 2026 (issue 54). Inside the AppImage, nvim ran in the terminal
  panel, drawn by xterm.js, and answered what it was typed in three places: this
  project's development machine with the author's LazyVim configuration (nvim
  0.12.6, glibc 2.44), and clean Ubuntu 24.04 (glibc 2.39, nvim 0.9.5) and 22.04
  (glibc 2.35, nvim 0.6.1). What it took:

  - **No rebuild for Electron.** node-pty 1.1 compiles against Node's stable
    native interface, so one build runs in Node and in Electron. It has no
    ready-made Linux build, though, so installing it compiles it: contributors need
    make, a C++ compiler and Python, and pnpm has to be told node-pty may run its
    install script.
  - **An old C library for the AppImage.** Compiled code needs a glibc at least as
    new as the one it was compiled against. Compiled on the development machine,
    node-pty needed glibc 2.42 and would not load on Ubuntu 24.04. So packaging
    compiles it again in Debian 11 (glibc 2.31, about what Electron itself needs)
    with Docker, and the result needs glibc 2.28. A third-party package with
    ready-made Linux builds exists (`@lydell/node-pty`), but it is a beta, so it was
    not used.
  - **Keeping the AppImage out of nvim's environment.** An AppImage points the
    library search path into itself; passed on, nvim and everything it starts would
    load the AppImage's libraries. The terminal removes those settings.
  - **Shipping node-pty outside the app's archive.** Its compiled part cannot be
    loaded from inside it, so it is unpacked beside it; its sources and its macOS
    and Windows builds are left out.

  `pnpm appimage` packages it, and `pnpm appimage:prove` repeats the check on a
  clean Ubuntu in Docker. The containers run it headless, unpacked and without
  Chromium's sandbox; the author then ran it by hand on their own desktop, in a
  real window, opened normally with the sandbox on, and nvim ran there too.
- **Electron as the measuring engine without a window.** Starting it hidden for
  exports and the assistant has to be reliable, including on a machine with no
  display running. Mitigation: done in M2, tested in CI.
- **nvim as a requirement.** A demo user without nvim can still edit with
  another editor, but loses the as-you-type view, which is the main point.

## 8. Decisions

Decided on 4 December 2026:

- **Linux only.** The demo ships as an AppImage. macOS and Windows are not
  planned; the author uses only Linux. This removes code signing, and node-pty
  only has to build for one platform.
- **MIT licence.** The fonts in the burfdeck theme are under the SIL Open Font
  License, which allows bundling them with MIT-licensed software. Each font
  keeps its own licence file in the theme folder.
- **"Look" is the name** for a reusable set of overrides such as dark.
- **Paper is A4 upright.**

Decided on 7 December 2026, in D1:

- **The phone canvas is 390 by 844, upright.** 390 is the width a common
  modern phone gives a web page, so text sized for it reads at a normal size on
  most phones.
