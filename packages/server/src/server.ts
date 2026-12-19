// The burfdeck server: keeps a deck's pages in memory, refits a page whenever its text changes,
// and sends the result to everything connected over a WebSocket: the window, which draws it,
// and nvim, which shows its problems on their lines (issue 21).
//
// A page's text changes in two ways. nvim sends it as it is typed, before it is saved (an "edit");
// and any program, nvim saving included, can change the file on disk, which the server sees
// through a watch on the deck's folder. Typed text wins until it is saved or thrown away. If
// another program changes a file that has unsaved typing, the file wins: it is the newer change,
// and nvim will tell its user that the file changed underneath them. When the nvim that typed a
// page disconnects (quit without saving, say), its typing is gone, so the page goes back to the
// file; an nvim that reconnects sends its unsaved pages again.
//
// The server writes a file only when the author asks for a new page (Ctrl K's "New page"): the
// page's file and one more line in deck.toml, exactly what they would have typed (newPage, below).
// It never writes anything of its own (CLAUDE.md, the four rules: the files are the only source of
// truth). It measures nothing itself either: every fit comes from the measurer, the desktop app
// with no window, so only Electron's Chromium decides where a page splits. A fit takes about 4 to
// 20 milliseconds, so it keeps up with typing; when typing is faster still, only the latest text is
// fitted and the texts in between are skipped, so the window never falls behind.
//
// The project's layouts and the deck's theme are read here, and the server's copy goes with every
// request to the measurer and every deck message to the window. They are watched too: a theme or
// layout saved on disk, or a deck.toml that names another theme, refits every page while the app
// runs (issue 114). They were read only once at first, and a theme edit then showed nothing until
// burfdeck was restarted.
//
// nvim also sends where its cursor is. The server shows that page, and tells the window which of
// its screens the cursor is on (focus.ts works that out from the page's lines), so the slide in
// view is the text being edited. Typing can move the cursor's line onto another screen (a page
// that spills as it is typed), so the screen is worked out again after every refit of that page.
//
// A deck's live demos (demos.ts) are run from here too: Setup from the window, and each demo's
// terminal while presenting, which the presenting windows only draw. The server lives as long as
// the app, so a demo's session survives leaving it and coming back, and its containers are removed
// when the server stops.
//
// It listens on 127.0.0.1 only, and refuses connections from web pages, so a website open in a
// browser on the same computer cannot read a deck through it.
import { projectFolder, startMeasurer, themeIn, type Measurer } from "@burfdeck/desktop";
import { exportDeck } from "@burfdeck/desktop/export";
import { DEFAULT_PORT, themeFamily, type ClientMessage, type LayoutSetInput, type PageFit, type PageReport, type PageDemo, type PageTypeInfo, type ProjectInput, type ServerMessage, type ShownDemo, type ThemeInput, type TimingPlan, type LectureTiming, type PointerStyle, type RemoteStatus, type WindowPress } from "@burfdeck/desktop/protocol";
import {
  addPageLine,
  boxMarkdown,
  checkCompatibility,
  checkPage,
  demosOf,
  marksFor,
  mediaFile,
  newPageText,
  readDeck,
  readLayout,
  readLayoutSet,
  readPage,
  readTheme,
  stepKind,
  stepsForPage,
  themeExtends,
  type Compatibility,
  type FileProblem,
  type Layout,
  type Page,
  type Theme,
  type Timing,
} from "@burfdeck/format";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { DemoRoom } from "./demos.js";
import { firstLineOfScreen, screenOfLine } from "./focus.js";
import { gitState, type GitState } from "./git.js";
import { reportPage } from "./report.js";

// The port the server uses unless told otherwise, so nvim can find it (issue 21). It is written in
// the desktop app's protocol, so the assistant tools can name it without loading the server.
export { DEFAULT_PORT };

export interface ServerOptions {
  /** The deck's folder: the one holding deck.toml and pages/. */
  deck: string;
  /** The port to listen on; 0 picks a free one. DEFAULT_PORT unless given. */
  port?: number;
  /** The page on show at first; the deck's first page unless given. */
  page?: string;
  /** A measurer to use; one is started (and stopped with the server) unless given. */
  measurer?: Measurer;
  /**
   * Opens a presenting window on the deck from `page`, when the window asks (P). Given by whoever
   * can start windows (the command line); without it, the server says it cannot present. `screen`
   * is the screen the asking window is on, when it said, passed on so the presenter view opens
   * where the author is working (issue 161). `slidesOnly` asks for the slides alone, with no
   * presenter view (Shift P); `presenter`, for the presenter view even on one screen (Ctrl P).
   */
  present?: (page: string, screen?: { x: number; y: number; width: number; height: number }, slidesOnly?: boolean, presenter?: boolean) => void;
  /** The Docker command the deck's demos are run with; "docker" unless given. */
  docker?: string;
  /** burfdeck's settings folder, for the demos' answers and the demo browser; ~/.config/burfdeck unless given. */
  settings?: string;
  /** The demo browser's program, and for the tests, no window (DemoRoomOptions). */
  browser?: { executable?: string; headless?: boolean };
}

export interface Server {
  port: number;
  /** The address to connect to: ws://127.0.0.1:<port>/ */
  url: string;
  close(): Promise<void>;
}

type Source = Extract<ServerMessage, { type: "page" }>["source"];

type DemoMessage = Extract<ClientMessage, { type: `demo${string}` }>;
const DEMO_MESSAGES: readonly string[] = [
  "demos-setup",
  "demos-answers",
  "demo-open",
  "demo-leave",
  "demo-input",
  "demo-resize",
  "demo-step",
  "demo-scroll",
  "demo-reset",
  "demo-enter",
  "demo-browser-close",
  "demo-show-browser",
  "demo-browser-sign-in",
  "demo-setup-stop",
  "demos-clean-up",
  "demo-mark-found",
] satisfies DemoMessage["type"][];
/** A message about the deck's demos, for handleDemo. */
const isDemoMessage = (message: ClientMessage): message is DemoMessage => DEMO_MESSAGES.includes(message.type);

/** A WebSocket message's text. It arrives as one buffer, several, or an ArrayBuffer. */
export function messageText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  return Buffer.from(new Uint8Array(data)).toString("utf8");
}

interface Deck {
  title: string;
  theme: string;
  pages: string[];
  continued?: string;
  footer?: string;
  /** Its videos on the web may play while presenting (`stream-videos = true`). */
  streamVideos?: boolean;
  /** The lecture's timing plan (`[timing]`), for the presenter view alone. */
  timing?: Timing;
  /** What is wrong with the timing plan, each "deck.toml, line 12: …"; the plan is then left out. */
  timingProblems?: string[];
  /**
   * Every mistake in deck.toml that still let it be read, each "deck.toml, line 12: …": an
   * unknown field, a mistake in the timing plan. Before the timing plan these were dropped,
   * because a deck that reads is presented as it reads; but a plan with a mistake is left out, and
   * the author has to be told why, so check_deck and the window now say them.
   */
  problems: string[];
}

/** The deck in a deck file's text, or an error saying why it could not be read. */
function deckOf(text: string, folder: string): Deck {
  const file = join(folder, "deck.toml");
  const deck = readDeck(text, file);
  if (deck.value === undefined) throw new Error(`${file} could not be read: ${deck.problems.map((problem) => problem.message).join(" ")}`);
  const said = (problem: FileProblem): string => `deck.toml, line ${problem.line}: ${problem.message}`;
  const { timingProblems, ...read } = deck.value;
  return { ...read, ...(timingProblems === undefined ? {} : { timingProblems: timingProblems.map(said) }), problems: deck.problems.map(said) };
}

/** One layout set of the project, as the server holds it. */
interface SetRead {
  /** Its canvas, from its set.toml. */
  canvas: { width: number; height: number };
  /** Whether it stacks its screens down each sheet at their own height (set.toml's `stack`). */
  stack: boolean;
  /** Whether it stacks with no sheets, each block a page of its own height (`stack = "scroll"`). */
  scroll?: boolean;
  /** The paper a PDF export of it is printed on (set.toml's `print`), if not the canvas's size. */
  print?: "A4" | "letter";
  /** Its layouts, read, for the page checks. */
  layouts: Record<string, Layout>;
  /** The same layouts as their files' text, for the measurer and the window to draw with. */
  texts: Record<string, string>;
}

/** The project's layout sets and the deck's theme, as the server holds them. */
interface Project {
  /** Every layout set in the project's layouts/ folder, by name, whether the theme uses it or not. */
  sets: Record<string, SetRead>;
  /** The deck's theme, read, for the page checks, when the project has its file. */
  theme?: Theme;
  /** The same theme as the measurer and the window need it: its text, fonts' address and SVGs. */
  themeInput?: ThemeInput;
  /**
   * Whether the theme's sets fit together (issue 37): what is wrong, the layouts some set lacks,
   * and the page types that cannot be chosen because of it. None without a theme.
   */
  compatibility?: Compatibility;
  /**
   * The mistakes in a theme that could still be read, each "themes/…/theme.toml, line 12: …". The
   * theme is used with the default for each setting that has one, such as bullets that build at
   * 0.35 seconds for `seconds = 35`. Without saying so the setting just seemed to do nothing, so
   * every window is told, the presenter view included.
   */
  themeWarnings?: string[];
}

/** The presentation canvas, for a set whose set.toml has never been read. */
const PRESENTATION_CANVAS = { width: 1920, height: 1080 };

/**
 * How the phone remote's slide pictures are drawn (docs/remote.md, "Slide pictures"): 720 pixels
 * wide, which is about as wide as a phone shows a slide held either way, as JPEGs of quality 90.
 *
 * Every byte of a picture crosses Bluetooth at about 75 KB a second, so the quality is a trade
 * between sharp letters and how soon the whole deck has reached the phone. Measured on the sample
 * decks' 103 slides: quality 90 gives 31 to 44 KB a slide on average (54 KB at most), so the 35
 * slides of the sample lecture are about 1.1 MB, some 15 seconds. Quality 75 saves a quarter of
 * that, but leaves visible smudges around small text; above 90 the pictures grow faster than they
 * improve (95 is a fifth bigger again).
 */
const REMOTE_PICTURE = { width: 720, quality: 90 };

/**
 * A JPEG's width and height, from its frame header (the SOF marker), so the phone is told the
 * size Chromium actually drew rather than one worked out here, which could be a pixel off when the
 * canvas does not scale to 720 evenly (an A4 page does not).
 */
function jpegSize(jpeg: Buffer): { width: number; height: number } {
  let at = 2;
  while (at + 9 < jpeg.length) {
    if (jpeg[at] !== 0xff) throw new Error("The measurer's picture is not a JPEG.");
    const marker = jpeg[at + 1] ?? 0;
    // SOF0 to SOF15, without DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: jpeg.readUInt16BE(at + 5), width: jpeg.readUInt16BE(at + 7) };
    }
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  throw new Error("The measurer's picture has no size in it.");
}

