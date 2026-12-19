// The assistant tools, as an MCP server (summary, section 12): `list_page_types` (issue 50),
// `check_deck` (issue 51) and `render_slide` (issue 52); and, for reviewing a deck together, the
// tools that drive what the author sees: `list_decks` and `open_deck` ("open the git lecture"),
// `show_slide` and `current_slide` ("open slide 15", "next slide", "this slide is too busy"), and
// `start_presenting` and `stop_presenting`, to rehearse with the assistant stepping through; and
// `presenting_action`, the presenting windows' other keys (blank, the timing plan, a demo and its
// steps, a video), so a phone or tablet calling these tools can drive a lecture as the keyboard does.
//
// None of the tools changes the deck. The driving tools move only what the author's window, nvim
// and presenting windows show, as the author's own keys and clicks do. An assistant changes a deck by editing its markdown files, and
// the server refits them as if a person had typed (CLAUDE.md, the four rules: the files are the
// only source of truth), so the tools only report and draw. The descriptions say how to use them
// together, because an assistant reads only the descriptions: the page types before writing, so
// pages fit first time; the report after, which is exact and cheap; pictures only for the pages it
// flags or that were changed, which cost far more.
//
// Beside the tools on a deck, the server tells an assistant how to work with burfdeck the moment it
// connects (instructions.ts), and offers the guide to writing a deck as a tool, as resources and as
// prompts (guide-tools.ts), none of which needs a deck.
//
// Which deck a call is about is which-deck.ts's question: the one deck the standard-input tools
// were started for, or, inside the app, the deck in the window the author used last.
import { PRESENTING_ACTIONS } from "@burfdeck/desktop/protocol";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { DeckConnection, type Shown } from "./connection.js";
import { addGuides } from "./guide-tools.js";
import { INSTRUCTIONS } from "./instructions.js";
import { pageTypesText } from "./page-types-text.js";
import { reportText } from "./report-text.js";
import { OneDeck, type Decks } from "./which-deck.js";

const LAYOUT_SET = z
  .string()
  .optional()
  .describe('The layout set: "presentation" (slides) unless given. Any other set the deck\'s theme supports, such as "paper", once the project has it.');

/** A tool's failure, as a result the assistant reads, rather than a protocol error. */
const failure = (error: unknown): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
});

/** A page by its name, or by its number in the deck from 1, as check_deck lists them. */
function pageNamed(pages: string[], page: string): string {
  if (pages.includes(page)) return page;
  const number = /^\d+$/.test(page.trim()) ? Number(page.trim()) : undefined;
  const byNumber = number === undefined ? undefined : pages[number - 1];
  if (byNumber !== undefined) return byNumber;
  throw new Error(`"${page}" is not a page of this deck. Give a page's name (its file name without .md, as check_deck lists them) or its number, from 1 to ${pages.length}.`);
}

/** What is on show, in words, as the window and its footer number it. */
function shownText(shown: Shown, window: boolean): string {
  const where = `${shown.presenting ? "Presenting slide" : "Slide"} ${shown.slide} of ${shown.slides}: page ${shown.number}, "${shown.title || shown.page}" (${shown.page}), screen ${shown.screen + 1} of ${shown.screens}.`;
  if (!window)
    return `burfdeck is not open on this deck, so no window shows it and nothing the author sees has moved. open_deck opens it. ${where}`;
  return shown.note === undefined ? where : `${shown.note} ${where}`;
}

/**
 * The page's cues and notes, when they were asked for, each as a part of the answer of its own
 * that starts with a fixed first line, "Cues:" or "Notes:", and then the markdown as written. A
 * program reading the answer (a phone used as a remote, showing them during a talk) finds each by
 * that first line, so the words around them can change without breaking it. A page with neither
 * says so in one part, so an assistant is never left wondering whether it asked.
 */
function notesParts(shown: Shown): { type: "text"; text: string }[] {
  if (shown.cues === undefined && shown.notes === undefined) return [];
  const parts = [
    ...(shown.cues ? [{ type: "text" as const, text: `Cues:\n${shown.cues}` }] : []),
    ...(shown.notes ? [{ type: "text" as const, text: `Notes:\n${shown.notes}` }] : []),
  ];
  return parts.length > 0 ? parts : [{ type: "text", text: "This page has no cues and no notes." }];
}

