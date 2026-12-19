// The messages that pass between burfdeck's processes, as plain data:
//
// - The measurer, the desktop app started with no window (main.ts, `--measure`), is asked to fit
//   pages and draw screens. Each request and reply is one line of JSON: requests on its input,
//   replies on its output, matched by `id`. The first line it writes is `{ "ready": true }`.
// - The server (packages/server) and its clients, the window and nvim, talk over a WebSocket:
//   `ClientMessage` one way, `ServerMessage` the other.
//
// They live here, in the desktop app, because the server already depends on the app (it starts
// the measurer and the window) and the app may not depend on the server in turn. The shapes are
// written out rather than imported from the engine, because the engine's types describe the
// browser (HTMLElement and the like) and the server runs in Node.

/**
 * The port a deck's server takes unless told otherwise, so nvim and the assistant tools find it
 * there (issue 21). Kept here rather than in the server so the assistant tools, which run inside
 * the app's main process too, can name it without carrying the whole server with them.
 */
export const DEFAULT_PORT = 7330;

/** Which page to fit, and optionally its text as typed but not yet saved. */
export interface PageRequest {
  /** The deck's folder: the one holding deck.toml and pages/. */
  deck: string;
  /** The page's name, as listed in deck.toml: its file is pages/<name>.md. */
  page: string;
  /** The page's text, when it differs from the file (typed in nvim, not saved yet). */
  text?: string;
  /** The layouts and theme to use instead of the project's files (see `ProjectInput`). */
  project?: ProjectInput;
}

/**
 * The project's presentation layouts and the deck's theme, as the server holds them. The server
 * passes its copy with every request, rather than letting the measurer read the files itself, so
 * the two never disagree. The server keeps the last good copy of a file saved with a mistake in
 * it (a theme being edited, half typed): the measurer reading the files would draw every page
 * in the engine's stand-in styles until the mistake was fixed, while the server checked pages
 * against the theme as it was.
 */
export interface ProjectInput {
  /** The layouts of the set in use, by name, as their files' text. */
  layouts: Record<string, string>;
  /** The deck's theme, when the project has its file. */
  theme?: ThemeInput;
  /** The layout set in use, and its canvas; the presentation set's when not given. */
  set?: LayoutSetInput;
}

/**
 * A layout set as the measurer needs it: its name, which picks the theme's styles for that set,
 * and its canvas from its set.toml, which every size in those styles is measured on.
 */
export interface LayoutSetInput {
  name: string;
  canvas: { width: number; height: number };
  /** The paper a PDF export of this set is printed on, from its set.toml; the canvas's size if none. */
  print?: "A4" | "letter";
  /** True when the set stacks its screens down each sheet at their own height (set.toml's `stack`). */
  stack?: boolean;
  /**
   * True when the set stacks with no sheets (`stack = "scroll"`, issue 136): each block is printed
   * on a page of its own height, so a phone scrolls through the deck as one column. Always with
   * `stack`.
   */
  scroll?: boolean;
}

/** The footer to draw on a picture: the deck's words, and the screen's number across the deck. */
export interface FooterRequest {
  words?: string;
  number: number;
}

/**
 * A picture asked for as a JPEG at a given width rather than a PNG at the canvas's full size: the
 * phone remote's pictures of each slide (docs/remote.md, "Slide pictures"). `quality` is the
 * JPEG's, from 0 to 100.
 */
export interface JpegRequest {
  width: number;
  quality: number;
}

export type Request =
  | ({ kind: "fit" } & PageRequest)
  | ({ kind: "picture"; screen: number; footer?: FooterRequest; jpeg?: JpegRequest } & PageRequest)
  /** The whole deck as a PDF, one page per screen, footers and all. */
  /**
   * The whole deck printed as a PDF (`pdf`), or as one PNG per printed page (`sheets`). On a set
   * that stacks its screens, a printed page is a sheet of stacked blocks, and `slides` gives each
   * page's slide number for its label: the presentation screen number of its first screen.
   */
  | { kind: "pdf"; deck: string; project?: ProjectInput; slides?: number[] }
  | { kind: "sheets"; deck: string; project?: ProjectInput; slides?: number[] }
  /** Every page type of the deck's theme, and roughly how much each of its boxes holds. */
  | { kind: "page-types"; deck: string; project?: ProjectInput };

/**
 * A page type as an assistant needs to know it before writing a page (summary, section 12): its
 * layout and look, and for each box how much it holds, measured by the measurer in the theme's own
 * fonts on the page type's own canvas. The figures are rough on purpose: they are for writing a
 * page that fits first time, and the fit report says exactly how it fitted afterwards.
 */
export interface PageTypeInfo {
  name: string;
  layout: string;
  /** The look; undefined for the default look. */
  look?: string;
  /** True for the page type a page gets when it names none. */
  isDefault: boolean;
  boxes: BoxInfo[];
}

export interface BoxInfo {
  name: string;
  role: string;
  required: boolean;
  /** True for the box that takes the page's text and spills onto more screens. */
  flows: boolean;
  /** For the box that flows: how many columns it fills on a screen, and the layout later screens use. */
  columns?: number;
  continuesAs?: string;
  /** The most lines the theme lets it take, for a box that shrinks rather than spills. */
  maxLines?: number;
  /** At each size step, largest first. A picture's box has none. */
  steps: {
    size: number;
    /** About how many characters of ordinary text fit on one line (in one column). */
    characters: number;
    /** For the box that flows: about how many lines fit on one screen (in one column)... */
    lines?: number;
    /** ...and how many one-line points, which have a little space between them. */
    points?: number;
  }[];
}

/** One piece of a page's body on a screen: a whole item, or one row of a table or line of code. */
export interface Piece {
  item: number;
  index: number;
  of: number;
}

export interface Screen {
  /** The page's body items on the screen, whole or in part, by index. */
  items: number[];
  pieces: Piece[];
  /** Pieces shown again at the top: a sub-bullet's parents, or a table's header row. */
  repeated: Piece[];
  /** For a body filled in columns: each column's pieces and repeated pieces, left to right. */
  columns?: { pieces: Piece[]; repeated: Piece[] }[];
}

export interface Problem {
  code: string;
  message: string;
  /** The line in the page file. */
  line: number;
}

/**
 * How a page fits: its screens, the sizes used on all of them, and what to tell the author. It
 * also carries everything the engine's drawScreen needs (the steps, the box height, the table
 * column widths), so a window can draw the screens without measuring anything: only the measurer
 * decides where a page splits (CLAUDE.md, the four rules).
 */
