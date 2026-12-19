// Presenting: the audience's window (issue 43) and the presenter view (issue 44).
//
// Both are the app's window in another mode, connected to the same server, and both draw each
// screen from the plan the server's measurer worked out, exactly as the window beside the editor
// does. Neither measures anything, so a page splits on the projector where it split while it was
// written. Edits made while presenting (a typo fixed in nvim) arrive as they do in the window and
// redraw what is on show.
//
// The audience's window shows the screen on show, full screen, on black. The presenter view, on
// the presenter's own display, is built to the Penpot board "Presenter view / dark": the screen on
// show large, with how far through the deck it is; the next screen and the page's `::: notes`
// beside it, under its `::: cues` (prompts for the presenter alone, never printed on a handout);
// the time since presenting began and the clock; and the keys. A deck with a timing plan
// (`[timing]` in deck.toml, issue 215) adds to the top bar the section the lecture is in, the time
// left in it and whether the lecture is ahead or behind, and T shows the whole plan in place of
// the next screen (timing.ts has the sums). Above the slide, a section bar (issue 218) shows the
// section's first and last slide numbers, the one on show, a progress bar with its demos marked,
// and, when a demo with a length is still to come, the time left for the slides before it
// (section-bar.ts has those sums). The top bar also says whether a phone remote is connected, and
// the presenter view asks "Allow a phone to drive your presentations?" when a new one connects
// (phone-remote.ts). None of that is ever drawn in the room's window.
//
// The two keep step through the server. Whichever window a key is pressed in moves (or blanks, or
// ends), then tells the server where it now is; the server passes that on to the other presenting
// windows, which follow without passing it on again.
//
// The deck is walked screen by screen, not page by page, because a screen is what the audience
// sees: the right arrow on a page's last screen goes on to the next page's first. The footer's
// number counts screens across the deck, as in the window and the exports.
//
// Keys, the ones a presenter's remote control sends among them:
//
//   → Page Down, Space, Enter       the next screen
//   ← Page Up, Backspace            the screen before
//   ↓ ↑                             in the presenter view, scroll the notes; in the audience's
//                                   window, the next screen and the one before
//
// The up and down arrows scroll the notes in the presenter view because long notes run past the
// bottom of their pane, and reaching for the mouse mid-sentence breaks the flow. A clicker sends
// Page Down and Page Up, never the arrows, so it still moves the slides; and the audience's window,
// which has no notes, keeps the arrows for moving, as before.
//   Home, End                       the first and the last screen
//   B or .                          blank the screen to black, and back (moving also brings it back)
//   G, a page number, Enter         go to that page's first screen (Esc forgets the number)
//   Esc                             stop presenting
//   D                               on a page with demos, its next demo in place of the slide
//   T                               in the presenter view of a deck with a timing plan, the plan
//                                   in place of the next screen, and back
//
// While a demo is on show (summary, section 11, "Demos"), every key goes to its terminal except:
//
//   Page Down, Page Up              put the next or the previous step on the input line
//   Shift ↑ ↓, Shift Page Up/Down   scroll the terminal back a line or a screen, and down again
//                                   (the mouse wheel too); both windows scroll together, and a
//                                   key typed or a step brings both back to the bottom
//   Ctrl ]                          back to the slide
//   Enter, on a step that opens     open it in the demo browser, full screen on the presenter's
//   a web page                      screen; the room sees a copy in place of the terminal. Ctrl ]
//                                   in the browser (or closing it) comes back to the terminal
//
// So Esc, B and the arrows reach whatever runs in the demo, vim included. The presenter view also
// lists the page's demos and the steps, any of which can be clicked, and has Reset, which runs the
// demo's cleanup and setup commands again, in a dialog over the presenter view if they ask
// anything (demo-setup-dialog.ts).
//
// The keys can also be pressed from outside, by the assistant tools' `presenting_action` (a phone
// or tablet driving the lecture): the server sends `present-action` to the presenter view, or to
// the room's window when the slides are presented alone, and that window does what the key does
// and answers with a sentence saying what happened. presenting-actions.ts works out what each press
// does, and says where it differs from the keyboard.
//
// Nothing here reaches the network: the main process refuses every request but the connection to
// the server on this computer (main.ts), and pictures come from the deck's folder.
import { demosOf, marksFor, readPage, stepsForPage, transitionFor, type Page } from "@burfdeck/format";
import { drawFooter, drawScreen, picturesDecoded, type DrawnCanvas } from "@burfdeck/engine";
import type { ClientMessage, DemoInfo, LayoutSetInput, LectureTiming, ServerMessage, ThemeInput, TimingPlan, WindowPress } from "../protocol.js";
import { buildsOf, DEFAULT_BUILD, showBuilds } from "./builds.js";
import { DemoSetupDialog } from "./demo-setup-dialog.js";
import { PhoneRemote } from "./phone-remote.js";
import { layoutOf, swapScreens } from "./transitions.js";
import { clipTime, streaming, VideoStage, videosOf } from "./clips.js";
import { demoKey, scrollKey } from "./demo-keys.js";
import { press } from "./presenting-actions.js";
import { DemoTerminal, type DemoLook } from "./demo-terminal.js";
import { canvasOf, frameCanvas, laidOut, optionsFor, planOf, ready, themeFonts, themeOf } from "./pages.js";
import { drawNotes, notesItems } from "./notes.js";
import { PointerLayer } from "./pointer-layer.js";
import { stepAside } from "./system.js";
import { demoMinutes, pace, paceText, sectionBar, sectionSpan } from "./section-bar.js";
import { ALLOWANCE, arrive, barText, lectureTiming, clockTime, duration, planRows, REHEARSAL_WINDOW, rehearsing, sectionOf, standing } from "./timing.js";

type PageMessage = Extract<ServerMessage, { type: "page" }>;
type Deck = {
  title: string;
  pages: string[];
  footer?: string;
  screens: number[];
  layouts: Record<string, string>;
  theme?: ThemeInput;
  set: LayoutSetInput;
  /** Its videos on the web may play (`stream-videos = true`). */
  streamVideos?: boolean;
  /** The theme's mistakes, each setting with one using its default; shown in the presenter view. */
  themeWarnings?: string[];
  /** The lecture's timing plan, for the presenter view alone. */
  timing?: TimingPlan;
  /** Why a timing plan was left out, each "deck.toml, line 12: …"; shown in the presenter view. */
  timingProblems?: string[];
};

/** A screen of the deck: a page by its place, and a screen of it. -1 is the page's last. */
interface Position {
  page: number;
  screen: number;
  /**
   * How many of the screen's builds are showing, on a page with `build: true`. Moving forward onto
   * a screen sets it to 0, and moving back leaves it out (all showing), whatever the page; drawing
   * the screen then counts it on a page that builds and drops it on one that does not. That way a
   * move need not wait for the page's text to know whether it builds.
   */
  build?: number;
}

/** Everything presenting knows, shared by both kinds of window. */
interface Presenting {
  deck?: Deck;
  pages: Map<string, PageMessage>;
  at: Position;
  blank: boolean;
  goingTo?: string;
  started: number;
  /** The deck's demos, as the server last sent them. */
  demos: DemoInfo[];
  /** The demo on show in place of the slide, by name. */
  demo?: string;
  /** Each page's demo shown last, by its place in the page's list, so D goes on to the next. */
  demoShown: Map<number, number>;
  /** Each demo's cleanup commands that failed when they last ran, to say so in the presenter view. */
  cleanupProblems: Map<string, string[]>;
  /** How many builds the screen on show has, from its drawing; 0 until it is drawn. */
  builds: number;
  /** The videos of the screen on show, by address, in page order, from its drawing: what V plays. */
  videos: string[];
  /** The video on show in place of the slide (V), by its address. */
  video?: string;
  /** The video on show is paused (K). Opening a video clears it. */
  paused: boolean;
  /** The position drawn last, to tell a bullet arriving from a screen drawn afresh. */
  drawn?: Position;
  /**
   * When each section of the timing plan was first reached, by the page it starts at. Kept by the
   * presenter view only, as it moves, for the timing sums (timing.ts). By page rather than by
   * place in the plan, so a section added to deck.toml mid-lecture does not hand one section's
   * time to another.
   */
  reached: Map<string, number>;
}

/** When each of the plan's sections was first reached, in the plan's order. */
const reachedIn = (plan: TimingPlan, state: Presenting): (number | undefined)[] => plan.sections.map((section) => state.reached.get(section.from));

/** The demos a page (the one on show unless told) names in its `::: demo` box, in order, that the deck has. */
function demosOnPage(state: Presenting, index = state.at.page): DemoInfo[] {
  const name = state.deck?.pages[index];
  const page = name === undefined ? undefined : state.pages.get(name);
  if (page === undefined) return [];
  return demosOf(readPage(page.text))
    .map(({ name: demo }) => state.demos.find((each) => each.name === demo))
    .filter((demo): demo is DemoInfo => demo !== undefined);
}

/** "1 step" or "3 steps". */
function stepCount(count: number): string {
  return count === 1 ? "1 step" : `${count} steps`;
}

/**
 * How a demo's terminal looks: the theme's code style in the look its `[demo]` names (the default
 * look without one), the same on every slide. It was first the code style of the slide the demo
 * was opened from, in that slide's look; a demo that runs through a lecture then turned cream,
 * green and yellow as the presenter moved between slides of different looks. Without a theme, the
 * app's own dark terminal colours.
 */