/**
 * The live demo on show in place of the slide, while presenting, in words: which demo, the step on
 * its input line, and the steps the presenter view lists for the slide, each marked ✓ once run and
 * ▸ while on the input line. A program gets the same as data, in the answer's structured part.
 */
function demoParts(shown: Shown): { type: "text"; text: string }[] {
  const demo = shown.demo;
  if (demo === undefined) return [];
  const where = demo.step >= 0 ? `step ${demo.step + 1} of ${demo.total} on its input line` : `${demo.total} steps, none on its input line yet`;
  const around = [demo.before > 0 ? `${demo.before} before them` : "", demo.after > 0 ? `${demo.after} after them` : ""].filter((each) => each !== "").join(", ");
  const lines = demo.steps.map((step) => {
    const mark = step.number === demo.step + 1 ? "▸" : step.ran ? "✓" : " ";
    const what =
      step.run ??
      (step.open !== undefined
        ? `opens ${step.open} in the demo browser`
        : step.showBrowser === true
          ? "shows the demo browser again"
          : step.mark !== undefined
            ? `marks "${step.mark}"`
            : step.markPage !== undefined
              ? `marks the part of the page \`${step.markPage}\` names`
              : "");
    const callout = step.callout === undefined ? "" : `, with the words "${step.callout}"`;
    return `${mark} ${step.number}. ${what.replace(/\n/g, "\n     ")}${callout}${step.note === undefined ? "" : `  (${step.note})`}`;
  });
  const head = `Demo on show in place of the slide: "${demo.title}" (${demo.name}), ${where}${demo.browsing ? "; the demo browser is on show" : ""}.`;
  return [{ type: "text", text: [head, `The slide's steps${around === "" ? "" : ` (${around})`}:`, ...lines].join("\n") }];
}

/**
 * The live demos the page on show names, in words, and whether each is set up: a remote lights its
 * Demo key on a slide that has one. Said only when there are some. A program gets them as data too.
 */
function pageDemoParts(shown: Shown): { type: "text"; text: string }[] {
  const demos = shown.pageDemos ?? [];
  if (demos.length === 0) return [];
  const each = demos.map((demo) => `"${demo.title}" (${demo.name})${demo.ready ? "" : ", not set up yet"}`);
  return [{ type: "text", text: `This page's live ${demos.length === 1 ? "demo" : "demos"}, which demo shows: ${each.join("; ")}.` }];
}

/**
 * The answer to a navigation: the slide on show in words, with a picture of it before them and
 * its page's cues and notes after them, when those were asked for, and the demo on show, if one is.
 */
async function shownResult(connection: DeckConnection, shown: Shown, window: boolean, picture: boolean | undefined): Promise<CallToolResult> {
  const text = { type: "text" as const, text: shownText(shown, window) };
  // pageDemos is always there, empty on a slide with none, so a remote can tell "no demo here" from
  // a burfdeck too old to say, and leave its Demo key alone for the second.
  const structured = { structuredContent: { ...(shown.demo === undefined ? {} : { demo: shown.demo }), pageDemos: shown.pageDemos ?? [] } };
  const parts = [...pageDemoParts(shown), ...demoParts(shown), ...notesParts(shown)];
  if (picture !== true) return { content: [text, ...parts], ...structured };
  const shot = await connection.picture(shown.page, shown.screen, await connection.viewing());
  return { content: [{ type: "image", data: shot.png, mimeType: "image/png" }, text, ...parts], ...structured };
}

const PICTURE = z
  .boolean()
  .optional()
  .describe("Also return a picture of the screen on show, as render_slide draws it. Leave it out when the author is describing what they see: pictures cost far more than the words.");

const NOTES = z
  .boolean()
  .optional()
  .describe('Also return the page\'s cues and notes (its `::: cues` and `::: notes` boxes) as the author wrote them, unsaved typing included: each in a part of its own that starts with a line "Cues:" or "Notes:", then the markdown. Every screen of a page has the same ones. For a phone or tablet showing them during a talk, or when the author asks about what they meant to say here.');