export interface PageFit {
  page: string;
  screens: Screen[];
  /** The title's size in canvas pixels; absent for a page without a title. */
  titleSize?: number;
  /** The body's size in canvas pixels, the same on every screen. */
  bodySize: number;
  problems: Problem[];
  /** The title's and the body's size steps, from 0 for the largest. */
  titleStep?: number;
  bodyStep: number;
  /** The body box's height the screens were split for. */
  boxHeight: number;
  /** Each table's column widths, by item. */
  columns: Record<number, number[]>;
  /** The step each of the page's other boxes (a caption, a callout) is drawn at, by name. */
  boxSteps: Record<string, number>;
  /**
   * The code blocks drawn at a smaller code size, or with their lines wrapped, to fit the box's
   * width, by item: the code size's step, and whether it wraps. The window draws them so, rather
   * than measuring again, because a screen may show only some lines of a block.
   */
  code: Record<number, { step: number; wrapped: boolean }>;
  /** For a body filled in columns: how many, each one's width, and the space between them. */
  lanes?: { count: number; width: number; gap: number };
  /** How full the text box is on each screen at the size chosen, from 0 to 1 (its fullest column). */
  fullness: number[];
  /**
   * On a set that stacks its screens: each screen's height when drawn as tall as its content, in
   * canvas pixels, measured by Chromium. Absent on any other set.
   */
  heights?: number[];
  /** With `heights`: the room inside a sheet's safe area, which the blocks are stacked in. */
  sheetRoom?: number;
  /** The layout the page was drawn in, and the one its later screens continue in, if another. */
  layout: string;
  continuesAs?: string;
  /** The look it was drawn in, from its page type (on every screen); undefined for the default look. */
  look?: string;
  /** For a page that continues in another layout: its body box and the rest, measured there. */
  later?: {
    boxHeight: number;
    columns: Record<number, number[]>;
    code: Record<number, { step: number; wrapped: boolean }>;
    boxSteps: Record<string, number>;
    boxHeights?: Record<string, number>;
  };
  /**
   * The boxes the layout draws only as tall as their content (`height = "content"`): each one's
   * whole height, in canvas pixels, by name. Absent when the layout has none.
   */
  boxHeights?: Record<string, number>;
  /**
   * For each screen, how many canvas pixels higher than its place each box that follows another
   * (`follow`) is drawn, by name. Absent when no box follows another.
   */
  moved?: Record<string, number>[];
  /** The size steps the page's boxes could take, largest first: the title's, the text's, the others' by name. */
  sizes: { title: number[]; body: number[]; boxes: Record<string, number[]> };
}

export type Reply =
  | { id: number; ok: true; fit: PageFit }
  | { id: number; ok: true; picture: string /* a PNG, or a JPEG when `jpeg` asked for one, as base64 */ }
  | { id: number; ok: true; pdf: string /* a PDF, as base64 */; screens: number }
  | { id: number; ok: true; sheets: string[] /* PNGs, as base64, one per printed page */ }
  | { id: number; ok: true; pageTypes: PageTypeInfo[] }
  | { id: number; ok: false; error: string };

// What the measurer's main process hands its page (view/view.ts): files are read by the main
// process and passed in as text, so the page never reads the disk.

/**
 * A key of the presenting windows that the assistant tools can press from outside (the
 * `presenting_action` tool), for a phone or tablet driving the lecture:
 *
 *   blank                 B: blank the room's screen to black, or bring it back
 *   timing                T: show or hide the timing plan in the presenter view
 *   demo                  D: show the page's next live demo in place of the slide
 *   video                 V: play the screen's next video in place of the slide
 *   pause                 K: pause the video on show, or play it on
 *   close                 Ctrl ] or Esc: back from a demo or video to the slide (from the demo
 *                         browser, back to the demo's terminal)
 *   demo-next-step        Page Down in a demo: put its next step on the input line
 *   demo-previous-step    Page Up in a demo: put its previous step on the input line
 *   demo-run-step         Enter in a demo: run the step on the input line, or open its page
 *
 * The last three are pressed this way for the demo browser too: Page Down, Page Up and Enter in
 * Chrome reach the server, not a presenting window, which hands them on like the tools' presses.
 *
 * Moving between slides is not here: `navigate` already does that, in the server, from the screen
 * it knows the presentation is on. These are different because what they act on lives only in the
 * presenting windows (whether the screen is blank, which demo was shown last, the videos found on
 * the screen as it was drawn), so the server hands them to a window to press.
 */
export const PRESENTING_ACTIONS = ["blank", "timing", "demo", "video", "pause", "close", "demo-next-step", "demo-previous-step", "demo-run-step"] as const;
export type PresentingAction = (typeof PRESENTING_ACTIONS)[number];

/**
 * What the server can ask a presenting window to press (`present-action`): one of the keys above,
 * or → and ← themselves, for the phone remote (apps/desktop/src/remote/).
 *
 * The server moves between slides itself for the assistant tools, a whole screen at a time. That is
 * no use for a clicker: on a page with `build: true` → brings in one bullet at a time, and only the
 * presenting windows know how many bullets the screen on show has, because they drew it. So the
 * phone's next and previous are pressed in a window, as → and ← (docs/remote.md, `go`). They are
 * kept out of PRESENTING_ACTIONS so the assistant tools' `presenting_action`, and the list of keys
 * the remote contract names, stay as they were; the tools keep moving with show_slide.
 */
export type WindowPress = PresentingAction | "next" | "previous";

/** The five colours the pointer can be drawn in; the theme says what each one is. */
export const POINTER_COLOURS = ["red", "cobalt", "amber", "green", "white"] as const;
export type PointerColour = (typeof POINTER_COLOURS)[number];

/**
 * How the phone's pointer looks (docs/remote.md, `pointer-style`): `size` from 0 to 1, between the
 * theme's smallest and largest pointer, how long its trail lasts in milliseconds (0 to 2000), and
 * its colour. Chosen on the phone and kept only while burfdeck is open, never written to a file.
 */
export interface PointerStyle {
  size: number;
  trail: number;
  colour: PointerColour;
}

/**
 * Where the phone's pointer is, passed on from the phone to the presenting windows about 60 times
 * a second (docs/remote.md, "The pointer and drawing"). `x` and `y` are fractions, 0 to 1 across
 * and down, of what the room's window shows in place of the slide. `kind` is the phone's: `off`
 * hides the dot, `point` puts it at x, y; `draw` puts it there too and carries line number `stroke`
 * on to x, y, and `lift` ends that line there. The presenting windows draw the dot and the lines
 * over what they show (view/pointer-layer.ts), and the demo browser's page over itself
 * (packages/server/src/page-layer.ts).
 */
export interface PointerAt {
  kind: "off" | "point" | "draw" | "lift";
  stroke: number;
  x: number;
  y: number;
}