function demoLook(state: Presenting): DemoLook {
  const deck = state.deck;
  const canvas = deck?.set.canvas ?? { width: 1920, height: 1080 };
  const theme = themeOf(deck?.theme);
  // How the demo's marks look is the theme's alone, whatever else it leaves to the fallback.
  const fallback: DemoLook = { font: "Atkinson Hyperlegible Mono", size: Math.round(canvas.height / 38), lineHeight: 1.3, background: "#141114", foreground: "#f6eedc", canvas, marks: marksFor(theme) };
  const layout = theme?.pageTypes[theme.defaultPageType]?.layout;
  if (deck === undefined || theme === undefined || layout === undefined) return fallback;
  // The code style is a role's, the same in every layout, so the default page type's layout serves.
  const resolved = laidOut(layout, theme.demo?.look, deck).resolved;
  const code = resolved?.roles.code;
  if (resolved === undefined || code === undefined) return fallback;
  const colour = (slot: keyof typeof resolved.palette | undefined): string | undefined => (slot === undefined ? undefined : resolved.palette[slot]);
  return {
    font: code.font ?? fallback.font,
    size: theme.demo?.size ?? code.sizes?.[0] ?? fallback.size,
    lineHeight: code.lineHeight ?? fallback.lineHeight,
    background: colour(code.background) ?? fallback.background,
    foreground: colour(code.colour) ?? fallback.foreground,
    canvas,
    marks: marksFor(theme),
  };
}

/** How many screens page `index` has: from its plan when it is here, else from the deck's counts. */
function screensOf(state: Presenting, index: number): number {
  const name = state.deck?.pages[index];
  const page = name === undefined ? undefined : state.pages.get(name);
  return page?.fit.screens.length ?? state.deck?.screens[index] ?? 0;
}

/** Moving forward onto a screen: on a page that builds, with none of its bullets showing yet. */
const arriving = (position: Position): Position => ({ page: position.page, screen: position.screen, build: 0 });

/** Where the next press goes from `at`: its screen's next build, or else the next screen. */
function nextStep(state: Presenting, at: Position): Position | undefined {
  if (at.build !== undefined && at.build < state.builds) return { ...at, build: at.build + 1 };
  const next = after(state, at);
  return next === undefined ? undefined : arriving(next);
}

/** Where ← goes from `at`: back a bullet first, then back a screen (shown whole), then the page before's last. */
function previousStep(at: Position): Position | undefined {
  if (at.build !== undefined && at.build > 0) return { ...at, build: at.build - 1 };
  if (at.screen > 0) return { page: at.page, screen: at.screen - 1 };
  if (at.page > 0) return { page: at.page - 1, screen: -1 };
  return undefined;
}

/**
 * Shows the builds of a drawn screen as `position` has them: all of them on a page that does not
 * build. Returns how many builds the screen has and how many are showing: a number on a page that
 * builds, undefined on one that does not.
 */
function applyBuilds(
  state: Presenting,
  drawn: { canvas: DrawnCanvas; parsed: Page },
  position: Position,
  options: { arriving?: number; dim?: boolean } = {},
): { count: number; shown: number | undefined } {
  const all = buildsOf(drawn.canvas.canvas);
  // On a page that builds, a screen arrived at going back (no count) shows all its builds, counted,
  // so the next ← takes back its last bullet rather than leaving the screen.
  const shown = drawn.parsed.build === true ? Math.min(position.build ?? all.length, all.length) : undefined;
  showBuilds(all, shown, {
    style: themeOf(state.deck?.theme)?.build ?? DEFAULT_BUILD,
    canvasWidth: parseFloat(drawn.canvas.canvas.style.width) || (state.deck?.set.canvas.width ?? 1920),
    ...options,
  });
  return { count: all.length, shown };
}

/** The screen after `at`, or undefined at the deck's end. */
function after(state: Presenting, at: Position): Position | undefined {
  if (state.deck === undefined) return undefined;
  if (at.screen < screensOf(state, at.page) - 1) return { page: at.page, screen: at.screen + 1 };
  if (at.page < state.deck.pages.length - 1) return { page: at.page + 1, screen: 0 };
  return undefined;
}

/** Screens before page `index`, for numbering screens across the deck. */
const screensBefore = (state: Presenting, index: number): number => state.deck?.pages.slice(0, index).reduce((sum, _, each) => sum + screensOf(state, each), 0) ?? 0;

/**
 * Screen `position` of the deck drawn on a canvas of its own, footer and all, or undefined while
 * its page has not arrived. `position.screen` -1 is the page's last; the screen drawn is returned.
 */
async function drawPosition(state: Presenting, position: Position): Promise<{ canvas: DrawnCanvas; page: PageMessage; parsed: Page; screen: number; screens: number } | undefined> {
  const deck = state.deck;
  const name = deck?.pages[position.page];
  const page = name === undefined ? undefined : state.pages.get(name);
  if (deck === undefined || page === undefined) return undefined;
  await ready;
  await themeFonts(deck);
  const parsed = readPage(page.text);
  const plan = planOf(page.fit);
  const last = plan.screens.length - 1;
  const screen = position.screen < 0 ? last : Math.min(position.screen, last);
  const first = laidOut(page.fit.layout, page.fit.look, deck);
  const later = page.fit.continuesAs === undefined ? undefined : laidOut(page.fit.continuesAs, page.fit.look, deck);
  const look = screen > 0 && plan.later !== undefined && later !== undefined ? later : first;
  const canvas = canvasOf(look);
  drawScreen(canvas, parsed, first.styles, plan, screen, { ...optionsFor(page), ...(later === undefined ? {} : { continuation: { canvas, styles: later.styles } }) });
  drawFooter(canvas, look.footer, deck.footer, screensBefore(state, position.page) + screen + 1);
  // A video is drawn as a still of its first frame, whose size is known only once it is decoded.
  await picturesDecoded(canvas.canvas);
  canvas.canvas.dataset.page = page.page;
  canvas.canvas.dataset.screen = String(screen);
  return { canvas, page, parsed, screen, screens: plan.screens.length };
}

