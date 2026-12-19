# Connecting an AI assistant

How do I let an AI assistant, such as Claude Code, check a burfdeck deck and look at its slides?

burfdeck comes with an MCP server: a set of tools an assistant asks questions of. The burfdeck
app offers them while it is open, and an assistant connects to them with one line of
configuration. Its tools come in three kinds.

Three look at the deck. `list_page_types` says, before anything is written, which page types the
theme offers and roughly how much each of their boxes holds. `check_deck` reports how every page
fitted. `render_slide` draws any screen as a picture.

Seven move what you see, so you and the assistant can go through a deck together: "open the git
lecture", "show me slide 15", "next slide", "present it from here". `list_decks` and `open_deck`
find a deck and open burfdeck's window on it. `show_slide` brings a slide up in the window and
takes nvim to its text, and `current_slide` says which one you are looking at, so "this slide is
too busy" needs no number. `start_presenting` and `stop_presenting` present the deck, as P does,
for a rehearsal the assistant can step through, and `presenting_action` presses the presenting
windows' other keys: blank the screen, show the timing plan, open a live demo and step it, play
a video, and go back to the slide. Together they let another program drive a whole lecture, as
"Driving a presentation from another program" below shows.

One teaches. `read_guide` gives burfdeck's guide to writing a deck, a section at a time, so an
assistant new to burfdeck learns how pages, boxes, notes, demos and the timing plan are written
without being told each time. "What an assistant is told" below says more.

The assistant still changes a deck the way you do: by editing its markdown files. No tool
changes a file. They report on the files as they are, and draw them exactly as the app, the
exports and the presenter do, because the same Electron app draws them all.

## Connecting Claude Code

The burfdeck app offers the tools at a fixed address on your computer whenever it is open, with
or without a deck: `http://127.0.0.1:7331/mcp`. Put this `.mcp.json` at the top of the
repository your deck lives in:

```json
{
  "mcpServers": {
    "burfdeck": {
      "type": "http",
      "url": "http://127.0.0.1:${BURFDECK_MCP_PORT:-7331}/mcp"
    }
  }
}
```

There are no paths in it, so it works for everyone on the deck, with the AppImage or with a
burfdeck checkout (`pnpm app`). Claude Code fills in `${BURFDECK_MCP_PORT:-7331}` from the
environment it was started in, using 7331 when the variable is not set. Claude Code asks once
whether to trust a server named in a repository's `.mcp.json`.

The tools are there only while burfdeck is open. Open burfdeck first; if Claude Code started
before it, it shows burfdeck as failed, and `/mcp` reconnects it. `/mcp` should then list
`burfdeck` as connected. Ask it to check the deck.

**When port 7331 is taken**, by a second copy of burfdeck or another program, burfdeck opens and
works as usual, but its status bar says "Assistant tools off: port 7331 is in use", where it
otherwise says whether an assistant is connected. To use another port, start both burfdeck and
Claude Code with the same `BURFDECK_MCP_PORT`, for example `BURFDECK_MCP_PORT=7400`.

**Who can reach the address.** Only programs on this computer: burfdeck listens on 127.0.0.1
alone, and refuses requests that name another host, or that come from a web page open in your
browser. There is no sign-in, because the tools are for an assistant working with you at this
computer.

### Without the app open: the tools over standard input

The tools also run on their own, for one deck, with no app open. This needs a burfdeck checkout
set up as in `CLAUDE.md` (`pnpm install`, then `pnpm test:install` once, which fetches
Electron). Tell Claude Code where burfdeck is and which deck to work on:

```sh
claude mcp add burfdeck -- sh /path/to/burfdeck/scripts/mcp.sh /path/to/my-talk
```

or, in a `.mcp.json`:

```json
{
  "mcpServers": {
    "burfdeck": {
      "command": "sh",
      "args": ["/path/to/burfdeck/scripts/mcp.sh", "/path/to/my-talk"]
    }
  }
}
```

Give full paths. A relative deck folder is read from wherever Claude Code starts the tools, and
that is easy to get wrong.

Each start builds burfdeck first, so the tools always run the code as it is now. That takes a
few seconds the first time and less after. The build's output goes to Claude Code's log for the
server, never into the connection itself, which would break it. The same goes for anything
else the tools say.

Run the script itself, not `pnpm mcp`. pnpm's own messages go to the same output as the
connection unless it is told to be silent, and a single stray line breaks it.

