# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Four rules that come before everything else

These come from the design in `docs/project-summary.md`. Each was chosen over an obvious
alternative that fails, and the summary says why. If a feature request or a plan drifts against
one of them, stop and ask a person.

**The files are the only source of truth.** Pages, layouts, themes and fonts are plain text and
files in the author's git repository. The app never holds text that is not in a file: an
assistant that wants to change a deck edits the markdown, and the app reflows it as if a person
had typed it. Git must only ever see what the author wrote.

**Computed screens are never written into a page.** When a page spills, the extra screens exist
only in the app. Writing them back into the markdown would mean merging them on every edit and
would fill git with the app's rearranging (summary, section 5).

**Text is measured only by the thing that draws it.** Whether text fits depends on the font, the
wrapping and the renderer, so Electron's own Chromium is the only thing that decides where a page
splits — for the live view, the exports and the assistant's pictures alike. Never estimate text
size in Node or with a different browser (summary, section 11; `docs/mvp-plan.md`, section 3).

**Presenting never needs the network, and pages never override the theme.** Fonts and pictures
come from the repository, never from the web or the system. A page names one page type and
supplies content; it never carries a font, size, colour, position or transition (summary, section
8). Its one other setting, `build: true`, says only that its bullets come in one at a time; how
they come in is the theme's (summary, section 11, "Transitions, builds, video and sound"). The
rule is about the deck: its slides always present offline. A live demo may use the network when
its author says so (`network = true`, or a step that opens a web page), because talking to GitHub
is then what the demo is for; that is the author's choice, not a breach to flag (summary,
section 11, "Demos"). Likewise a deck may let its videos on the web (YouTube) stream while
presenting, with `stream-videos = true` in `deck.toml`: only the presenting windows then reach
the network, and only for those videos; fitting and exports never do (summary, section 11,
"Transitions, builds, video and sound").

## Development Workflow Preferences

**IMPORTANT**: Always read existing code before making suggestions. Provide code examples in a review-friendly format with:

- Clear, complete code examples with proper formatting
- File paths and line number references when relevant
- Step-by-step instructions for manual implementation

## Writing Style

**Write everything in plain language.** This covers chat responses, issue plans, PR
descriptions, commit messages, `docs/*.md` — **and code comments**. Precise, but not
insider-technical.

### The shape

1. **The problem** — in human terms. What was broken, and who it affected.
2. **Why the obvious fix doesn't work** — the constraint that forced a less obvious
   approach. This is the step that carries the reasoning, and the easiest one to skip.
3. **What was done** — including any discovery that made it cheaper or simpler than
   planned.
4. **What it means practically** — outcomes, not file paths.

What makes this land:

- Short paragraphs, not bullet dumps.
- Concrete numbers over "many" and "significant" — "8 layouts, 3 layout sets, 5 keep-together rules".
- Mechanisms described in words, rather than carried by a type name.
- Plain statements about what was **not** done, not verified, or left uncertain.
- An ending about what changes for a person using the software.

### Code comments especially — and why this one matters most

Most of the code here is generated, so **nobody on the team absorbed the reasoning by
writing it**. Engineers joining the product will not have that background.

That changes what a comment has to carry. Someone who writes code themselves internalises
the approaches they tried and rejected, the constraint that forced the shape, and what
breaks if it changes — and then leaves all of it out of the comment, because by then it
feels obvious. Generated code has nobody who went through that, so the comment has to say
it.

**Stay precise; drop the insider verbiage.** Keep real identifiers, type names and genuine
constraints — those are navigable and load-bearing. Drop shorthand that only parses if you
already know the design, and spell out the consequence of getting it wrong.

An issue number is a pointer, not a reason. `#12's cache key` tells a reader nothing; `the
screens worked out for a page are thrown away whenever the page or its theme changes, so a
theme edit never leaves slides split at the old sizes (#12)` tells them what they need and still
points at the history. The same goes for "for the same reason X does" — state the reason, then
point.

Before (assumes the reader knows the engine):

> Memo keyed on `pageId` only, so a theme hot-reload serves stale `ScreenSet`s.

After (same facts, no insider shorthand):

> Keep the screens worked out for a page only while both the page and its theme are unchanged.
> The cache was first keyed on the page alone; editing the theme then left every page showing
> screens split at the old sizes until the page itself was edited. Putting the theme's version
> in the key is what makes a theme change refit every page.