/**
 * The tools, on one deck (`DeckConnection`, as the standard-input tools are) or on whichever deck
 * `Decks` chooses for each call (the app's own tools, which-deck.ts).
 */
export function createTools(source: DeckConnection | Decks, version = "0.0.0"): McpServer {
  const server = new McpServer({ name: "burfdeck", version }, { instructions: INSTRUCTIONS });
  const decks = source instanceof DeckConnection ? new OneDeck(source) : source;

  /**
   * Runs a tool on the deck the call is about, starting its answer with the deck's name when
   * that is needed (several decks open), and turning a failure into words for the assistant.
   */
  const onDeck = async (work: (connection: DeckConnection) => Promise<CallToolResult>): Promise<CallToolResult> => {
    try {
      const connection = await decks.current();
      const result = await work(connection);
      const about = await decks.naming(connection);
      return about === "" ? result : { ...result, content: [{ type: "text", text: about }, ...result.content] };
    } catch (error) {
      return failure(error);
    }
  };

  server.registerTool(
    "list_page_types",
    {
      title: "List the theme's page types and how much each box holds",
      description: [
        "Every page type the deck's theme offers, which is the only thing a page chooses (in its front matter, `type: two-columns`): its layout and look, and for each box how a page writes it, whether it is required, its sizes, and roughly how much it holds at each size (one-line points, lines, characters a line).",
        "Call this before writing or restructuring pages, so they fit first time; then check them with check_deck.",
      ].join(" "),
      inputSchema: { layout_set: LAYOUT_SET },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ layout_set }) =>
      onDeck(async (connection) => {
        const layoutSet = layout_set ?? "presentation";
        const { theme, pageTypes, cannotChoose } = await connection.pageTypes(layoutSet);
        return { content: [{ type: "text", text: pageTypesText(theme, layoutSet, pageTypes, cannotChoose) }] };
      }),
  );

  server.registerTool(
    "check_deck",
    {
      title: "Check how every page of the deck fits",
      description: [
        "How every page of the burfdeck deck fitted, as text: for each page, whether it fits at the largest size, shrank, spilled onto a second screen, or spilled onto three or more (probably a bad slide); its screens, the size each box settled on, how full the text box is on each screen, and its problems by line.",
        "Call this first after writing or editing pages, before any picture: it is exact and cheap. Pages are edited by changing their markdown files; the report always reflects the files as they are now (and, when the author has burfdeck open, what they have typed but not saved).",
        "A page that spilled still fits, so nothing here is an error, but a page on three or more screens should be cut or split into pages, not left as it is.",
      ].join(" "),
      inputSchema: { layout_set: LAYOUT_SET },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ layout_set }) =>
      onDeck(async (connection) => {
        const layoutSet = layout_set ?? "presentation";
        const { pages, problems } = await connection.report(layoutSet);
        return { content: [{ type: "text", text: reportText(await connection.title(), layoutSet, pages, problems) }] };
      }),
  );

  server.registerTool(
    "render_slide",
    {
      title: "Draw one screen of a page",
      description: [
        "A picture (PNG, on the layout set's canvas: 1920×1080 for presentation) of one screen of a page, drawn exactly as the app, the exports and the presenter show it, footer and screen number included.",
        "Pictures cost far more than the report, so look only at pages check_deck flags or that you changed. They catch what the report cannot: a slide that fits but looks lopsided, a title that wraps badly, a picture crowding the text, half a slide left empty.",
      ].join(" "),
      inputSchema: {
        page: z.string().describe("The page: its name (its file name without .md, as check_deck lists them) or its number in the deck, from 1."),
        screen: z.number().int().min(1).optional().describe("Which of the page's screens, from 1; the first unless given. check_deck says how many each page has."),
        layout_set: LAYOUT_SET,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ page, screen, layout_set }) =>
      onDeck(async (connection) => {
        const name = pageNamed(await connection.pages(), page);
        const shot = await connection.picture(name, (screen ?? 1) - 1, layout_set ?? "presentation");
        const pages = await connection.pages();
        const caption = `${pages.indexOf(name) + 1}. ${name}, screen ${shot.screen + 1} of ${shot.screens}, drawn in the ${shot.layout} layout.`;
        return {
          content: [
            { type: "image", data: shot.png, mimeType: "image/png" },
            { type: "text", text: caption },
          ],
        };
      }),
  );

  server.registerTool(
    "show_slide",
    {
      title: "Bring a slide up in the author's window",
      description: [
        "Shows a slide in the author's burfdeck window, and takes their nvim to it, so you can review the deck together: \"open slide 15\", \"next slide\", \"go back one\", \"show me the osmosis page\".",
        "Give exactly one of: `slide`, the number in a slide's footer, which counts screens across the deck (what the author reads on screen when they say \"slide 15\"); `page`, a page's name or its number as check_deck lists them, with `screen` for a later screen of a page that spilled; or `move`, \"next\" or \"previous\", which steps one screen as the window's arrow keys do.",
        "Answers with the slide now on show. It changes nothing in the deck's files, only what the window and nvim show; a page with unsaved typing in nvim keeps it.",
      ].join(" "),
      inputSchema: {
        slide: z.number().int().min(1).optional().describe("The slide's number as its footer shows it, from 1."),
        page: z.string().optional().describe("A page: its name (its file name without .md) or its number in the deck as check_deck lists them, from 1."),
        screen: z.number().int().min(1).optional().describe("With `page`: which of its screens, from 1; the first unless given."),
        move: z.enum(["next", "previous"]).optional().describe("Step one screen forward or back from the slide on show."),
        picture: PICTURE,
        notes: NOTES,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ slide, page, screen, move, picture, notes }) =>
      onDeck(async (connection) => {
        const given = [slide, page, move].filter((each) => each !== undefined).length;
        if (given !== 1) throw new Error("Give exactly one of `slide`, `page` or `move`. current_slide says which slide is on show without moving.");
        if (screen !== undefined && page === undefined) throw new Error("`screen` goes with `page`. For a slide by its footer number, give `slide` alone.");
        const request =
          page !== undefined
            ? { page: pageNamed(await connection.pages(), page), screen: (screen ?? 1) - 1 }
            : slide !== undefined
              ? { slide }
              : { move: move ?? "next" };
        const { shown, window } = await connection.navigate({ ...request, ...(notes === true ? { notes } : {}) });
        return await shownResult(connection, shown, window, picture);
      }),
  );

  server.registerTool(
    "start_presenting",
    {
      title: "Present the deck, to rehearse together",
      description: [
        "Presents the deck in the author's burfdeck, as P does: full screen on the room's display, and the presenter view (notes, timers, the next slide) on the author's. From the slide on show unless told another, the same ways show_slide takes one.",
        "While it presents, show_slide moves the presentation (\"next slide\" steps it on), current_slide says where it is, and stop_presenting ends it. Needs burfdeck open on the deck: open_deck first if it is not.",
      ].join(" "),
      inputSchema: {
        slide: z.number().int().min(1).optional().describe("Present from this slide, by the number in its footer."),
        page: z.string().optional().describe("Present from this page: its name or its number as check_deck lists them."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ slide, page }) =>
      onDeck(async (connection) => {
        if (slide !== undefined && page !== undefined) throw new Error("Give `slide` or `page`, not both.");
        const from = page !== undefined ? { page: pageNamed(await connection.pages(), page) } : slide !== undefined ? { slide } : {};
        const { shown, window } = await connection.navigate({ ...from, present: "start" });
        if (!window) throw new Error("burfdeck is not open on this deck, so there is nothing to present from. open_deck opens it.");
        return { content: [{ type: "text", text: `Started presenting. ${shownText(shown, window)}` }] };
      }),
  );

  server.registerTool(
    "stop_presenting",
    {
      title: "End presenting",
      description: "Ends presenting the deck, as Esc does in a presenting window: both presenting windows close, and the author's window, beside nvim, is on show again, at the slide the presentation had got to, with nvim on its text.",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    () =>
      onDeck(async (connection) => {
        const { shown, window } = await connection.navigate({ present: "stop" });
        return { content: [{ type: "text", text: `Stopped presenting. ${shownText(shown, window)}` }] };
      }),
  );

  server.registerTool(
    "presenting_action",
    {
      title: "Press one of the presenting windows' keys",
      description: [
        "While the deck is being presented, does what one of the presenting windows' keys does, for driving a lecture from another device. `action` is one of:",
        "`blank` (B) blanks the room's screen to black, or brings it back;",
        "`timing` (T) shows or hides the timing plan in the presenter view, for a deck with `[timing]` in deck.toml;",
        "`demo` (D) shows the page's next live demo in place of the slide, going round its demos in turn;",
        "`video` (V) plays the slide's next video in place of it;",
        "`pause` (K) pauses the video playing, or plays it on;",
        "`close` (Ctrl ]) goes back from a demo or a video to the slide, or from the demo browser to the demo's terminal;",
        "`demo-next-step` and `demo-previous-step` (Page Down and Page Up in a demo) put the demo's next or previous step on its input line, without running it;",
        "`demo-run-step` (Enter in a demo) runs what is on the demo's input line, the step put there unless the presenter has typed over it, or opens the step's web page in the demo browser; it does not move on to the next step.",
        "Answers with what happened, or why nothing did (no demo on this page, say), and the slide on show. Moving between slides is show_slide's; starting and ending, start_presenting's and stop_presenting's. Refused when the deck is not being presented.",
      ].join(" "),
      inputSchema: {
        action: z.enum(PRESENTING_ACTIONS).describe("The key to press: blank, timing, demo, video, pause, close, demo-next-step, demo-previous-step or demo-run-step."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ action }) =>
      onDeck(async (connection) => {
        const { shown, window } = await connection.navigate({ action });
        return await shownResult(connection, shown, window, false);
      }),
  );

  server.registerTool(
    "list_decks",
    {
      title: "List the decks of the project",
      description: [
        "Every deck in the project the tools' deck belongs to (the folder holding its layouts/ and themes/): each deck's folder, from the project's folder, and its title, with the one the tools are on marked.",
        "Call it when the author names a deck to open (\"the git lecture\"), then open_deck with its folder. When burfdeck is open on no deck, it lists the decks opened lately instead, with their folders in full.",
      ].join(" "),
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return { content: [{ type: "text", text: await decks.list() }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "open_deck",
    {
      title: "Open a deck in burfdeck",
      description: [
        "Opens burfdeck's window on a deck, with nvim beside it, so show_slide and start_presenting have a window to drive. Without `deck`, the deck the tools are on; with it, another deck, which every tool then works on for the rest of the session (check_deck, render_slide and the rest).",
        "A deck already open is left as it is (inside the burfdeck app, its window is brought forward). Another deck opens in a window of its own; the window already open stays. Opening takes a few seconds while its pages are fitted.",
        "When the tools are served by the burfdeck app, they always work on the deck in the window the author used last, so a deck opened here is the one they work on until the author turns to another window.",
      ].join(" "),
      inputSchema: {
        deck: z
          .string()
          .optional()
          .describe("The deck's folder (the one holding deck.toml): as list_decks gives it, from the project's folder, or in full. The deck the tools are on unless given."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ deck }) => {
      try {
        const { connection, opened } = await decks.open(deck);
        const text = `${opened === "opened" ? "Opened" : "Already open:"} "${await connection.title()}" (${connection.folder}), ${(await connection.pages()).length} pages. The tools now work on this deck.`;
        return { content: [{ type: "text", text }] };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "current_slide",
    {
      title: "Which slide the author is looking at",
      description: [
        "The slide on show in the author's burfdeck window, the one nvim's cursor is in: its footer number, its page and its screen. Call it when the author talks about \"this slide\" or \"here\", before editing, so you change the page they mean.",
        "While presenting with a live demo on show in place of the slide, it also says which demo, which step is on its input line, and the slide's steps, marked as run or not (as data too, in the structured part, for a remote that shows them).",
      ].join(" "),
      inputSchema: { picture: PICTURE, notes: NOTES },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ picture, notes }) =>
      onDeck(async (connection) => {
        const { shown, window } = await connection.navigate(notes === true ? { notes } : {});
        return await shownResult(connection, shown, window, picture);
      }),
  );

  addGuides(server);
  return server;
}