## Which deck the tools work on

**Through the app**, a call is about the deck in the burfdeck window you used last: with one
deck open, that one. With several open, the one whose window you last clicked or typed in, and
every answer then starts by naming the deck it is about, so neither you nor the assistant is
misled. With none open (the start screen), the tools that need a deck say to open one;
`list_decks` lists the decks you opened lately, and `open_deck` opens one in a window of this
burfdeck. A deck opened by `open_deck`, or brought forward because it was open already, is the
one used last until you turn to another window. The tools see what you have typed in nvim but
not saved, and the pages already fitted.

**Over standard input**, the tools work on the deck named in the configuration. When you have
that deck open (`pnpm app` or `pnpm serve`, on the usual port 7330), they ask that burfdeck.
When nothing is running for that deck, the tools start a burfdeck of their own in the
background, on a free port so it never blocks a `pnpm app` started later. It stops when the
tools stop. The first check then takes a few seconds while every page is fitted.

A burfdeck running for a different deck is never used, even if the titles match: the tools
check the deck's folder. `--port <port>` after the deck folder looks on another port.

The tools that move what you see need your burfdeck: one the tools started for themselves has
no window. Without it, `show_slide` says so and moves nothing, and `open_deck` opens the app on
the deck, as the AppImage opens one. The tools then ask that burfdeck from the next call on, and
also when you open it yourself after they started their own. Presenting needs the app's window
too: a burfdeck started with `pnpm serve` cannot open the presenting windows, and says so.

## The tools

| Tool | Gives | Takes |
|---|---|---|
| `list_page_types` | Every page type of the deck's theme: its layout and look, which is the default, and for each box how a page writes it (`# Title`, the page's text, `::: name`), whether it is required, its sizes, and roughly how much it holds at each size: one-line points, lines and characters a line for the text that spills, characters a line and any line limit for the rest. Measured by the measurer in the theme's own fonts. Page types that cannot be chosen, because their layout is missing from one of the theme's layout sets, are left out and named last with why | `layout_set`: `presentation` unless given, or any other set the theme supports and the project has |
| `check_deck` | The fit report as text: a line of totals, then for each page whether it fits, shrank, spilled onto a second screen, or spilled onto three or more; its screens, each box's size, how full the text box is on each screen (on a set that stacks its pages down a sheet, such as the sample's `paper`, how much of a sheet each screen takes instead, and a page spills only when it is taller than a whole sheet), and its problems by line. It ends with the pages worth fixing. Problems with the project as a whole, such as a layout missing from one of the theme's sets, come first | `layout_set`: `presentation` unless given, or any other set the theme supports and the project has |
| `render_slide` | A PNG of one screen, on the layout set's canvas (1920×1080 for presentation), footer and screen number included, and a line saying which page, which screen of how many, and the layout | `page` (name or number), `screen` (from 1; the first unless given), `layout_set` |
| `show_slide` | Brings a slide up in your window, in the layout set it shows, and takes nvim to the first line of its text, as clicking it in the filmstrip does. While presenting, it moves the presentation instead. Says which slide is on show: its number in the footer, its page and which screen of the page | Exactly one of `slide` (the footer's number), `page` (name or number, with `screen` from 1), or `move` (`next` or `previous`, by one screen, as → and ← do); `picture` to get the slide back as a PNG too; `notes` to get the page's cues and notes too |
| `current_slide` | Which slide you are looking at: in the window, the screen nvim's cursor is in; while presenting, the presentation's. While presenting with a live demo on show in place of the slide, also the demo: which step is on its input line, and the slide's steps as the presenter view lists them, each marked as run or not; the same is in the answer's structured part (`structuredContent.demo`) for a program. The live demos the slide's page names, and whether each is set up, are said in words and listed in `structuredContent.pageDemos` (empty when there are none), so a remote can light its Demo key on a slide that has one. Moves nothing | `picture`; `notes`, for the page's cues and notes as written, unsaved typing included: each in a part of the answer of its own, starting with a line `Cues:` or `Notes:` and then the markdown. A page with neither says so in one part |
| `start_presenting` | Presents the deck, as P does: the room's window full screen on the other display and the presenter view on yours. Refused while the deck is already presented | `slide` or `page` to start from; the slide on show unless given |
| `stop_presenting` | Ends presenting, as Esc does. Your window and nvim are taken to the slide the presentation had got to | Nothing |
| `presenting_action` | While presenting, does what one of the presenting windows' keys does, and says what happened (or why nothing did: no demo on this page, the last step already on the line), then the slide on show. Refused when the deck is not being presented, and for `timing` when there is no presenter view or no timing plan | `action`: `blank` (B, blank the room's screen or bring it back), `timing` (T, the timing plan in the presenter view, or the next slide again), `demo` (D, the page's next live demo), `video` (V, the slide's next video), `pause` (K, pause or play the video), `close` (Ctrl ], from a demo or video back to the slide, or from the demo browser back to the demo's terminal), `demo-next-step` and `demo-previous-step` (Page Down and Page Up in a demo: the next or previous step onto its input line, not run), `demo-run-step` (Enter in a demo: runs what is on the input line, or opens the step's web page; it does not move on) |
| `list_decks` | Every deck in the project (the folder holding `layouts/` and `themes/`): its folder and title, with the one the tools are on marked | Nothing |
| `open_deck` | Opens burfdeck's window on a deck, with nvim beside it, unless it is open already. Another deck than the tools' own becomes theirs for the rest of the session: every tool works on it from then on | `deck`: its folder, as `list_decks` gives it or in full; the tools' own deck unless given |
| `read_guide` | The authoring guide ([authoring.md](authoring.md)): without `section`, its opening and the list of its sections; with one, that section. Needs no deck | `section`: a section's name as the list gives it (`when-a-page-spills`), its heading, or the start of its name; `guide`: `authoring` unless given, or `file-formats` for [file-formats.md](file-formats.md), whose sections can also be named by their number (`7`) |