### The one exception

Code-review findings stay terse and technical. Different audience, different purpose.

When a term of art is genuinely the precise word, use it once and say what it means.

## Project Overview

**burfdeck** is presentation software for people who work in a text editor and git. Slides are
written in markdown, one file per page. A page names a **page type** from the theme — a layout
plus a look such as "dark" — and the theme decides every size, colour and background. Text that
is too long steps down through the theme's sizes and then spills onto a computed second screen,
titled "(continued)". The same pages give slides, A4 handouts or a phone copy, by choosing a
layout set in the app.

**`docs/project-summary.md` is the source of truth for the design**,
**`docs/mvp-plan.md`** for what the first version includes, how the code is split and the order
it is built in, and **`docs/file-formats.md`** for every field of the deck, theme, layout and page
files. When a field changes, change that guide in the same pull request; a test parses its
examples. Read both before planning anything. The designs live in Penpot (the "Logo" file
in the BurfDeck project): the logo, the design system's tokens, the slide theme, the eight
layouts and the app's screens.

The stack, as decided or proposed in those two documents:

- **TypeScript** throughout, in one repository with **pnpm** workspaces
- **Electron** for the app, and its Chromium as the only thing that measures text
- **unified/remark** with remark-directive for pages and their `:::` boxes; **TOML** for deck,
  theme and layout files; **YAML** front matter on pages
- **xterm.js** and **node-pty** for the nvim panel; a small **Lua** plugin for nvim itself
- The official **MCP TypeScript SDK** for the assistant tools
- **Bluetooth Low Energy** through BlueZ over D-Bus for the phone remote, on the laptop's side;
  **Kotlin** with Jetpack Compose, built with **Gradle** (its wrapper), for the Android remote app
- **Vitest** and **Playwright** for tests; **electron-builder** for the Linux AppImage

The library choices are proposals until milestone M0 confirms them.

**Linux only.** The first version ships as an AppImage. The phone remote is an Android app,
installed from the APK attached to each release. The project is MIT licensed; fonts
shipped with a theme keep their own licence files.

## Repository Structure

One pnpm workspace. Each package exists, but holds only a placeholder until its first issue
(`docs/mvp-plan.md`, section 3, says why the code is split this way):

```
packages/format/   # reads deck, theme and layout files and pages; the checks; the four-step
                   # style order. Runs in Node and in Chromium, so the code that reads a page
                   # exists once. Lint forbids Node in its code (its tests may use Node)
packages/engine/   # places boxes, measures text, steps sizes down, splits pages into screens.
                   # Chromium only: browser types, never Node's
packages/server/   # keeps a deck's pages in memory, takes typing from nvim, watches the files, and
                   # sends each refitted page to the window and nvim over a WebSocket. It starts
                   # the measurer and, for `pnpm app`, the window. It also runs a deck's live
                   # demos in Docker and holds their terminals (src/demos.ts), and opens their
                   # web pages in Chrome (src/demo-browser.ts). Node
packages/mcp/      # the assistant tools. Node. Served over stdio by cli.ts, and over HTTP from inside
                   # the app (http.ts, bundled into the app as dist/app/assistant.js)
packages/design/   # turns the design tokens exported from Penpot into the burfdeck theme, and
                   # checks its contrast (`pnpm theme`); makes the phone remote's launcher icon
                   # from the App icon (src/android-icon.ts, run by `pnpm icons`). Node
packages/nvim/     # the Lua plugin (lua/burfdeck/): sends pages as they are typed, shows the
                   # server's warnings on their lines. Its tests run in headless nvim. app/ is
                   # the nvim configuration the app's editor panel runs, with its colour scheme
apps/desktop/      # the Electron app: the window, which draws what the server sends, and the same
                   # app with no window, the measurer, which fits pages for the server
                   # (src/measure.ts). Its page, src/view/, is the only place the app runs the
                   # engine. src/protocol.ts holds every message between the processes.
                   # Started on its own (the AppImage), it shows the no-project screen and runs
                   # the server itself, bundled into it (src/home.ts)
apps/android/      # the Android remote app: Kotlin, Jetpack Compose, the Gradle wrapper. It
                   # drives a lecture over Bluetooth, shows each slide, its notes and the demo's
                   # steps, and points by tilting the phone. Every message it and the laptop pass
                   # is in docs/remote.md, which both sides are built to
design/            # the Penpot design's tokens and pictures, exported (design/README.md)
examples/          # the sample project: a walk-through the app opens first, a talk on why
                   # burfdeck, a real lecture, the burfdeck theme, three layout sets
docs/              # guides: project-summary.md (the design), mvp-plan.md (the first version),
                   # file-formats.md (every field of every file), authoring.md (how to write
                   # a deck; the assistant tools serve it to agents), assistant.md (connecting
                   # Claude Code to the assistant tools), remote.md (the phone remote's
                   # Bluetooth messages), licences.md (every font and
                   # picture shipped, and its licence), work_breakdown.md (issues and the
                   # board)
scripts/           # the shell scripts behind the package scripts, among them release.sh and
                   # promote.sh (making a release), and worktree-setup.sh, which paseo.json runs
                   # in each new worktree
.github/           # issue templates and the checks workflow
.claude/           # agent configuration — see .claude/README.md
```