/** A drawn screen in a frame scaled to fit `room`, keeping its shape. */
function framed(canvas: DrawnCanvas, room: { width: number; height: number }): HTMLElement {
  const frame = document.createElement("div");
  frame.className = "frame";
  frame.append(canvas.canvas);
  frameCanvas(frame, canvas.canvas, room);
  return frame;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  if (className !== undefined) made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

/** Minutes and seconds (or hours, minutes and seconds) since `start`. */
const elapsed = (start: number): string => {
  const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const two = (value: number): string => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return hours > 0 ? `${hours}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}` : `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
};
const clock = (): string => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Presents the deck at `address`, from `startPage`: as the audience sees it, or as the presenter
 * view. `alone` is the audience's window with no presenter view beside it (one screen, rehearsing):
 * it then makes way for the demo browser and comes back over it, as the presenter view does.
 */
export function startPresenting(address: string, startPage: string | undefined, role: "audience" | "presenter", alone = false): void {
  const state: Presenting = {
    pages: new Map(),
    at: { page: 0, screen: 0 },
    blank: false,
    started: Date.now(),
    demos: [],
    demoShown: new Map(),
    cleanupProblems: new Map(),
    builds: 0,
    videos: [],
    paused: false,
    reached: new Map(),
  };
  // The room's window plays the sound; the presenter view plays the same video silently.
  const video = new VideoStage(role === "presenter");
  /** The screen drawn last, by page name and screen, and how many videos V plays on it (reportVideos). */
  let videosCounted: { page: string; screen: number; videos: number } | undefined;
  /** Each page's video played last, by its place on the screen, so V goes on to the next. */
  const videoShown = new Map<number, number>();
  let send: (message: ClientMessage) => void = () => undefined;
  document.body.dataset.role = role;
  /**
   * The step on the demo's input line, when Enter on it is not the shell's: one that opens a web
   * page, one that shows the browser again when it is running hidden, or one that marks text (a
   * mark step leaves the input line empty, and an Enter passed to the shell would run an empty
   * command and scroll away the output it marks). The server still gives the shell the Enter when
   * the presenter has typed since the step was put there.
   */
  const pageStep = (): boolean => {
    const demo = state.demos.find((each) => each.name === state.demo);
    if (demo === undefined || demo.browsing) return false;
    const step = demo.steps[demo.step];
    return step?.open !== undefined || step?.mark !== undefined || step?.markPage !== undefined || (step?.showBrowser === true && demo.browserOpen);
  };
  const opensPage = (event: KeyboardEvent): boolean => event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && pageStep();
  const terminal = new DemoTerminal(role, (message) => send(message), opensPage);
  // Setup's questions and setup terminal, for "Set up now" and Reset: only the presenter view has those buttons.
  const setupDialog = role === "presenter" ? new DemoSetupDialog((message) => send(message)) : undefined;

  const curtain = element("div");
  curtain.id = "blank";
  const prompt = element("div");
  prompt.id = "goto";
  const stage = element("div");
  stage.id = "stage";
  const presenter =
    role === "presenter"
      ? presenterView({
          demo: (name) => void openDemo(name, true),
          step: (index) => stepTo(index),
          back: () => closeDemo(true),
          reset: (name) => send({ type: "demo-reset", demo: name }),
          setup: () => send({ type: "demos-setup" }),
          closeBrowser: () => send({ type: "demo-browser-close" }),
          showBrowser: (name) => send({ type: "demo-show-browser", demo: name }),
          terminal,
        }, video)
      : undefined;
  // The phone's pointer, over the slide on show (or the demo's terminal, or the video) in either
  // window, and gone while the room's screen is blanked (pointer-layer.ts). The lines drawn from
  // the phone go when what is under them changes: another slide or screen (a bullet coming in moves
  // nothing, so it is left out), a video or demo opened or closed, the demo moved to another step
  // or one run, the demo browser shown or hidden, or the terminal's lines moving.
  const pointer = new PointerLayer(
    () => presenter?.screen ?? stage,
    () => state.blank,
    () => {
      const demo = state.demos.find((each) => each.name === state.demo);
      return JSON.stringify([state.at.page, state.at.screen, state.video ?? "", state.demo ?? "", demo?.step ?? -1, demo?.ran.length ?? 0, demo?.browsing ?? false, terminal.moves]);
    },
  );
  terminal.moved = () => pointer.refresh();
  document.body.append(
    presenter?.root ?? stage,
    pointer.canvas,
    ...(role === "audience" ? [curtain] : []),
    prompt,
    ...(setupDialog === undefined ? [] : [setupDialog.element]),
  );
  // "Allow this phone?" and the phone's state in the top bar, in the presenter view only: the
  // window beside the editor is usually behind the presenting windows, and the room must never
  // see the question (phone-remote.ts says more).
  const phone = role === "presenter" ? new PhoneRemote((message) => send(message), "presenter") : undefined;
  if (phone !== undefined) {
    presenter?.root.querySelector(".bar .end")?.before(phone.status);
    document.body.append(phone.dialog);
  }

  /** Asks the server for the pages either side of the one on show, so moving on is instant. */
  const fetchAround = (): void => {
    for (const index of [state.at.page - 1, state.at.page, state.at.page + 1, state.at.page + 2]) {
      const name = state.deck?.pages[index];
      if (name !== undefined && !state.pages.has(name)) send({ type: "get", page: name });
    }
  };

  let drawing = Promise.resolve();
  const render = (): void => {
    // The pointer's layer checks its lines against what is now shown once it is drawn.
    drawing = drawing.then(draw, draw).then(() => pointer.refresh());
  };
  const draw = async (): Promise<void> => {
    curtain.hidden = !state.blank;
    prompt.hidden = state.goingTo === undefined;
    prompt.textContent = state.goingTo === undefined ? "" : `Go to page ${state.goingTo}▏  (1 to ${state.deck?.pages.length ?? 0}; Enter to go, Esc to stay)`;
    if (state.video === undefined) video.stop();
    if (presenter === undefined && state.demo !== undefined) {
      // The demo in place of the slide, full screen.
      if (terminal.root.parentElement !== stage) stage.replaceChildren(terminal.root);
      return;
    }
    if (presenter === undefined && state.video !== undefined) {
      // The video in place of the slide, full screen. Put in once and left there while it plays:
      // YouTube's player starts again from the beginning if it is moved (clips.ts). A blanked
      // screen's video waits, paused, for the screen to come back.
      if (video.root.parentElement !== stage) stage.replaceChildren(video.root);
      video.show(state.video, state.paused || state.blank);
      return;
    }
    const now = await drawPosition(state, state.at);
    if (now === undefined) return; // Its page is on its way; what is on show stays until it arrives.
    // A bullet comes in when the screen drawn last was this one with one bullet fewer. In the
    // presenter view nothing moves: the presenter reads it at a glance, and still to come is faint.
    const before = state.drawn;
    const arrivingBuild =
      presenter === undefined && before?.page === state.at.page && before.screen === now.screen && state.at.build !== undefined && before.build === state.at.build - 1
        ? state.at.build - 1
        : undefined;
    const builds = applyBuilds(state, now, { ...state.at, screen: now.screen }, { ...(arrivingBuild === undefined ? {} : { arriving: arrivingBuild }), dim: presenter !== undefined });
    state.builds = builds.count;
    state.videos = videosOf(now.canvas.canvas, streaming(state.deck?.streamVideos));
    state.at = { page: state.at.page, screen: now.screen, ...(builds.shown === undefined ? {} : { build: builds.shown }) };
    state.drawn = state.at;
    // By the page and screen actually drawn: another move can arrive while a screen is drawn,
    // changing `state.at` to a page this drawing is not of.
    videosCounted = { page: now.page.page, screen: now.screen, videos: state.videos.length };
    reportVideos();
    if (presenter !== undefined) {
      await presenter.show(state, now);
      reportTiming();
      if (state.video !== undefined && state.demo === undefined) video.show(state.video, state.paused || state.blank);
      presenter.tick(state);
      return;
    }
    // A move to another screen plays the theme's transition; a bullet coming in, a blank or a
    // return from a demo redraws the same screen, and cuts.
    const next = framed(now.canvas, { width: innerWidth, height: innerHeight });
    const movedScreen = before !== undefined && (before.page !== state.at.page || before.screen !== now.screen);
    const backward = before !== undefined && (state.at.page < before.page || (state.at.page === before.page && now.screen < before.screen));
    const shown = stage.lastElementChild ?? undefined;
    const transition = movedScreen ? transitionFor(themeOf(state.deck?.theme), backward ? layoutOf(shown) : now.canvas.canvas.dataset.layout) : undefined;
    swapScreens(stage, next, transition, backward);
  };
  addEventListener("resize", render);
  if (presenter !== undefined) {
    // The timers, once a second, without redrawing the screens.
    setInterval(() => presenter.tick(state), 1000);
  }

  /**
   * Tells the server how many videos V plays on the screen just drawn, for the phone remote, which
   * dims its Video key on a screen with none. Counted from `state.videos`, the very list V plays
   * from, so the phone's key and V cannot disagree: a page that spilled has its video only on the
   * screen it fell on, and a video on the web in a deck that does not stream is left out of both.
   * Said only when the page, screen or count differ from what this window said last. Both windows
   * say it, as both draw the screen; the server keeps one count for each screen, so the second
   * changes nothing.
   */
  let videosSaid: string | undefined;
  const reportVideos = (): void => {
    if (videosCounted === undefined) return;
    const said = `${videosCounted.page}\n${videosCounted.screen}\n${videosCounted.videos}`;
    if (said === videosSaid) return;
    videosSaid = said;
    send({ type: "screen-videos", ...videosCounted });
  };

  /**
   * Tells the server where the lecture is in its timing plan, for the phone remote, when that has
   * changed: presenting started, a section was reached, or the plan was edited. Not every second:
   * the phone keeps the clock itself from what it was told (timing.ts, lectureTiming). Only the
   * presenter view keeps the plan, so only it says anything.
   */
  let timingSaid: string | undefined;
  const reportTiming = (): void => {
    if (role !== "presenter" || state.deck === undefined) return;
    const plan = state.deck.timing;
    const timing: LectureTiming | null = plan === undefined ? null : lectureTiming(plan, reachedIn(plan, state), Date.now());
    const said = timing === null ? "none" : `${plan?.sections.length ?? 0}\n${timing.index ?? 0}\n${timing.section ?? ""}`;
    if (said === timingSaid) return;
    timingSaid = said;
    send({ type: "timing", timing });
  };

  /** Moves (or blanks), and tells the other presenting windows, unless it came from one of them. */
  const moved = (tell: boolean): void => {
    fetchAround();
    render();
    const name = state.deck?.pages[state.at.page];
    if (tell && name !== undefined)
      send({
        type: "presenting",
        page: name,
        screen: state.at.screen,
        ...(state.at.build === undefined ? {} : { build: state.at.build }),
        ...(state.paused ? { paused: true } : {}),
        blank: state.blank,
        ...(state.demo === undefined ? {} : { demo: state.demo }),
        ...(state.video === undefined ? {} : { video: state.video }),
      });
  };

  /** Shows a demo in place of the slide, and tells the other presenting windows unless told by one. */
  const openDemo = async (name: string, tell: boolean): Promise<void> => {
    if (state.deck === undefined) return;
    // The code font is the theme's, and the terminal measures its characters in it, so it must be
    // loaded before the terminal is drawn.
    await themeFonts(state.deck);
    state.demo = name;
    state.video = undefined;
    state.blank = false;
    const onPage = demosOnPage(state).findIndex((demo) => demo.name === name);
    if (onPage !== -1) state.demoShown.set(state.at.page, onPage);
    // In the page before the terminal is drawn in it: a terminal opened outside the page cannot
    // measure its characters, so it would tell the server a wrong size, nor take the keyboard.
    if (presenter === undefined) stage.replaceChildren(terminal.root);
    else presenter.placeTerminal();
    terminal.show(name, demoLook(state));
    moved(tell);
  };
  /** Back to the slide. */
  const closeDemo = (tell: boolean): void => {
    if (state.demo === undefined) return;
    terminal.close();
    state.demo = undefined;
    moved(tell);
  };
  /** Plays a video of the screen in place of the slide, and tells the other presenting window unless told by it. */
  const openVideo = (url: string, tell: boolean): void => {
    state.video = url;
    state.paused = false;
    state.blank = false;
    moved(tell);
  };
  /** Back to the slide from the video. */
  const closeVideo = (tell: boolean): void => {
    if (state.video === undefined) return;
    state.video = undefined;
    state.paused = false;
    moved(tell);
  };
  /** Puts step `index` of the demo on show on its input line. */
  const stepTo = (index: number): void => {
    const demo = state.demos.find((each) => each.name === state.demo);
    if (demo === undefined || index < 0 || index >= demo.steps.length) return;
    send({ type: "demo-step", demo: demo.name, step: index });
    // Taken as done at once, not when the server says so: two quick presses of a clicker's Page
    // Down otherwise both counted from the step before, and the demo moved on only one.
    demo.step = index;
    presenter?.demos(state);
    pointer.refresh();
    terminal.focus();
  };
  const go = (position: Position): void => {
    if (state.deck === undefined) return;
    const page = Math.max(0, Math.min(state.deck.pages.length - 1, position.page));
    // The builds counted were the screen on show's; until the new one is drawn it has none known.
    if (page !== state.at.page || position.screen !== state.at.screen) state.builds = 0;
    state.at = { page, screen: position.screen, ...(position.build === undefined ? {} : { build: position.build }) };
    state.blank = false;
    state.video = undefined;
    state.paused = false;
    moved(true);
  };
  const end = (tell: boolean): void => {
    if (tell) send({ type: "presenting", ended: true });
    // A moment for the message to leave before the window goes.
    setTimeout(() => close(), tell ? 100 : 0);
  };
  presenter?.onEnd(() => end(true));

  /**
   * Presses a key for the assistant tools (`present-action`), as the keyboard would, and says what
   * happened. Which demo or video is next, and every sentence, come from presenting-actions.ts.
   */
  const pressFromOutside = async (action: WindowPress): Promise<{ note: string; refused?: boolean; idle?: boolean }> => {
    if (action === "next" || action === "previous") return arrowFromOutside(action);
    const demo = state.demos.find((each) => each.name === state.demo);
    const lastDemo = state.demoShown.get(state.at.page);
    const lastVideo = videoShown.get(state.at.page);
    const decided = press(action, {
      role,
      blank: state.blank,
      ...(demo === undefined ? {} : { demo }),
      ...(state.video === undefined ? {} : { video: state.video }),
      paused: state.paused,
      demosOnPage: demosOnPage(state),
      ...(lastDemo === undefined ? {} : { lastDemo }),
      videos: state.videos,
      ...(lastVideo === undefined ? {} : { lastVideo }),
      timing: state.deck?.timing !== undefined,
      planShown: presenter?.planShown() ?? false,
    });
    switch (decided.kind) {
      case "blank":
        state.blank = decided.blank;
        moved(true);
        break;
      case "plan":
        presenter?.togglePlan();
        render();
        break;
      case "demo":
        await openDemo(decided.name, true);
        break;
      case "video":
        videoShown.set(state.at.page, decided.index);
        openVideo(decided.url, true);
        break;
      case "pause":
        state.paused = decided.paused;
        moved(true);
        break;
      case "close-demo":
        closeDemo(true);
        break;
      case "close-browser":
        send({ type: "demo-browser-close" });
        break;
      case "close-video":
        closeVideo(true);
        break;
      case "step":
        stepTo(decided.index);
        break;
      case "run":
        // The same message Enter sends from a presenting window: the server presses Enter on the
        // demo's terminal, or opens the step's web page, and records the step as run.
        send({ type: "demo-enter", demo: decided.name });
        break;
      case "nothing":
      case "refused":
        break;
    }
    if (decided.kind === "refused") return { note: decided.note, refused: true };
    return decided.kind === "nothing" ? { note: decided.note, idle: true } : { note: decided.note };
  };

  /**
   * → or ←, pressed from outside: the phone remote's next and previous (docs/remote.md, `go`). As
   * the keys do, a bullet at a time on a page that builds, then a screen, with the theme's
   * transition. With a demo or a video in place of the slide, the keyboard's arrows belong to the
   * demo's shell or do nothing, so from outside they say why nothing moved: moving the slide behind
   * a demo the room is watching would leave the presenter lost when they close it.
   */
  const arrowFromOutside = (direction: "next" | "previous"): { note: string; idle?: boolean } => {
    const demo = state.demos.find((each) => each.name === state.demo);
    if (state.demo !== undefined) return { note: `The demo "${demo?.title ?? state.demo}" is on show: close goes back to the slide first.`, idle: true };
    if (state.video !== undefined) return { note: "A video is on show: close goes back to the slide first.", idle: true };
    const target = direction === "next" ? nextStep(state, state.at) : previousStep(state.at);
    if (target === undefined) return { note: direction === "next" ? "This is already the deck's last slide." : "This is already the deck's first slide.", idle: true };
    go(target);
    return { note: direction === "next" ? "Moved on." : "Moved back." };
  };

  onkeydown = (event): void => {
    // The Setup dialog has the keyboard while it is open.
    if (setupDialog?.open === true) return;
    if (state.demo !== undefined && opensPage(event)) {
      event.preventDefault();
      send({ type: "demo-enter", demo: state.demo });
      return;
    }
    if (state.demo !== undefined) {
      // Shift with the arrows or Page keys scrolls the terminal back. Its own terminal does that
      // when it has the keyboard; this is for when a button in the presenter view has it.
      const scroll = scrollKey(event);
      if (scroll !== undefined && !event.defaultPrevented && terminal.scrollBy(scroll)) {
        event.preventDefault();
        return;
      }
      // A demo is on show: its terminal has every key but these four.
      const key = demoKey(event);
      if (key === undefined) return;
      event.preventDefault();
      const demo = state.demos.find((each) => each.name === state.demo);
      const step = demo?.step ?? -1;
      if (key === "back") closeDemo(true);
      else if (key === "show-browser") {
        // Only while the browser is running hidden: with none, there is no page to go back to.
        if (demo?.browserOpen === true && !demo.browsing) send({ type: "demo-show-browser", demo: demo.name });
      } else stepTo(key === "next-step" ? step + 1 : Math.max(0, step - 1));
      return;
    }
    if (state.video !== undefined) {
      // A video is on show: K or Space pauses and plays it, B blanks, and Ctrl ] (or Esc, so a
      // reflex Esc does not end the lecture) goes back to the slide. Nothing else moves.
      const key = event.key;
      if (demoKey(event) === "back" || key === "Escape") closeVideo(true);
      else if (key === "k" || key === "K" || key === " ") {
        state.paused = !state.paused;
        moved(true);
      } else if (key === "b" || key === "B" || key === ".") {
        state.blank = !state.blank;
        moved(true);
      } else return;
      event.preventDefault();
      return;
    }
    if (state.goingTo !== undefined) {
      event.preventDefault();
      if (/^[0-9]$/.test(event.key)) state.goingTo += event.key;
      else if (event.key === "Backspace") state.goingTo = state.goingTo.slice(0, -1);
      else if (event.key === "Escape") state.goingTo = undefined;
      else if (event.key === "Enter") {
        const number = Number(state.goingTo);
        state.goingTo = undefined;
        if (Number.isInteger(number) && number >= 1 && number <= (state.deck?.pages.length ?? 0)) {
          go(arriving({ page: number - 1, screen: 0 }));
          return;
        }
      }
      render();
      return;
    }
    const key = event.key;
    if (presenter !== undefined && (key === "ArrowDown" || key === "ArrowUp")) {
      presenter.scrollNotes(key === "ArrowDown" ? 1 : -1);
    } else if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key)) {
      const next = nextStep(state, state.at);
      if (next !== undefined) go(next);
    } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(key)) {
      const back = previousStep(state.at);
      if (back !== undefined) go(back);
    } else if (key === "Home") go(arriving({ page: 0, screen: 0 }));
    else if (key === "End") go({ page: (state.deck?.pages.length ?? 1) - 1, screen: -1 });
    else if (key === "v" || key === "V") {
      // The screen's next video after the one played last, round to the first again.
      if (state.videos.length === 0) return;
      const next = ((videoShown.get(state.at.page) ?? -1) + 1) % state.videos.length;
      videoShown.set(state.at.page, next);
      const url = state.videos[next];
      if (url !== undefined) openVideo(url, true);
    } else if (key === "b" || key === "B" || key === ".") {
      state.blank = !state.blank;
      moved(true);
    } else if (key === "g" || key === "G") {
      state.goingTo = "";
      render();
    } else if (key === "d" || key === "D") {
      // The page's next demo after the one shown last, round to the first again.
      const demos = demosOnPage(state);
      if (demos.length === 0) return;
      const next = ((state.demoShown.get(state.at.page) ?? -1) + 1) % demos.length;
      const demo = demos[next];
      if (demo !== undefined) void openDemo(demo.name, true);
    } else if ((key === "t" || key === "T") && presenter !== undefined && state.deck?.timing !== undefined) {
      presenter.togglePlan();
      render();
    } else if (key === "Escape") end(true);
    else return;
    event.preventDefault();
  };

  /** Connects to the server, and again a second after the connection drops. */
  const connect = (): void => {
    const socket = new WebSocket(address);
    send = (message): void => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };
    // Says it is presenting, and where: the assistant tools step the presentation on from here.
    socket.addEventListener("open", () => {
      const page = state.deck?.pages[state.at.page] ?? startPage;
      send({ type: "hello", client: "presenting", role, ...(page === undefined ? {} : { page }), ...(state.deck === undefined ? {} : { screen: state.at.screen }) });
      // A server reached again (after a drop) has forgotten the timing: said afresh.
      timingSaid = undefined;
      reportTiming();
      // And the count of videos on the screen drawn last, for the same reason.
      videosSaid = undefined;
      reportVideos();
    });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      if (pointer.handle(message)) return;
      if (message.type === "deck") {
        const starting = state.deck === undefined;
        // The author switched the layout set: every page held was fitted in the old one, so they are
        // dropped and fetched again, rather than drawn in layouts they were not split for.
        if (state.deck !== undefined && state.deck.set.name !== message.set.name) state.pages.clear();
        state.deck = {
          title: message.title,
          pages: message.pages,
          screens: message.screens,
          layouts: message.layouts,
          set: message.set,
          ...(message.footer === undefined ? {} : { footer: message.footer }),
          ...(message.theme === undefined ? {} : { theme: message.theme }),
          ...(message.streamVideos === true ? { streamVideos: true } : {}),
          ...(message.themeWarnings === undefined ? {} : { themeWarnings: message.themeWarnings }),
          // Only the presenter view keeps the plan: the room's window has no use for it.
          ...(role === "presenter" && message.timing !== undefined ? { timing: message.timing } : {}),
          ...(role === "presenter" && message.timingProblems !== undefined ? { timingProblems: message.timingProblems } : {}),
        };
        pointer.setTheme(marksFor(themeOf(message.theme)).pointer);
        document.title = `${message.title} · ${role === "presenter" ? "presenter view" : "presenting"}`;
        if (starting) state.at = arriving({ page: Math.max(0, startPage === undefined ? 0 : message.pages.indexOf(startPage)), screen: 0 });
        fetchAround();
        render();
      } else if (message.type === "page") {
        // Fitted in a set no longer on view (sent just before a switch): the new set's follows.
        if (message.report.layoutSet !== state.deck?.set.name) return;
        state.pages.set(message.page, message);
        const showing = [state.at.page, state.at.page + 1].map((index) => state.deck?.pages[index]);
        if (showing.includes(message.page)) render();
      } else if (message.type === "presenting") {
        // Another presenting window moved, blanked or ended: follow it.
        if (message.ended === true) {
          end(false);
          return;
        }
        const index = message.page === undefined ? -1 : (state.deck?.pages.indexOf(message.page) ?? -1);
        if (index === -1) return;
        state.at = { page: index, screen: message.screen ?? 0, ...(message.build === undefined ? {} : { build: message.build }) };
        state.blank = message.blank === true;
        state.paused = message.paused === true;
        state.video = message.video;
        // The other window opened a demo, or went back to the slide: so does this one.
        if (message.demo !== state.demo) {
          if (message.demo === undefined) closeDemo(false);
          else void openDemo(message.demo, false);
          return;
        }
        moved(false);
      } else if (message.type === "present-action") {
        // A key pressed from outside, by the assistant tools: do it, and say what happened.
        const { id } = message;
        pressFromOutside(message.action).then(
          (done) => send({ type: "present-action-done", id, ...done }),
          (error: unknown) => send({ type: "present-action-done", id, note: `The presenting window could not do it: ${error instanceof Error ? error.message : String(error)}`, refused: true }),
        );
      } else if (setupDialog?.handle(message) === true) {
        return;
      } else if (message.type === "remote") {
        phone?.update(message.remote);
      } else if (message.type === "demos") {
        const wasBrowsing = state.demos.find((demo) => demo.name === state.demo)?.browsing === true;
        state.demos = message.demos;
        const browsing = state.demos.find((demo) => demo.name === state.demo)?.browsing === true;
        terminal.browsing(browsing);
        // The demo browser opens full screen on the presenter's own screen, where this window is.
        // This window minimises itself to show it, and comes back over it, with the keyboard, when
        // the presenter goes back to the terminal; Chrome goes on running behind it.
        // With one screen and no presenter view, Chrome opens over the slides' window instead, and
        // that window has to do this: nothing else brings it back over Chrome, which then stayed in
        // front after Ctrl ] or a step back to a command, the terminal hidden behind it.
        const makesWay = role === "presenter" || alone;
        if (!wasBrowsing && browsing && makesWay) stepAside(true);
        if (wasBrowsing && !browsing && makesWay) {
          stepAside(false);
          window.focus();
          terminal.focus();
        }
        presenter?.demos(state);
        // Another step, or one run: the phone's lines over the demo go.
        pointer.refresh();
      } else if (message.type === "demo-frame") {
        terminal.frame(message.demo, message.data, message.width, message.height);
      } else if (message.type === "demo-pointer") {
        terminal.pointer(message.demo, message.x === undefined || message.y === undefined ? undefined : { x: message.x, y: message.y });
      } else if (message.type === "demo-cleaned") {
        state.cleanupProblems.set(message.demo, message.problems);
        presenter?.demos(state);
      } else if (message.type === "demo-output") {
        terminal.output(message.demo, message.data, message.replay === true);
      } else if (message.type === "demo-command") {
        terminal.commandRan(message.demo);
      } else if (message.type === "demo-mark") {
        terminal.mark(message.demo, message.step, message.text, message.callout);
      } else if (message.type === "demo-scroll") {
        terminal.scrollTo(message.demo, message.up);
      } else if (message.type === "demo-size") {
        terminal.size(message.demo, message.cols, message.rows);
      } else if (message.type === "demo-ended") {
        terminal.ended(message.demo);
      } else if (message.type === "error" && message.demo !== undefined && message.demo === state.demo) {
        // Said where the terminal would have been: Ctrl ] goes back to the slide.
        terminal.problem(message.message);
      }
    });
    socket.addEventListener("close", () => {
      setTimeout(connect, 1000);
    });
  };
  connect();
}

/** What the presenter view's demo buttons do. */
interface DemoControls {
  /** Show this demo in place of the slide. */
  demo: (name: string) => void;
  /** Put this step on the input line. */
  step: (index: number) => void;
  back: () => void;
  reset: (name: string) => void;
  /**
   * Setup, from the warning: presenting with `pnpm present` has no window beside the editor, so
   * this is the only place it can be run from there.
   */
  setup: () => void;
  /** Close the demo browser, back to the demo's terminal. */
  closeBrowser: () => void;
  /** Show the demo browser again, as it was left, in place of the terminal. */
  showBrowser: (name: string) => void;
  terminal: DemoTerminal;
}

/** What a demo's state says, in a few words, for the presenter view. */
const DEMO_STATES: Record<DemoInfo["state"], string> = {
  ready: "Ready",
  changed: "Changed since Setup: shows the old version",
  "not-built": "Not set up: run Setup in the window",
  building: "Setting up…",
  "setting-up": "Running its setup commands…",
  failed: "Setup failed",
  "no-docker": "Docker is not running",
};

/** The presenter view's parts, built once and filled on every move. */
function presenterView(
  controls: DemoControls,
  /** The video shown in place of the slide (V): in the slide's pane here, silent. */
  video: VideoStage,
): {
  root: HTMLElement;
  /** Where the slide on show is, or the demo's terminal or the video in its place: what the pointer is drawn over. */
  screen: HTMLElement;
  show: (state: Presenting, now: { canvas: DrawnCanvas; page: PageMessage; parsed: Page; screen: number; screens: number }) => Promise<void>;
  tick: (state: Presenting) => void;
  onEnd: (handler: () => void) => void;
  /** The demos changed (a step moved, Setup ran): their part of the view is filled again. */
  demos: (state: Presenting) => void;
  /** Puts the demo's terminal where the slide is, sized to the pane, before it is drawn. */
  placeTerminal: () => void;
  /** Scrolls the notes down (1) or up (-1), by a part of the pane. */
  scrollNotes: (direction: 1 | -1) => void;
  /** Shows the timing plan in place of the next screen, or the next screen again (T). */
  togglePlan: () => void;
  /** Whether the timing plan is on show, for the answer to a press from outside. */
  planShown: () => boolean;
} {
  const root = element("div");
  root.id = "presenter";

  // The top bar: on the projector (or blanked), the deck's title, the timers, and End.
  const bar = element("header", "bar");
  const live = element("span", "live");
  const liveText = element("span", undefined, "On projector");
  live.append(element("span", "dot"), liveText);
  const title = element("span", "title");
  const elapsedValue = element("span", "time");
  const clockValue = element("span", "time");
  const timers = element("div", "timers");
  for (const [value, label] of [
    [elapsedValue, "Elapsed"],
    [clockValue, "Clock"],
  ] as const) {
    const timer = element("div", "timer");
    timer.append(value, element("span", "label", label));
    timers.append(timer);
  }
  // With a timing plan, two more: the time left in the section the lecture is in, labelled with
  // its name, and ahead or behind. Both take the warning colours (view.css) only past ALLOWANCE,
  // so the bar does not flicker red a few seconds after every planned change.
  const sectionValue = element("span", "time");
  const sectionLabel = element("span", "label section-name");
  const sectionTimer = element("div", "timer plan-timer");
  sectionTimer.append(sectionValue, sectionLabel);
  const scheduleValue = element("span", "time");
  const scheduleTimer = element("div", "timer plan-timer");
  // "Schedule", or "Schedule · rehearsing" when the plan's start time is set aside (timing.ts,
  // REHEARSAL_WINDOW).
  const scheduleLabel = element("span", "label", "Schedule");
  scheduleTimer.append(scheduleValue, scheduleLabel);
  timers.append(sectionTimer, scheduleTimer);
  const endButton = element("button", "end", "End");
  endButton.type = "button";
  bar.append(live, title, timers, endButton);

  // The section bar, with a timing plan: where the slide on show sits in its section, in slide
  // numbers and as a bar, the section's demos marked on the bar, and the pace before the next
  // demo. It sits over the slide, not across the whole window under the timers, because the slide's
  // pane is limited by its width and has height to spare on any screen shape, while the notes and
  // cues beside it use every bit of theirs: a row across the window would have cost them a line.
  const sectionRow = element("div", "section-bar");
  const sectionWhere = element("span", "section-where");
  const sectionTrack = element("div", "section-track");
  const sectionDone = element("div", "section-done");
  const sectionMarks = element("div", "section-marks");
  sectionTrack.append(sectionDone, sectionMarks);
  const sectionPace = element("span", "section-pace");
  sectionRow.append(sectionWhere, sectionTrack, sectionPace);
  sectionRow.hidden = true;

  // The screen on show, and how far through the deck it is.
  const current = element("section", "current");
  const currentScreen = element("div", "screen");
  const progressRow = element("div", "progress-row");
  const counted = element("span", "counted");
  const where = element("span", "where");
  // A marker for each demo the page has, beside where the presenter looks to see where they are:
  // the demo panel sits under the notes, and long notes pushed it out of sight.
  const demoBadges = element("span", "demo-badges");
  // How far through the video on show it is, so the presenter knows when to talk again.
  const clipLine = element("span", "clip-time");
  progressRow.append(counted, where, clipLine, demoBadges);
  const track = element("div", "track");
  const done = element("div", "done");
  track.append(done);
  current.append(sectionRow, currentScreen, progressRow, track);
  /** The room the slide (or a demo's terminal, or a video) has in its pane, under the section bar and over the progress line and bar. */
  const screenRoom = (): { width: number; height: number } => ({
    width: current.clientWidth,
    height: current.clientHeight - progressRow.offsetHeight - track.offsetHeight - 24 - (sectionRow.hidden ? 0 : sectionRow.offsetHeight + 12),
  });
  /** The screen of the page on show that was drawn last, from 0, for the section bar's slide number. */
  let shownScreen = 0;

  // Beside it: the next screen, and the page's notes.
  const side = element("aside", "side");
  const nextLabel = element("div", "next-label");
  const nextWhat = element("span", "next-what");
  nextLabel.append(element("span", "label", "Next"), nextWhat);
  const nextScreen = element("div", "screen next");
  const notes = element("section", "notes");
  const notesHead = element("div", "label", "Notes");
  // The page's cues, above its notes and in the same scrolling pane, so ↑ and ↓ move through both
  // together. They come first and are set apart (view.css, "#presenter .cues") because they are
  // what the presenter glances at mid-sentence: "Ask: …", "Next: …". view.css styles `.cues-text`
  // with the same rules as `.notes-text`, so they are formatted exactly as the notes are.
  const cues = element("div", "cues");
  const cuesText = element("div", "cues-text");
  cues.append(element("div", "cues-label", "Cues"), cuesText);
  const notesText = element("div", "notes-text");
  /** The page whose notes are on show, so scrolling them is kept until the page changes. */
  let notesPage: string | undefined;
  const notesFrom = element("div", "notes-from");
  notes.append(notesHead, cues, notesText, notesFrom);
  // The page's demos, under the notes while the slide is on show, and in their place while a demo
  // is: its steps, each a button, the one on the input line marked, with Back and Reset.
  const demoPanel = element("section", "demo-panel");
  // Demos not ready to show, deck-wide, so a missing Setup is seen before the slide that needs it.
  const notReady = element("div", "demo-not-ready");
  // The theme's mistakes, drawn as the demos' warning is. A setting with a mistake (a build's
  // length out of range, say) falls back to its default, and seemed to do nothing; the editor's
  // window said why, but it is out of sight while presenting.
  const themeMistakes = element("div", "demo-not-ready theme-mistakes");
  themeMistakes.hidden = true;
  // The same for a timing plan with a mistake, which is then left out: without saying why, the
  // presenter would wonder where the timing went.
  const planMistakes = element("div", "demo-not-ready plan-mistakes");
  planMistakes.hidden = true;
  // The whole plan (T): each section with its minutes and planned start, the finished ones ticked
  // with how long they took, the one the lecture is in marked. It takes the next screen's place,
  // the same size and in the same spot, rather than a place of its own: the notes and cues matter
  // most and keep every bit of their room, and the next screen is what the presenter needs least
  // while looking at the plan. Shown on demand, since the top bar already answers "am I on time?"
  // at a glance; the list is for "where did the time go?".
  const planPanel = element("section", "plan-panel");
  planPanel.hidden = true;
  let planShown = false;
  side.append(themeMistakes, planMistakes, notReady, nextLabel, nextScreen, planPanel, notes, demoPanel);

  // A div, not a <main>: the window's style sheet makes every <main> the window's full height.
  const main = element("div", "panes");
  main.append(current, side);

  // The keys.
  const hints = element("footer", "hints");
  const showHints = (keys: readonly (readonly [string, string])[]): void => {
    hints.replaceChildren(
      ...keys.map(([key, what]) => {
        const hint = element("span", "hint");
        hint.append(element("kbd", undefined, key), element("span", undefined, what));
        return hint;
      }),
    );
  };
  const BASE_MOVE_KEYS = [
    ["← →", "Move by screen"],
    ["↑ ↓", "Scroll notes"],
    ["B", "Black screen"],
    ["G", "Go to page"],
  ] as const;
  /** The keys for moving, with T when the deck has a timing plan; set on each show. */
  let moveKeys: readonly (readonly [string, string])[] = BASE_MOVE_KEYS;
  const END_KEY = ["Esc", "End"] as const;
  const VIDEO_KEY = ["V", "Play the video"] as const;
  const SLIDE_KEYS = [...moveKeys, END_KEY];
  showHints(SLIDE_KEYS);
  root.append(bar, main, hints);

  const button = (text: string, className: string, onClick: () => void): HTMLButtonElement => {
    const made = element("button", className, text);
    made.type = "button";
    made.addEventListener("click", onClick);
    return made;
  };

  /** Fills the demos' part of the view: the warning, and the page's demos or the one on show. */
  const fillDemos = (state: Presenting): void => {
    const waiting = state.demos.filter((demo) => demo.state !== "ready");
    notReady.hidden = waiting.length === 0;
    const settingUp = waiting.some((demo) => demo.state === "building");
    notReady.replaceChildren(
      element("div", "label", waiting.length === 1 ? "A demo is not ready" : `${waiting.length} demos are not ready`),
      ...waiting.map((demo) => element("div", "demo-why", `${demo.title}: ${DEMO_STATES[demo.state]}${demo.detail === undefined ? "" : `. ${demo.detail}`}`)),
      ...(settingUp || waiting.every((demo) => demo.state === "no-docker") ? [] : [button("Set up now", "demo-setup", controls.setup)]),
    );

    const onPage = demosOnPage(state);
    const showing = state.demos.find((demo) => demo.name === state.demo);
    root.classList.toggle("in-demo", showing !== undefined);
    demoBadges.replaceChildren(
      ...(showing !== undefined
        ? []
        : onPage.map((demo) => {
            const badge = button("", "demo-badge", () => controls.demo(demo.name));
            const group = stepsForPage(demo.steps, state.deck?.pages[state.at.page]);
            const ran = group?.filter((index) => demo.ran.includes(index)).length ?? 0;
            const progress =
              group === undefined || group.length === 0 ? "" : ran === group.length ? " · steps done ✓" : ` · ${ran} of ${stepCount(group.length)} run`;
            badge.append(element("span", "label", "Demo"), element("span", undefined, `${demo.title}${progress}`));
            if (onPage.length === 1) badge.append(element("kbd", undefined, "D"));
            badge.classList.toggle("done", group !== undefined && group.length > 0 && ran === group.length);
            return badge;
          })),
    );
    if (showing === undefined) {
      demoPanel.hidden = onPage.length === 0;
      demoPanel.replaceChildren(
        element("div", "label", onPage.length === 1 ? "Demo on this page" : "Demos on this page"),
        ...onPage.map((demo) => {
          const open = button(demo.title, "demo-open", () => controls.demo(demo.name));
          if (demo.state !== "ready") open.append(element("span", "demo-state", DEMO_STATES[demo.state]));
          return open;
        }),
      );
      // V and D go in before Esc, which stays last.
      if (state.video !== undefined) {
        showHints([
          ["K", "Pause or play"],
          ["B", "Black screen"],
          ["Ctrl ]", "Back to slide"],
        ]);
        return;
      }
      const videoKeys = state.videos.length === 0 ? [] : [state.videos.length === 1 ? VIDEO_KEY : (["V", "Next video"] as const)];
      showHints(onPage.length === 0 ? [...moveKeys, ...videoKeys, END_KEY] : [...moveKeys, ...videoKeys, ["D", onPage.length === 1 ? "Demo" : "Next demo"], END_KEY]);
      return;
    }
    demoPanel.hidden = false;
    const head = element("div", "demo-head");
    head.append(element("div", "label", "Demo"), element("span", "demo-title", showing.title));
    if (showing.state !== "ready") head.append(element("span", "demo-state", DEMO_STATES[showing.state]));
    // One demo can run through a whole lecture, a few steps a slide. When its steps name their
    // slides, only the slide on show's steps are listed, with a count of the others either side,
    // so the presenter is not hunting through forty commands for where they are.
    const group = stepsForPage(showing.steps, state.deck?.pages[state.at.page]);
    const listed = group === undefined || group.length === 0 ? showing.steps.map((_, index) => index) : group;
    const ran = new Set(showing.ran);
    const earlier = listed.length === 0 ? 0 : listed[0] ?? 0;
    const later = listed.length === 0 ? 0 : showing.steps.length - 1 - (listed[listed.length - 1] ?? 0);
    const elsewhere = (count: number, where: string, after: boolean): HTMLElement[] => {
      if (group === undefined || group.length === 0 || count === 0) return [];
      const onLine = after ? showing.step > (listed[listed.length - 1] ?? 0) : showing.step >= 0 && showing.step < earlier;
      return [element("div", "demo-elsewhere", `${stepCount(count)} for ${where} slides${onLine ? ", one of them on the input line" : ""}`)];
    };
    const steps = element("ol", "demo-steps");
    listed.forEach((index) => {
      const step = showing.steps[index];
      if (step === undefined) return;
      const item = element("li", index === showing.step ? "on-line" : ran.has(index) ? "ran" : index < showing.step ? "passed" : undefined);
      const choose = button("", "demo-step", () => controls.step(index));
      // Numbered across the whole demo, so step 27 is step 27 on any slide.
      choose.dataset.number = ran.has(index) ? "✓" : String(index + 1);
      if (step.open !== undefined) choose.append(element("span", "demo-opens", "Opens in the browser"), element("code", undefined, step.open));
      else if (step.showBrowser === true) {
        choose.append(element("span", "demo-opens", showing.browserOpen ? "Shows the browser again, as it was left" : "Shows the browser again: not open yet, a step that opens a page opens it"));
      } else if (step.mark !== undefined || step.markPage !== undefined) {
        // Marked with what it marks, and the words the room will read beside it.
        choose.append(element("span", "demo-opens", step.mark !== undefined ? "Marks" : "Marks on the page"), element("code", undefined, step.mark ?? step.markPage ?? ""));
        if (step.callout !== undefined) choose.append(element("span", "demo-note", `“${step.callout}”`));
        // Run, and nothing marked: the room saw nothing, and the presenter is told why.
        if (step.found === false) {
          const why = step.markPage !== undefined && !showing.browserOpen ? "no page is open in the demo browser" : step.markPage !== undefined ? "nothing on the page matches it" : "the text is not there";
          choose.append(element("span", "demo-not-found", `Not found: ${why}, so nothing was marked`));
        }
      } else choose.append(element("code", undefined, step.run ?? ""));
      if (step.note !== undefined) choose.append(element("span", "demo-note", step.note));
      item.append(choose);
      steps.append(item);
    });
    if (showing.steps.length === 0) steps.append(element("li", "none", "This demo has no steps: type in the terminal."));
    // The marker the presenter looks for before turning back to the room: every step of this
    // slide's has been run. Stepped past with Page Down does not count; Enter does.
    const banner: HTMLElement[] = [];
    if (group !== undefined && group.length === 0) {
      banner.push(element("div", "demo-elsewhere", "No steps are marked for this slide: these are all the demo's steps."));
    } else if (group !== undefined) {
      const left = group.filter((index) => !ran.has(index));
      if (left.length === 0) banner.push(element("div", "demo-done", "✓ This slide's steps are done. Ctrl ] goes back to the slide."));
      else if (!group.includes(showing.step)) {
        const first = left[0] ?? 0;
        banner.push(button(`Put this slide's ${first === group[0] ? "first" : "next"} step on the line`, "demo-go-here", () => controls.step(first)));
      }
    }
    const others = onPage.filter((demo) => demo.name !== showing.name).map((demo) => button(demo.title, "demo-open", () => controls.demo(demo.name)));
    const actions = element("div", "demo-actions");
    actions.append(
      ...(showing.browserOpen && !showing.browsing ? [button("Back to the browser", "demo-show-browser", () => controls.showBrowser(showing.name))] : []),
      ...(showing.browserOpen ? [button("Close browser", "demo-close-browser", controls.closeBrowser)] : []),
      button("Back to slide", "demo-back", controls.back),
      button("Reset", "demo-reset", () => controls.reset(showing.name)),
      ...others,
    );
    const cleanup = state.cleanupProblems.get(showing.name) ?? [];
    const warning = cleanup.length === 0 ? [] : [element("div", "demo-cleanup-problem", `Its cleanup did not all work: ${cleanup.join(" ")}`)];
    demoPanel.replaceChildren(head, ...warning, ...banner, ...elsewhere(earlier, "earlier", false), steps, ...elsewhere(later, "later", true), actions);
    steps.querySelector(".on-line")?.scrollIntoView({ block: "nearest" });
    const onLine = showing.steps[showing.step];
    // In the browser, Page Down, Page Up and Enter are the demo's, as on the terminal; the page keeps
    // the arrows, Space and the wheel. Enter does nothing there on a command, which would run in a
    // terminal nobody can see (presenting-actions.ts), so it is not offered for one.
    const enterInBrowser = onLine?.open !== undefined ? "Open the page" : onLine?.mark !== undefined || onLine?.markPage !== undefined ? "Mark it" : undefined;
    showHints(
      showing.browsing
        ? [
            ["PgDn PgUp", "In the browser: next and previous step"],
            ...(enterInBrowser === undefined ? [] : [["Enter", enterInBrowser] as [string, string]]),
            ["↑↓ Space", "Scroll the page"],
            ["Ctrl ]", "Back to the terminal, the page left running"],
          ]
        : [
            ["PgDn PgUp", "Next and previous step"],
            ["Shift ↑↓ PgUp PgDn", "Scroll back, and down"],
            [
              "Enter",
              onLine?.open !== undefined
                ? "Open the page"
                : onLine?.showBrowser === true && showing.browserOpen
                  ? "Show the browser"
                  : onLine?.mark !== undefined || onLine?.markPage !== undefined
                    ? "Mark it"
                    : "Run the step",
            ],
            ...(showing.browserOpen ? [["Ctrl Shift B", "Back to the browser, as it was left"] as [string, string]] : []),
            ["Ctrl ]", "Back to slide"],
          ],
    );
  };

  /** The top bar's section and schedule, and the plan's list when it is on show. */
  const tickPlan = (state: Presenting): void => {
    const plan = state.deck?.timing;
    sectionTimer.hidden = plan === undefined;
    scheduleTimer.hidden = plan === undefined;
    bar.classList.toggle("with-plan", plan !== undefined);
    if (plan === undefined) {
      sectionRow.hidden = true;
      return;
    }
    const now = Date.now();
    const reached = reachedIn(plan, state);
    const where = standing(plan, reached, now);
    fillSectionBar(state, plan, where.started ? where : undefined);
    // Before the first section's page, on the title slide while the room fills, nothing is timed
    // yet and the bar says when it will be: the slide the first section starts at, or the plan's
    // start time when that will be used. The words are worked out in timing.ts (barText), where
    // they are tested; a rehearsal far from the start time is marked on the schedule's label.
    const first = plan.sections[0];
    const page = first === undefined ? -1 : (state.deck?.pages.indexOf(first.from) ?? -1);
    const words = barText(plan, reached, now, screensBefore(state, Math.max(0, page)) + 1);
    sectionValue.textContent = words.sectionValue;
    sectionLabel.textContent = words.sectionLabel;
    sectionLabel.title = where.started ? (plan.sections[where.section]?.name ?? "") : "";
    scheduleValue.textContent = words.scheduleValue;
    scheduleLabel.textContent = words.scheduleLabel;
    sectionTimer.classList.toggle("over", where.started && where.left <= -ALLOWANCE);
    scheduleTimer.classList.toggle("behind", where.ahead <= -ALLOWANCE);
    scheduleTimer.classList.toggle("ahead", where.ahead >= ALLOWANCE);
    if (planShown) fillPlan(state, plan, reached, now);
  };

  /**
   * Under the plan's list while rehearsing, why its times run from the first section and not from
   * the start time in deck.toml; empty otherwise.
   */
  const rehearsalNote = (plan: TimingPlan, reached: (number | undefined)[]): string => {
    if (!rehearsing(plan, reached)) return "";
    return ` Rehearsing: more than ${REHEARSAL_WINDOW / 60_000} minutes from the start time, ${plan.start ?? ""}, so it is set aside.`;
  };

  /** Each page's number of screens, in the deck's order, as the footer counts them. */
  const screenCounts = (state: Presenting): number[] => state.deck?.pages.map((_, index) => screensOf(state, index)) ?? [];

  /**
   * The section bar for the slide on show. The section shown is the slide's own, so going back to
   * an earlier section for a question shows where that slide is; the pace is shown only on a slide
   * of the section the lecture is in (the furthest reached), since that is the section whose time
   * left it is worked out from.
   */
  const fillSectionBar = (state: Presenting, plan: TimingPlan, lecture: { section: number; left: number } | undefined): void => {
    const pages = state.deck?.pages ?? [];
    const page = state.at.page;
    const section = sectionOf(plan, pages, page);
    const at = sectionBar(plan, pages, screenCounts(state), section, page, shownScreen);
    // Whether it shows depends only on the page on show and the plan, both settled before `show`
    // fits the slide to the room left under it, since `show` fills the bar first.
    sectionRow.hidden = at === undefined;
    if (at === undefined) return;
    sectionWhere.replaceChildren(
      element("span", "section-title", at.name),
      element("span", undefined, ` · slide ${at.current} · ${at.first === at.last ? at.first : `${at.first}–${at.last}`}`),
    );
    sectionWhere.title = at.name;
    const count = Math.max(1, at.last - at.first + 1);
    sectionDone.style.width = `${at.done * 100}%`;
    const titleOf = (name: string): DemoInfo | undefined => state.demos.find((demo) => demo.name === name);
    sectionMarks.replaceChildren(
      ...at.marks.map((mark) => {
        // Over the mark's slide, as wide as one slide of the section, so it lines up with the fill.
        const made = element("span", "section-mark");
        made.dataset.kind = mark.kind;
        made.style.left = `${((mark.slide - at.first) / count) * 100}%`;
        made.style.width = `${100 / count}%`;
        const demo = titleOf(mark.name);
        made.title = `Demo on slide ${mark.slide}: ${demo?.title ?? mark.name}${demo?.minutes === undefined ? "" : `, ${demoMinutes(demo.minutes)}`}`;
        made.classList.toggle("passed", mark.page < page);
        return made;
      }),
    );
    const next = lecture !== undefined && lecture.section === section ? pace(at, page, lecture.left, (name) => titleOf(name)?.minutes) : undefined;
    const said = next === undefined ? undefined : paceText(next);
    // Without a length, a demo still to come is only pointed at: nothing can be worked out from it.
    const coming = at.marks.find((mark) => mark.page >= page);
    sectionPace.textContent = said?.text ?? (coming === undefined ? "" : coming.page === page ? "Demo on this slide" : `Demo on slide ${coming.slide}`);
    sectionPace.classList.toggle("warning", said?.warning === true);
    sectionPace.classList.toggle("quiet", said === undefined);
  };

  const fillPlan = (state: Presenting, plan: TimingPlan, reached: (number | undefined)[], now: number): void => {
    const rows = planRows(plan, reached, now);
    const counts = screenCounts(state);
    const total = plan.sections.reduce((sum, section) => sum + section.minutes, 0);
    const end = rows[0]?.plannedStart === undefined ? undefined : rows[0].plannedStart + total * 60_000;
    const list = element("ol", "plan-rows");
    /** The section's demos, with their minutes when their demo.toml gives them: "demo, 6 min". */
    const demosIn = (index: number): string =>
      (sectionSpan(plan, state.deck?.pages ?? [], counts, index)?.marks ?? [])
        .map((mark) => {
          const minutes = state.demos.find((demo) => demo.name === mark.name)?.minutes;
          return minutes === undefined ? "demo" : `demo, ${demoMinutes(minutes)}`;
        })
        .join(" · ");
    for (const [index, row] of rows.entries()) {
      // "plan-done", not "done": the progress bar's fill is already `.done` in view.css.
      const item = element("li", `plan-${row.state}`);
      item.append(
        element("span", "plan-mark", row.state === "done" ? "✓" : row.state === "now" ? "▸" : ""),
        element("span", "plan-name", row.name),
        element("span", "plan-demo", demosIn(index)),
        element("span", "plan-minutes", `${row.minutes} min`),
        // Its planned start as a time of day once that is known, before then minutes from the start.
        element("span", "plan-start", row.plannedStart === undefined ? `+${row.after} min` : clockTime(row.plannedStart)),
      );
      const took = element("span", "plan-took", row.took === undefined ? "" : row.state === "done" ? `took ${duration(row.took)}` : `${duration(row.took)} so far`);
      // Took longer than planned, past the allowance: the same warning colour as the bar.
      if (row.took !== undefined && row.took >= row.minutes * 60_000 + ALLOWANCE) took.classList.add("long");
      item.append(took);
      list.append(item);
    }
    planPanel.replaceChildren(
      element("div", "label", "Timing plan"),
      list,
      element("div", "plan-total", `${total} min planned${end === undefined ? ", from the first section's page" : `, ending ${clockTime(end)}`}.${rehearsalNote(plan, reached)} T goes back to the next screen.`),
    );
  };

  const tick = (state: Presenting): void => {
    elapsedValue.textContent = elapsed(state.started);
    clockValue.textContent = clock();
    tickPlan(state);
    live.classList.toggle("blanked", state.blank);
    liveText.textContent = state.blank ? "Screen blanked" : "On projector";
    const clip = state.video === undefined || state.demo !== undefined ? undefined : video.current();
    clipLine.hidden = clip === undefined;
    clipLine.textContent = clip === undefined ? "" : `${clipTime(clip.at)} of ${clipTime(clip.length)}${clip.paused ? " · paused" : ""}`;
  };

  /** The demo's terminal where the slide was, as the room sees it, scaled to the pane. */
  const placeTerminal = (): void => {
    const room = screenRoom();
    Object.assign(controls.terminal.root.style, { width: `${room.width}px`, height: `${room.height}px` });
    if (controls.terminal.root.parentElement !== currentScreen) currentScreen.replaceChildren(controls.terminal.root);
    controls.terminal.layout();
  };

  return {
    root,
    screen: currentScreen,
    tick,
    onEnd: (handler) => endButton.addEventListener("click", handler),
    demos: fillDemos,
    placeTerminal,
    // Two fifths of the pane at a time: enough to move on, while the line read last stays in sight.
    scrollNotes: (direction) => notes.scrollBy({ top: direction * Math.max(80, notes.clientHeight * 0.4), behavior: "smooth" }),
    togglePlan: () => {
      planShown = !planShown;
    },
    planShown: () => planShown,
    async show(state, now) {
      const deck = state.deck;
      if (deck === undefined) return;
      title.textContent = deck.title;
      shownScreen = now.screen;
      // The section of the page on show is reached now, if it had not been already (timing.ts).
      // Recorded on every show, before a demo or video returns early, so a section first reached
      // with a demo on show is still timed from then.
      if (deck.timing !== undefined) {
        const plan = deck.timing;
        const reached = arrive(reachedIn(plan, state), sectionOf(plan, deck.pages, state.at.page), Date.now());
        plan.sections.forEach((section, index) => {
          const at = reached[index];
          if (at !== undefined && !state.reached.has(section.from)) state.reached.set(section.from, at);
        });
      }
      const planOn = planShown && deck.timing !== undefined;
      planPanel.hidden = !planOn;
      nextLabel.hidden = planOn;
      nextScreen.hidden = planOn;
      moveKeys = deck.timing === undefined ? BASE_MOVE_KEYS : [...BASE_MOVE_KEYS, ["T", planOn ? "Next screen" : "Timing plan"]];
      const planProblems = deck.timing === undefined ? (deck.timingProblems ?? []) : [];
      planMistakes.hidden = planProblems.length === 0;
      planMistakes.replaceChildren(
        element("div", "label", "The timing plan has a mistake"),
        ...planProblems.map((problem) => element("div", "demo-why", problem)),
        element("div", "demo-why", "No timing is shown until it is fixed."),
      );
      const warnings = deck.themeWarnings ?? [];
      themeMistakes.hidden = warnings.length === 0;
      themeMistakes.replaceChildren(
        element("div", "label", warnings.length === 1 ? "The theme has a mistake" : `The theme has ${warnings.length} mistakes`),
        ...warnings.map((warning) => element("div", "demo-why", warning)),
        element("div", "demo-why", "Each uses its default until it is fixed."),
      );
      tick(state);
      fillDemos(state);
      if (state.demo !== undefined) {
        placeTerminal();
        counted.textContent = `Demo · ${state.demos.find((demo) => demo.name === state.demo)?.title ?? state.demo}`;
        where.textContent = `in place of page ${state.at.page + 1}`;
        return;
      }
      if (state.video !== undefined) {
        // The video where the slide was, as the room sees it. Put in once and left: YouTube's
        // player starts again from the beginning if it is moved (clips.ts).
        const room = screenRoom();
        Object.assign(video.root.style, { width: `${room.width}px`, height: `${room.height}px` });
        if (video.root.parentElement !== currentScreen) currentScreen.replaceChildren(video.root);
        const which = state.videos.indexOf(state.video);
        counted.textContent = state.videos.length > 1 && which !== -1 ? `Video ${which + 1} of ${state.videos.length}` : "Video";
        where.textContent = `in place of page ${state.at.page + 1}`;
        return;
      }

      // As large as the pane holds, with room left below it for the progress line and bar, which
      // sit right under the screen, as the design draws them.
      const room = screenRoom();
      currentScreen.replaceChildren(framed(now.canvas, room));
      const total = deck.pages.reduce((sum, _, index) => sum + screensOf(state, index), 0);
      const number = screensBefore(state, state.at.page) + now.screen + 1;
      counted.textContent = `Screen ${number} of ${total}`;
      where.textContent =
        `page ${state.at.page + 1} · screen ${now.screen + 1} of ${now.screens}` +
        (state.at.build === undefined || state.builds === 0 ? "" : ` · bullet ${state.at.build} of ${state.builds}`);
      done.style.width = `${total === 0 ? 0 : (number / total) * 100}%`;

      // What the next press shows: this screen with one more bullet, or the next screen as it arrives.
      const next = nextStep(state, { ...state.at, screen: now.screen });
      const drawn = next === undefined ? undefined : await drawPosition(state, next);
      if (next !== undefined && drawn !== undefined) applyBuilds(state, drawn, { ...next, screen: drawn.screen });
      if (next === undefined) {
        nextWhat.textContent = "the end of the deck";
        nextScreen.replaceChildren();
      } else if (drawn === undefined) {
        nextWhat.textContent = "";
        nextScreen.replaceChildren();
      } else {
        nextWhat.textContent =
          next.page === state.at.page && drawn.screen === now.screen
            ? `bullet ${next.build ?? 0} of ${state.builds}`
            : next.page === state.at.page
              ? `${next.page + 1}.${drawn.screen + 1} · same page, continued`
              : `${next.page + 1} · ${drawn.parsed.title?.text ?? drawn.page.page}`;
        // Warned a slide ahead, so the presenter can set up the move to the terminal.
        if (next.page !== state.at.page && demosOnPage(state, next.page).length > 0) nextWhat.append(element("span", "next-demo", "has a demo"));
        // Not while the plan is in its place: hidden, the pane has no size to fit the screen to.
        if (!planOn) nextScreen.replaceChildren(framed(drawn.canvas, { width: nextScreen.clientWidth, height: nextScreen.clientHeight }));
      }

      // The cues and notes as written, bold, lists, quotes and code kept (notes.ts).
      const cueItems = notesItems(now.parsed, "cues");
      const noteItems = notesItems(now.parsed, "notes");
      // A new page's notes start at their top; the screens of one page share its notes, and keep the place.
      if (notesPage !== now.page.page) {
        notesPage = now.page.page;
        notes.scrollTop = 0;
      }
      cues.hidden = cueItems.length === 0;
      if (cueItems.length === 0) cuesText.replaceChildren();
      else drawNotes(cuesText, cueItems);
      // A page with cues but no notes says nothing about missing notes: the pane is not empty.
      if (noteItems.length > 0) drawNotes(notesText, noteItems);
      else notesText.replaceChildren(...(cueItems.length === 0 ? [element("p", "none", "No notes for this page.")] : []));
      const from = [...(cueItems.length > 0 ? ["::: cues"] : []), ...(noteItems.length > 0 ? ["::: notes"] : [])];
      notesFrom.textContent =
        from.length === 0
          ? "Write them in a ::: notes box on the page, or prompts for you alone in a ::: cues box."
          : `From ${from.join(" and ")} in pages/${now.page.page}.md. Never shown on the projector${cueItems.length > 0 ? "; cues are never printed either" : ""}.`;
      // The presenter view never blanks: the presenter still needs to see where they are.
      root.classList.toggle("blanked", state.blank);
    },
  };
}