Pages are named by their file name without `.md`, and numbered from 1 in the deck's order, as
`check_deck` lists them.

## Driving a presentation from another program

A remote control, such as a dashboard on a phone or tablet, can drive a lecture through the same
address the assistant uses: `start_presenting`, then `show_slide` with `move` to step through,
`presenting_action` for everything else the keyboard does while presenting, and `stop_presenting`
at the end. Each press is one HTTP request, a JSON-RPC `tools/call`; no `initialize` is needed
first, because the app answers every request on its own:

```sh
curl -s http://127.0.0.1:7331/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"presenting_action","arguments":{"action":"blank"}}}'
```

The answer's text says what happened and where the presentation is: "The room's screen is blank.
blank again brings it back. Presenting slide 4 of 31: page 3, …".

Moving between slides is done in burfdeck's server, which knows where the presentation is. The
other keys act on what only the presenting windows know (whether the screen is blank, which demo
was shown last, which videos the screen holds), so the server hands each press to one presenting
window, the presenter view when there is one, and that window does what the key does and tells
the other. A press from outside differs from the keyboard in two ways: `blank` blanks over a demo
too (at the keyboard B goes to the demo's shell), and `close` leaves the demo browser for the
demo's terminal, as the presenter view's button does. While the demo browser is on show,
`demo-next-step` and `demo-previous-step` move it: to the next page in the same browser, or back to
the terminal for a command, which is put on the input line and not run.

A remote can also show the presenter what the presenter view shows them: `current_slide` with
`notes` gives the page's cues and notes, and with `picture` the slide itself. Both belong to the
page or the screen on show, so a remote that asks only when the slide number changes, rather than
on every check, asks for the picture about once a slide. The notes come as the author wrote them,
in markdown, rather than drawn: the remote draws them in its own way, for its own screen.

While a demo is on show, a remote can show its steps in place of the slide: every answer then
says which demo it is and lists the slide's steps, as the presenter view does, with the one on
the input line and the ones run. `demo-run-step` runs the step on the line, as Enter does; it does
not put the next one there, so a remote that wants "run, then the next" presses
`demo-next-step` after it, as the presenter presses Page Down.

**The address is for programs on this computer.** burfdeck listens on 127.0.0.1 alone and refuses
requests from web pages (see "Who can reach the address" above), so a phone's browser cannot
call it directly. The dashboard needs a small program on the presenting computer that receives
its presses and passes them on, with no `Origin` header.

burfdeck's own phone remote, an Android app, does not use this address: it talks to the app over
Bluetooth, with messages of its own that are sent to the phone the moment the slide changes
([remote.md](remote.md)).

## What an assistant is told

**When it connects**, the tools send a short briefing, which the MCP standard calls the server's
instructions and which an assistant such as Claude Code puts in front of its model before any tool
is called. Each tool's description says how to use that tool, but nothing gave the whole picture,
so an assistant used to find the rules by trial and error. The briefing is about 300 words
(`packages/mcp/src/instructions.ts`), and says:

- what a deck is: a folder with `deck.toml` and one markdown file per page, in a project with
  `layouts/` and `themes/`, and that no tool changes a file;
- the rules: the files are the only source of truth, so a deck is changed by editing them; a
  page's front matter holds only `type` and `build: true`, never a font, size, colour, position,
  layout or transition; a spilled page's extra screens exist only in burfdeck and are never
  written into the markdown; fonts, pictures and videos come from the repository, never the web;
  a new page needs its file and its line in `pages`; and the author commits;
- the working loop: `list_page_types` before writing, then the markdown, then `check_deck`, then
  `render_slide` only for pages the report flags or that were changed, because a picture costs
  far more than the report;
- that `read_guide` holds the rest.

**The guide** is [authoring.md](authoring.md), the same document a person reads: a deck from
nothing, step by step, then a section each on the deck folder, pages and page types, boxes, cues
and notes, builds, pictures and video, live demos and their mark steps, the timing plan, layout
sets, reading `check_deck`, what to do when a page spills, and the rules. `read_guide` gives it a
section at a time, named from its `##` headings, so an assistant fixing one spilled page reads
only "When a page spills". A test reads every example in the guide as burfdeck reads it, so the
guide cannot drift from what burfdeck accepts.

**The guides are also resources**, for an assistant or a person that browses them:
`burfdeck://guide/authoring` and `burfdeck://guide/file-formats` whole, and each section on its
own, as `burfdeck://guide/authoring/live-demos`.

**Two prompts** start the most common jobs with the steps written out. In Claude Code they are
slash commands, `/mcp__burfdeck__new_deck` and `/mcp__burfdeck__review_deck`.

- `new_deck` takes the `topic`, and optionally the `audience` and the length in `minutes`. Its
  steps: read the guide's first section, find the project, plan the pages (one to two minutes
  each), write the deck file and the title page and open the deck, write the rest to the page
  types' amounts, check and fix, look only where needed, add a timing plan for the minutes given,
  and report without committing.