/**
 * How long, in milliseconds, with no word of the pointer before its dot is hidden. While the
 * pointer is on, the phone sends at least every 100 ms even when it is held still, so a silence
 * this long means the phone has gone (out of range, its screen locked), and a dot left where it
 * was would sit on the room's screen until somebody noticed. The remote's service hides it after
 * this long (remote/pointer.ts), and so does each presenting window, on its own clock, so that a
 * sender that is not the service (a test, or a script standing in for a phone) cannot leave a dot
 * stuck either. Kept here because both sides need it, and the window may import nothing else from
 * the main process's code.
 */
export const POINTER_SILENCE = 500;

/**
 * Where the lecture is in its timing plan, as the presenter view works it out and the phone remote
 * is sent it (docs/remote.md, `timing`): how many sections the plan has; the section reached
 * furthest, by name and place from 1 (`section` null, and the rest left out, before the first);
 * its seconds left when this was worked out (below 0 once over); and how many seconds late it was
 * reached against the plan (below 0 when early).
 */
export interface LectureTiming {
  sections: number;
  section: string | null;
  index?: number;
  left?: number;
  late?: number;
}

/**
 * The phone remote's state, for the window's status bar and the question "Allow a phone to drive
 * your presentations?" (apps/desktop/src/remote/). The app's main process offers one Bluetooth
 * service for the whole laptop and sends this through the server of the deck used last; the server
 * keeps the latest and passes it to every window, the presenter view included, since while
 * presenting it is the presenter view that asks. view/phone-remote.ts draws the question and the
 * phone's state in the window's status bar and the presenter view's top bar.
 */
export interface RemoteStatus {
  /**
   * Whether the laptop offers the remote: `on`; or why not: `no-adapter` (this computer has no
   * Bluetooth), `no-bluez` (Linux's Bluetooth service is not running), `off` (Bluetooth is turned
   * off), or `failed` (BlueZ refused the service; `problem` says why).
   */
  bluetooth: "on" | "no-adapter" | "no-bluez" | "off" | "failed";
  /** Why, in a sentence for the status bar, when not on. */
  problem?: string;
  /** The phones connected now that have said hello: welcomed, or waiting for the presenter's answer. */
  phones: { address: string; name: string; state: "allowed" | "asking" }[];
  /**
   * The phone waiting for the presenter's answer, the one the window asks about, by its Bluetooth
   * address and the name BlueZ has for it. While a phone waits, every phone is sent nothing else.
   */
  asking?: { address: string; name: string };
}

/** A live demo a page names: a remote shows that its slide has one, and whether it is set up. */
export interface PageDemo {
  name: string;
  title: string;
  /** Set up and ready to show. Otherwise D shows it saying so, until Setup has run. */
  ready: boolean;
}

/**
 * The live demo on show while presenting, as the assistant tools give it to a remote (a phone
 * driving the lecture shows it in place of the slide): the steps the presenter view lists for the
 * slide on show, which one is on the input line, and which have run.
 */
export interface ShownDemo {
  name: string;
  title: string;
  /** The step on the input line, from 0 in the whole demo; -1 before one is put there. */
  step: number;
  /** How many steps the whole demo has. */
  total: number;
  /**
   * The slide's steps, numbered from 1 in the whole demo, as the presenter view numbers them. `kind`
   * and `text` say what each does in the one shape a remote shows (docs/remote.md, `demo`), from
   * `stepKind` in @burfdeck/format: `text` is the command, the web address, the text to highlight
   * or the CSS selector, and absent for `show-browser`. The field of its own kind (`run`, `open`,
   * `showBrowser`, `mark`, `markPage`) is there too, as the windows are sent it. `callout` is a mark
   * step's words for the room. `found`, on a mark step that has run, says whether what it marks was
   * there: false when the room saw nothing, and absent until the step runs.
   */
  steps: {
    number: number;
    kind: "run" | "open" | "show-browser" | "mark" | "mark-page";
    text?: string;
    run?: string;
    open?: string;
    showBrowser?: boolean;
    mark?: string;
    markPage?: string;
    callout?: string;
    note?: string;
    ran: boolean;
    found?: boolean;
  }[];
  /** How many of the demo's steps belong to slides before this one, and after it. */
  before: number;
  after: number;
  /** The demo browser is on show in place of the terminal. */
  browsing: boolean;
}

/** Where presenting is, sent by the presenting window that moved and passed on to the others. */
export interface Presenting {
  type: "presenting";
  page?: string;
  screen?: number;
  /** On a page that builds, how many of the screen's bullets are showing; absent when all are. */
  build?: number;
  /** The video shown in place of the slide (V), by its address; absent while the slide is on show. */
  video?: string;
  /** The video on show is paused (K). */
  paused?: boolean;
  blank?: boolean;
  ended?: boolean;
  /** The demo shown in place of the slide (D), by its name; absent while the slide is on show. */
  demo?: string;
}

/**
 * How many videos a presenting window found on the screen it has just drawn: the ones V plays, so a
 * video on the web counts only in a deck that streams (clips.ts, `videosOf`). Sent by each
 * presenting window after drawing a screen, whenever page, screen or count differ from what it
 * said last, and passed on by the server to the phone remotes' links.
 *
 * Only the presenting windows can know it, because only they draw the screen, and whether a video
 * on the web plays depends on the window being online. Working it out again in the server from the
 * page's text would be a second answer that could disagree with what V does.
 */
export interface ScreenVideos {
  type: "screen-videos";
  /** The page, by name, and which of its screens (from 0) was drawn. */
  page: string;
  screen: number;
  videos: number;
}

/**
 * One of the deck's live demos (summary, section 11, "Demos"), as the windows are told it: what
 * its demo.toml says, and whether it is ready to show.
 */
