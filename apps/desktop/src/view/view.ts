// The page inside the app's window and inside the measurer, which is the same app with no window
// (main.ts). It is the only place the app runs the engine, so the live view, exported pictures and
// the assistant's pictures are all drawn by the same Chromium: Electron's own (CLAUDE.md, the four
// rules; docs/mvp-plan.md, section 3).
//
// In the measurer, the main process calls `window.burfdeck.fit` and `.draw` with a page's text;
// files are read by the main process, so this page never reads the disk.
//
// In the window, the page connects to the server (packages/server), whose address is in the
// page's own address, and draws whatever page the server sends, from the plan the server's
// measurer worked out. The window measures nothing: only the measurer decides where a page splits,
// and drawing a screen from a plan is quick enough to keep up with typing. ← and → ask the server
// for another page. The screen the nvim cursor is in is outlined, so the slide being looked at is
// the text being edited. P asks the server to present the deck from the page on show.
//
// Presenting is the same page in a third mode, in a full-screen window of its own (present.ts).
// What all three share, reading the project's files and building a page's canvas, is pages.ts.
//
// A page is drawn in the layout its page type names in the deck's theme (the theme's default page
// type when it names none). With no theme file, its type is read as a layout's name. Either way,
// a layout the project does not have falls back to title-body: the same rule the page checks use,
// so what is drawn is what is checked. The layouts and the theme are the project's own files,
// which the main process (or the server) reads and passes in.
//
// With a theme, a page is drawn in its page type's look: the theme's fonts (loaded from its
// folder), sizes and colours, its background and its footer. Without one (a deck outside a
// project, or one whose theme file is missing), it is drawn in the engine's stand-in styles.
import { readPage, type Theme } from "@burfdeck/format";
import {
  asBlock,
  drawBlock,
  drawFooter,
  drawScreen,
  drawSheet,
  fitPage,
  headerLookOf,
  picturesDecoded,
  stackedHeight,
  stackSheets,
  STAND_IN_FRAME,
  takesWholeSheet,
  type DrawnCanvas,
  type PageOptions,
  type PagePlan,
} from "@burfdeck/engine";
import type { BoxInfo, ClientMessage, FooterRequest, PageFit, PageInput, LayoutSetInput, PageTypeInfo, ServerMessage, ThemeInput } from "../protocol.js";
import { blockLabelText, blockRoomOf, canvasOf, frameCanvas, laidOut, layoutsOf, optionsFor, planOf, ready, sheetLookOf, themeFonts, themeOf, type LaidOut } from "./pages.js";
import { startPresenting } from "./present.js";
import { AppBars } from "./app-bars.js";
import { ExportDialog } from "./export-dialog.js";
import { DemoSetupDialog } from "./demo-setup-dialog.js";
import { PhoneRemote } from "./phone-remote.js";
import { Filmstrip } from "./filmstrip.js";
import { fitReportPanel } from "./fit-report.js";
import { startTerminalPanel } from "./terminal.js";
import { startHome } from "./home.js";
import { Search, type SearchItem } from "./search.js";
import { toast } from "./toast.js";

export interface ViewApi {
  /** Resolves once the fonts are loaded; nothing is fitted before then. */
  ready: Promise<void>;
  fit(page: PageInput): Promise<PageFit>;
  /** Draws one screen at the canvas's full size, with its footer when one is given. */
  draw(page: PageInput, screen: number, footer?: FooterRequest): Promise<void>;
  /**
   * Lays out every screen of every page one after another, each a printed page, footers and all,
   * ready for Electron's printing; returns how many screens there are. `endPrint` clears them.
   */
  printDeck(pages: PageInput[], footer?: string, slides?: number[]): Promise<number>;
  endPrint(): void;
  /** Every page type of the theme, and roughly how much each of its boxes holds. */
  pageTypes(project: { layouts?: Record<string, string>; theme?: ThemeInput; set?: LayoutSetInput }): Promise<PageTypeInfo[]>;
}

declare global {
  interface Window {
    burfdeck: ViewApi;
  }
}

const parameters = new URLSearchParams(location.search);
const requested = parameters.get("mode");
const mode = requested === "window" || requested === "present" || requested === "presenter" || requested === "terminal" || requested === "home" ? requested : "measure";
document.body.dataset.mode = mode;

/** The plan as plain data, for the server; it carries everything drawScreen needs. */
function report(name: string, plan: PagePlan, layouts: { first: LaidOut; later?: LaidOut }, canvas: DrawnCanvas): PageFit {
  const { frame } = canvas;
  // The room a set that stacks stacks its blocks in: the sheet inside its safe area.
  const room = frame.canvas.height - frame.safeArea.top - frame.safeArea.bottom;
  const styles = layouts.first.styles;
  const titleSize = plan.titleStep === undefined ? undefined : styles.title.sizes[plan.titleStep];
  return {
    page: name,
    screens: plan.screens.map((screen) => ({ items: screen.items, pieces: screen.pieces, repeated: screen.repeated, ...(screen.columns === undefined ? {} : { columns: screen.columns }) })),
    ...(titleSize === undefined ? {} : { titleSize }),
    bodySize: styles.flow.body.sizes[plan.bodyStep] ?? 0,
    problems: plan.problems.map((problem) => ({ code: problem.code, message: problem.message, line: problem.line })),
    ...(plan.titleStep === undefined ? {} : { titleStep: plan.titleStep }),
    bodyStep: plan.bodyStep,
    boxHeight: plan.boxHeight,
    columns: plan.columns,
    boxSteps: plan.boxSteps,
    code: plan.code,
    ...(plan.lanes === undefined ? {} : { lanes: plan.lanes }),
    fullness: plan.fullness,
    ...(plan.heights === undefined ? {} : { heights: plan.heights, sheetRoom: room }),
    sizes: {
      title: styles.title.sizes,
      body: styles.flow.body.sizes,
      boxes: Object.fromEntries(Object.entries(styles.boxes ?? {}).map(([name, style]) => [name, style.sizes])),
    },
    layout: layouts.first.name,
    ...(layouts.first.look === undefined ? {} : { look: layouts.first.look }),
    ...(layouts.later === undefined ? {} : { continuesAs: layouts.later.name }),
    ...(plan.later === undefined ? {} : { later: plan.later }),
    ...(plan.boxHeights === undefined ? {} : { boxHeights: plan.boxHeights }),
    ...(plan.moved === undefined ? {} : { moved: plan.moved }),
  };
}

/** Ordinary English, for measuring how wide a font's characters are on average. */
const SAMPLE = "The membrane lets some things through and keeps others out, which is how a cell keeps itself alive.";

/**
 * About how many characters of ordinary text fit across `width` in `style` at `size`, measured in
 * `box`, so the box's own capitals and letter spacing count.
 */
function charactersAcross(box: HTMLElement, style: { font: string; weight?: number; tracking?: number }, size: number, width: number): number {
  const probe = document.createElement("span");
  probe.textContent = SAMPLE;
  Object.assign(probe.style, {
    position: "absolute",
    visibility: "hidden",
    whiteSpace: "nowrap",
    fontFamily: `"${style.font}"`,
    fontWeight: String(style.weight ?? 400),
    fontSize: `${size}px`,
    letterSpacing: `${style.tracking ?? 0}em`,
  });
  box.append(probe);
  const each = probe.getBoundingClientRect().width / SAMPLE.length;
  probe.remove();
  return each > 0 ? Math.floor(width / each) : 0;
}

/**
 * How much each box of a page type holds: its canvas is drawn as the plainest page of that type
 * would be (a one-line title, a one-line point, and a line in each box the layout requires), and
 * each box is measured there at each of its sizes. Optional boxes are left empty, so their rows
 * take no room: a page that also fills them (a callout, say) has that much less room for its
 * points. The box that spills is measured for lines and one-line points on a screen; the others,
 * which grow with their text, for characters on a line and the line limit the theme sets. A box
 * drawn over a picture is as wide as its text, up to the safe area, so it is measured across the
 * safe area.
 */