/**
 * One layout set, `layouts/<set>/` in `project`: its set.toml's canvas and each layout file. A
 * file with a mistake keeps its last good copy from `previous`, with what is wrong in `problems`.
 */
async function readSet(project: string, set: string, previous: SetRead | undefined, problems: string[]): Promise<SetRead | undefined> {
  const setFolder = join(project, "layouts", set);
  let canvas = previous?.canvas;
  const setFile = join(setFolder, "set.toml");
  if (!existsSync(setFile)) {
    problems.push(`layouts/${set}/ has no set.toml, which gives the set's canvas, so its layouts are not used.`);
    return undefined;
  }
  let stack = previous?.stack ?? false;
  let scroll = previous?.scroll ?? false;
  let print = previous?.print;
  const readCanvas = readLayoutSet(await readFile(setFile, "utf8"), setFile);
  if (readCanvas.value !== undefined) {
    canvas = readCanvas.value.canvas;
    stack = readCanvas.value.stack === true;
    scroll = readCanvas.value.scroll === true;
    print = readCanvas.value.print;
  }
  else problems.push(`layouts/${set}/set.toml could not be read: ${readCanvas.problems.map((problem) => problem.message).join(" ")}`);
  // The presentation set's canvas is known without its file; another set with no good set.toml
  // yet has no size to measure on, so it is left out until it has one.
  if (canvas === undefined && set === "presentation") canvas = PRESENTATION_CANVAS;
  if (canvas === undefined) return undefined;

  const layouts: Record<string, Layout> = {};
  const texts: Record<string, string> = {};
  for (const file of await readdir(setFolder)) {
    if (!file.endsWith(".toml") || file === "set.toml") continue;
    const name = basename(file, ".toml");
    const text = await readFile(join(setFolder, file), "utf8");
    const read = readLayout(text, join(setFolder, file), name);
    if (read.value !== undefined) {
      layouts[name] = read.value;
      texts[name] = text;
      continue;
    }
    problems.push(`layouts/${set}/${file} could not be read: ${read.problems.map((problem) => problem.message).join(" ")}`);
    const kept = previous?.layouts[name];
    const keptText = previous?.texts[name];
    if (kept !== undefined && keptText !== undefined) {
      layouts[name] = kept;
      texts[name] = keptText;
    }
  }
  return { canvas, stack, ...(scroll ? { scroll } : {}), ...(print === undefined ? {} : { print }), layouts, texts };
}

/**
 * The project the deck is in (`project`, the nearest folder above it holding
 * `layouts/presentation/`, docs/file-formats.md section 1): every layout set in its layouts/
 * folder, the deck's theme if it has that theme's file, and whether the two fit together. A deck
 * outside any project has none of these, and gets no layout checks.
 *
 * Read when the server starts, and again whenever a layout, a set.toml or the theme changes on
 * disk. A file saved with a mistake in it, which happens all the time while a theme is being
 * edited, does not throw its last good copy away: `previous` is kept for that file, and `problems`
 * says what is wrong. Dropping it instead would draw every page in the engine's stand-in styles,
 * and flag every page type as unknown, for as long as the mistake was there.
 */