export interface DemoInfo {
  /** Its folder's name in the deck's demos/. */
  name: string;
  /** Its demo.toml's `title`, or its name. */
  title: string;
  /** How long it takes, in minutes, from its demo.toml's `minutes`: for the presenter view's section bar. */
  minutes?: number;
  /** Whether its container may reach the network. */
  network: boolean;
  /**
   * Its steps, in order: each a command (`run`), a web page (`open`), the demo browser shown again
   * (`showBrowser`), or text to highlight (`mark`, or `markPage`, a CSS selector on the page), a
   * mark perhaps with words for the room beside it (`callout`). `found`, on a mark step that has
   * run, says whether what it marks was there when it last ran: false when the room saw nothing.
   * Absent until the step runs.
   */
  steps: { run?: string; open?: string; showBrowser?: boolean; mark?: string; markPage?: string; callout?: string; note?: string; page?: string; found?: boolean }[];
  /** How many questions Setup asks for it (its `[[ask]]`s), so the window can offer to change the answers. */
  asks: number;
  /** What is wrong with its folder or demo.toml, each a sentence; empty when nothing is. */
  problems: string[];
  /**
   * Whether it can be shown: `ready` (its image is built from its folder as it is now); `changed`
   * (built, but its folder has changed since, so it would show the old version); `not-built`;
   * `building` (Setup is building it now); `failed` (Setup could not build or start it: `detail`
   * says why); `no-docker` (Docker is not installed or not running: `detail` says which);
   * `setting-up` (its container has started and its own setup commands are running, waiting for
   * the presenter to type a passphrase, say).
   */
  state: "ready" | "changed" | "not-built" | "building" | "setting-up" | "failed" | "no-docker";
  detail?: string;
  /** The step on the terminal's input line, from 0; -1 before the demo is first shown. */
  step: number;
  /** The steps the presenter has run (pressed Enter on), by index, in order; emptied by Reset. */
  ran: number[];
  /** Whether the demo browser is open on one of its steps' pages, shown in place of its terminal. */
  browsing: boolean;
  /**
   * Whether the demo browser is running for it, shown or not. Ctrl ] in the browser goes back to the
   * terminal and leaves the browser running, hidden, with its page as it was; this says it can be
   * shown again (Ctrl Shift B, or a `show-browser` step).
   */
  browserOpen: boolean;
}

/** Where a screen is on the desktop, in the desktop's coordinates. */
export interface ScreenPlace {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A question a demo's Setup asks (its demo.toml's `[[ask]]`), as the window shows it. `key` tells
 * the questions of one demo apart. `answer` is the one given last time, or the demo's default.
 */
export interface DemoQuestion {
  demo: string;
  /** The demo's title, to say whose question it is. */
  title: string;
  key: string;
  question: string;
  answer: string;
  /** Whether the answer is a file or folder on this computer (it is shown in the container). */
  file: boolean;
  /** Why the answer given last time did not work, when it did not. */
  problem?: string;
}

/** A theme as the view needs it, read from its folder by the main process or the server. */
export interface ThemeInput {
  /** The theme's folder name in `themes/`. */
  name?: string;
  /** The theme file's text. */
  text: string;
  /** The address of the theme's folder, ending in "/": its fonts are loaded from there. */
  folderUrl: string;
  /**
   * Every SVG in the theme's folder, by its path there, such as "backgrounds/title-cards.svg". For
   * a theme built on another, its parents' SVGs too, the nearest folder's copy of each path.
   */
  svgs: Record<string, string>;
  /**
   * The themes this one builds on (`extends`, issue 139), nearest first: each one's folder name,
   * theme file's text, and the file's path in the project for problems. The reader lays the files
   * over one another, so only the main process, which reads the disk, has to find them.
   */
  parents?: { name: string; text: string; file: string }[];
  /**
   * For a theme built on another: each file in its folder and its parents', by its path there,
   * at the address of the nearest folder that has it. A sibling theme's fonts are its parent's
   * files, so they are loaded from the parent's folder.
   */
  files?: Record<string, string>;
}

/**
 * What `readTheme` needs besides the theme file's text, from a ThemeInput: the theme's name and the
 * files of the themes it builds on. One place, so every reader is given the same chain.
 */
export function themeFamily(theme: ThemeInput): { name: string; parents: { name: string; text: string; file: string }[] } {
  return { name: theme.name ?? "", parents: theme.parents ?? [] };
}

/** Where a theme's file is loaded from: the nearest folder in its chain that has it. */
export function themeFileUrl(theme: ThemeInput, path: string): string {
  return theme.files?.[path] ?? new URL(path, theme.folderUrl).href;
}

/** A page as the main process passes it in. */
export interface PageInput {
  name: string;
  text: string;
  /**
   * The project's presentation layouts, by name, as their files' text. With none here, a page is
   * drawn in a stand-in title-body.
   */
  layouts?: Record<string, string>;
  /**
   * The deck's theme, when the project has it. A page's type is a page type of this theme, which
   * names the layout and the look it is drawn in. Without a theme, the type is read as a layout's
   * name and the page is drawn in the engine's stand-in styles.
   */
  theme?: ThemeInput;
  /** The address of the deck's pages folder, which a page's pictures are relative to. */
  pagesUrl: string;
  /** The deck's word for "(continued)", when it gives one. */
  continued?: string;
  /** The layout set the page is drawn in; the presentation set when not given. */
  set?: LayoutSetInput;
}


/**
 * How one page fitted, on one layout set: what the app shows the author and the assistant tools
 * report (summary, section 12). A spilled page is not a failure, so this is information, not a
 * list of errors: a page that became three screens fits, but is probably a bad slide.
 */
export interface PageReport {
  /** The page's name and its place in the deck, from 1. */
  page: string;
  number: number;
  layoutSet: string;
  /** How many screens the page became, and how many of those it was split into by `---` breaks. */
  screens: number;
  breaks: number;
  /** Each box the page fills: the size it settled on, which step that is, and of how many. */
  boxes: {
    box: string;
    role?: string;
    size: number;
    step: number;
    steps: number;
    /** For a box drawn only as tall as its content (`height = "content"`): that height, in canvas pixels. */
    height?: number;
    /**
     * For a box that follows another (`follow`): the box it follows, and how many canvas pixels
     * higher than its place it is drawn on each screen, to sit under that box's last line.
     */
    follows?: string;
    moved?: number[];
  }[];
  /** How full the text box is on each screen, from 0 to 1. */
  fullness: number[];
  /**
   * On a layout set that stacks its screens down each sheet: how much of a sheet each screen
   * takes, from 0 to 1 (its height as a block over the room inside the sheet's safe area); 1 for a
   * screen that takes a whole sheet. Absent on any other set.
   */
  sheet?: number[];
  /**
   * True with `sheet` on a set that scrolls (`stack = "scroll"`): there are no sheets, so `sheet`
   * is each screen's share of one phone screen, and the report says so.
   */
  scroll?: boolean;
  /** The page's mistakes and its fit problems, each on its line. */
  problems: Problem[];
  /**
   * In one word: `fits` at the largest size; `shrank` to a smaller one; `spilled` onto a second
   * screen; `too-long` when it spilled onto three or more, which is probably a bad slide.
   */
  verdict: "fits" | "shrank" | "spilled" | "too-long";
  /** The verdict in a sentence, with what to do about it. */
  summary: string;
}