Unit tests sit next to the code they cover, named `*.test.ts`. The engine's tests run in a real
Chromium, because only the thing that draws text can measure it; picture tests compare against
reference pictures in `__screenshots__/` beside the test. A new or changed picture is written
there on the first run and that run fails: look at the picture, and run again if it is right.
GitHub's Ubuntu machines smooth the edges of letters a little differently from a developer's, so
there (where the CI variable is set) each pixel's colour may differ a little more than here
before a picture fails; `vitest.config.ts` says how much and why, and `pnpm test:ubuntu` runs
the engine's tests the way GitHub does, to check new pictures before a release.
The engine's own tests use Playwright's Chromium; Playwright does not officially support
Arch-based Linux and uses its Ubuntu build there, which works. The app itself measures in
Electron's Chromium, and its tests start the real app, with no display, so they run on a machine
without a screen; Vitest builds the app once before them (`apps/desktop/src/test-setup.ts`).
Electron's Chromium and Playwright's can break a line differently, rarely: on the sample decks,
1 page of 43 got a different size. Where they differ, Electron's is the one that counts.
TypeScript settings shared by
every package are in `tsconfig.base.json`; each package's own `tsconfig.json` adds only where
its code runs. **TypeScript is pinned to 6.0**: ESLint's TypeScript support does not work with
7.0 yet (the comment in `tsconfig.base.json` says why).

## Common Commands

**The package scripts are the one supported way to build, check and test.** CI runs the same scripts, so a check that passes on your
machine passes there. If you need an invocation the scripts don't expose, add a script rather
than typing the raw tool command, so the next person gets the same flags you did.

Node 24 or newer (`.nvmrc`) and pnpm (the version is in `packageManager` in `package.json`).
Run `pnpm install` first: it compiles node-pty, the editor panel's terminal, so it needs make, a
C++ compiler and Python. The nvim test needs nvim 0.9 or newer on the path. Packaging the
AppImage needs Docker; so do the tests of live demos, which are skipped without it. The Android
remote needs a JDK (17 or newer) and the Android SDK (in `~/Android/Sdk`, or named by
`ANDROID_HOME`); without them its tests are skipped with a note, and Gradle downloads its own
libraries on the first build.

**Worktrees made by Paseo are set up for you.** `paseo.json` runs `scripts/worktree-setup.sh`
in each new worktree: it copies `.claude/settings.local.json` from the main checkout and runs
`pnpm install --frozen-lockfile`. For a worktree made by hand, run `sh scripts/worktree-setup.sh`
in it.