async function measurePageType(name: string, theme: Theme, laid: LaidOut): Promise<PageTypeInfo | undefined> {
  const layout = laid.layout;
  if (layout === undefined || laid.resolved === undefined) return undefined;
  const boxes = Object.values(layout.boxes);
  const flowing = boxes.find((box) => box.flows);
  const others = boxes.filter((box) => box.name !== "title" && !box.flows && box.role !== "figure");
  /** The page drawn with a line in its required boxes only, or in every box, and its plan. */
  const drawSample = async (everyBox: boolean) => {
    const sample = [
      ...(layout.boxes.title === undefined ? [] : ["# A title", ""]),
      ...(flowing === undefined ? [] : [flowing.role === "code" ? "```\nconst line = 1;\n```" : "- A point", ""]),
      ...others.filter((box) => everyBox || box.required).flatMap((box) => [`::: ${box.name}`, "A line", ":::", ""]),
    ].join("\n");
    const page = readPage(sample);
    const canvas = canvasOf(laid);
    document.body.append(canvas.canvas);
    const plan = await fitPage(canvas, page, laid.styles, {});
    drawScreen(canvas, page, laid.styles, plan, 0, {});
    return { canvas, plan };
  };
  // The box that spills is measured on the plainest page; every other box with all of them
  // filled, since an empty optional box takes no room at all.
  const plain = await drawSample(false);
  const full = await drawSample(true);
  try {
    const infos: BoxInfo[] = [];
    for (const box of boxes) {
      const { canvas, plan } = box.flows ? plain : full;
      const element = canvas.boxes[box.name];
      const style = box.name === "title" ? laid.styles.title : box.flows ? laid.styles.flow.body : laid.styles.boxes?.[box.name];
      const info: BoxInfo = { name: box.name, role: box.role, required: box.required, flows: box.flows, steps: [] };
      if (box.flows) {
        info.columns = box.columns;
        if (box.continuesAs !== undefined) info.continuesAs = box.continuesAs;
      }
      const maxLines = (style as { maxLines?: number } | undefined)?.maxLines;
      if (maxLines !== undefined && !box.flows) info.maxLines = maxLines;
      if (element !== undefined && style !== undefined && box.role !== "figure") {
        const { width, height } = element.getBoundingClientRect();
        const across = box.flows ? (plan.lanes?.width ?? width) : box.over !== undefined ? canvas.grid.getBoundingClientRect().width : width;
        for (const size of style.sizes) {
          const step: BoxInfo["steps"][number] = { size, characters: charactersAcross(element, style, size, across) };
          if (box.flows) {
            const line = size * style.lineHeight;
            const gap = laid.styles.flow.gap * size;
            step.lines = Math.floor(height / line);
            step.points = Math.floor((height + gap) / (line + gap));
          }
          info.steps.push(step);
        }
      }
      infos.push(info);
    }
    const pageType = theme.pageTypes[name];
    return {
      name,
      layout: layout.name,
      ...(pageType?.look === undefined ? {} : { look: pageType.look }),
      isDefault: name === theme.defaultPageType,
      boxes: infos,
    };
  } finally {
    plain.canvas.canvas.remove();
    full.canvas.canvas.remove();
  }
}