/** What the window and nvim send the server. */
export type ClientMessage =
  /** nvim: a page's text as typed, before it is saved. `file` is the page's path on disk. */
  | { type: "edit"; file: string; text: string }
  /** nvim: the typed text was thrown away; go back to the file. */
  | { type: "revert"; file: string }
  /** nvim: the cursor is on `line` (from 1) of this page, so show that page and screen. */
  | { type: "cursor"; file: string; line: number }
  /**
   * The window: show this page. nvim is taken to it too, at its title, or with `screen: "last"`
   * (the window stepping back into the page's last screen) at that screen's first line.
   */
  | { type: "show"; page: string; screen?: "last" }
  /**
   * The window's switcher: view the deck in another layout set, one of the deck message's `sets`.
   * Every page is fitted and sent again in it; a set the deck cannot use is refused with an error.
   */
  | { type: "view"; layoutSet: string }
  /** The assistant tools: the fit report for every page of the deck, answered with `id`. */
  | { type: "report"; id: number; layoutSet?: string }
  /**
   * The assistant tools: a picture of one screen of a page (from 0), footer included, answered
   * with `id`. Drawn from the page's text as the author sees it now, typed or saved.
   */
  | { type: "picture"; id: number; page: string; screen: number; layoutSet?: string }
  /** The assistant tools: every page type of the deck's theme, answered with `id`. */
  | { type: "page-types"; id: number; layoutSet?: string }
  /**
   * The phone remote, from the app's main process (docs/remote.md, "Slide pictures"): a small
   * picture of one slide, by the number its footer shows, counting every screen of the deck from
   * 1, so spilled screens have their own. In `layoutSet`, or else the set on view, which is the one
   * being presented. Answered with `remote-picture`, or an error with `id`.
   */
  | { type: "remote-picture"; id: number; slide: number; layoutSet?: string }
  /**
   * The assistant tools: show a screen in the window and take nvim there, as a thumbnail clicked
   * in the filmstrip does, so the author and the assistant look at the same slide; while the deck
   * is being presented, the presenting windows move there too. A page by name and a screen of it
   * (from 0, -1 for its last); or a slide by the number in its footer, which counts screens across
   * the deck; or the screen after or before the one on show. With none of these, nothing moves.
   * `present: "start"` presents the deck from there, as P does; `"stop"` ends presenting.
   * `action`, alone, presses one of the presenting windows' other keys (`PresentingAction`); the
   * server passes it to one presenting window (`present-action`), and `note` in the answer says what
   * that window did. Answered with `shown`, saying what is on show now, or an error with `id`.
   * `notes: true` asks for the page's cues and notes too, in the answer's `cues` and `notes`.
   */
  | {
      type: "navigate";
      id: number;
      page?: string;
      screen?: number;
      slide?: number;
      move?: "next" | "previous";
      present?: "start" | "stop";
      action?: WindowPress;
      notes?: boolean;
    }
  /** The presenting window: one page, sent to it alone, without changing the page on show. */
  | { type: "get"; page: string }
  /**
   * The window: present the deck from `page`, in a presenting window the server opens. `screen`
   * is the screen the window is on, as its page sees it (the corner of the part windows may use,
   * and the screen's size): the presenter view opens there and the audience's window on another
   * screen (issue 161, apps/desktop/src/displays.ts). `slidesOnly` (Shift P) leaves the presenter
   * view out and puts the slides full screen on the window's own screen, for a quick look.
   * `presenter` (Ctrl P) asks for the presenter view even on one screen, where P gives it only when
   * burfdeck was started with --presenter (issue 225).
   */
  | { type: "present"; page: string; screen?: { x: number; y: number; width: number; height: number }; slidesOnly?: boolean; presenter?: boolean }
  /** The window: take nvim to `line` of `page` (a problem clicked in the fit report). */
  | { type: "goto"; page: string; line: number }
  /**
   * The window: open one of the deck message's `files` in nvim, by its `path` there (Ctrl K). Any
   * other path is refused, so a window can never have nvim open just any file.
   */
  | { type: "open"; path: string }
  /**
   * The window: add a page called `name` to the deck, after the page `after` (Ctrl K's "New
   * page"). Answered with `created`, or an error with the same `id` saying why not.
   */
  | { type: "new-page"; id: number; name: string; after?: string }
  /**
   * The window's Export dialog: export the deck's saved files in `layoutSet`, as a PDF at `pdf`
   * and/or one picture a screen (or a sheet) into the folder `png`, as `pnpm export` does.
   * Answered with `exported`, or an error with the same `id` saying why not.
   */
  | { type: "export"; id: number; layoutSet: string; pdf?: string; png?: string }
  /** nvim: it has entered `file` (a full path), a page or any other file, for the editor's header. */
  | { type: "buffer"; file: string }
  /**
   * Who is connecting, sent once on connecting: the assistant tools say so, for the status bar's
   * "Assistant connected"; anyone who does not say is not counted. A presenting window says so too,
   * with the page it is on (its first, until the deck arrives), so the assistant tools can step the
   * presentation on (`navigate`) from where it is.
   */
  | { type: "hello"; client: "assistant" }
  | {
      type: "hello";
      client: "presenting";
      page?: string;
      screen?: number;
      /**
       * Which presenting window this is. The server hands the assistant tools' key presses
       * (`present-action`) to the presenter view when there is one, because only it has the timing
       * plan; the room's window is used when presenting the slides alone.
       */
      role?: "audience" | "presenter";
    }
  /**
   * A presenting window has done what a `present-action` asked, with the same `id`: `note` says what
   * happened, in a sentence for the assistant ("The room's screen is blank."). `refused` marks one
   * that can never work in this presentation (the timing plan, with no presenter view open or no
   * plan in deck.toml), which the tool answers as an error; anything else, done or not, is a note.
   * `idle` marks a press that did nothing (no demo on the page, the last step already on the input
   * line), so the phone remote can say why and stay quiet otherwise.
   */
  | { type: "present-action-done"; id: number; note: string; refused?: boolean; idle?: boolean }
  /**
   * A presenting window moved (to a page and a screen of it, -1 for its last), blanked the screen
   * or not, or ended: passed on to the other presenting windows, so the audience's and the
   * presenter's keep step.
   */
  | Presenting
  /** A presenting window has drawn a screen, with this many videos V plays on it. */
  | ScreenVideos
  /**
   * The window's Setup: build every demo's image and start a fresh container for each. Questions
   * whose answers are kept are asked again only when an answer no longer works, or when `ask` is
   * true ("Change demo answers" in Ctrl K).
   */
  | { type: "demos-setup"; ask?: boolean }
  /** The answers to the questions Setup asked (`demos-ask`); absent when the presenter cancelled. */
  | { type: "demos-answers"; answers?: { demo: string; key: string; answer: string }[] }
  /**
   * A presenting window shows `demo`: its terminal's output is sent to this connection from now on,
   * with what it has written so far first. The first time a demo is shown, its first step is put
   * on the input line. `cols` and `rows`, from the audience's window, size the terminal.
   */
  | {
      type: "demo-open";
      demo: string;
      cols?: number;
      rows?: number;
      /** Which presenting window this is, and the screen it is on: the demo browser opens on the presenter's. */
      role?: "audience" | "presenter";
      screen?: ScreenPlace;
    }
  /** A presenting window no longer shows `demo`; its session carries on, for going back to. */
  | { type: "demo-leave"; demo: string }
  /** Keys typed into a demo's terminal. */
  | { type: "demo-input"; demo: string; data: string }
  /** The audience's window changed size: the terminal's size in characters. */
  | { type: "demo-resize"; demo: string; cols: number; rows: number }
  /** Put step `step` (from 0) on the demo's input line, replacing what is there, without running it. */
  | { type: "demo-step"; demo: string; step: number }
  /**
   * The presenter scrolled a demo's terminal in this window: `up` is how many lines its view now
   * sits above the newest line, 0 at the bottom. The server passes it on to the other windows
   * showing the demo, so the room reads the lines the presenter reads. Counted from the bottom, not
   * the top, because a window that opened the demo later holds less of its past.
   */
  | { type: "demo-scroll"; demo: string; up: number }
  /** Throw the demo's container away and start a fresh one from its image (the presenter view's Reset). */
  | { type: "demo-reset"; demo: string }
  /**
   * Enter, pressed on a step that opens a web page: the server opens it in the demo browser, unless
   * the presenter typed on the input line since the step was put there, when it is the shell's Enter.
   */
  | { type: "demo-enter"; demo: string }
  /** Close the demo browser and show the demo's terminal again. */
  | { type: "demo-browser-close" }
  /** Show the demo browser again, as it was left, in place of the demo's terminal (Ctrl Shift B). */
  | { type: "demo-show-browser"; demo: string }
  /** Open the demo browser as an ordinary window, for the presenter to sign in to sites (Ctrl K). */
  | { type: "demo-browser-sign-in" }
  /** Stop a demo's setup commands (the Setup dialog's Stop setup, or Ctrl ]): `demo` is the setup terminal's channel. */
  | { type: "demo-setup-stop"; demo: string }
  /** Run every demo's cleanup now and stop its container (Ctrl K), rather than wait for burfdeck to close. */
  | { type: "demos-clean-up" }
  /**
   * The phone remote, from the app's main process (apps/desktop/src/remote/): it says hello as
   * `remote`, so the server knows where to send the presenter's answers (`remote-answer`).
   */
  | { type: "hello"; client: "remote" }
  /** The phone remote's state, for the windows (see RemoteStatus): kept and passed to every window. */
  | { type: "remote"; remote: RemoteStatus }
  /**
   * A window's answer to "Allow this phone?": the phone by its Bluetooth address, and whether to
   * allow it. Passed to the remote, which remembers an allowed phone in remote-phones.json.
   */
  | { type: "remote-answer"; address: string; allow: boolean }
  /** The phone's pointer, passed on to the presenting windows only, without waiting for anything. */
  | ({ type: "pointer" } & PointerAt)
  /** How the pointer looks, chosen on a phone: passed on to the presenting windows, and kept for any that open later. */
  | ({ type: "pointer-style" } & PointerStyle)
  /** The phone's Clear: the lines drawn from the phone go, from the presenting windows and the demo browser's page. */
  | { type: "clear-drawing" }
  /**
   * The presenter view: where the lecture is in its timing plan, sent when presenting starts and
   * when a section is reached; null with no plan. The server keeps it for the phone remote.
   */
  | { type: "timing"; timing: LectureTiming | null }
  /**
   * Whether a presenting window found the text of mark step `step` (from 0) in its copy of the
   * demo's terminal, answering `demo-mark`. Both windows answer; the server takes the text as found
   * when either found it, since a window that opened the demo later holds less of its past.
   */
  | { type: "demo-mark-found"; demo: string; step: number; found: boolean };