async function readProject(
  project: string | undefined,
  themeName: string,
  previous?: Project,
): Promise<{ project: Project; problems: string[] }> {
  if (project === undefined) return { project: { sets: {} }, problems: [] };
  const problems: string[] = [];
  const sets: Record<string, SetRead> = {};
  const layoutsFolder = join(project, "layouts");
  for (const entry of await readdir(layoutsFolder, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const read = await readSet(project, entry.name, previous?.sets[entry.name], problems);
    if (read !== undefined) sets[entry.name] = read;
  }
  const withTheme = (theme: Theme, themeInput: ThemeInput): Project => {
    const layouts: Record<string, Record<string, Layout>> = {};
    for (const [name, set] of Object.entries(sets)) layouts[name] = set.layouts;
    return { sets, theme, themeInput, compatibility: checkCompatibility(theme, layouts) };
  };
  const themeFile = join(project, "themes", themeName, "theme.toml");
  if (!existsSync(themeFile)) return { project: { sets }, problems };
  const themeInput = await themeIn(project, themeName);
  // A theme built on another is read with the themes it builds on, as one theme (issue 139).
  const read = readTheme(themeInput?.text ?? "", themeFile, themeInput === undefined ? undefined : themeFamily(themeInput));
  if (read.value !== undefined && themeInput !== undefined) {
    const warnings = read.problems.map((problem) => `${relative(project, problem.file)}, line ${problem.line}: ${problem.message}`);
    return { project: { ...withTheme(read.value, themeInput), ...(warnings.length === 0 ? {} : { themeWarnings: warnings }) }, problems };
  }
  problems.push(`themes/${themeName}/theme.toml could not be read: ${read.problems.map((problem) => problem.message).join(" ")}`);
  // The last good copy, but only of the same theme: a deck switched to a theme with a mistake in
  // it is drawn without a theme, rather than in the theme it no longer names.
  const same = previous?.themeInput?.folderUrl === themeInput?.folderUrl;
  return {
    project: same && previous?.theme !== undefined && previous.themeInput !== undefined ? withTheme(previous.theme, previous.themeInput) : { sets },
    problems,
  };
}

export async function startServer(options: ServerOptions): Promise<Server> {
  const folder = resolve(options.deck);
  const pagesFolder = join(folder, "pages");
  const pagesUrl = pathToFileURL(pagesFolder + sep).href;
  // The deck file's text as last read, so a change that leaves it as it was (the server's own
  // write of a new page, seen again by the watch a moment later) does nothing.
  let deckText = await readFile(join(folder, "deck.toml"), "utf8");
  let deck = deckOf(deckText, folder);
  // The project's folder, and its layouts and the deck's theme as the server holds them: what the
  // page checks use, what the measurer fits with and what the window draws with. All three take
  // this one copy, so they can never disagree. Read again whenever one of those files changes, or
  // deck.toml names another theme (reloadProject, below).
  const projectAt = projectFolder(folder);
  let project = (await readProject(projectAt, deck.theme)).project;
  /** One of the project's layout sets; an empty presentation set for a deck outside a project. */
  const setOf = (name: string): SetRead => project.sets[name] ?? { canvas: PRESENTATION_CANVAS, stack: false, layouts: {}, texts: {} };
  /** A layout set as the measurer and the window are told it: its name, canvas and whether it stacks. */
  const setInput = (name: string): LayoutSetInput => {
    const read = setOf(name);
    return { name, canvas: read.canvas, ...(read.print === undefined ? {} : { print: read.print }), ...(read.stack ? { stack: true } : {}), ...(read.scroll === true ? { scroll: true } : {}) };
  };
  /** What the measurer draws with, for one layout set: its layouts and canvas, and the theme. */
  const projectInput = (set = "presentation"): ProjectInput => ({
    layouts: setOf(set).texts,
    ...(project.themeInput === undefined ? {} : { theme: project.themeInput }),
    set: setInput(set),
  });
  /**
   * The layout sets the deck can be viewed in, which the window's switcher lists: the ones the
   * theme lists in `sets`, in its order, that the project also has a folder for. With no theme,
   * every set the project has, presentation first. Worked out from the files each time, never a
   * fixed list: a theme for slides only gives one set and so no switcher, and a project with a
   * fourth set gives it a fourth button. The presentation set is always there to fall back on,
   * even for a deck outside any project.
   */
  const usableSets = (): string[] => {
    const has = (set: string): boolean => set === "presentation" || project.sets[set] !== undefined;
    if (project.theme !== undefined) return project.theme.sets.filter(has);
    return ["presentation", ...Object.keys(project.sets).filter((set) => set !== "presentation").sort()];
  };
  /** The set to view when the deck starts, or when the one on view can no longer be used. */
  const firstSet = (): string => {
    const sets = usableSets();
    return sets.includes("presentation") ? "presentation" : (sets[0] ?? "presentation");
  };
  // The layout set on view: the window's switcher chooses it (`view`, below). There is one for the
  // whole server, not one per window, because the server works out how a page splits: a window
  // that only redrew its own copy in paper's layouts would show screens split for slides. So
  // fitting, the screen counts behind the footer's numbers, the page checks nvim shows and the
  // fit report all follow it, and so do the presenting windows. The assistant tools say which set
  // they want with each request, and are not moved by it.
  let viewing = firstSet();
  const fileOf = (page: string): string => join(pagesFolder, `${page}.md`);

  // Every page's text as it is on disk, and the text typed in nvim for pages not yet saved.
  const disk = new Map<string, string>();
  const typed = new Map<string, string>();
  // Which connection typed each page's unsaved text, so it can be dropped when that one leaves.
  const typedBy = new Map<string, WebSocket>();
  const readPageFile = async (page: string): Promise<string> => readFile(fileOf(page), "utf8");
  for (const page of deck.pages) disk.set(page, await readPageFile(page).catch(() => ""));
  const textOf = (page: string): string => typed.get(page) ?? disk.get(page) ?? "";

  // Counts the window's requests to move nvim (a show or a goto), so a jump that had to wait for a
  // page's fit can tell whether a newer one has come in since (the "show" handler below).
  let jumps = 0;
  let current = options.page !== undefined && deck.pages.includes(options.page) ? options.page : deck.pages[0];
  // The presenting windows connected, and the screen they show (-1 for a page's last), kept from
  // what they say as they move, so the assistant tools can step the presentation on (`navigate`).
  const presenters = new Set<WebSocket>();
  let presentingAt: { page: string; screen: number } | undefined;
  // The live demo the presenting windows show in place of the slide, by name, from what they say
  // as they move; undefined while the slide is on show. Only for the assistant tools' answers: a
  // phone driving the lecture shows the demo's steps in place of the slide picture.
  let presentingDemo: string | undefined;
  // How many videos V plays on each screen the presenting windows have drawn, by page and screen
  // ("page\nscreen"), from what they say after drawing it (`screen-videos`). Only the windows know:
  // they draw the screen, and V plays what they find in the drawing. Kept for every screen drawn
  // rather than only the last, so a window that says it late, for a screen the other window has
  // already moved on from, cannot overwrite the count of the screen now on show. Forgotten when
  // presenting ends, since the next presentation draws every screen again.
  const presentingVideos = new Map<string, number>();
  const videosKey = (page: string, screen: number): string => `${page}\n${screen}`;
  // Which of them are presenter views, so the assistant tools' key presses go to one of those
  // first (`pressInWindow`, below): only the presenter view has the timing plan.
  const presenterViews = new Set<WebSocket>();
  // The key presses handed to a presenting window and not yet answered, by the id sent with them.
  const pressing = new Map<number, { window: WebSocket; answered: (answer: { note: string; refused?: boolean; idle?: boolean } | Error) => void }>();
  let presses = 0;
  // The phone remote (the app's main process, apps/desktop/src/remote/): its connections, which
  // the presenter's answers to "Allow this phone?" go to, and its state as it last said, which
  // every window is sent on connecting. The server knows nothing of Bluetooth; it only passes
  // these on, because the windows that show them (the presenter view in particular) are other
  // processes that already talk to this server and to nothing else.
  const remotes = new Set<WebSocket>();
  let remoteStatus: RemoteStatus | undefined;
  // How the phone's pointer looks, as a phone last set it, for a presenting window that opens later.
  let pointerStyle: PointerStyle | undefined;
  // Where the lecture is in its timing plan, as the presenter view last said, and when it said so:
  // `left` is brought up to the moment it is passed on. Only the presenter view works the timing
  // out (view/timing.ts), and it says so only when a section is reached, not every second.
  let timing: { timing: LectureTiming; at: number } | undefined;
  /** Tells the remote how many presenting windows there are, as they open and close. */
  const tellRemotes = (): void => {
    const message: ServerMessage = { type: "presenters", windows: presenters.size, presenterView: [...presenterViews].some((each) => presenters.has(each)) };
    for (const each of remotes) send(each, message);
  };
  const timingMessage = (): ServerMessage => {
    if (timing === undefined) return { type: "timing", timing: null };
    const { left } = timing.timing;
    return { type: "timing", timing: left === undefined ? timing.timing : { ...timing.timing, left: Math.round(left - (Date.now() - timing.at) / 1000) } };
  };
  const measurer = options.measurer ?? (await startMeasurer());

  // The WebSocket server, for this computer only.
  const http = createServer();
  const sockets = new WebSocketServer({
    server: http,
    // A web page's connection carries the page's address as its origin. The window's page is a
    // file (origin "file://"), and nvim and Node send none; anything else is a website.
    verifyClient: ({ origin }: { origin?: string }) => origin === undefined || origin === "" || origin === "file://" || origin === "null",
  });
  // The ws library listens for errors on the HTTP server under it and raises each one again on
  // this WebSocket server. With nobody listening here, Node treats that copy as uncaught and the
  // server process dies, before the HTTP server's own handler (beside http.listen, below) can say
  // what went wrong. A taken port then crashed with Node's raw "address already in use", and the
  // app, which moves to a free port only on the words "is in use", could not open a second deck
  // while another held port 7330 (issue 195). The HTTP server's handler reports every error, so
  // this copy is dropped.
  sockets.on("error", () => undefined);
  const send =(socket: WebSocket, message: ServerMessage): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const broadcast = (message: ServerMessage): void => {
    for (const socket of sockets.clients) send(socket, message);
  };

  // The deck's live demos: read now, so the page checks know their names, and again whenever a
  // file in demos/ changes (the watch, below).
  const demos = new DemoRoom<WebSocket>(
    {
      deck: folder,
      ...(options.docker === undefined ? {} : { docker: options.docker }),
      ...(options.settings === undefined ? {} : { settings: options.settings }),
      ...(options.browser === undefined ? {} : { browser: options.browser }),
      pages: () => deck.pages,
      marks: () => marksFor(project.theme),
    },
    {
      send,
      broadcast,
      // Page Down, Page Up and Enter in the demo browser go the way the phone's step keys do, into a
      // presenting window (DemoClients.press says why). Nobody is waiting for the answer, and a
      // press that fails (no presenting window left) has nothing to say it to.
      press: (action) => void pressInWindow(action).catch(() => undefined),
    },
  );
  await demos.read();

  // Fitting. The last fit of each page is kept with the text it was for, and so is the text last
  // sent, so a change that leaves the text as it was (a save) costs nothing and sends nothing.
  const fits = new Map<string, { text: string; fit: PageFit; took: number }>();
  const lastSent = new Map<string, string>();
  const running = new Map<string, Promise<void>>();
  const again = new Map<string, Source>();

  // Where the nvim cursor is, and the screen last sent for it.
  let cursor: { page: string; line: number } | undefined;
  let focus: { page: string; screen: number } | undefined;
  const read = new Map<string, { text: string; page: Page }>();
  const readText = (name: string, text: string): Page => {
    const kept = read.get(name);
    if (kept?.text === text) return kept.page;
    const page = readPage(text);
    read.set(name, { text, page });
    return page;
  };

  /**
   * Sends the screen the cursor is on, if it changed. It needs the fit of the page's latest text;
   * when that is still being worked out, the refit calls this again once it is done.
   */
  const updateFocus = (): void => {
    if (cursor === undefined) return;
    const text = textOf(cursor.page);
    const kept = fits.get(fitKey(cursor.page, viewing));
    if (kept?.text !== text) return;
    const screen = screenOfLine(readText(cursor.page, text), kept.fit, cursor.line);
    if (focus?.page === cursor.page && focus.screen === screen) return;
    focus = { page: cursor.page, screen };
    broadcast({ type: "focus", ...focus });
  };

  // Each page's number of screens, for the screen number in the footer, which counts screens
  // across the whole deck: page 3's first screen is numbered after every screen of pages 1 and 2.
  // Every page is fitted once when the server starts, and a page's count is kept up to date as it
  // is refitted; when a count changes, everyone is sent the deck again, a moment later, so the
  // numbers on later pages follow.
  const counts = new Map<string, number>();
  let countsChanged: NodeJS.Timeout | undefined;
  /** What check_deck lists as wrong beyond the pages: the theme's sets not fitting together, and mistakes in deck.toml. */
  const projectProblems = (): string[] => [...(project.compatibility?.problems ?? []), ...deck.problems];
  /**
   * The timing plan as the presenter view needs it, each section named: by its `name`, or else
   * by the title of the page it starts at, which is usually what the author would have written
   * ("Part 1: Shipping, not generating"), and follows the page when its title is edited. Sent
   * to every window, but only the presenter view draws it; the room's window never does.
   */
  /**
   * The pages the section bar marks: each demo a page's `::: demo` box names, in the deck's order
   * (issue 218). Read from every page here, since the presenter view holds only the pages around
   * the one on show.
   */
  const marks = (): NonNullable<TimingPlan["marks"]> =>
    deck.pages.flatMap((page) => demosOf(readText(page, textOf(page))).map(({ name }) => ({ page, kind: "demo" as const, name })));
  /** The demos a page names, as one string, to notice when its demo box changes. */
  const demoNamesOf = (page: string): string => demosOf(readText(page, textOf(page))).map(({ name }) => name).join("\n");
  const timingOf = (): { timing?: TimingPlan; timingProblems?: string[] } => {
    const { timing, timingProblems } = deck;
    return {
      ...(timing === undefined
        ? {}
        : {
            timing: {
              ...(timing.start === undefined ? {} : { start: timing.start }),
              sections: timing.sections.map((section) => ({
                name: section.name ?? (readText(section.from, textOf(section.from)).title?.text || section.from),
                from: section.from,
                minutes: section.minutes,
              })),
              ...(marks().length === 0 ? {} : { marks: marks() }),
            },
          }),
      ...(timingProblems === undefined ? {} : { timingProblems }),
    };
  };
  const deckMessage = (): ServerMessage => {
    const slides = slideNumbers();
    return {
      type: "deck",
      folder,
      title: deck.title,
      pages: deck.pages,
      ...(deck.footer === undefined ? {} : { footer: deck.footer }),
      ...(deck.streamVideos === true ? { streamVideos: true } : {}),
      screens: deck.pages.map((page) => counts.get(page) ?? 0),
      sets: usableSets(),
      setDetails: usableSets().map(setInput),
      set: setInput(viewing),
      layouts: setOf(viewing).texts,
      ...(slides === undefined ? {} : { slides }),
      ...(project.themeInput === undefined ? {} : { theme: project.themeInput }),
      themeName: deck.theme,
      problems: deck.pages.map(problemsOf),
      titles: deck.pages.map((page) => readText(page, textOf(page)).title?.text ?? ""),
      files: otherFiles().map(({ path, kind }) => ({ path, kind })),
      ...(project.compatibility === undefined || project.compatibility.problems.length === 0 ? {} : { projectProblems: project.compatibility.problems }),
      ...(deck.problems.length === 0 ? {} : { deckProblems: deck.problems }),
      ...timingOf(),
      ...(project.themeWarnings === undefined ? {} : { themeWarnings: project.themeWarnings }),
    };
  };
  /**
   * A file's path as the app shows it: a file of the deck from the deck's folder ("pages/osmosis.md",
   * "deck.toml", as the editor's header always has), the theme and layouts from the project
   * ("themes/burfdeck/theme.toml"), and anything else in full.
   */
  const inside = (base: string, file: string): string | undefined => {
    const path = relative(base, file);
    return path === "" || path.startsWith("..") || isAbsolute(path) ? undefined : path.split(sep).join("/");
  };
  const shownPath = (file: string): string => inside(folder, file) ?? (projectAt === undefined ? undefined : inside(projectAt, file)) ?? file;
  /**
   * The deck's files besides its pages that Ctrl K opens: the deck file, the theme, the layouts.
   * Each in full, and as it is shown; the window asks for one by the way it is shown.
   */
  const otherFiles = (): { file: string; path: string; kind: "deck" | "theme" | "layout" }[] => {
    const files: { file: string; kind: "deck" | "theme" | "layout" }[] = [{ file: join(folder, "deck.toml"), kind: "deck" }];
    if (projectAt !== undefined && project.themeInput !== undefined) {
      files.push({ file: join(projectAt, "themes", deck.theme, "theme.toml"), kind: "theme" });
      // The themes it builds on, nearest first: for a sibling theme, most of what it draws with
      // is written there, so that is where the author goes to change it (issue 139).
      for (const parent of project.themeInput.parents ?? []) files.push({ file: join(projectAt, "themes", parent.name, "theme.toml"), kind: "theme" });
    }
    // Every set's layouts, the presentation set's first.
    const sets = Object.keys(project.sets).sort((a, b) => (a === "presentation" ? -1 : b === "presentation" ? 1 : a.localeCompare(b)));
    if (projectAt !== undefined) {
      for (const set of sets) for (const name of Object.keys(setOf(set).texts).sort()) files.push({ file: join(projectAt, "layouts", set, `${name}.toml`), kind: "layout" });
    }
    return files.map((each) => ({ ...each, path: shownPath(each.file) }));
  };
  /**
   * On a set that stacks its screens: each page's slide number, for the label over its block. It
   * counts each page's screens on slides, from the slide fits the server keeps; a page not fitted
   * on slides yet counts as one screen until it is (sendEveryPage fits them). Undefined on any
   * other set, or when the deck cannot be shown as slides.
   */
  const slideNumbers = (): number[] | undefined => {
    if (!setOf(viewing).stack || !usableSets().includes("presentation")) return undefined;
    let next = 1;
    return deck.pages.map((page) => {
      const at = next;
      next += fits.get(fitKey(page, "presentation"))?.fit.screens.length ?? 1;
      return at;
    });
  };
  /** A page's number of problems in the set on view: its mistakes, and how it fitted when it has been. */
  const problemsOf = (page: string): number => {
    const text = textOf(page);
    const kept = fits.get(fitKey(page, viewing));
    return checksOf(page, text).length + (kept?.text === text ? kept.fit.problems.length : 0);
  };
  const problemCounts = new Map<string, number>();
  /** Each page's demo names when last sent, as `demoNamesOf` gives them. */
  const demoNames = new Map<string, string>();
  // Counts the times the layouts and the theme have been read again. A fit started before a
  // reload and finished after it was measured with the old theme; keeping it would leave that page
  // split at the old sizes until its text next changed, so it is measured again instead.
  let generation = 0;
  // Set when the server is closing, so nothing new is started on a measurer about to stop.
  let closing = false;
  // A page's fit is kept for each layout set it was fitted on, so switching back to a set already
  // viewed shows its pages at once, without measuring them again.
  const fitKey = (page: string, set: string): string => `${set}/${page}`;
  const fitOf = async (page: string, text: string, set = viewing): Promise<PageFit> => {
    const key = fitKey(page, set);
    let fit = fits.get(key)?.text === text ? fits.get(key)?.fit : undefined;
    if (fit === undefined) {
      const started = performance.now();
      const at = generation;
      fit = await measurer.fit({ deck: folder, page, text, project: projectInput(set) });
      if (at !== generation) return fitOf(page, text, set);
      fits.set(key, { text, fit, took: Math.round(performance.now() - started) });
    }
    // Only the set on view is counted, since it is the one the window numbers screens in. A fit
    // already kept is counted too: after a switch the counts start empty, and a set viewed before
    // has every fit kept, so counting only fresh fits would leave its screen numbers at nothing.
    if (set === viewing) count(page, fit);
    return fit;
  };
  /**
   * Keeps a page's number of screens and problems in the set on view. The deck is sent again when
   * either changes, a moment later, so the screen numbers on later pages and the status bar's
   * count of problems follow.
   */
  const count = (page: string, fit: PageFit): void => {
    const problems = problemsOf(page);
    // With a timing plan, a page's demos too: the section bar marks them, and the deck message
    // carries the marks, so a demo named or taken out while presenting reaches the presenter view.
    const demos = deck.timing === undefined ? "" : demoNamesOf(page);
    if (counts.get(page) !== fit.screens.length || problemCounts.get(page) !== problems || (demoNames.get(page) ?? "") !== demos) {
      counts.set(page, fit.screens.length);
      problemCounts.set(page, problems);
      demoNames.set(page, demos);
      clearTimeout(countsChanged);
      countsChanged = setTimeout(() => {
        broadcast(deckMessage());
      }, 50);
    }
  };
  const checksOf = (page: string, text: string, set = viewing) =>
    checkPage(readText(page, text), {
      layouts: setOf(set).layouts,
      ...(project.theme === undefined ? {} : { theme: project.theme }),
      set,
      ...(project.compatibility === undefined ? {} : { cannotChoose: project.compatibility.cannotChoose }),
      // Only once the deck has a demos/ folder: until then a `::: demo` box is checked against nothing.
      ...(demos.any() ? { demos: demos.names() } : {}),
      ...(deck.streamVideos === true ? { streamVideos: true } : {}),
      // A video or sound file is found from the page's folder, as the windows load it.
      mediaExists: (url: string) => {
        try {
          return existsSync(join(pagesFolder, decodeURIComponent(mediaFile(url))));
        } catch {
          return false;
        }
      },
    });

  /**
   * A layout set the assistant tools may ask for: one the deck's theme supports (with no theme,
   * any the project has) and the project has. Otherwise the request fails, saying which there are.
   */
  const usableSet = (layoutSet: string): void => {
    const { theme } = project;
    if (theme !== undefined && !theme.sets.includes(layoutSet)) {
      throw new Error(`The theme "${theme.name}" does not support the ${layoutSet} layout set; it supports ${theme.sets.join(", ")}.`);
    }
    if (layoutSet !== "presentation" && project.sets[layoutSet] === undefined) {
      throw new Error(`The project has no ${layoutSet} layout set: there is no layouts/${layoutSet}/ folder with a set.toml in it.`);
    }
  };
  /**
   * Every page's fit report on one layout set, in the deck's order, for the text the author sees
   * now (typed or saved). Each page is fitted on that set if it has not been for this text yet.
   */
  const reports = async (layoutSet: string): Promise<PageReport[]> => {
    usableSet(layoutSet);
    const all: PageReport[] = [];
    for (const page of deck.pages) {
      const text = textOf(page);
      all.push(reportOf(page, text, await fitOf(page, text, layoutSet), layoutSet));
    }
    return all;
  };

  /** The pages typed in nvim whose text differs from their saved file, in the deck's order. */
  const unsaved = (): string[] => deck.pages.filter((page) => typed.has(page) && typed.get(page) !== disk.get(page));

  /**
   * Exports the deck for the window's Export dialog, as `pnpm export` does (apps/desktop/src/export.ts):
   * the saved files, in `layoutSet`, as a PDF at `pdf` and/or pictures in the folder `png`.
   *
   * It starts a measurer of its own rather than using the server's. A measurer answers one request
   * at a time, and a handout of a long deck takes some seconds to draw; through the server's, every
   * keystroke typed meanwhile would wait for the export before the slide could follow it.
   */
  const exportFor = async (layoutSet: string, pdf: string | undefined, png: string | undefined): Promise<{ files: string[]; screens: number; sheets?: number }> => {
    usableSet(layoutSet);
    if (pdf === undefined && png === undefined) throw new Error("Nothing to export: choose a PDF, pictures, or both.");
    for (const target of [pdf, png]) if (target !== undefined && !isAbsolute(target)) throw new Error(`${target} is not a full path.`);
    for (const target of [pdf, png]) if (target !== undefined) await keepOutOfGit(target);
    const done = await exportDeck({ deck: folder, set: layoutSet, ...(pdf === undefined ? {} : { pdf }), ...(png === undefined ? {} : { png }) });
    return { files: done.files, screens: done.screens, ...(done.sheets === undefined ? {} : { sheets: done.sheets }) };
  };

  /**
   * Keeps exports out of git, for a file or folder in the deck's `exports/` folder, the Export
   * dialog's default: the folder gets a `.gitignore` saying `*`, which hides the folder and all in
   * it, the `.gitignore` too. Git must only see what the author wrote (CLAUDE.md), and an export is
   * made again from the pages at any time. The author's own `.gitignore` is never edited; this
   * writes only into a folder the app makes, and only once. A path anywhere else is left alone.
   */
  const keepOutOfGit = async (target: string): Promise<void> => {
    const exportsFolder = join(folder, "exports");
    const inside = relative(exportsFolder, target);
    if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return;
    await mkdir(exportsFolder, { recursive: true });
    const ignore = join(exportsFolder, ".gitignore");
    if (!existsSync(ignore)) await writeFile(ignore, "# Made by burfdeck. Everything here is an export, made again from the pages at any time,\n# so git leaves it out.\n*\n");
  };

  /**
   * A picture of one screen (from 0) of a page, as the author sees it now, with the footer the
   * export draws. Its screen number counts screens across the deck, so every page before it is
   * fitted first (most already are: the server fits every page when it starts).
   */
  const picture = async (name: string, screen: number, layoutSet: string): Promise<Extract<ServerMessage, { type: "picture" }>> => {
    usableSet(layoutSet);
    if (!deck.pages.includes(name)) throw new Error(`"${name}" is not a page of this deck.`);
    let before = 0;
    for (const page of deck.pages) {
      if (page === name) break;
      before += (await fitOf(page, textOf(page), layoutSet)).screens.length;
    }
    const text = textOf(name);
    const fit = await fitOf(name, text, layoutSet);
    const screens = fit.screens.length;
    if (!Number.isInteger(screen) || screen < 0 || screen >= screens) {
      throw new Error(`"${name}" has ${screens === 1 ? "1 screen" : `${screens} screens`}; there is no screen ${screen + 1}.`);
    }
    const footer = { ...(deck.footer === undefined ? {} : { words: deck.footer }), number: before + screen + 1 };
    const png = await measurer.picture({ deck: folder, page: name, text, screen, footer, project: projectInput(layoutSet) });
    return { type: "picture", id: 0, page: name, screen, screens, layout: fit.layout, png: png.toString("base64") };
  };

  /**
   * A slide's picture for the phone remote (docs/remote.md, "Slide pictures"): slide `slide` (from
   * 1, as its footer numbers it) of `layoutSet`, drawn by the measurer exactly as `picture` draws it
   * for render_slide and as the export does, footer included, but REMOTE_PICTURE's width as a JPEG.
   *
   * The slide is found by counting every page's screens in that set, so a page that spilled has a
   * picture for each of its screens, numbered as the room sees them. Every page is fitted first;
   * while presenting they all are already, so this costs only the drawing, about 85 ms a slide on
   * the sample lecture.
   *
   * It uses the server's own measurer, not one of its own as an export does. The app asks for one
   * picture at a time, so a page typed meanwhile waits for at most one picture, and a second
   * measurer would cost a second Chromium for the length of every presentation.
   */
  const remotePicture = async (slide: number, layoutSet: string): Promise<Extract<ServerMessage, { type: "remote-picture" }>> => {
    usableSet(layoutSet);
    const fitted: { page: string; fit: PageFit }[] = [];
    for (const page of deck.pages) fitted.push({ page, fit: await fitOf(page, textOf(page), layoutSet) });
    const slides = fitted.reduce((sum, { fit }) => sum + fit.screens.length, 0);
    if (!Number.isInteger(slide) || slide < 1 || slide > slides) throw new Error(`The deck has ${slides === 1 ? "1 slide" : `${slides} slides`} in the ${layoutSet} layout set; there is no slide ${slide}.`);
    let before = 0;
    for (const { page, fit } of fitted) {
      if (slide > before + fit.screens.length) {
        before += fit.screens.length;
        continue;
      }
      const footer = { ...(deck.footer === undefined ? {} : { words: deck.footer }), number: slide };
      const jpeg = await measurer.picture({ deck: folder, page, text: textOf(page), screen: slide - before - 1, footer, project: projectInput(layoutSet), jpeg: REMOTE_PICTURE });
      return { type: "remote-picture", id: 0, slide, slides, layoutSet, ...jpegSize(jpeg), jpeg: jpeg.toString("base64") };
    }
    throw new Error(`Slide ${slide} could not be found.`);
  };

  /**
   * Every page type of the deck's theme, and roughly how much each box holds, as the measurer
   * works them out in the theme's own fonts. Worked out again on every request: it takes a moment,
   * and is asked for once before an assistant starts writing, not as it types.
   */
  const pageTypes = async (layoutSet: string): Promise<{ pageTypes: PageTypeInfo[]; cannotChoose: { name: string; reason: string }[] }> => {
    usableSet(layoutSet);
    // A page type whose layout some set lacks cannot be chosen (issue 37), so it is left out of
    // the list an assistant writes from, and listed apart with why.
    const ruledOut = project.compatibility?.cannotChoose ?? {};
    const all = await measurer.pageTypes(folder, projectInput(layoutSet));
    return {
      pageTypes: all.filter((pageType) => ruledOut[pageType.name] === undefined),
      cannotChoose: Object.entries(ruledOut).map(([name, reason]) => ({ name, reason })),
    };
  };

  /** How a page fitted, as check_deck reports it and the window's fit report shows it. */
  const reportOf = (page: string, text: string, fit: PageFit, layoutSet = viewing): PageReport =>
    reportPage(page, deck.pages.indexOf(page) + 1, layoutSet, readText(page, text), fit, checksOf(page, text, layoutSet), setOf(layoutSet).layouts[fit.layout], setOf(layoutSet).scroll === true);

  /** A page as the window and nvim get it, fitted on `set`; its report says which set that was. */
  const pageMessage = (page: string, text: string, fit: PageFit, source: Source, set: string): ServerMessage => {
    const kept = fits.get(fitKey(page, set));
    const took = kept?.text === text ? kept.took : undefined;
    return {
      type: "page",
      page,
      file: fileOf(page),
      text,
      pagesUrl,
      ...(deck.continued === undefined ? {} : { continued: deck.continued }),
      fit,
      checks: checksOf(page, text, set),
      report: reportOf(page, text, fit, set),
      ...(took === undefined ? {} : { took }),
      source,
    };
  };

  /**
   * Refits `page` and sends it to everyone, unless its text is what was last sent. While a fit of
   * the page is running, further changes only mark it to run once more, with the latest text, so
   * a burst of typing costs at most one fit behind the last keystroke.
   */
  const refit = (page: string, source: Source): Promise<void> => {
    const busy = running.get(page);
    if (busy !== undefined) {
      again.set(page, source);
      return busy;
    }
    const run = (async (): Promise<void> => {
      let next: Source | undefined = source;
      while (next !== undefined) {
        again.delete(page);
        const text = textOf(page);
        if (lastSent.get(page) !== text) {
          const set = viewing;
          const fit = await fitOf(page, text, set);
          // Sent only if no newer text arrived while it was being fitted; the newer one follows.
          // Nor if the set on view changed meanwhile: the switch sends every page in the new set.
          if (textOf(page) === text && set === viewing) {
            lastSent.set(page, text);
            broadcast(pageMessage(page, text, fit, next, set));
            if (page === cursor?.page) updateFocus();
          }
        }
        next = again.get(page);
      }
    })()
      .catch((error: unknown) => {
        broadcast({ type: "error", page, message: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => running.delete(page));
    running.set(page, run);
    return run;
  };

  /** Sends one page to one connection, or to everyone, whatever was sent before. */
  const show = async (page: string, to?: WebSocket, source: "shown" | "fetched" = "shown"): Promise<void> => {
    try {
      const text = textOf(page);
      const set = viewing;
      const fit = await fitOf(page, text, set);
      // Fitted for a set no longer on view: the switch sends every page again in the new one.
      if (set !== viewing) return;
      const message = pageMessage(page, text, fit, source, set);
      if (to === undefined) {
        lastSent.set(page, text);
        broadcast(message);
        if (page === cursor?.page) updateFocus();
      } else {
        send(to, message);
        if (focus?.page === page) send(to, { type: "focus", ...focus });
      }
    } catch (error) {
      const message: ServerMessage = { type: "error", page, message: error instanceof Error ? error.message : String(error) };
      if (to === undefined) broadcast(message);
      else send(to, message);
    }
  };

  /**
   * Presses one of the presenting windows' keys for the assistant tools (`presenting_action`), and
   * waits for the window to say what it did.
   *
   * The server cannot do these itself, as it does a move to another slide: whether the screen is
   * blank, which of a page's demos was shown last, and which videos the screen on show holds are
   * known only to the presenting windows, which drew them. So one window is asked to act as if the
   * key had been pressed in it, and it then tells the other window, as it does for a real key.
   * Asking both would press the key twice: blanking, a toggle, would blank and unblank at once.
   *
   * The presenter view is asked when it is open, since the timing plan exists only there; with the
   * slides presented alone, the room's window is. A window that does not answer within 10 seconds
   * (one built before it knew the message, say) is reported rather than waited on for ever.
   */
  const pressInWindow = (action: WindowPress): Promise<{ note: string; refused?: boolean; idle?: boolean }> => {
    const window = [...presenterViews].find((each) => presenters.has(each)) ?? [...presenters][0];
    if (window === undefined) return Promise.reject(new Error("The deck is not being presented: start_presenting first."));
    const id = ++presses;
    return new Promise((resolveAnswer, reject) => {
      const timer = setTimeout(() => {
        pressing.delete(id);
        reject(new Error("The presenting window did not answer within 10 seconds, so whether it acted is not known. current_slide says where the presentation is."));
      }, 10_000);
      pressing.set(id, {
        window,
        answered: (answer) => {
          clearTimeout(timer);
          pressing.delete(id);
          if (answer instanceof Error) reject(answer);
          else resolveAnswer(answer);
        },
      });
      send(window, { type: "present-action", id, action });
    });
  };

  /**
   * The assistant tools' way to show a slide (`navigate`): the screen asked for, in the window and
   * in nvim, as a thumbnail clicked in the filmstrip shows it, so the author and the assistant can
   * talk about the same slide. Answers with the screen on show afterwards.
   *
   * The window shows the page last sent to it, at the screen in the last `focus` message, and beside
   * nvim it follows nvim's cursor from then on. So the focus goes first, then the page, then nvim
   * is sent to the screen's first line; nvim's cursor arriving there agrees with the focus already
   * sent, so nothing moves twice. The cursor kept here is moved too: a refit of the page works out
   * the screen from it, and the old line would pull the window back to the screen before.
   */
  const navigate = async (request: Extract<ClientMessage, { type: "navigate" }>, from: WebSocket): Promise<Omit<Extract<ServerMessage, { type: "shown" }>, "id">> => {
    const screensOf = async (page: string): Promise<number> => (await fitOf(page, textOf(page))).screens.length;
    // A key pressed in the presenting windows goes alone: the windows act on it, and moving at the
    // same time would race with them. The answer is the slide on show afterwards, with what the
    // window did as its note.
    let pressed: string | undefined;
    let idle = false;
    if (request.action !== undefined) {
      if (request.page !== undefined || request.slide !== undefined || request.move !== undefined || request.present !== undefined) {
        throw new Error("A presenting window's key goes alone, without a slide to move to or presenting to start or stop.");
      }
      if (presenters.size === 0) throw new Error("The deck is not being presented: start_presenting first.");
      const answer = await pressInWindow(request.action);
      if (answer.refused === true) throw new Error(answer.note);
      pressed = answer.note;
      idle = answer.idle === true;
    }
    // Refused before anything moves.
    if (request.present === "start" && options.present === undefined) {
      throw new Error("This burfdeck cannot open presenting windows: it was started with pnpm serve, or by the assistant tools. Open the deck in the burfdeck app first.");
    }
    if (request.present === "start" && presenters.size > 0) throw new Error("The deck is already being presented: move it on with show_slide, or end it first.");
    // Where a presentation being ended had got to: the window beside nvim is taken there, since
    // the slide talked about last is the one the author will want to change. The window does
    // not follow the presentation as it goes, so without this it would still show the slide it
    // was on before presenting started.
    const ended = request.present === "stop" ? presentingAt : undefined;
    if (request.present === "stop") {
      if (presenters.size === 0) throw new Error("The deck is not being presented.");
      // Every presenting window ends, as Esc in one of them ends both.
      broadcast({ type: "presenting", ended: true });
      presentingAt = undefined;
      presentingDemo = undefined;
      presentingVideos.clear();
    }
    const presenting = presenters.size > 0 && presentingAt !== undefined && request.present !== "stop";
    // Where the author is looking: the presenting windows' screen while presenting; otherwise the
    // window's, the screen nvim's cursor is in, on the page on show, or its first.
    const page = current ?? deck.pages[0];
    if (page === undefined) throw new Error("The deck has no pages.");
    const here =
      presenting && presentingAt !== undefined
        ? { page: presentingAt.page, screen: presentingAt.screen < 0 ? (await screensOf(presentingAt.page)) - 1 : presentingAt.screen }
        : focus?.page === page
          ? focus
          : { page, screen: 0 };
    let target: { page: string; screen: number } | undefined;
    let note: string | undefined;
    if (request.page !== undefined) {
      if (!deck.pages.includes(request.page)) throw new Error(`"${request.page}" is not a page of this deck.`);
      target = { page: request.page, screen: request.screen ?? 0 };
    } else if (request.slide !== undefined) {
      // The footer's number counts every screen of every page before it.
      let first = 1;
      for (const each of deck.pages) {
        const screens = await screensOf(each);
        if (request.slide < first + screens) {
          target = { page: each, screen: request.slide - first };
          break;
        }
        first += screens;
      }
      if (target === undefined || request.slide < 1) throw new Error(`There is no slide ${request.slide}: the slides are numbered 1 to ${first - 1}.`);
    } else if (request.move !== undefined) {
      const index = deck.pages.indexOf(here.page);
      const screens = await screensOf(here.page);
      if (request.move === "next") {
        if (here.screen < screens - 1) target = { page: here.page, screen: here.screen + 1 };
        else if (index < deck.pages.length - 1) target = { page: deck.pages[index + 1] ?? here.page, screen: 0 };
        else note = "This is already the deck's last slide.";
      } else if (here.screen > 0) target = { page: here.page, screen: here.screen - 1 };
      else if (index > 0) target = { page: deck.pages[index - 1] ?? here.page, screen: -1 };
      else note = "This is already the deck's first slide.";
    } else if (ended !== undefined && deck.pages.includes(ended.page)) {
      target = ended;
    }

    let at = here;
    if (target !== undefined) {
      const text = textOf(target.page);
      const fit = await fitOf(target.page, text);
      const last = fit.screens.length - 1;
      const screen = target.screen < 0 ? last : Math.min(target.screen, last);
      const line = firstLineOfScreen(readText(target.page, text), fit, screen);
      at = { page: target.page, screen };
      current = target.page;
      cursor = { page: target.page, line };
      // Newer than any last screen's line still being worked out for the window's own `show`.
      jumps++;
      focus = { ...at };
      broadcast({ type: "focus", ...focus });
      await show(target.page);
      for (const other of sockets.clients) if (other !== from) send(other, { type: "goto", file: fileOf(target.page), line });
      // The presentation moves too, as when a key is pressed in one of its windows; the window
      // beside nvim pays no attention to this message.
      if (presenting) {
        presentingAt = { ...at };
        // The windows close a demo when told to move without one, so the slide is on show again.
        presentingDemo = undefined;
        for (const other of sockets.clients) if (other !== from) send(other, { type: "presenting", page: at.page, screen: at.screen, blank: false });
      }
    }

    if (request.present === "start" && options.present !== undefined) {
      // The presenting windows open on the page's first screen, and are taken on to the screen
      // asked for as each says hello.
      presentingAt = { ...at };
      options.present(at.page);
    }

    const screens = await screensOf(at.page);
    let slide = 1;
    let slides = 0;
    for (const each of deck.pages) {
      if (each === at.page) slide = slides + at.screen + 1;
      slides += await screensOf(each);
    }
    // The page as the author sees it now, unsaved typing included, as the window and the
    // presenter view show it.
    const text = textOf(at.page);
    const read = readText(at.page, text);
    const shownDemo = presenting && presentingDemo !== undefined && request.present !== "start" ? demoOnShow(presentingDemo, at.page) : undefined;
    const pageDemos = demosOnPage(read);
    // The screen's videos as the presenting windows counted them; 0 until one has drawn it.
    const videos = presenting ? (presentingVideos.get(videosKey(at.page, at.screen)) ?? 0) : undefined;
    return {
      type: "shown",
      page: at.page,
      number: deck.pages.indexOf(at.page) + 1,
      title: read.title?.text ?? "",
      screen: at.screen,
      screens,
      slide,
      slides,
      presenting: presenting || request.present === "start",
      ...(presenting && presenterViews.size > 0 ? { presenterView: true } : {}),
      ...(note === undefined && pressed === undefined ? {} : { note: note ?? pressed }),
      // A move that hit either end of the deck, or a press the window could do nothing with.
      ...(note !== undefined || idle ? { idle: true } : {}),
      ...(request.notes === true ? { cues: boxMarkdown(read, text, "cues"), notes: boxMarkdown(read, text, "notes") } : {}),
      ...(shownDemo === undefined ? {} : { demo: shownDemo }),
      ...(pageDemos.length === 0 ? {} : { pageDemos }),
      ...(videos === undefined ? {} : { videos }),
    };
  };

  /** The demos `page` names that the deck has, in order, as the presenting windows' D key finds them. */
  const demosOnPage = (page: Page): PageDemo[] => {
    const message = demos.message();
    const known = message.type === "demos" ? message.demos : [];
    return demosOf(page).flatMap(({ name }) => {
      const info = known.find((each) => each.name === name);
      return info === undefined ? [] : [{ name, title: info.title, ready: info.state === "ready" }];
    });
  };

  /**
   * The demo `name` as a remote shows it while it is on show on `page`: the steps the presenter view
   * lists for that slide (stepsForPage: the slide's own when the demo's steps name their slides,
   * otherwise all of them), which is on the input line, and which have run. The same choice as the
   * presenter view's, so the phone and the lectern list the same steps.
   */
  const demoOnShow = (name: string, page: string): ShownDemo | undefined => {
    const message = demos.message();
    const info = message.type === "demos" ? message.demos.find((each) => each.name === name) : undefined;
    if (info === undefined) return undefined;
    const group = stepsForPage(info.steps, page);
    const grouped = group !== undefined && group.length > 0;
    const listed = grouped ? group : info.steps.map((_, index) => index);
    const ran = new Set(info.ran);
    return {
      name,
      title: info.title,
      step: info.step,
      total: info.steps.length,
      steps: listed.map((index) => {
        const step = info.steps[index] ?? {};
        const { run, open, showBrowser, mark, markPage, callout, note, found } = step;
        return {
          number: index + 1,
          ...stepKind(step),
          ...(run === undefined ? {} : { run }),
          ...(open === undefined ? {} : { open }),
          ...(showBrowser === true ? { showBrowser } : {}),
          ...(mark === undefined ? {} : { mark }),
          ...(markPage === undefined ? {} : { markPage }),
          ...(callout === undefined ? {} : { callout }),
          ...(note === undefined ? {} : { note }),
          ran: ran.has(index),
          ...(found === undefined ? {} : { found }),
        };
      }),
      before: grouped ? (listed[0] ?? 0) : 0,
      after: grouped ? info.steps.length - 1 - (listed[listed.length - 1] ?? 0) : 0,
      browsing: info.browsing,
    };
  };

  /** The deck page a file is, or undefined for any other file. */
  const pageOfFile = (file: string): string | undefined => {
    const path = resolve(file);
    const name = basename(path, ".md");
    return dirname(path) === pagesFolder && path.endsWith(".md") && deck.pages.includes(name) ? name : undefined;
  };

  // The status bar's state besides the deck: git, read every few seconds and after files change
  // (a commit made elsewhere changes no file the watch sees), and the assistants connected.
  let git: GitState | undefined;
  const assistants = new Set<WebSocket>();
  const statusMessage = (): ServerMessage => ({ type: "status", ...(git === undefined ? {} : { git }), assistants: assistants.size });
  const readGit = async (): Promise<void> => {
    const next = await gitState(folder, projectAt ?? folder);
    if (JSON.stringify(next) === JSON.stringify(git)) return;
    git = next;
    broadcast(statusMessage());
  };
  void readGit();
  const gitTimer = setInterval(() => void readGit(), 5000);
  // A git read soon after a file changes, rather than at the next 5-second read.
  let gitSoon: NodeJS.Timeout | undefined;

  /**
   * What the window and the presenting windows ask of the deck's demos: Setup, and each demo's
   * terminal. A failure is sent back to the one who asked, as an error naming the demo.
   */
  const handleDemo = (socket: WebSocket, message: DemoMessage): void => {
    const failed = (error: unknown): void => {
      send(socket, { type: "error", message: error instanceof Error ? error.message : String(error) });
    };
    switch (message.type) {
      case "demos-setup":
        demos.runSetup(socket, message.ask === true).catch(failed);
        return;
      case "demos-answers":
        demos.answer(socket, message.answers);
        return;
      case "demo-open":
        demos.open(socket, message.demo, { cols: message.cols, rows: message.rows }, { role: message.role, screen: message.screen }).catch((error: unknown) => {
          demos.leave(socket, message.demo);
          send(socket, { type: "error", demo: message.demo, message: error instanceof Error ? error.message : String(error) });
        });
        return;
      case "demo-leave":
        demos.leave(socket, message.demo);
        return;
      case "demo-input":
        demos.input(message.demo, message.data);
        return;
      case "demo-resize":
        demos.resize(message.demo, message.cols, message.rows);
        return;
      case "demo-step":
        demos.step(message.demo, message.step);
        return;
      case "demo-scroll":
        demos.scroll(socket, message.demo, message.up);
        return;
      case "demo-reset":
        demos.reset(message.demo, socket).catch(failed);
        return;
      case "demo-enter":
        demos.enter(message.demo).catch((error: unknown) => {
          send(socket, { type: "error", demo: message.demo, message: error instanceof Error ? error.message : String(error) });
        });
        return;
      case "demo-browser-close":
        demos.closeBrowser().catch(failed);
        return;
      case "demo-show-browser":
        demos.showBrowser(message.demo).catch((error: unknown) => {
          send(socket, { type: "error", demo: message.demo, message: error instanceof Error ? error.message : String(error) });
        });
        return;
      case "demo-browser-sign-in":
        demos.signIn().catch(failed);
        return;
      case "demos-clean-up":
        demos.cleanUpNow().catch(failed);
        return;
      case "demo-setup-stop":
        demos.stopSetup(message.demo);
        return;
      case "demo-mark-found":
        demos.markFound(message.demo, message.step, message.found);
        return;
    }
  };

  sockets.on("connection", (socket) => {
    send(socket, deckMessage());
    send(socket, statusMessage());
    if (demos.any()) send(socket, demos.message());
    if (current !== undefined) void show(current, socket);
    if (remoteStatus !== undefined) send(socket, { type: "remote", remote: remoteStatus });
    if (timing !== undefined) send(socket, timingMessage());
    socket.on("close", () => {
      demos.leave(socket);
      remotes.delete(socket);
      // The presenter view keeps the timing plan; with it gone, there is no timing to give.
      if (presenterViews.has(socket) && timing !== undefined) {
        timing = undefined;
        broadcast(timingMessage());
      }
      if (assistants.delete(socket)) broadcast(statusMessage());
      presenterViews.delete(socket);
      for (const press of pressing.values()) if (press.window === socket) press.answered(new Error("The presenting window closed before it said what it did."));
      const wasPresenting = presenters.has(socket);
      if (presenters.delete(socket) && presenters.size === 0) {
        presentingAt = undefined;
        presentingDemo = undefined;
        presentingVideos.clear();
        // Presenting has ended, so the demos have: the demo browser, which goes on running
        // hidden while the presenter is in a demo's terminal, closes now.
        demos.closeBrowser().catch(() => undefined);
      }
      if (wasPresenting) tellRemotes();
      for (const [page, by] of typedBy) {
        if (by !== socket) continue;
        typed.delete(page);
        typedBy.delete(page);
        void refit(page, "disk");
      }
    });
    socket.on("message", (data) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(messageText(data)) as ClientMessage;
      } catch {
        send(socket, { type: "error", message: "A message to the server must be JSON." });
        return;
      }
      if (message.type === "presenting") {
        // The audience's window and the presenter view keep step: one moved, so the others follow.
        for (const other of sockets.clients) if (other !== socket) send(other, message);
        if (message.ended === true) {
          presentingAt = undefined;
          presentingDemo = undefined;
          presentingVideos.clear();
        } else if (message.page !== undefined) {
          presentingAt = { page: message.page, screen: message.screen ?? 0 };
          // Every move says what is on show in full, so a move without a demo means the slide is.
          presentingDemo = message.demo;
        }
        return;
      }
      if (message.type === "screen-videos") {
        // A presenting window drew a screen. A phone's link hears of it only when the count is new,
        // and then asks again what is on show, to light or dim its Video key.
        if (!presenters.has(socket)) return;
        const key = videosKey(message.page, message.screen);
        if (presentingVideos.get(key) === message.videos) return;
        presentingVideos.set(key, message.videos);
        for (const each of remotes) send(each, message);
        return;
      }
      if (isDemoMessage(message)) {
        handleDemo(socket, message);
        return;
      }
      if (message.type === "hello") {
        if (message.client === "assistant") {
          assistants.add(socket);
          broadcast(statusMessage());
        } else if (message.client === "remote") {
          remotes.add(socket);
          tellRemotes();
        } else if (message.client === "presenting") {
          presenters.add(socket);
          if (pointerStyle !== undefined) send(socket, { type: "pointer-style", ...pointerStyle });
          if (message.role === "presenter") presenterViews.add(socket);
          if (presentingAt === undefined && message.page !== undefined && deck.pages.includes(message.page)) {
            presentingAt = { page: message.page, screen: message.screen ?? 0 };
          } else if (presentingAt !== undefined && presentingAt.screen !== 0 && presentingAt.page === message.page && (message.screen ?? 0) === 0) {
            // Opened by the assistant tools on a later screen of a page: on to it, now this window can hear.
            send(socket, { type: "presenting", page: presentingAt.page, screen: presentingAt.screen, blank: false });
          }
          tellRemotes();
        }
        return;
      }
      if (message.type === "pointer" || message.type === "pointer-style") {
        // The phone's pointer, about 60 times a second while it is on: to the presenting windows
        // alone, which draw it (apps/desktop/src/view/pointer-layer.ts), and not to nvim or the
        // window beside it, which would only throw it away. Never answered: the newest position
        // wins, so nothing waits on one.
        if (message.type === "pointer-style") pointerStyle = { size: message.size, trail: message.trail, colour: message.colour };
        for (const each of presenters) send(each, message);
        // Over the demo browser, the dot is drawn in the web page itself instead (page-layer.ts).
        if (message.type === "pointer") demos.pointer({ kind: message.kind, stroke: message.stroke, x: message.x, y: message.y }, pointerStyle, presentingDemo);
        return;
      }
      if (message.type === "clear-drawing") {
        // The phone's Clear: the lines drawn from it go from both presenting windows, and from the
        // demo browser's page, where they are drawn while it is on show.
        for (const each of presenters) send(each, message);
        demos.clearDrawing();
        return;
      }
      if (message.type === "remote") {
        remoteStatus = message.remote;
        broadcast(message);
        return;
      }
      if (message.type === "remote-answer") {
        for (const each of remotes) send(each, message);
        return;
      }
      if (message.type === "timing") {
        timing = message.timing === null ? undefined : { timing: message.timing, at: Date.now() };
        broadcast(timingMessage());
        return;
      }
      if (message.type === "goto") {
        // A problem clicked in the window: every nvim with the plugin takes its cursor there.
        if (!deck.pages.includes(message.page)) {
          send(socket, { type: "error", message: `"${message.page}" is not a page of this deck.` });
          return;
        }
        // A last screen's line still being worked out for an earlier show is dropped: this is newer.
        jumps++;
        for (const other of sockets.clients) if (other !== socket) send(other, { type: "goto", file: fileOf(message.page), line: message.line });
        return;
      }
      if (message.type === "open") {
        // Ctrl K: one of the deck's other files, opened in every nvim with the plugin. The deck
        // file opens on the line listing the page on show, where a page is moved or taken out.
        const file = otherFiles().find((each) => each.path === message.path);
        if (file === undefined) {
          send(socket, { type: "error", message: `${message.path} is not one of this deck's files.` });
          return;
        }
        const full = file.file;
        void (async () => {
          let line = 1;
          if (file.kind === "deck" && current !== undefined) {
            const lines = (await readFile(full, "utf8").catch(() => "")).split("\n");
            line = Math.max(1, lines.findIndex((each) => each.includes(`"${current}"`) || each.includes(`'${current}'`)) + 1);
          }
          for (const other of sockets.clients) if (other !== socket) send(other, { type: "goto", file: full, line });
        })();
        return;
      }
      if (message.type === "export") {
        const { id } = message;
        void exportFor(message.layoutSet, message.pdf, message.png).then(
          (done) => {
            send(socket, { type: "exported", id, ...done });
          },
          (error: unknown) => {
            send(socket, { type: "error", id, message: error instanceof Error ? error.message : String(error) });
          },
        );
        return;
      }
      if (message.type === "new-page") {
        void newPage(message.name, message.after).then(
          (page) => {
            send(socket, { type: "created", id: message.id, page });
          },
          (error: unknown) => {
            send(socket, { type: "error", id: message.id, message: error instanceof Error ? error.message : String(error) });
          },
        );
        return;
      }
      if (message.type === "buffer") {
        // nvim entered a file: the editor's header names it.
        broadcast({ type: "editing", file: message.file, path: shownPath(message.file) });
        return;
      }
      if (message.type === "get" || message.type === "present") {
        // A presenting window asks for pages ahead of the one on show, so they reach it alone and
        // the page on show elsewhere does not change. The window asks to present from a page.
        if (!deck.pages.includes(message.page)) {
          send(socket, { type: "error", message: `"${message.page}" is not a page of this deck.` });
        } else if (message.type === "get") {
          void show(message.page, socket, "fetched");
        } else if (options.present === undefined) {
          send(socket, { type: "error", message: "This burfdeck cannot open a presenting window: start it with pnpm app or pnpm present." });
        } else {
          options.present(message.page, message.screen, message.slidesOnly === true, message.presenter === true);
        }
        return;
      }
      if (message.type === "view") {
        try {
          void view(message.layoutSet).catch((error: unknown) => {
            broadcast({ type: "error", message: error instanceof Error ? error.message : String(error) });
          });
        } catch (error) {
          send(socket, { type: "error", message: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      if (message.type === "present-action-done") {
        // A presenting window did what the assistant tools asked (`pressInWindow`).
        const press = pressing.get(message.id);
        if (press?.window === socket) press.answered({ note: message.note, ...(message.refused === true ? { refused: true } : {}), ...(message.idle === true ? { idle: true } : {}) });
        return;
      }
      if (message.type === "navigate") {
        const { id } = message;
        navigate(message, socket).then(
          (shown) => send(socket, { ...shown, id }),
          (error: unknown) => send(socket, { type: "error", id, message: error instanceof Error ? error.message : String(error) }),
        );
        return;
      }
      if (message.type === "show") {
        if (!deck.pages.includes(message.page)) {
          send(socket, { type: "error", message: `"${message.page}" is not a page of this deck.` });
          return;
        }
        current = message.page;
        void show(message.page);
        // nvim opens the page now on show (issue 156). The window's arrow keys, its filmstrip and
        // the like ask for a page here; before, nvim was never told, so the window showed one page
        // while the author typed in another, and the first key typed pulled the window back. The
        // page left behind keeps any unsaved changes in nvim, as it does when a problem is clicked.
        //
        // nvim goes to the page's title, or, when the window steps back into the page's last
        // screen, to that screen's first line. The line matters: beside nvim the window shows the
        // screen nvim's cursor is in, so going to the title would pull it back to the first
        // screen. That line needs the page's fit, so it is sent once the fit is known.
        //
        // A caller that wants another line (a screen clicked in the filmstrip) sends its own goto
        // straight after this, and that one must win. Two messages can arrive in one read and be
        // handled in the same moment, so the title is sent at once, never after a wait, and a
        // last screen's line, which does wait, is dropped if another show or goto came in since,
        // or the page is no longer the one on show. Before this, a thumbnail clicked could leave
        // nvim at the title, and the window, following nvim's cursor, on the page's first screen.
        // nvim answers by moving its cursor into the page already on show, which changes nothing,
        // so this never loops.
        const page = message.page;
        const text = textOf(page);
        const jump = ++jumps;
        const goTo = (line: number): void => {
          for (const other of sockets.clients) if (other !== socket) send(other, { type: "goto", file: fileOf(page), line });
        };
        if (message.screen !== "last") {
          goTo(readPage(text).title?.line ?? 1);
          return;
        }
        void fitOf(page, text)
          .then((fit) => {
            if (current === page && jump === jumps) goTo(firstLineOfScreen(readText(page, text), fit, fit.screens.length - 1));
          })
          .catch(() => undefined);
        return;
      }
      if (message.type === "report" || message.type === "picture" || message.type === "page-types") {
        // The assistant tools' requests, each answered with its id, or with an error carrying it.
        const { id } = message;
        const layoutSet = message.layoutSet ?? "presentation";
        const answer: Promise<ServerMessage> =
          message.type === "report"
            ? reports(layoutSet).then((pages) => ({ type: "report", id, pages, problems: projectProblems(), unsaved: unsaved() }))
            : message.type === "picture"
              ? picture(message.page, message.screen, layoutSet).then((shot) => ({ ...shot, id }))
              : pageTypes(layoutSet).then((found) => ({ type: "page-types", id, theme: deck.theme, ...found }));
        answer.then(
          (reply) => {
            send(socket, reply);
          },
          (error: unknown) => {
            send(socket, { type: "error", id, message: error instanceof Error ? error.message : String(error) });
          },
        );
        return;
      }
      if (message.type === "remote-picture") {
        // The phone remote's pictures, asked for by the app's main process one slide at a time,
        // in the set being presented unless it names another.
        const { id } = message;
        remotePicture(message.slide, message.layoutSet ?? viewing).then(
          (picture) => {
            send(socket, { ...picture, id });
          },
          (error: unknown) => {
            send(socket, { type: "error", id, message: error instanceof Error ? error.message : String(error) });
          },
        );
        return;
      }
      const page = pageOfFile(message.file);
      if (page === undefined) {
        send(socket, { type: "error", message: `${message.file} is not a page of this deck.` });
        return;
      }
      if (message.type === "cursor") {
        // Moving into another page shows it; the screen follows once its fit is known. A page
        // shown again leaves the window to draw the screen afresh, so the screen is sent again.
        const switched = current !== page;
        cursor = { page, line: message.line };
        current = page;
        if (switched) {
          focus = undefined;
          void show(page);
        } else {
          updateFocus();
        }
        return;
      }
      if (message.type === "edit") {
        typed.set(page, message.text);
        typedBy.set(page, socket);
      } else {
        typed.delete(page);
        typedBy.delete(page);
      }
      current = page;
      void refit(page, message.type === "edit" ? "typed" : "disk");
    });
  });

  /**
   * Adds a page called `name` after the page `after` (Ctrl K's "New page"), and gives its name;
   * or throws, saying why not, having written nothing.
   *
   * This and nothing else in the server writes a file, and only because the author asked for this
   * page: it writes what the author would have typed themselves, so git sees only that. The page
   * file comes first, then the deck file. A page file that already exists (a draft, not yet listed)
   * is kept as it is and only listed; a deck file that cannot take the line without other lines
   * changing is left alone, and the page file just written stays, unlisted, as a draft. Then the
   * new page is shown, and nvim taken to its title.
   */
  const newPage = async (name: string, after: string | undefined): Promise<string> => {
    const deckFile = join(folder, "deck.toml");
    const added = addPageLine(await readFile(deckFile, "utf8"), name, after, shownPath(deckFile));
    if ("problem" in added) throw new Error(added.problem);
    const text = newPageText(name, project.theme?.defaultPageType);
    let titleLine = 1;
    try {
      await writeFile(fileOf(name), text, { flag: "wx" });
      titleLine = text.split("\n").findIndex((line) => line.startsWith("# ")) + 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    await writeFile(deckFile, added.text);
    // Taken in at once, rather than when the watch sees the file change, so the page is there to
    // show; the watch then finds the deck file as it was last read, and does nothing.
    deckText = added.text;
    deck = deckOf(added.text, folder);
    disk.set(name, await readPageFile(name));
    broadcast(deckMessage());
    current = name;
    await show(name);
    for (const other of sockets.clients) send(other, { type: "goto", file: fileOf(name), line: titleLine });
    return name;
  };

  // The watch. Editors often save in several steps (empty the file, then write it; or write a
  // new file and rename it), so a file is read a moment after its last change.
  const waiting = new Map<string, NodeJS.Timeout>();
  const changed = async (name: string): Promise<void> => {
    if (name === "demos" || name.startsWith(`demos${sep}`)) {
      // A demo added, removed or edited: its name for the checks, and whether its image is still
      // built from what its folder holds now. Every page's warnings may change with the names.
      const before = demos.names().join(" ");
      await demos.read();
      if (demos.names().join(" ") !== before) await recheckEveryPage();
      return;
    }
    if (name === "deck.toml") {
      const text = await readFile(join(folder, "deck.toml"), "utf8").catch(() => undefined);
      if (text === undefined || text === deckText) return;
      let next: Deck;
      try {
        next = deckOf(text, folder);
      } catch {
        return;
      }
      deckText = text;
      const otherTheme = next.theme !== deck.theme;
      deck = next;
      for (const page of deck.pages) if (!disk.has(page)) disk.set(page, await readPageFile(page).catch(() => ""));
      if (current !== undefined && !deck.pages.includes(current)) current = deck.pages[0];
      // Another theme: read it, and refit and send every page in it.
      if (otherTheme) {
        await reloadProject();
        return;
      }
      broadcast(deckMessage());
      // The continued word may have changed, which changes how pages fit.
      generation++;
      fits.clear();
      lastSent.clear();
      if (current !== undefined) await refit(current, "disk");
      return;
    }
    const page = pageOfFile(join(folder, name));
    if (page === undefined) return;
    const text = await readPageFile(page).catch(() => undefined);
    if (text === undefined || text === disk.get(page)) return;
    disk.set(page, text);
    // Saved: the file now holds what was typed, so nothing on show changes. Changed by another
    // program: the file is the newer change, so it replaces the typing, and is shown.
    typed.delete(page);
    typedBy.delete(page);
    if (lastSent.get(page) === text) return;
    current = page;
    await refit(page, "disk");
  };
  const watcher: FSWatcher = watch(folder, { recursive: true }, (_event, name) => {
    if (name === null) return;
    // A file changed: git's count of changed files may have too.
    clearTimeout(gitSoon);
    gitSoon = setTimeout(() => void readGit(), 300);
    const file = relative(folder, join(folder, name));
    clearTimeout(waiting.get(file));
    waiting.set(
      file,
      setTimeout(() => {
        waiting.delete(file);
        void changed(file);
      }, 30),
    );
  });

  /**
   * Sends everyone the page on show, then every other page as fetched (for the filmstrip, a
   * presenting window and nvim's problems, without moving the window off the page on show), each
   * fitted in the set on view. Used after a reload and after a switch of set, when every page the
   * window holds was fitted with something that has changed.
   */
  /**
   * Sends every page again with its checks worked out anew, and then the deck with its problem
   * counts: after the deck's demos changed, since a page's `::: demo` box is checked against them.
   * No page is refitted; the fits kept are still right.
   */
  const recheckEveryPage = async (): Promise<void> => {
    await sendEveryPage();
    broadcast(deckMessage());
  };

  const sendEveryPage = async (): Promise<void> => {
    if (current !== undefined) await show(current);
    for (const page of deck.pages) {
      if (page === current || closing) continue;
      const set = viewing;
      const text = textOf(page);
      const fit = await fitOf(page, text, set);
      // Typed in meanwhile: the refit for that typing sends it. Switched again meanwhile: that
      // switch sends every page itself.
      if (textOf(page) !== text || set !== viewing) continue;
      lastSent.set(page, text);
      broadcast(pageMessage(page, text, fit, "fetched", set));
    }
    // On a set that stacks, the labels over the blocks need every page's screens on slides. They
    // are fitted here if a reload threw them away, or the deck started on another set; the deck,
    // sent after this, carries the numbers.
    if (setOf(viewing).stack && usableSets().includes("presentation")) {
      for (const page of deck.pages) if (!closing) await fitOf(page, textOf(page), "presentation").catch(() => undefined);
    }
  };

  /**
   * Views the deck in another layout set (the window's switcher), after checking the deck can use
   * it. The screen counts start again, since a page spills differently on paper, and every page
   * is sent again in the new set: first the deck (with the set's canvas and layouts), then the
   * page on show, then the rest. The fits of the set left are kept, so switching back is quick.
   */
  let switching: Promise<void> | undefined;
  const view = (layoutSet: string): Promise<void> => {
    usableSet(layoutSet);
    if (layoutSet === viewing) return Promise.resolve();
    viewing = layoutSet;
    counts.clear();
    problemCounts.clear();
    lastSent.clear();
    // The screen the cursor is on is worked out again in the new set once its page is fitted.
    focus = undefined;
    broadcast(deckMessage());
    const run = (async (): Promise<void> => {
      await sendEveryPage();
      if (current !== undefined && cursor?.page === current) updateFocus();
      broadcast(deckMessage());
    })();
    switching = run;
    return run;
  };

  /**
   * Reads the layouts and the theme again, after one of their files changed or deck.toml named
   * another theme, and refits every page with them: a theme's sizes decide where every page
   * splits, so no page's old fit can be kept. Everyone is sent the deck (with the new theme), the
   * page on show, every other page as fetched (for the filmstrip, a presenting window and nvim's
   * problems, without moving the window off the page on show), and then how the reload went, for
   * the window's notice. A change that arrives while this runs makes it run once more after.
   */
  let reloading: Promise<void> | undefined;
  let reloadAgain = false;
  const reloadProject = (): Promise<void> => {
    if (reloading !== undefined) {
      reloadAgain = true;
      return reloading;
    }
    const run = async (): Promise<void> => {
      do {
        reloadAgain = false;
        if (closing) return;
        const started = performance.now();
        const read = await readProject(projectAt, deck.theme, project);
        project = read.project;
        generation++;
        fits.clear();
        lastSent.clear();
        // A set on view that the new theme or layouts no longer support goes back to slides.
        if (!usableSets().includes(viewing)) {
          viewing = firstSet();
          counts.clear();
          problemCounts.clear();
          focus = undefined;
        }
        broadcast(deckMessage());
        await sendEveryPage();
        broadcast(deckMessage());
        const layouts = Object.values(project.sets).reduce((sum, set) => sum + Object.keys(set.texts).length, 0);
        broadcast({ type: "reloaded", pages: deck.pages.length, layouts, took: Math.round(performance.now() - started), problems: read.problems });
      } while (reloadAgain);
    };
    reloading = run()
      .catch((error: unknown) => {
        broadcast({ type: "error", message: `The theme and layouts could not be read again: ${error instanceof Error ? error.message : String(error)}` });
      })
      .finally(() => {
        reloading = undefined;
      });
    return reloading;
  };

  // The project's layouts and themes sit outside the deck's folder, so the deck's watch never sees
  // them change; they get watches of their own. Every layout set is watched, since a layout added
  // to or taken from any set the theme supports changes whether the sets fit together; of the
  // themes, only the one the deck names is read, so a change to another theme's files is ignored. A save often comes as
  // several changes in a row, so the reload waits for a tenth of a second of quiet.
  const projectWatchers: FSWatcher[] = [];
  let reloadSoon: NodeJS.Timeout | undefined;
  const watchProject = (path: string, matters: (name: string) => boolean): void => {
    if (!existsSync(path)) return;
    const projectWatcher = watch(path, { recursive: true }, (_event, name) => {
      if (name === null) return;
      // The theme and layouts are in the project, so git's count of changed files may change too.
      clearTimeout(gitSoon);
      gitSoon = setTimeout(() => void readGit(), 300);
      if (!matters(name)) return;
      clearTimeout(reloadSoon);
      reloadSoon = setTimeout(() => void reloadProject(), 100);
    });
    // A watched folder that is deleted reports an error; the project is then simply not watched.
    projectWatcher.on("error", () => projectWatcher.close());
    projectWatchers.push(projectWatcher);
  };
  if (projectAt !== undefined) {
    watchProject(join(projectAt, "layouts"), () => true);
    // The deck's theme's folder, and the folders of every theme it builds on: saving the parent
    // of a sibling theme refits the sibling's pages as saving the sibling itself does (issue 139).
    // The theme a chain names but the project does not have yet counts too, so adding it is seen.
    const inChain = (folder: string | undefined): boolean => {
      const theme = project.themeInput;
      const chain = [deck.theme, ...(theme?.parents ?? []).map((parent) => parent.name)];
      const last = theme === undefined ? undefined : themeExtends(theme.parents?.at(-1)?.text ?? theme.text);
      return folder !== undefined && (chain.includes(folder) || folder === last);
    };
    watchProject(join(projectAt, "themes"), (name) => inChain(name.split(sep)[0]));
  }

  try {
    await new Promise<void>((started, failed) => {
      http.once("error", (error: NodeJS.ErrnoException) => {
        failed(error.code === "EADDRINUSE" ? new Error(`Port ${options.port ?? DEFAULT_PORT} is in use: is burfdeck already running? Choose another with --port.`) : error);
      });
      http.listen(options.port ?? DEFAULT_PORT, "127.0.0.1", started);
    });
  } catch (error) {
    // Nothing of this attempt is left running: the app tries again on a free port when the first
    // is taken (startOwnServer in apps/desktop/src/home.ts), and the timers, the file watches and
    // a measurer of its own from the failed attempt would otherwise run on beside the new one.
    closing = true;
    clearInterval(gitTimer);
    clearTimeout(gitSoon);
    clearTimeout(reloadSoon);
    watcher.close();
    for (const projectWatcher of projectWatchers) projectWatcher.close();
    sockets.close();
    if (options.measurer === undefined) await measurer.close();
    throw error;
  }
  const port = (http.address() as AddressInfo).port;
  // Every page fitted once, in the background, for the screen counts.
  const fittingAll = (async () => {
    for (const page of deck.pages) {
      if (closing) return;
      await fitOf(page, textOf(page)).catch(() => undefined);
    }
  })();

  return {
    port,
    url: `ws://127.0.0.1:${port}/`,
    async close() {
      closing = true;
      clearInterval(gitTimer);
      clearTimeout(gitSoon);
      await fittingAll;
      clearTimeout(countsChanged);
      watcher.close();
      for (const projectWatcher of projectWatchers) projectWatcher.close();
      clearTimeout(reloadSoon);
      await reloading;
      await switching;
      for (const timer of waiting.values()) clearTimeout(timer);
      await Promise.allSettled(running.values());
      // Nothing of a demo is left behind: its shells end and its containers are removed.
      await demos.close();
      for (const socket of sockets.clients) socket.terminate();
      await new Promise<void>((done) => sockets.close(() => done()));
      await new Promise<void>((done) => http.close(() => done()));
      if (options.measurer === undefined) await measurer.close();
    },
  };
}