- `review_deck` takes an optional `layout_set`. Its steps: check the deck, fix every problem by
  line, cut or split every page on three or more screens (and on two, unless it is meant to be
  long), cut pages crowded down to their smallest size, write notes for pages that have none, and
  check again.

**With no network, and with no copy of burfdeck's source.** The guides are built into the app, so
the AppImage's tools give them offline. The tools over standard input run from a burfdeck
checkout, and read them from its `docs/` folder.

## How an assistant should use them

Read the page types before writing, so pages fit first time: told that a title-body page holds
about 11 one-line points of about 108 characters, an assistant writes 9, not 20. Then read the
report, and look at pictures only for the pages it flags, or the ones just changed. The report is
exact and cheap to read. A picture costs far more, and judging a few pixels of overflow by eye is
less reliable than a number.

The page types' amounts are rough on purpose. They come from the plainest page of each type (a
one-line title, one-line points), so a page with longer points, a callout or a "Curious?" line
holds less. The report says exactly how a page fitted once it is written.

Nothing in the report is an error, because every page fits one way or another: it shrinks, then
spills onto more screens. What matters is a page that spilled onto three or more. It fits, but
it is probably a bad slide, and should be cut or split into pages rather than left.

Pictures catch what the report cannot: a slide that fits but looks lopsided, a title that wraps
badly, a picture crowding the text, half a slide left empty.

## Not done yet

- The paper and phone layout sets: asking for them says they do not exist yet (milestone M4).
- `render_overview`, one picture of the whole deck, is left out of the first version
  (`docs/mvp-plan.md`).
- Over standard input, switching decks is for the session only: the next time Claude Code starts
  the tools, they are on the deck named in its configuration again.
- Another deck opened by `open_deck` opens a second window; the first stays open. Closing it is
  left to you.
- Through the app, the status bar says an assistant is connected only once the assistant has
  called a tool on that deck: connecting alone leaves nothing open to count.
- Typing into a demo's terminal, scrolling it, putting a step on the input line by its number (a
  click in the presenter view), and showing the demo browser again (Ctrl Shift B) are not offered
  through `presenting_action`. Running the step on the line is (`demo-run-step`).