/**
 * A lecture's timing plan as the presenter view is sent it (deck.toml's `[timing]`,
 * docs/file-formats.md section 6): sections in order, each from a page up to the next section's,
 * and its minutes, with the time of day the lecture starts if the plan gives one.
 */
export interface TimingPlan {
  /**
   * "HH:MM", 24-hour. Without it, or when the first section is reached more than 30 minutes from
   * it (a rehearsal; view/timing.ts, REHEARSAL_WINDOW), the plan starts when its first section's
   * page is first shown.
   */
  start?: string;
  sections: { name: string; from: string; minutes: number }[];
  /**
   * The pages the presenter view's section bar marks (issue 218), each by its kind: for now only
   * pages that run a live demo, one mark for each demo their `::: demo` box names. Sent with the
   * plan because only the plan's section bar shows them, and because the presenter view holds
   * only the pages around the one on show, so it cannot read every page's demo box itself.
   */
  marks?: { page: string; kind: "demo"; name: string }[];
}

/** What the server sends the window and nvim. */
export type ServerMessage =
  /** The deck's title and pages, on connecting and whenever deck.toml changes. */
  | {
      type: "deck";
      /**
       * The deck's folder, in full. The assistant tools check it, so they never report on another
       * deck served on the same port.
       */
      folder: string;
      title: string;
      pages: string[];
      /** The deck file's footer words, if it gives any. */
      footer?: string;
      /**
       * The deck allows its videos on the web (YouTube, a video file's web address) to play while
       * presenting (`stream-videos = true`). Only the presenting windows act on it.
       */
      streamVideos?: boolean;
      /**
       * The lecture's timing plan from deck.toml's `[timing]`, each section named (its `name`, or
       * its first page's title). Only the presenter view draws it, never the room's window, a
       * slide, a handout or an export. Left out when the deck has none, or the plan has a mistake.
       */
      timing?: TimingPlan;
      /** What is wrong with the timing plan, each "deck.toml, line 12: …", for the presenter view to say why it shows no timing. */
      timingProblems?: string[];
      /**
       * Each page's number of screens, in the order of `pages`; 0 for a page not fitted yet. The
       * screen number in the footer counts screens across the deck, so it needs every page's count.
       * Sent again whenever a count changes.
       */
      screens: number[];
      /**
       * The layout sets this deck can be viewed in, for the window's switcher: the sets its theme
       * lists that the project has a folder for (with no theme, every set the project has), in the
       * theme's order. Worked out from the files, so a theme that supports only slides gets no
       * switcher at all, and a project with a fourth set gets a fourth button.
       */
      sets: string[];
      /** Each of `sets` with its canvas, paper and whether it stacks, for the Export dialog. */
      setDetails?: LayoutSetInput[];
      /**
       * The layout set on view, and its canvas: every page is fitted, counted and drawn in it, by
       * the window, the presenting windows and nvim's problems alike. Chosen with `view`.
       */
      set: LayoutSetInput;
      /** That set's layouts, by name, as their files' text, for drawing pages in. */
      layouts: Record<string, string>;
      /**
       * On a set that stacks its screens down each sheet: each page's slide number, in the order of
       * `pages`, for the label over its block ("Slide 12"). It is the number the audience saw on
       * the footer of the page's first slide. Absent on any other set.
       */
      slides?: number[];
      /** The deck's theme, when the project has it, for drawing pages in. */
      theme?: ThemeInput;
      /** The theme the deck names in deck.toml, whether or not the project has its file. */
      themeName: string;
      /**
       * Each page's number of problems (its mistakes and how it fitted), in the order of `pages`;
       * a page not fitted yet counts only its mistakes. Sent again whenever a count changes.
       */
      problems: number[];
      /** Each page's title as plain text, in the order of `pages`; "" for a page with none. */
      titles: string[];
      /**
       * The deck's other files Ctrl K can open in nvim: the deck file, the theme and the
       * presentation layouts, each by its path in the project (in the deck's folder for a deck
       * outside any project), such as "themes/burfdeck/theme.toml".
       */
      files: { path: string; kind: "deck" | "theme" | "layout" }[];
      /**
       * What is wrong with the project as a whole: a layout missing from one of the theme's sets,
       * "Not compatible: paper is missing full-image" (issue 37). The window shows it until fixed.
       */
      projectProblems?: string[];
      /**
       * The mistakes in deck.toml that still let it be read, each "deck.toml, line 12: …": an
       * unknown field, a mistake in the timing plan. The window shows them until fixed.
       */
      deckProblems?: string[];
      /**
       * The mistakes in the theme, which could still be read: each setting with one uses its
       * default until it is fixed. Each "themes/…/theme.toml, line 12: …".
       */
      themeWarnings?: string[];
    }
  /**
   * A page as it now fits: sent on connecting (for the page on show), and whenever a page is
   * typed in, changed on disk, or asked for. `source` says which of those it was.
   */
  | {
      type: "page";
      page: string;
      file: string;
      text: string;
      /** The address of the page's folder, which its pictures are relative to. */
      pagesUrl: string;
      /** The deck's word for "(continued)", when it gives one. */
      continued?: string;
      fit: PageFit;
      /** The page's mistakes, each on its line: a box its layout lacks, a second title, and so on. */
      checks: Problem[];
      /**
       * How the page fitted, as the assistant's check_deck reports it, so the author sees the same
       * report an assistant reads (the window's fit report panel).
       */
      report: PageReport;
      /** How long the measurer took to fit it, in milliseconds, when this server fitted it. */
      took?: number;
      /**
       * Why it was sent: typed in nvim, changed on disk, shown (asked for, or the page on show when
       * connecting), or fetched: asked for with `get` by a window that wants it without showing
       * it, as the filmstrip's thumbnails and the presenting window's next screen do.
       */
      source: "typed" | "disk" | "shown" | "fetched";
    }
  /**
   * The screen the nvim cursor is in, from 0: sent when the cursor moves to another screen or
   * page, and when typing moves its line onto another screen. The page itself is sent first.
   */
  | { type: "focus"; page: string; screen: number }
  /** Every page's fit report, in the deck's order, answering a `report` request with its `id`. */
  | {
      type: "report";
      id: number;
      pages: PageReport[];
      /**
       * What is wrong with the project as a whole rather than one page: a layout missing from one
       * of the theme's sets, "Not compatible: paper is missing full-image" (issue 37).
       */
      problems?: string[];
      /**
       * The pages typed in nvim and not saved yet. The report fits what was typed; an export uses
       * the saved files, so the Export dialog says these are not in it.
       */
      unsaved?: string[];
    }
  /**
   * A picture of one screen, answering a `picture` request with its `id`: the PNG as base64, with
   * how many screens the page has and the layout it was drawn in.
   */
  | { type: "picture"; id: number; page: string; screen: number; screens: number; layout: string; png: string }
  /**
   * A slide's picture for the phone remote, answering a `remote-picture` request with its `id`:
   * the JPEG as base64, its size in pixels, the layout set it was drawn in, and how many slides
   * that set gives the deck, so the one asking knows how many pictures there are to make.
   */
  | { type: "remote-picture"; id: number; slide: number; slides: number; layoutSet: string; width: number; height: number; jpeg: string }
  /**
   * The screen on show in the window, answering a `navigate` request with its `id`: its page by
   * name and by number (from 1), its title, which of the page's screens it is (from 0), and its
   * slide number as its footer shows it (from 1) of how many in the deck. `note` says why nothing
   * moved, when it did not (the deck's last screen, say).
   */
  | {
      type: "shown";
      id: number;
      page: string;
      number: number;
      title: string;
      screen: number;
      screens: number;
      slide: number;
      slides: number;
      /** The deck is being presented, and this is the screen the presenting windows show. */
      presenting: boolean;
      /** While presenting, the presenter view is open (not when the slides are presented alone). */
      presenterView?: boolean;
      note?: string;
      /** Nothing moved and nothing was pressed: `note` says why (the deck's last slide, no demo on the page). */
      idle?: boolean;
      /**
       * Only when the request asked for them (`notes: true`): the page's `::: cues` and
       * `::: notes` as the author wrote them, from the text as typed or saved, each empty when the
       * page has none. They belong to the page, not the screen, as in the presenter view, so every
       * screen of a page that spilled gives the same ones.
       */
      cues?: string;
      notes?: string;
      /** While presenting, the live demo shown in place of the slide, if one is. */
      demo?: ShownDemo;
      /**
       * The live demos the page names in its `::: demo` box, in order, that the deck has: what the
       * presenting windows' D key (and a remote's `demo`) shows. Left out when there are none.
       */
      pageDemos?: PageDemo[];
      /**
       * While presenting, how many videos V plays on the screen on show (not the page: a page that
       * spilled has its videos on the screens they fell on), as the presenting windows counted them
       * when they drew it. 0 until a window has drawn the screen. Left out when the deck is not
       * being presented, since V then does nothing.
       */
      videos?: number;
    }
  /** Every page type of the deck's theme, answering a `page-types` request with its `id`. */
  | {
      type: "page-types";
      id: number;
      theme: string;
      pageTypes: PageTypeInfo[];
      /**
       * The page types left out of `pageTypes` because they cannot be chosen, with why: their
       * layout is missing from one of the theme's layout sets (issue 37).
       */
      cannotChoose?: { name: string; reason: string }[];
    }
  /**
   * What the status bar and title bar show besides the deck: the deck's git state (none outside a
   * repository) and how many assistants are connected. Sent on connecting, and when either changes.
   */
  | { type: "status"; git?: { branch: string; changed: number; folder: string }; assistants: number }
  /**
   * An export finished, answering `export` with its `id`: the files written, and how many screens
   * that is, or on a set that stacks its pages, how many sheets.
   */
  | { type: "exported"; id: number; files: string[]; screens: number; sheets?: number }
  /** A page was added, answering `new-page` with its `id`. The deck and the page follow. */
  | { type: "created"; id: number; page: string }
  /**
   * The file nvim has entered: `file` in full, and `path` as the editor's header shows it, in the
   * project (or the full path, for a file outside it).
   */
  | { type: "editing"; file: string; path: string }
  /**
   * The theme or the layouts changed on disk, or deck.toml now names another theme, and every
   * page has been fitted again: `pages` pages, with `layouts` layouts, in `took` milliseconds. The
   * deck message and every page have been sent again first. `problems` says why a theme or layout
   * file could not be read, in which case the last good copy of it is still in use; it is empty
   * when everything read.
   */
  | { type: "reloaded"; pages: number; layouts: number; took: number; problems: string[] }
  /** Another presenting window moved, blanked or ended (see the client message of the same name). */
  | Presenting
  /**
   * To the phone remotes' links only: a presenting window drew a screen with a different count of
   * videos than the server had for it (see the client message of the same name). The link asks
   * what is on show again, and the answer's `videos` has the new count.
   */
  | ScreenVideos
  /**
   * To one presenting window: do what the key `action` does, as if it were pressed there, and say
   * what happened with `present-action-done` and the same `id`. Sent for the assistant tools'
   * `presenting_action`; the window then tells the others as it does for a key pressed in it.
   */
  | { type: "present-action"; id: number; action: WindowPress }
  /**
   * The deck's demos and whether each is ready: sent on connecting when the deck has any, whenever
   * one changes (its folder, Setup, a step), and when Setup starts and ends. `setup` is how Setup
   * is going, with the last lines of Docker's output in `log` while it runs.
   */
  | { type: "demos"; demos: DemoInfo[]; setup?: "running" | "done" | "failed"; log?: string[] }
  /**
   * What a demo's terminal wrote, to the windows showing it. `replay` marks everything it wrote
   * before this window opened it, sent once on opening: the window clears its terminal first.
   */
  | { type: "demo-output"; demo: string; data: string; replay?: boolean }
  /**
   * Scroll a demo's terminal to `up` lines above its newest line (0 is the bottom): another window
   * showing it scrolled, or a step was put on its input line, which brings both windows back down.
   */
  | { type: "demo-scroll"; demo: string; up: number }
  /** A demo's terminal's size in characters, so a window that only watches it draws it the same. */
  | { type: "demo-size"; demo: string; cols: number; rows: number }
  /** A demo's shell ended (`exit` typed, say). Showing the demo again starts a new one. */
  | { type: "demo-ended"; demo: string }
  /** Setup's questions, to the window that started Setup; it answers with `demos-answers`. */
  | { type: "demos-ask"; questions: DemoQuestion[] }
  /**
   * A demo's own setup commands are running in a terminal, for the presenter to type in (a
   * passphrase, a login), sent to the window that started Setup or Reset. The terminal's output
   * comes as `demo-output` for `channel`, and its keys go back as `demo-input` to it. `state`
   * says when it is done, or failed, with why in `detail`.
   */
  | { type: "demo-setup-terminal"; demo: string; title: string; channel: string; state: "running" | "done" | "failed"; detail?: string }
  /** A picture of the page the demo browser shows, a JPEG as base64, to the windows showing the demo. */
  | { type: "demo-frame"; demo: string; data: string; width: number; height: number }
  /** Where the presenter's mouse is on that page, from 0 to 1 across and down; absent when it left. */
  | { type: "demo-pointer"; demo: string; x?: number; y?: number }
  /** A demo's cleanup commands ran: those that failed, each with why. Empty when all worked. */
  | { type: "demo-cleaned"; demo: string; title: string; problems: string[] }
  /** Cleaning up every demo at once (Ctrl K) is done: the titles of the demos whose cleanup ran. */
  | { type: "demos-cleaned-up"; demos: string[] }
  /**
   * A command was run in a demo's terminal (Enter reached its shell), to the windows showing it,
   * sent before the Enter does, so it arrives before anything the command prints. The window clears
   * the marks it drew and remembers this place: a mark step searches only what was printed after
   * it, the output of the last command run. Sent too in the middle of a replay, at the same place,
   * so a window that opens the demo later knows where that output starts.
   */
  | { type: "demo-command"; demo: string }
  /**
   * Draw mark step `step` (from 0) on a demo's terminal, to the windows showing it: the first match
   * of `text` on one line of the last command's output, with `callout`, the words beside it, if the
   * step has them. How it is drawn is the theme's `[marks]`. Each window answers with
   * `demo-mark-found`. Sent again, after the replay, to a window that opens the demo later.
   */
  | { type: "demo-mark"; demo: string; step: number; text: string; callout?: string }
  /**
   * For nvim: put the cursor on `line` of `file`, opening it if another file is open. Sent when the
   * author clicks a problem in the window's fit report.
   */
  | { type: "goto"; file: string; line: number }
  /**
   * Something went wrong with a page, or with the measurer. `id` is the request's, when the error
   * answers a report or picture request, so the one who asked gets it. `demo` names the demo a
   * presenting window could not open, so it can say so where the terminal would have been.
   */
  | { type: "error"; page?: string; id?: number; demo?: string; message: string }
  /** The phone remote's state (see RemoteStatus), sent on connecting once known, and on every change. */
  | { type: "remote"; remote: RemoteStatus }
  /**
   * To the remote: how many presenting windows are open, and whether one is the presenter view,
   * when that changes. Presenting starting or ending is otherwise said to nobody outside the
   * presenting windows, and the phone must hear of it at once.
   */
  | { type: "presenters"; windows: number; presenterView: boolean }
  /** To the remote: a window's answer to "Allow this phone?" (the client message of the same name). */
  | { type: "remote-answer"; address: string; allow: boolean }
  /** To the presenting windows: the phone's pointer (see PointerAt), which they draw over what they show. */
  | ({ type: "pointer" } & PointerAt)
  /** To the presenting windows: how the pointer looks, on every change and on connecting once a phone has set it. */
  | ({ type: "pointer-style" } & PointerStyle)
  /** To the presenting windows: the phone's Clear, so the lines drawn from it go. */
  | { type: "clear-drawing" }
  /**
   * Where the lecture is in its timing plan, as the presenter view last said, with `left` brought
   * up to now; null when not presenting, with no presenter view, or with no plan. Sent on
   * connecting and on every change, for the phone remote.
   */
  | { type: "timing"; timing: LectureTiming | null };