/** Waits for a drawn canvas's pictures to decode and for the browser to paint it. */
async function painted(canvas: HTMLElement): Promise<void> {
  await picturesDecoded(canvas);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

// The measurer: each page is measured on canvases of its own layouts, the first of them at full
// size in the top-left corner, where a picture of a screen is taken.
if (mode === "measure") {
  const planFor = async (page: PageInput) => {
    await ready;
    await themeFonts(page);
    const parsed = readPage(page.text);
    const layouts = layoutsOf(parsed, page);
    for (const old of document.querySelectorAll("[data-measuring]")) old.remove();
    const first = canvasOf(layouts.first);
    const later = layouts.later === undefined ? undefined : canvasOf(layouts.later);
    for (const canvas of [first, later]) {
      if (canvas === undefined) continue;
      canvas.canvas.dataset.measuring = "";
      document.body.append(canvas.canvas);
    }
    const options: PageOptions = {
      ...optionsFor(page),
      ...(later === undefined || layouts.later === undefined ? {} : { continuation: { canvas: later, styles: layouts.later.styles } }),
      ...(page.set?.stack === true ? { stack: true } : {}),
    };
    const blockRoom = blockRoomOf(first, layouts.first.name, page);
    if (blockRoom !== undefined) options.blockRoom = blockRoom;
    return { parsed, layouts, first, later, options, plan: await fitPage(first, parsed, layouts.first.styles, options) };
  };
  /**
   * Prints a deck on a layout set that stacks (issue 128): every screen drawn as a block, only as
   * tall as its content, then the blocks stacked down the sheets in the deck's order, each under
   * a header line with its slide label, and a footer on each sheet numbering sheets. A screen whose
   * layout takes a whole sheet is printed as it is, on a sheet of its own. Returns the number of
   * sheets.
   *
   * Each block is labelled with its slide number (`blockLabelText`), on sheets in the sheet's own
   * look (`sheetLookOf`).
   *
   * On a set that scrolls (`stack = "scroll"`, issue 136) there are no sheets: see `printScroll`.
   * Returns the number of printed pages then.
   */
  const printStacked = async (pages: PageInput[], footer: string | undefined, slides: number[] | undefined): Promise<number> => {
    // Blocks are measured where they are drawn, so they wait on the page in a holder of their own,
    // which fitting the next page (planFor) does not clear away.
    const holder = document.createElement("div");
    holder.dataset.stacking = "";
    document.body.append(holder);
    const items: { canvas: DrawnCanvas; height: number; whole: boolean; label: string; look: LaidOut }[] = [];
    for (const [position, page] of pages.entries()) {
      const { parsed, plan, options, layouts } = await planFor(page);
      for (const index of plan.screens.keys()) {
        const look = index > 0 && plan.later !== undefined && layouts.later !== undefined ? layouts.later : layouts.first;
        const canvas = canvasOf(look);
        holder.append(canvas.canvas);
        drawScreen(canvas, parsed, layouts.first.styles, plan, index, options);
        const whole = look.layout !== undefined && takesWholeSheet(look.layout);
        items.push({ canvas, height: await asBlock(canvas, blockRoomOf(canvas, look.name, page)), whole, label: blockLabelText(slides, position, index), look });
      }
    }
    const firstItem = items[0];
    if (firstItem === undefined) return 0;
    const firstFrame = firstItem.canvas.frame;
    // One look for every sheet of the handout: its paper, its palette, its footer and its block
    // label are the default look's, whatever looks the pages on it are in, so they do not change
    // from sheet to sheet.
    const project = pages[0];
    const sheetLook = project === undefined ? undefined : sheetLookOf(firstItem.look.name, project);
    const header = sheetLook?.header ?? headerLookOf(firstItem.look.footer);
    const blockLook = sheetLook ?? { header, background: "#ffffff" };
    if (project?.set?.scroll === true) {
      const printed = printScroll(items, blockLook);
      holder.remove();
      await Promise.all([...document.querySelectorAll<HTMLElement>("[data-print]")].map((sheet) => picturesDecoded(sheet)));
      return printed;
    }
    const room = firstFrame.canvas.height - firstFrame.safeArea.top - firstFrame.safeArea.bottom;
    // Each block's height as drawSheet will draw it, its header line and any panel included.
    const sheets = stackSheets(items.map((item) => ({ height: item.whole ? item.height : stackedHeight(item, blockLook), whole: item.whole })), room, firstFrame.gap);
    for (const [number, sheet] of sheets.entries()) {
      const placed = sheet.flatMap((index) => items[index] ?? []);
      const first = placed[0];
      if (first === undefined) continue;
      let printed: HTMLElement;
      if (first.whole) {
        drawFooter(first.canvas, first.look.footer, footer, number + 1);
        printed = first.canvas.canvas;
      } else {
        printed = drawSheet(
          document,
          first.canvas.frame,
          placed.map((item) => ({ canvas: item.canvas, height: item.height, label: item.label })),
          sheetLook ?? { header, footer: first.look.footer, background: "#ffffff" },
          footer,
          number + 1,
        );
      }
      printed.dataset.print = "";
      document.body.append(printed);
    }
    holder.remove();
    await Promise.all([...document.querySelectorAll<HTMLElement>("[data-print]")].map((sheet) => picturesDecoded(sheet)));
    return sheets.length;
  };
  /**
   * Prints a deck on a set that scrolls (`stack = "scroll"`, issue 136): each block on a printed
   * page of its own, only as tall as the block, so a phone's PDF viewer scrolls through the deck
   * as one column. Returns the number of printed pages.
   *
   * Each block is printed as the window's block view draws it (`drawBlock`): its label line, the
   * block (on a panel when its paper differs from the sheet's), and the set's gap above and below.
   * A page whose layout takes a whole sheet, such as a title page, is a whole screen. There is no
   * footer: with no sheets there is nothing to number, and each block's label gives its slide.
   *
   * Every printed page gets a CSS `@page` rule of its own with its size, named by the page's
   * `page` property, and the measurer prints with `preferCSSPageSize` (printedPage in main.ts).
   * That is how Chromium prints pages of different heights in one PDF; the spike in issue 137
   * found it, and `page-heights.test.ts` keeps checking it. Chromium also makes each page about
   * 0.72 pixels wider than asked, so the document's own background is the sheet's colour while it
   * prints; otherwise that sliver showed as a white line beside a dark page.
   */
  const printScroll = (items: { canvas: DrawnCanvas; height: number; whole: boolean; label: string }[], look: Parameters<typeof drawBlock>[3]): number => {
    const rules: string[] = [];
    for (const [index, item] of items.entries()) {
      const printed = item.whole ? item.canvas.canvas : drawBlock(document, item.canvas.frame, item, look);
      const name = `burfdeck-page-${index + 1}`;
      rules.push(`@page ${name} { size: ${printed.style.width} ${printed.style.height}; margin: 0; }`);
      printed.style.setProperty("page", name);
      printed.dataset.print = "";
      document.body.append(printed);
    }
    const sizes = document.createElement("style");
    sizes.dataset.printPages = "";
    sizes.textContent = rules.join("\n");
    document.head.append(sizes);
    document.documentElement.style.background = look.background;
    return items.length;
  };
  window.burfdeck = {
    ready,
    async fit(page) {
      const { plan, layouts, first } = await planFor(page);
      return report(page.name, plan, layouts, first);
    },
    async draw(page, screen, footer) {
      const { parsed, plan, options, layouts, first, later } = await planFor(page);
      // A later screen of a page that continues in another layout is that layout's canvas; the
      // one drawn goes to the top-left corner, where the picture is taken, and the other is hidden.
      const target = screen > 0 && plan.later !== undefined && later !== undefined ? later : first;
      for (const canvas of [first, later]) if (canvas !== undefined && canvas !== target) canvas.canvas.style.display = "none";
      document.body.prepend(target.canvas);
      drawScreen(target, parsed, layouts.first.styles, plan, screen, options);
      const look = target === later && layouts.later !== undefined ? layouts.later : layouts.first;
      if (footer !== undefined) drawFooter(target, look.footer, footer.words, footer.number);
      else target.canvas.querySelector("[data-burfdeck='footer']")?.remove();
      await painted(target.canvas);
    },
    async printDeck(pages, footer, slides) {
      // Each page is fitted on its measuring canvases, then each of its screens drawn on a canvas
      // of its own, of the screen's layout, so the printed screens split exactly as the window's:
      // the same plans, drawn the same way. The screen number counts on across the deck.
      document.body.dataset.printing = "";
      if (pages[0]?.set?.stack === true) return printStacked(pages, footer, slides);
      let number = 0;
      const printed: DrawnCanvas[] = [];
      for (const page of pages) {
        const { parsed, plan, options, layouts } = await planFor(page);
        for (const index of plan.screens.keys()) {
          const layout = index > 0 && plan.later !== undefined && layouts.later !== undefined ? layouts.later : layouts.first;
          const canvas = canvasOf(layout);
          canvas.canvas.dataset.print = "";
          printed.push(canvas);
          drawScreen(canvas, parsed, layouts.first.styles, plan, index, options);
          drawFooter(canvas, layout.footer, footer, ++number);
        }
      }
      // Added once every page is measured: the measuring canvases are replaced page by page.
      for (const canvas of printed) document.body.append(canvas.canvas);
      await Promise.all([...document.querySelectorAll<HTMLElement>("[data-print]")].map((sheet) => picturesDecoded(sheet)));
      return number;
    },
    endPrint() {
      for (const canvas of document.querySelectorAll("[data-print], [data-stacking], style[data-print-pages]")) canvas.remove();
      document.documentElement.style.background = "";
      delete document.body.dataset.printing;
    },
    async pageTypes(project) {
      await ready;
      await themeFonts(project);
      const theme = themeOf(project.theme);
      if (theme === undefined) throw new Error("The deck's theme file could not be read, so it has no page types to list.");
      const all: PageTypeInfo[] = [];
      for (const [name, pageType] of Object.entries(theme.pageTypes)) {
        const info = await measurePageType(name, theme, laidOut(pageType.layout, pageType.look, project));
        if (info !== undefined) all.push(info);
      }
      return all;
    },
  };
}

// The window: the page the server sent, its screens side by side, scaled to fit.
type PageMessage = Extract<ServerMessage, { type: "page" }>;
let deck: {
  title: string;
  folder?: string;
  pages: string[];
  footer?: string;
  screens: number[];
  layouts: Record<string, string>;
  theme?: ThemeInput;
  themeName?: string;
  problems?: number[];
  titles?: string[];
  files?: { path: string; kind: "deck" | "theme" | "layout" }[];
  projectProblems?: string[];
  deckProblems?: string[];
  themeWarnings?: string[];
  /** The layout sets the switcher offers, and the one on view with its canvas. */
  sets: string[];
  /** Each of those sets' size and settings, for the Export dialog's line about what it makes. */
  setDetails?: LayoutSetInput[];
  set: LayoutSetInput;
  /** On a set that stacks, each page's first slide number, for the label above its block. */
  slides?: number[];
} = { title: "", pages: [], screens: [], layouts: {}, sets: ["presentation"], set: { name: "presentation", canvas: STAND_IN_FRAME.canvas } };

/**
 * Whether the page on show was fitted in the layout set on view. Just after the author switches
 * set, the deck arrives with the new set's layouts a moment before the page fitted in it; until
 * then the slide is left as it was, rather than drawn in layouts it was not split for.
 */
const shownInSet = (): boolean => shown === undefined || shown.report.layoutSet === deck.set.name;
// The project's problems last shown, as one text, so the same ones are not shown again with every
// deck message, only when they change.
let projectProblemsShown = "";
// Likewise the theme's mistakes last shown, and deck.toml's.
let themeWarningsShown = "";
let deckProblemsShown = "";
// The demos' cleanup commands that failed since cleaning them all up (Ctrl K) began, said again
// when it is done.
let cleanupFailures: string[] = [];
let shown: PageMessage | undefined;
// The screen the nvim cursor is in, as the server last said; outlined while its page is shown.
let focus: { page: string; screen: number } | undefined;
let notice = "Connecting to the server…";
// Beside the editor, one screen of the page is shown at a time: the one nvim's cursor is in, or
// the one stepped to with ‹ and ›. -1 is the page's last, for stepping back onto a page.
let onScreen = 0;
let send: (message: ClientMessage) => void = () => undefined;
// The filmstrip along the bottom, beside the editor only; and the screen a thumbnail asked for,
// kept until its page arrives, so the page's arrival does not reset it to the cursor's screen.
let filmstrip: Filmstrip | undefined;
let bars: AppBars | undefined;
let search: Search | undefined;
// The file nvim is in, as the server last said, for the editor's header: any file, not only a page.
let editingPath: string | undefined;
// Requests that wait for an answer (a new page), by id: called with the reason it failed, or with
// nothing when it was done.
const answers = new Map<number, (problem?: string) => void>();
let lastId = 0;
// Requests whose answer carries something back (the Export dialog's fit report and its export),
// by id: `done` gets the server's answer, `failed` the reason when the server says no or the
// connection drops. Without this, an answer would be read as news for the whole window.
const replies = new Map<number, { done: (message: ServerMessage) => void; failed: (problem: string) => void }>();
/** Sends a request that the server answers with its `id`, and waits for that answer. */
function ask<T extends ServerMessage["type"]>(type: T, request: (id: number) => ClientMessage): Promise<Extract<ServerMessage, { type: T }>> {
  return new Promise((resolve, reject) => {
    const id = ++lastId;
    replies.set(id, {
      done: (message) => {
        if (message.type === type) resolve(message as Extract<ServerMessage, { type: T }>);
        else reject(new Error(`The server answered with ${message.type}, not ${type}.`));
      },
      failed: (problem) => reject(new Error(problem)),
    });
    send(request(id));
  });
}
let exportDialog: ExportDialog | undefined;
/** Setup's questions and the demos' setup terminal (demo-setup-dialog.ts), over the window. */
let setupDialog: DemoSetupDialog | undefined;
/** The phone remote: "Allow this phone?" over the window, and the phone's state in the status bar. */
let phone: PhoneRemote | undefined;
let picked: { page: string; screen: number } | undefined;
const editing = (): boolean => document.body.dataset.editing !== undefined;

function line(text: string, className?: string): HTMLParagraphElement {
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  if (className !== undefined) paragraph.className = className;
  return paragraph;
}

async function render(): Promise<void> {
  await ready;
  await themeFonts(deck);
  if (editing()) {
    renderBesideEditor();
    return;
  }
  const main = document.querySelector("main") ?? document.body.appendChild(document.createElement("main"));
  const about = document.createElement("div");
  about.id = "about";
  if (shown === undefined) {
    about.append(line(notice));
    main.replaceChildren(about);
    return;
  }
  if (!shownInSet()) return;
  const page = shown;
  const parsed = readPage(page.text);
  const plan = planOf(page.fit);
  // The layouts and the look the measurer drew the page in, by the names it reports.
  const first = laidOut(page.fit.layout, page.fit.look, deck);
  const later = page.fit.continuesAs === undefined ? undefined : laidOut(page.fit.continuesAs, page.fit.look, deck);
  const screens = document.createElement("div");
  screens.id = "screens";
  const canvases = plan.screens.map((_, index) => {
    const canvas = canvasOf(index > 0 && plan.later !== undefined && later !== undefined ? later : first);
    const frame = document.createElement("div");
    frame.className = "screen";
    frame.append(canvas.canvas);
    screens.append(frame);
    return canvas;
  });
  const fit = page.fit;
  const position = deck.pages.indexOf(page.page) + 1;
  about.append(
    line(
      `${deck.title} · page ${position} of ${deck.pages.length}: ${page.page} · ${fit.screens.length} ${fit.screens.length === 1 ? "screen" : "screens"} · ` +
        `${fit.titleSize === undefined ? "no title" : `title ${fit.titleSize}px`}, body ${fit.bodySize}px · ← → to move between pages`,
    ),
    ...[...page.checks, ...fit.problems].sort((a, b) => a.line - b.line).map((problem) => line(`Line ${problem.line}: ${problem.message}`, "problem")),
  );
  if (notice !== "") about.append(line(notice, "problem"));
  main.replaceChildren(screens, about);
  const options: PageOptions = optionsFor(page);
  // The screen number counts screens across the deck: this page's first comes after every screen
  // of the pages before it. Until the server has fitted them all, it counts the ones it has.
  const before = deck.screens.slice(0, Math.max(position - 1, 0)).reduce((sum, count) => sum + count, 0);
  canvases.forEach((canvas, index) => {
    const continuation = later === undefined ? {} : { continuation: { canvas, styles: later.styles } };
    drawScreen(canvas, parsed, first.styles, plan, index, { ...options, ...continuation });
    const look = index > 0 && plan.later !== undefined && later !== undefined ? later : first;
    drawFooter(canvas, look.footer, deck.footer, before + index + 1);
  });
  fitToWindow();
  markFocus();
}

/** An element with a class and, optionally, its text. */
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

/**
 * The slide panel beside the editor (issue 56), to the Penpot board "Main window / dark": a toolbar
 * saying which page and screen it is and in which page type, with the layout set switcher and
 * buttons to step through the screens; the screen itself, on the stage; and, until the fit report
 * has its panel (issue 57), a line about the page and its problems.
 */
function renderBesideEditor(): void {
  const main = document.querySelector("main");
  if (main === null) return;
  const editorFile = document.getElementById("editor-file");
  if (shown === undefined) {
    const about = element("div", "about");
    about.id = "about";
    about.append(line(notice));
    main.replaceChildren(about);
    return;
  }
  if (!shownInSet()) return;
  const page = shown;
  const parsed = readPage(page.text);
  const plan = planOf(page.fit);
  const last = plan.screens.length - 1;
  const screen = onScreen < 0 ? last : Math.min(onScreen, last);
  onScreen = screen;
  const position = deck.pages.indexOf(page.page) + 1;
  if (editorFile !== null) editorFile.textContent = editingPath ?? `pages/${focus?.page ?? page.page}.md`;
  filmstrip?.show(page.page, screen);

  // The toolbar.
  const toolbar = element("div", "toolbar");
  const crumbs = element("div", "crumbs");
  crumbs.append(element("b", "page", `Page ${position}`), element("span", "name", page.page), element("span", "dot", "·"), element("span", "on-screen", `Screen ${screen + 1} of ${plan.screens.length}`));
  const pageType = parsed.type ?? themeOf(deck.theme)?.defaultPageType ?? page.fit.layout;
  const chip = element("span", "chip", pageType);
  chip.title = `The page type: the ${page.fit.layout} layout${page.fit.look === undefined ? "" : `, in the ${page.fit.look} look`}`;
  // The layout set switcher: one button for each set the server says this deck can be viewed in
  // (its theme supports it and the project has its layouts), never a fixed list, so it offers
  // exactly what the theme and project provide. With only one set there is nothing to switch, and
  // it is left out. A click asks the server, which fits and sends every page again in that set.
  const switcher = element("div", "switcher");
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", "Layout set");
  for (const set of deck.sets) {
    const button = element("button", "set", set.charAt(0).toUpperCase() + set.slice(1));
    button.type = "button";
    button.dataset.set = set;
    button.title = `View the deck in the ${set} layouts`;
    button.setAttribute("aria-pressed", String(set === deck.set.name));
    button.addEventListener("click", () => {
      if (set !== deck.set.name) send({ type: "view", layoutSet: set });
    });
    switcher.append(button);
  }
  const previous = element("button", "nav", "‹");
  previous.type = "button";
  previous.title = "The screen before";
  const next = element("button", "nav", "›");
  next.type = "button";
  next.title = "The next screen";
  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  toolbar.append(crumbs, chip, element("span", "spacer"), ...(deck.sets.length > 1 ? [switcher] : []), previous, next);

  // The stage, with the one screen.
  const stage = element("div", "stage");
  const first = laidOut(page.fit.layout, page.fit.look, deck);
  const later = page.fit.continuesAs === undefined ? undefined : laidOut(page.fit.continuesAs, page.fit.look, deck);
  const look = screen > 0 && plan.later !== undefined && later !== undefined ? later : first;
  const canvas = canvasOf(look);
  const frame = element("div", "screen");
  frame.append(canvas.canvas);
  stage.append(frame);

  // The fit report: clicking a problem takes nvim to its line, and the keyboard back to nvim.
  const report = fitReportPanel(page, parsed, screen, (lineNumber) => {
    send({ type: "goto", page: page.page, line: lineNumber });
    document.querySelector<HTMLElement>("#editor .xterm-helper-textarea")?.focus();
  });
  if (notice !== "") report.prepend(line(notice, "notice"));
  main.replaceChildren(toolbar, stage, report);

  const before = deck.screens.slice(0, Math.max(position - 1, 0)).reduce((sum, count) => sum + count, 0);
  drawScreen(canvas, parsed, first.styles, plan, screen, { ...optionsFor(page), ...(later === undefined ? {} : { continuation: { canvas, styles: later.styles } }) });
  const drawing = ++stageDrawing;
  if (deck.set.stack === true) {
    // On a set that stacks, the screen is shown as it will sit on the handout. No footer: a
    // stacked handout numbers its sheets, and which sheet a page lands on is only known once the
    // whole deck is stacked, when it is printed. A screen whose layout takes a whole sheet is
    // shown as that sheet; any other is cut to its block under its label.
    if (look.layout !== undefined && takesWholeSheet(look.layout)) fitStage();
    else void showBlock(canvas, frame, blockLabelText(deck.slides, position - 1, screen), look, drawing);
    return;
  }
  drawFooter(canvas, look.footer, deck.footer, before + screen + 1);
  fitStage();
}

/**
 * Counts the stage's drawings, so a block still being measured is dropped when a newer drawing
 * has replaced it: typing redraws the stage with every keystroke, and a block measured for an
 * older text must not land on top of the new one.
 */
let stageDrawing = 0;

/**
 * Cuts the screen on the stage to its block and shows it under its label, as on the handout's
 * sheet (`drawBlock`). Measuring the block waits for its pictures, so the screen is hidden until
 * then rather than flashing up at a whole sheet's height first.
 */
async function showBlock(canvas: DrawnCanvas, frame: HTMLElement, label: string, look: LaidOut, drawing: number): Promise<void> {
  frame.style.visibility = "hidden";
  const height = await asBlock(canvas, blockRoomOf(canvas, look.name, deck));
  if (drawing !== stageDrawing) return;
  const sheet = sheetLookOf(look.name, deck);
  frame.replaceChildren(drawBlock(document, canvas.frame, { canvas, height, label }, sheet));
  frame.style.visibility = "";
  fitStage();
}

/** Scales the screen beside the editor to the stage, with the design's margin around it. */
function fitStage(): void {
  const stage = document.querySelector<HTMLElement>("main .stage");
  const frame = stage?.querySelector<HTMLElement>(".screen");
  const canvas = frame?.querySelector<HTMLElement>("[data-burfdeck='canvas']");
  if (stage === null || stage === undefined || frame === null || frame === undefined || canvas === null || canvas === undefined) return;
  frameCanvas(frame, canvas, { width: Math.max(stage.clientWidth - 80, 1), height: Math.max(stage.clientHeight - 50, 1) });
}

/** Steps one screen on (1) or back (-1), on into the next page or back into the one before. */
function step(by: 1 | -1): void {
  if (shown === undefined) return;
  const screens = shown.fit.screens.length;
  const at = deck.pages.indexOf(shown.page);
  if (by === 1 && onScreen < screens - 1) onScreen++;
  else if (by === -1 && onScreen > 0) onScreen--;
  else {
    const other = deck.pages[at + by];
    if (other === undefined) return;
    onScreen = by === 1 ? 0 : -1;
    send(by === 1 ? { type: "show", page: other } : { type: "show", page: other, screen: "last" });
    return;
  }
  redraw();
}

/** Outlines the screen the cursor is in, if its page is the one shown, and brings it into view. */
function markFocus(): void {
  const frames = [...document.querySelectorAll<HTMLElement>("#screens .screen")];
  frames.forEach((frame, index) => {
    frame.toggleAttribute("data-focused", focus !== undefined && focus.page === shown?.page && focus.screen === index);
  });
  document.querySelector("#screens .screen[data-focused]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Scales every screen so the whole page fits the window side by side. */
function fitToWindow(): void {
  const screens = document.getElementById("screens");
  if (screens === null) return;
  const frames = [...screens.querySelectorAll<HTMLElement>(".screen")];
  const gap = 16;
  const available = { width: (screens.clientWidth - gap * (frames.length - 1)) / Math.max(frames.length, 1), height: screens.clientHeight };
  for (const frame of frames) {
    const canvas = frame.querySelector<HTMLElement>("[data-burfdeck='canvas']");
    if (canvas === null) continue;
    frameCanvas(frame, canvas, available);
  }
}

// The deck's live demos, as the server last said, for the title bar's Demos button and for the
// warning given when presenting starts with a demo not ready.
let demos: Extract<ServerMessage, { type: "demos" }> | undefined;

/**
 * The demos changed. When Setup ends, says how it went: in a moment, by itself, when every demo is
 * ready; until it is closed when one failed, with why, since presenting that demo would not work.
 */
function demosChanged(message: Extract<ServerMessage, { type: "demos" }>): void {
  const wasRunning = demos?.setup === "running";
  const mistakesBefore = (demos?.demos ?? []).flatMap((demo) => demo.problems).join("\n");
  demos = message;
  bars?.setDemos(message);
  // A demo's folder or demo.toml with a mistake in it: said once, until closed, when the mistakes
  // change. A demo.toml is not a page, so nvim has no line to show it on, and a mistake that still
  // lets the file be read (a misspelt field) would otherwise go unnoticed until the lecture.
  const mistakes = message.demos.flatMap((demo) => demo.problems);
  if (mistakes.length > 0 && mistakes.join("\n") !== mistakesBefore && message.setup !== "running") {
    toast(mistakes.length === 1 ? "A demo has a mistake" : "Some demos have mistakes", mistakes, { stays: true, icon: "⚠" });
  }
  if (!wasRunning || message.setup === "running") return;
  const failed = message.demos.filter((demo) => demo.state !== "ready");
  if (failed.length === 0) toast("Demos ready", `Built and started ${message.demos.length} ${message.demos.length === 1 ? "demo" : "demos"}. They stay ready until burfdeck closes.`, { icon: "✓" });
  else toast("Some demos could not be set up", [...failed.map((demo) => `${demo.title}: ${demo.detail ?? (demo.problems.length > 0 ? demo.problems.join(" ") : demo.state)}`), ...(message.log ?? []).slice(-3)], { stays: true, icon: "⚠" });
}

/**
 * Presents from `page`. A demo that is not ready is said first, in a notice that stays, so it is
 * found now rather than at its slide; presenting starts anyway, since most slides need no demo.
 * With `slidesOnly` (Shift P), the slides alone, full screen on this window's screen, with no
 * presenter view: a quick look at how the slides present, from the desk. With `presenter` (Ctrl P),
 * the presenter view even on one screen, to rehearse with it at a desk (issue 225): there P alone
 * gives it only when burfdeck was started with --presenter, which the author cannot see from here.
 */
function present(page: string, slidesOnly = false, presenter = false): void {
  const waiting = (demos?.demos ?? []).filter((demo) => demo.state !== "ready");
  if (waiting.length > 0) {
    toast(
      waiting.length === 1 ? "A demo is not ready" : `${waiting.length} demos are not ready`,
      [...waiting.map((demo) => `${demo.title}: ${demo.detail ?? demo.state.replace("-", " ")}`), "Set up demos in the title bar builds and starts them."],
      { stays: true, icon: "⚠" },
    );
  }
  send({ type: "present", page, screen: windowScreen(), ...(slidesOnly ? { slidesOnly } : presenter ? { presenter } : {}) });
}

/**
 * Says the theme and layouts were read again, with the design's notice: in a moment, and by
 * itself, when everything read; until it is closed when a file has a mistake in it, since the
 * slides then stay in the last good copy of that file and the author needs to know why their change
 * does not show.
 */
function reloaded(message: Extract<ServerMessage, { type: "reloaded" }>): void {
  const seconds = (message.took / 1000).toFixed(1);
  const done = `Reloaded ${message.pages} ${message.pages === 1 ? "page" : "pages"} and ${message.layouts} ${message.layouts === 1 ? "layout" : "layouts"} in ${seconds} s.`;
  if (message.problems.length > 0) toast("Kept the last good copy", [...message.problems, "The slides use each file as it last read until it is fixed."], { stays: true, icon: "⚠" });
  // Still not compatible after the reload: that stays on show, rather than "reloaded" over it.
  else if ((deck.projectProblems ?? []).length > 0) showProjectProblems(deck.projectProblems ?? []);
  // The theme read with mistakes: said rather than "reloaded", which would look like all is well.
  else if ((deck.themeWarnings ?? []).length > 0) showThemeWarnings(deck.themeWarnings ?? []);
  else toast("Theme and layouts reloaded", done);
}

/**
 * Says the theme's layout sets do not fit together (issue 37), until it is closed: a layout one
 * set lacks, "Not compatible: paper is missing full-image". The page types built on it cannot be
 * chosen, and the pages using one are warned on their lines; this is the one place the reason is
 * said for the whole theme, so a theme designer sees it as soon as the set is short.
 */
function showProjectProblems(problems: string[]): void {
  toast("The theme's layout sets do not fit together", problems, { stays: true, icon: "⚠" });
}

/** The theme's mistakes, each setting with one using its default until it is fixed. */
function showThemeWarnings(warnings: string[]): void {
  toast("The theme has mistakes", [...warnings, "Each setting with a mistake uses its default until it is fixed."], { stays: true, icon: "⚠" });
}

/**
 * Marks which pane has the keyboard (issue 157): "nvim", "slide", or "none" while the search box or
 * the Export dialog has it. Before, nothing showed it, and → pressed in the wrong pane moved nvim's
 * cursor instead of the page, or the other way round. The workspace carries it as data-keys; the
 * stylesheet draws a frame inside that pane and shows its hint of the keys that work there. It is
 * worked out from where focus actually is, after every move of focus, so a click changes it as
 * surely as a key.
 */
function updateKeys(): void {
  const workspace = document.getElementById("workspace");
  if (workspace === null) return;
  const active = document.activeElement;
  const inEditor = active !== null && document.getElementById("editor")?.contains(active) === true;
  const dialog = search?.open === true || (exportDialog !== undefined && !exportDialog.element.hidden) || setupDialog?.open === true || phone?.open === true;
  workspace.dataset.keys = inEditor ? "nvim" : dialog ? "none" : "slide";
}

/**
 * Gives the keyboard to the slide: what nvim asks for with Ctrl W then l or → (terminal.ts). The
 * terminal's hidden text box is let go of, which leaves the keys with the page itself, where the
 * window's own keys (the arrows, P) are handled.
 */
function focusSlide(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  updateKeys();
}

/**
 * The screen this window is on, for presenting (issue 161): the presenter view opens there and the
 * audience's window on another screen. Chromium describes the window's own screen to its page, also
 * on a Wayland desktop, which tells a window which screen it is on though it will not let the app
 * place it. `availLeft` and `availTop` (Chromium's, not yet in TypeScript's types) are the corner
 * of the part of the screen windows may use, a point on the screen in the desktop's coordinates.
 */
function windowScreen(): { x: number; y: number; width: number; height: number } {
  const seen = window.screen as Screen & { availLeft?: number; availTop?: number };
  return { x: seen.availLeft ?? 0, y: seen.availTop ?? 0, width: seen.width, height: seen.height };
}

/**
 * Presents the deck from the page on show: what P and the title bar's Present button both do.
 * Shift P, or Shift and the button, presents the slides alone; Ctrl P, or Ctrl and the button, with
 * the presenter view even on one screen.
 */
function presentShown(slidesOnly = false, presenter = false): void {
  if (shown !== undefined) present(shown.page, slidesOnly, presenter);
}

/** Gives the keyboard back to nvim, without a click, which nvim would take as a click in its text. */
function focusEditor(): void {
  document.querySelector<HTMLElement>("#editor .xterm-helper-textarea")?.focus();
}

/**
 * Closes this deck for the no-project screen, to open another: nvim is asked to quit, and asks
 * about unsaved pages itself, so the keyboard goes to it to answer.
 */
function leaveDeck(): void {
  window.burfdeckHome?.leave();
  focusEditor();
}

/** Opens the Export dialog (export-dialog.ts) on the deck as it is now, in the set on view. */
function openExport(): void {
  search?.close();
  exportDialog?.show(deck);
  updateKeys();
}

/** What each of the deck's other files is, in the search box's list. */
const FILE_PURPOSE = {
  deck: "The deck: its title, theme, and its pages in order. Move or take out a page here",
  theme: "The theme: fonts, colours, sizes, looks and page types",
  layout: "A layout of the presentation set",
} as const;

/**
 * The search box's list (search.ts), for what has been typed: every page, by its name and title,
 * then the deck file, the theme and the layouts; and, once something is typed, a new page of that
 * name after the page on show. The box narrows the rest to what was typed.
 */
function searchItems(query: string): SearchItem[] {
  const pages: SearchItem[] = deck.pages.map((page, index) => ({
    kind: `Page ${index + 1}`,
    label: page,
    detail: deck.titles?.[index] ?? "",
    run: () => {
      if (page !== shown?.page) send({ type: "show", page });
      send({ type: "goto", page, line: 1 });
    },
  }));
  const files: SearchItem[] = (deck.files ?? []).map((file) => ({
    kind: file.kind === "deck" ? "Deck" : file.kind === "theme" ? "Theme" : "Layout",
    label: file.path,
    detail: FILE_PURPOSE[file.kind],
    run: () => {
      send({ type: "open", path: file.path });
    },
  }));
  const after = shown?.page;
  const create: SearchItem[] =
    query === ""
      ? []
      : [
          {
            kind: "New",
            label: `New page "${query}"`,
            detail: after === undefined ? "at the end of the deck" : `after ${after}`,
            run: () =>
              new Promise<string | undefined>((done) => {
                const id = ++lastId;
                answers.set(id, done);
                send({ type: "new-page", id, name: query, ...(after === undefined ? {} : { after }) });
              }),
          },
        ];
  const exporting: SearchItem[] =
    exportDialog === undefined ? [] : [{ kind: "App", label: "Export…", detail: "Make a PDF or pictures of the deck, in any of its layout sets", run: openExport }];
  const presenting: SearchItem[] =
    shown === undefined
      ? []
      : [
          { kind: "App", label: "Present", detail: "From the page on show, with the presenter view on your screen and the slides on another (P)", run: () => presentShown() },
          {
            kind: "App",
            label: "Present the slides only",
            detail: "From the page on show, full screen on this screen, with no presenter view: a quick look at the slides (Shift P)",
            run: () => presentShown(true),
          },
          {
            kind: "App",
            label: "Present with the presenter view",
            detail: "From the page on show, with the presenter view even on one screen, over the slides: to rehearse at a desk (Ctrl P)",
            run: () => presentShown(false, true),
          },
        ];
  const leave: SearchItem[] = [{ kind: "App", label: "Open another deck or project…", detail: "Close this deck, saving what you choose, and go back to the start screen", run: leaveDeck }];
  // The demos' own commands, only for a deck whose demos need them.
  const demoItems: SearchItem[] = [];
  if ((demos?.demos ?? []).some((demo) => demo.steps.some((step) => step.open !== undefined))) {
    demoItems.push({
      kind: "App",
      label: "Sign in in the demo browser…",
      detail: "Open the Chrome that browser steps use, to sign in to the sites they show; it stays signed in",
      run: () => send({ type: "demo-browser-sign-in" }),
    });
  }
  if ((demos?.demos ?? []).some((demo) => demo.asks > 0)) {
    demoItems.push({ kind: "App", label: "Change demo answers…", detail: "Answer the demos' Setup questions again, then set the demos up", run: () => send({ type: "demos-setup", ask: true }) });
  }
  if ((demos?.demos ?? []).length > 0) {
    demoItems.push({
      kind: "App",
      label: "Clean up the demos now",
      detail: "Undo what they made outside their containers, such as a GitHub repository, and stop them, as closing burfdeck does; set them up again to show them",
      run: () => {
        toast("Cleaning up the demos…", "Each demo's cleanup is running.");
        cleanupFailures = [];
        send({ type: "demos-clean-up" });
      },
    });
  }
  return [...pages, ...files, ...presenting, ...exporting, ...demoItems, ...leave, ...create];
}

/** Redraws, one drawing at a time, so a quick run of messages cannot interleave two. */
let drawing = Promise.resolve();
function redraw(): void {
  drawing = drawing.then(render, render);
}

/** Connects to the server, and again a second after the connection drops. */
function connect(address: string): void {
  const socket = new WebSocket(address);
  send = (message: ClientMessage): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  socket.addEventListener("open", () => {
    notice = "";
    bars?.connected(true);
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage;
    if (message.type === "focus") {
      focus = { page: message.page, screen: message.screen };
      // Beside the editor, the screen shown follows nvim's cursor. Otherwise only the outline moves;
      // the screens stay as drawn.
      if (editing() && message.page === shown?.page) {
        onScreen = message.screen;
        redraw();
      } else markFocus();
      return;
    }
    if (message.type === "deck") {
      deck = {
        title: message.title,
        pages: message.pages,
        screens: message.screens,
        layouts: message.layouts,
        ...(message.footer === undefined ? {} : { footer: message.footer }),
        ...(message.theme === undefined ? {} : { theme: message.theme }),
        folder: message.folder,
        themeName: message.themeName,
        problems: message.problems,
        titles: message.titles,
        files: message.files,
        ...(message.projectProblems === undefined ? {} : { projectProblems: message.projectProblems }),
        ...(message.themeWarnings === undefined ? {} : { themeWarnings: message.themeWarnings }),
        ...(message.deckProblems === undefined ? {} : { deckProblems: message.deckProblems }),
        sets: message.sets,
        ...(message.setDetails === undefined ? {} : { setDetails: message.setDetails }),
        set: message.set,
        ...(message.slides === undefined ? {} : { slides: message.slides }),
      };
      const problemsNow = (message.projectProblems ?? []).join("\n");
      if (problemsNow !== projectProblemsShown) {
        projectProblemsShown = problemsNow;
        if (problemsNow !== "") showProjectProblems(message.projectProblems ?? []);
      }
      const warningsNow = (message.themeWarnings ?? []).join("\n");
      if (warningsNow !== themeWarningsShown) {
        themeWarningsShown = warningsNow;
        if (warningsNow !== "") showThemeWarnings(message.themeWarnings ?? []);
      }
      const deckNow = (message.deckProblems ?? []).join("\n");
      if (deckNow !== deckProblemsShown) {
        deckProblemsShown = deckNow;
        if (deckNow !== "") toast("deck.toml has mistakes", message.deckProblems ?? [], { stays: true, icon: "⚠" });
      }
      filmstrip?.setDeck(deck);
      bars?.setDeck(deck);
      exportDialog?.deckChanged(deck);
    } else if (message.type === "status") {
      bars?.setStatus(message);
      return;
    } else if (setupDialog?.handle(message) === true) {
      updateKeys();
      return;
    } else if (message.type === "remote") {
      phone?.update(message.remote);
      updateKeys();
      return;
    } else if (message.type === "demos") {
      demosChanged(message);
      return;
    } else if (message.type === "demos-cleaned-up") {
      // The notice of a cleanup that failed would be replaced by this one, so it says it again.
      const failed = cleanupFailures;
      cleanupFailures = [];
      if (failed.length > 0) toast("The demos' cleanup did not all work", [...failed, "Check what the demos made and remove it by hand."], { stays: true, icon: "⚠" });
      else
        toast(
          "Demos cleaned up",
          message.demos.length === 0
            ? "No running demo had anything to clean up. Their containers are stopped."
            : `${message.demos.join(", ")}: cleaned up, and stopped. Set the demos up again before showing them.`,
        );
      return;
    } else if (message.type === "demo-cleaned") {
      cleanupFailures.push(...message.problems.map((problem) => `${message.title}: ${problem}`));
      if (message.problems.length > 0) toast(`${message.title}: cleanup did not all work`, [...message.problems, "Check what the demo made and remove it by hand."], { stays: true, icon: "⚠" });
      return;
    } else if ((message.type === "report" || message.type === "exported") && replies.has(message.id)) {
      replies.get(message.id)?.done(message);
      replies.delete(message.id);
      return;
    } else if (message.type === "created") {
      answers.get(message.id)?.();
      answers.delete(message.id);
      return;
    } else if (message.type === "editing") {
      editingPath = message.path;
      const header = document.getElementById("editor-file");
      if (header !== null) header.textContent = message.path;
      return;
    } else if (message.type === "reloaded") {
      // The deck and its pages, in the new theme, came first and are drawn; this only says so.
      reloaded(message);
      return;
    } else if (message.type === "page") {
      // Fitted in a set no longer on view (sent just before a switch): the new set's follows.
      if (message.report.layoutSet !== deck.set.name) return;
      filmstrip?.setPage(message);
      // Its title as typed, for the search box, which would otherwise wait for the next deck message.
      const index = deck.pages.indexOf(message.page);
      if (deck.titles !== undefined && index >= 0) deck.titles[index] = readPage(message.text).title?.text ?? "";
      // A page fetched for the filmstrip is not one to show.
      if (message.source === "fetched") return;
      // Another page: its screen is the one a thumbnail asked for, or where nvim's cursor is in it,
      // or its first (or, stepping back, its last, which step() asked for).
      if (picked?.page === message.page) {
        onScreen = picked.screen;
        picked = undefined;
      } else if (message.page !== shown?.page && onScreen >= 0) onScreen = focus?.page === message.page ? focus.screen : 0;
      shown = message;
    }
    else if (message.type === "error" && message.id !== undefined && replies.has(message.id)) {
      replies.get(message.id)?.failed(message.message);
      replies.delete(message.id);
      return;
    } else if (message.type === "error" && message.id !== undefined && answers.has(message.id)) {
      answers.get(message.id)?.(message.message);
      answers.delete(message.id);
      return;
    } else if (message.type === "error") notice = message.message;
    else return;
    redraw();
  });
  socket.addEventListener("close", () => {
    bars?.connected(false);
    // Nothing more will be answered on this connection.
    for (const answer of answers.values()) answer("Lost the connection to the server, so nothing was changed.");
    answers.clear();
    for (const reply of replies.values()) reply.failed("Lost the connection to the server.");
    replies.clear();
    notice = "Lost the connection to the server; trying again…";
    redraw();
    setTimeout(() => {
      connect(address);
    }, 1000);
  });
  // Ctrl K opens the search box from anywhere, nvim included. It is caught on its way down, before
  // the terminal sees it: otherwise xterm.js would pass it to nvim, where it starts a digraph in
  // insert mode, which is all nvim gives up for it.
  addEventListener(
    "keydown",
    (event) => {
      if (search === undefined || setupDialog?.open === true || !event.ctrlKey || event.altKey || event.metaKey || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      event.stopPropagation();
      if (search.open) search.close();
      else search.show();
    },
    { capture: true },
  );
  // Ctrl W on the slide waits for the next key, as in vim: h, ← or Ctrl H gives the keyboard back
  // to nvim (issue 157). Any other key after it is dropped, so Ctrl W then → never turns a page by
  // surprise. Shift, Ctrl and the like pressed on their own do not count as the next key.
  let windowKey = false;
  onkeydown = (event): void => {
    // Keys typed in the editor panel are nvim's, never the window's: an arrow there moves nvim's
    // cursor, not the page, and P is a paste, not "present". xterm.js already stops the keys it
    // sends to the terminal from going further; this is for any it might let through.
    if (event.target instanceof Node && document.getElementById("editor")?.contains(event.target) === true) return;
    // Nor are keys typed in the Export dialog, where a P is part of a path.
    if (exportDialog !== undefined && !exportDialog.element.hidden) return;
    if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;
    if (windowKey) {
      windowKey = false;
      event.preventDefault();
      if (event.key === "h" || event.key === "H" || event.key === "ArrowLeft") focusEditor();
      return;
    }
    // Stopped here, Ctrl W never reaches anything that would close the window (main.ts takes the
    // shortcut off the menu's Close as well).
    if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "w") {
      event.preventDefault();
      windowKey = true;
      return;
    }
    // P presents the deck from the page on show, in a window of its own (present.ts); Shift P,
    // the slides alone, with no presenter view; Ctrl P, with the presenter view even on one screen.
    if ((event.key === "p" || event.key === "P") && shown !== undefined) {
      event.preventDefault();
      presentShown(event.shiftKey, event.ctrlKey);
      return;
    }
    const current = shown === undefined ? -1 : deck.pages.indexOf(shown.page);
    const last = deck.pages.length - 1;
    const moves: Record<string, number> = { ArrowRight: current + 1, PageDown: current + 1, ArrowLeft: current - 1, PageUp: current - 1, Home: 0, End: last };
    const next = deck.pages[Math.max(0, Math.min(last, moves[event.key] ?? current))];
    if (moves[event.key] === undefined || next === undefined) return;
    event.preventDefault();
    send({ type: "show", page: next });
  };
}

if (mode === "home") {
  // The no-project screen (issue 60): the app started with no deck.
  startHome(document.body, parameters.get("problem") ?? undefined);
}

if (mode === "terminal") {
  // The editor panel on its own (issue 54): the terminal, filling the window.
  const host = document.createElement("div");
  host.id = "terminal";
  document.body.append(host);
  startTerminalPanel(host);
}

if (mode === "present" || mode === "presenter") {
  const address = parameters.get("server");
  if (address !== null) startPresenting(address, parameters.get("page") ?? undefined, mode === "presenter" ? "presenter" : "audience", parameters.get("alone") === "1");
}

if (mode === "window" && window.burfdeckTerminal !== undefined) {
  // The editor panel (issue 56): the author's nvim on the left, the slide on the right, a bar
  // between them to drag. The main process started nvim on the page on show; what is typed
  // reaches the server through the nvim plugin, and the slide follows as it does for any nvim.
  document.body.dataset.editing = "";
  const workspace = document.createElement("div");
  workspace.id = "workspace";
  const editor = document.createElement("div");
  editor.id = "editor";
  // The editor's header: the page file nvim is on, and that it is nvim.
  const header = element("div", "editor-header");
  const file = element("span", "file");
  file.id = "editor-file";
  // The hint of the keys that work in nvim, shown while it has the keyboard (updateKeys).
  const nvimKeys = element("span", "keys-hint nvim");
  nvimKeys.append(element("kbd", "kbd", "Ctrl W →"), " slide");
  header.append(element("span", "icon", "▤"), file, nvimKeys, element("span", "what", "nvim"));
  const terminalHost = element("div", "terminal-host");
  editor.append(header, terminalHost);
  const splitter = document.createElement("div");
  splitter.id = "splitter";
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-orientation", "vertical");
  splitter.title = "Drag to resize";
  const slide = document.createElement("main");
  // The hint of the keys that work on the slide, shown while it has the keyboard (updateKeys). It
  // sits in the workspace, over the slide's corner, because the slide's own contents are drawn
  // afresh on every change.
  const slideKeys = element("span", "keys-hint slide");
  slideKeys.append(element("kbd", "kbd", "← →"), " pages · ", element("kbd", "kbd", "Ctrl W ←"), " nvim");
  workspace.append(editor, splitter, slide, slideKeys);
  // The filmstrip: a thumbnail clicked shows its screen and takes nvim to the screen's first line.
  filmstrip = new Filmstrip(
    (page) => send({ type: "get", page }),
    (page, screen, lineNumber) => {
      if (page === shown?.page) {
        onScreen = screen;
        redraw();
      } else {
        picked = { page, screen };
        send({ type: "show", page });
      }
      send({ type: "goto", page, line: lineNumber });
      focusEditor();
    },
  );
  // The title bar and the status bar.
  const port = new URL(parameters.get("server") ?? "ws://127.0.0.1:0/").port;
  bars = new AppBars(
    port,
    (slidesOnly, presenter) => {
      presentShown(slidesOnly, presenter);
    },
    () => {
      // The next page with problems after the one on show, round to the start.
      const counts = deck.problems ?? [];
      const at = shown === undefined ? -1 : deck.pages.indexOf(shown.page);
      for (let step = 1; step <= deck.pages.length; step++) {
        const index = (at + step) % deck.pages.length;
        const page = deck.pages[index];
        if (page !== undefined && (counts[index] ?? 0) > 0) {
          send({ type: "show", page });
          return;
        }
      }
    },
    () => search?.show(),
    leaveDeck,
    openExport,
    () => send({ type: "demos-setup" }),
    {
      ...(parameters.get("assistantPort") === null ? {} : { port: parameters.get("assistantPort") ?? "" }),
      ...(parameters.get("assistantOff") === null ? {} : { off: parameters.get("assistantOff") ?? "" }),
    },
  );
  exportDialog = new ExportDialog(
    {
      report: (layoutSet) => ask("report", (id) => ({ type: "report", id, layoutSet })),
      export: (layoutSet, pdf, png) =>
        ask("exported", (id) => ({ type: "export", id, layoutSet, ...(pdf === undefined ? {} : { pdf }), ...(png === undefined ? {} : { png }) })),
    },
    focusEditor,
  );
  search = new Search(searchItems, focusEditor);
  setupDialog = new DemoSetupDialog((message) => send(message));
  phone = new PhoneRemote((message) => send(message), "window");
  // The design's Settings, which would list the phones allowed, is not built: a click on the
  // phone's state says in a notice what hovering over it says.
  phone.clicked = (state) => toast(state.text, state.detail, { icon: "▯" });
  bars.placePhone(phone.status);
  document.body.append(bars.title, workspace, filmstrip.element, bars.status, search.element, exportDialog.element, setupDialog.element, phone.dialog);
  startTerminalPanel(terminalHost, focusSlide);
  // Which pane has the keyboard, again after every move of focus. Worked out once focus has
  // settled: while focus is leaving one element it has not yet arrived anywhere.
  addEventListener("focusin", () => setTimeout(updateKeys));
  addEventListener("focusout", () => setTimeout(updateKeys));
  updateKeys();
  // The editor's share of the window, dragged from the bar between the panels, kept between 20%
  // and 80% so neither panel can vanish.
  const resize = (share: number): void => {
    workspace.style.setProperty("--editor-share", `${Math.min(80, Math.max(20, share))}%`);
    dispatchEvent(new Event("resize"));
  };
  splitter.addEventListener("pointerdown", (down) => {
    splitter.setPointerCapture(down.pointerId);
    const move = (event: PointerEvent): void => resize((event.clientX / workspace.clientWidth) * 100);
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("pointerup", () => splitter.removeEventListener("pointermove", move), { once: true });
  });
}

if (mode === "window") {
  addEventListener("resize", () => (editing() ? fitStage() : fitToWindow()));
  const address = parameters.get("server");
  if (address === null) notice = "The window was opened without a server to connect to.";
  else connect(address);
  redraw();
}