| Command | What it does |
|---|---|
| `pnpm check` | Everything CI runs, in CI's order: lint, type check, unit tests, the nvim test, the Android remote's unit tests |
| `pnpm build` | Build every TypeScript package into its `dist/` (`tsc -b`), then the Electron app into `apps/desktop/dist/app/` |
| `pnpm typecheck` | Check types in every package. It builds them too (into `dist/`, which git ignores), because each package is checked against the built types of the packages it uses |
| `pnpm lint` | ESLint, with the rules that read types (an unawaited promise, for example) |
| `pnpm test` | Unit tests (Vitest), files named `*.test.ts` next to the code. The engine's run in Chromium, including picture tests |
| `pnpm test:watch` | The same, rerunning on every save |
| `pnpm test:install` | One-time: download the Chromium the engine's tests run in (Playwright's, into your user cache), and Electron's for the app |
| `pnpm test:ubuntu [vitest arguments]` | Run the engine's tests, picture tests included, as GitHub's machines run them: in Playwright's Ubuntu 24.04 image, at this repository's Playwright version, with CI set, on a copy of the working tree. Use it after making or changing reference pictures, since CI runs only on a promoted release. A failing picture's drawing is kept, and the folder printed. Needs Docker |
| `pnpm test:nvim` | Run the nvim plugin's tests in a bare headless nvim: the smoke test, then the plugin against a stand-in server (`packages/nvim/tests/`). The plugin with the real server is tested by `pnpm test` (`packages/server/src/nvim.test.ts`) |
| `pnpm test:android` | Run the Android remote's unit tests (`apps/android/app/src/test/`) on this computer, with no phone: every message written and read against `docs/remote.md`'s examples, the frames, the pointer packet, the picture chunks and their acks, the one-at-a-time Bluetooth request queue, turning the phone's orientation into the pointer's place and the pace positions and looks are sent at, which screen each state shows and the words on it, and the screens themselves, laid out and tapped under Robolectric (an Android that runs inside the tests' Java machine). Skipped with a note when there is no Android SDK or JDK (`scripts/android.sh`) |
| `pnpm android:screens` | Draw each of the Android remote's screens, dark and light, and its launcher icon cut to a circle, a squircle and a rounded square and as a themed icon (`launcher-icon/`), to a PNG in `apps/android/app/build/screens/` (git ignores it), under Robolectric, at the approved boards' 390 by 844, to compare with the boards by eye. Not part of `pnpm check` |
| `pnpm preview <deck folder>` | Draw every screen of a deck as pictures, with the engine in the tests' Chromium, into `preview/<deck name>/` (git ignores it). Open its `index.html` and flip through with the arrow keys. Each page is drawn in its page type's layout and look, in the deck's theme (with no theme file, in the layout its type names, in the engine's stand-in styles). The folder is emptied first |
| `pnpm serve <deck folder> [page] [--port <port>]` | Run the server on a deck, for nvim: it refits a page as it is typed or saved and sends it to whoever is connected, on port 7330 unless told otherwise. Builds everything first; Ctrl-C stops it |
| `pnpm app [<deck folder>] [page]` | With no deck folder, the app as the AppImage starts: the no-project screen, to open a deck or project, start from a copy of the sample, or pick a recent deck; the app then runs its own server. The mark at the title bar's left, or "Open another deck" in Ctrl K, goes back to that screen, once nvim has asked about unsaved pages. With one, the server with the window: burfdeck's own nvim (`packages/nvim/app/`) on the page asked for (or the deck's first) beside its live slide, one screen at a time, the screen nvim's cursor is in. Quitting nvim closes the window. Without a deck folder given to the window (its tests), the page on show's screens side by side, ← and → to move between pages, following typing in nvim, the nvim cursor (its page, and its screen outlined), and every change to the deck's files. Moving to another page in the window (the arrow keys, the filmstrip, ‹ and ›) takes nvim there too, at the page's title, or at the first line of its last screen when stepping back into it. Saving the theme or a layout, or naming another theme in `deck.toml`, refits every page without a restart. Ctrl K opens any page, `deck.toml`, the theme or a layout in its nvim, or adds a page after the one on show. Ctrl W then → in nvim's normal mode gives the keyboard to the slide, and Ctrl W then ← on the slide gives it back; a frame and a hint of its keys mark the side that has it, and Ctrl W never closes the window. P presents the deck from the page on show; Shift P (or Shift-click on Present, or "Present the slides only" in Ctrl K) presents the slides alone, full screen on the window's own screen, with no presenter view, for a quick look. A deck with live demos (folders in its `demos/`) gets a Demos button in the title bar, which builds each demo's Docker image and starts its container before presenting, asking in a dialog what the demos need of the presenter (a key file, a passphrase for their setup commands) and running their cleanup; Ctrl K has "Change demo answers", "Sign in in the demo browser" and "Clean up the demos now" (their cleanup and containers, as closing does). A mistake in the theme that still reads (a value out of range) is said in the window and the presenter view, the setting using its default. The title bar's Export button, or "Export…" in Ctrl K, makes a PDF or PNGs of the deck in any layout set, the saved files as `pnpm export` makes them, into an `exports/` folder beside the deck that keeps itself out of git. The switcher above the slide shows the deck in each layout set the theme supports and the project has (presentation, paper and phone in the sample); the filmstrip, the fit report, nvim's warnings and presenting follow it. The window and the start screen are light or dark as the system is set; nvim's panel stays dark. While it is open, with or without a deck, the app serves the assistant tools at `http://127.0.0.1:7331/mcp` (`BURFDECK_MCP_PORT` moves it; `apps/desktop/src/assistant.ts`, `docs/assistant.md`), on the deck in the window used last; if the port is taken, the status bar says so and the app works as usual. Closing the window stops the server |
| `pnpm present <deck folder> [page] [--display <number>] [--presenter \| --slides-only]` | Present the deck: full screen, one screen at a time, on an external display when there is one (or display `<number>`, from 1), with the presenter view (the current and next screens, notes, timers) on the laptop's own display, or the main one. P in `pnpm app` does the same, but the presenter view opens on the display the window is on and the slides on another, whichever is primary (`apps/desktop/src/displays.ts`). On a Wayland desktop the presenting windows run under XWayland, because Wayland ignores where an app asks to put its windows. `--presenter` opens the presenter view with only one display, to rehearse; `--slides-only` never opens it, and puts the slides on the laptop's own display (or display `<number>`). → and Space move on (on a page with `build: true`, a bullet at a time first; between screens, with the theme's `[transition]` in the room's window), ← back, ↑ and ↓ scroll the notes in the presenter view, B blanks, G and a page number go to it, Esc ends; either window drives both. A deck with a timing plan (`[timing]` in `deck.toml`) adds to the presenter view's top bar the section, its time left and how far ahead or behind the lecture is, and T there shows the whole plan. D on a page with demos shows its next demo's terminal in place of the slide: Page Down and Page Up put a step on the input line, Enter runs it (or, on a step that opens a web page, opens it in Chrome on the presenter's screen, with a copy for the room; in Chrome, Page Down, Page Up and Enter still drive the steps, while the arrows, Space and the wheel scroll the page; Ctrl ] in Chrome comes back, leaving Chrome running hidden with its page as it was, and Ctrl Shift B or a `show-browser` step shows it again), Ctrl ] goes back to the slide. Shift ↑ and ↓ (a line) and Shift Page Up and Page Down (a screen), or the mouse wheel, scroll the terminal back in both windows together; typing or a step brings both back to the bottom. V on a screen with a video plays it full screen in place of the slide, K or Space pauses it, Ctrl ] goes back. Drawn from the server's plans, like the window, with no network (a deck with `stream-videos = true` streams its web videos) |
| `pnpm theme` | Write the part of the burfdeck theme (`examples/themes/burfdeck/theme.toml`) that comes from the Penpot tokens in `design/tokens/`, then check every text colour's contrast. Run it after exporting the tokens again (`design/README.md`) |
| `pnpm icons` | Make the app's icons (`apps/desktop/build/icons/`, 16 to 512 pixels) from the Penpot App icon and Favicon exported into `design/`, for the windows' taskbar icon and the AppImage; and the Android remote's launcher icon from the same App icon, as Android's vector drawables in `apps/android/app/src/main/res/` (`packages/design/src/android-icon.ts`): the tile as its background, the slides and mark shrunk to fit any phone's outline, and a one-colour version for themed icons. Run it after exporting them again (`design/README.md`) |
| `pnpm android` | Build the Android remote's debug APK, into `apps/android/app/build/outputs/apk/debug/app-debug.apk`, signed with Android's own debug key. Its version is `burfdeckVersion` in `apps/android/gradle.properties` (0.0.0 for a development build); a release build is handed its own. Its screens are the approved Penpot boards ("Phone remote" page), drawn in the burfdeck theme's own fonts, light or dark as the phone is set; a long press on the app's mark, or on the deck's title while presenting, opens a debug screen with the link's messages each way |
| `pnpm mcp <deck folder> [--port <port>]` | The assistant tools for a deck, as an MCP server over stdio, for use with no app open (the app serves the same tools over HTTP while it is open, the first way to connect: `pnpm app`, `docs/assistant.md`): `list_page_types`, `check_deck` and `render_slide` look at the deck; `show_slide`, `current_slide`, `start_presenting`, `stop_presenting`, `list_decks` and `open_deck` drive the author's window, nvim and presenting, to go through a deck together; `read_guide` reads `docs/authoring.md` (how to write a deck) or `docs/file-formats.md` a section at a time, and needs no deck. An agent is told the rules of a deck and the working loop when it connects, and finds the guides as resources and two prompts, "new deck" and "review deck" (`docs/assistant.md`). They ask the burfdeck already running for that deck, or start their own; `open_deck` opens the app on it. Claude Code runs `sh scripts/mcp.sh` directly instead, with full paths (`docs/assistant.md`) |
| `pnpm appimage` | Package the app as a Linux AppImage, into `apps/desktop/dist/release/`. Builds everything first, and compiles node-pty against an old C library in Docker, so it runs on other Linux machines (`docs/mvp-plan.md`, section 7) |
| `pnpm appimage:prove [image]` | Check the packaged AppImage on a clean Linux in Docker (`ubuntu:24.04` unless another image is named): it starts nvim in its terminal panel with no display and reads nvim's answer back |
| `pnpm release <version> [--publish] [--no-apk]` | Make a release: build the Android remote's APK with that version (its version code worked out from it, always higher for a later release), signed with the release key, with its SHA-256 checksum beside it, into `apps/android/app/build/release/`; then build the AppImage with that version, prove it on a clean Ubuntu as `pnpm appimage:prove` does, and write its checksum beside it. The release key stays outside the repository and is named by `BURFDECK_ANDROID_KEYSTORE` and `BURFDECK_ANDROID_KEYSTORE_PASSWORD` (and `BURFDECK_ANDROID_KEY_ALIAS` and `BURFDECK_ANDROID_KEY_PASSWORD` if they are not `burfdeck` and the keystore's password); without them it stops before building anything and says what to set, and never makes an unsigned or debug-signed APK instead (`docs/remote.md`, "Installing the app", says how the key is made). `--no-apk` builds only the AppImage, as CI does on every push to `main`. With `--publish`, also make the GitHub release `v<version>` on the tip of `main` with all four files attached; it refuses `--no-apk`, a repository that is not public (releases are published only in `outcrop-solutions/burfdeck`, after `pnpm promote`), uncommitted changes, a commit that is not the tip of `main`, and a version already released. Without `--publish`, nothing leaves the machine, so in burfdeck-dev it builds an AppImage and APK to try. The public repository's CI runs the same script (`.github/workflows/appimage.yml`), with the key from its secrets |
| `pnpm promote <version> [--push]` | Copy burfdeck-dev's `main` to the public repository, `outcrop-solutions/burfdeck`, as one new commit for a release (the history never goes; "Two repositories" below says why). Without `--push`, it checks the files and makes the commit locally, showing what changed since the last release, and nothing leaves the machine; with `--push`, it pushes that same commit. It refuses anything not at the tip of `main`, a file whose name or text matches `scripts/publish-forbidden.txt` (a signing key such as a `.jks` or `.keystore` file among them), anything gitleaks flags, and an author email that is not a GitHub noreply address. Needs gh and gitleaks |
| `pnpm export <deck folder> [--pdf <file>] [--png <folder>] [--set <layout set>]` | Export a deck: a PDF with one page per screen, and/or one PNG per screen, footers and screen numbers included, drawn by the measurer so they split exactly as in the window. In the presentation set unless `--set` names another the theme supports, such as `paper` for A4 handouts with their speaker notes or `phone`; a set whose `set.toml` gives `print` is printed on that paper. A set whose `set.toml` says `stack = true` exports sheets instead, each page only as tall as its content and stacked down the sheet under its slide number, with one PNG per sheet. Builds everything first |

Every push to `main` and every pull request runs `.github/workflows/checks.yml`: lint, type
check, unit tests and the nvim test. A new push to a pull request cancels the run still going.
Every push to `main` also builds and proves the AppImage (`.github/workflows/appimage.yml`), and
running that workflow by hand with a version publishes it as a release, in the public repository
only. burfdeck-dev has no GitHub Actions minutes until January 2027, so there neither workflow
runs until then: run `pnpm check` before every pull request. The public repository's minutes are
free, so both run there on each promoted release.

## Two repositories

burfdeck is built in **`outcrop-solutions/burfdeck-dev`**, which is private. Everything happens
there: branches, pull requests, issues, the board. This file is written for working there.

**`outcrop-solutions/burfdeck`** is public, and holds releases only. Each release reaches it as
one commit, made by `pnpm promote <version>`, whose files are exactly burfdeck-dev's `main` at
that moment. Public releases start at 0.2.0 (burfdeck-dev made 0.1.0 to 0.1.5 before
there was a public repository). burfdeck-dev's history never goes public. It holds
pictures that were not ours to give away (since replaced) and the names of other projects, and
GitHub keeps every pull request's own copy of its commits, so cleaning that history could never
be complete. Nothing is pushed to the public repository except by `pnpm promote --push`, run by a
person who has looked at what it made.

So:

- **Don't name other Outcrop projects, their boards or their tools** in any file, and don't add
  pictures or text that aren't ours to publish: everything on `main` becomes public at the next
  release. `pnpm promote` refuses what `scripts/publish-forbidden.txt` lists, as a last check.
- **A clone's `origin` must be burfdeck-dev.** A clone made before the rename still names
  `outcrop-solutions/burfdeck`, which is now the public repository; pushing a branch there would
  publish it. Check with `git remote -v`, and fix with
  `git remote set-url origin git@github.com:outcrop-solutions/burfdeck-dev.git` (worktrees share
  their checkout's remotes). `pnpm promote` and `pnpm release --publish` refuse a wrong one.
- **Someone else's pull request on the public repository is not merged there**: the next release
  would overwrite it. Apply its change in burfdeck-dev, crediting its author with a
  `Co-authored-by` line, and close it with a note that it ships in the next release
  (`CONTRIBUTING.md`).

## Branches and pull requests

- **`main`** is the default branch. There is no staging or production deployment, so there is
  no `dev` branch yet.
- Work happens on a feature branch and reaches `main` through a pull request whose body says
  `Closes #<N>` — one full keyword per issue. Writing "does not close #N" still links the
  issue, so in a pull request that should not close anything, write "issue N" without `#`.
- Never commit secrets.

## GitHub issues and the board

Issues are filed in `outcrop-solutions/burfdeck-dev`, and work is tracked on the GitHub Project
**outcrop-solutions #6, "BurfDeck MVP"**. An issue someone files on the public repository is added
to the same board, so the board is the one list of work either way. Teams here are **Engine**, **App**,
**Theme & Design**, **Assistant**, **Platform** and **Mobile**. Sprints are two weeks, named after
lesser-known Star Wars characters. **`docs/work_breakdown.md`** explains the levels (Epic,
Feature, Task, Bug), the fields, the labels, and what an agent is allowed to pick up. Read it
before filing or planning an issue, and **ask the user** for type, Teams, Label, Size and
Priority rather than guessing.

New issues are not added to the board automatically: add each one with
`gh project item-add 6 --owner outcrop-solutions --url <issue url>`.

**No board tools serve this board yet.** So:

- **Do not call any `mcp__devops__*` tool from this repository.** Those tools act on another
  project's board: every one of them would read or move its cards, not BurfDeck's.
- Use `gh` against `outcrop-solutions/burfdeck-dev` and project 6 **only when a person asks**
  you to file, edit or move something. Do not move cards on your own initiative.

## Design and Penpot

The Penpot file is "Logo" in the BurfDeck project. Its pages are the logo, Foundations (token
sets and type), Slide theme (looks, page types, fit and spill, anatomy), Layouts (the
presentation set) and the app's components and screens. The token sets are the source for the
theme files: `primitives`, `app/light` and `app/dark`, `look/default`, `look/dark` and
`look/accent`, `type`, and `space & shape`; they are exported into `design/tokens/`, and the
burfdeck theme is made from them by `pnpm theme` (`design/README.md`). Penpot is reachable only
through a browser tab a person has open, so work that needs a design should have the design
exported into the issue or the repository (`docs/work_breakdown.md`, "References").

## Documentation

Guides live in `docs/`. **A new guide's first sentence should be the question somebody would
ask** ("What has to be built for a first version someone else can try?"), not a description of
the file — that sentence is what makes it findable.

When a decision changes the design, update `docs/project-summary.md` in the same change: the
section that describes it, and the decisions table in section 16.
