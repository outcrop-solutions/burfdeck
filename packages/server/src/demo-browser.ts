// The demo browser: Google Chrome, opened by a demo's browser step (`open = "https://…"` in its
// demo.toml), to show the room a web page, such as the repository a demo has just made on GitHub
// (summary, section 11, "Demos").
//
// Why Chrome itself, and not a page inside burfdeck's own window: the presenter wants to be logged
// in already, and a browser built into an Electron app is a separate browser with no logins. Some
// sites (Google's) also refuse to sign in inside one. So this starts the real Chrome.
//
// Why a profile of its own, not the presenter's everyday Chrome: when Chrome is already running
// with a profile, starting it again with that profile only hands the address to the running Chrome,
// which opens an ordinary tab, not a full-screen window. And since Chrome 136, Chrome refuses to be
// steered by another program on the everyday profile, for safety. So the demo browser keeps its own
// profile, in burfdeck's settings folder: the presenter signs in to GitHub there once, and it stays
// signed in from lecture to lecture. The class never sees their own history, tabs or accounts.
//
// Where it opens: full screen (Chrome's kiosk mode, with no tabs or address bar) on the
// presenter's own screen, over the presenter view, so they can drive it without turning to the
// projector. The room sees a live copy in place of the demo's terminal: Chrome sends a picture of
// the page every time it changes, and the windows draw it, with a dot where the presenter's mouse
// is. On a Wayland desktop Chrome is started under XWayland, as burfdeck's presenting windows are,
// because Wayland ignores where a program asks to put its window.
//
// How it is steered: Chrome's DevTools protocol, over a pipe between the two programs rather than
// a network port. A port would let any program on the computer steer a browser signed in to the
// presenter's GitHub account; a pipe is open to burfdeck alone.
//
// Ctrl ] in the browser comes back to the demo, as it does from the terminal to the slide: a small
// script in each page Chrome shows tells burfdeck of it, and of where the mouse is. The same script
// keeps Page Down, Page Up and Enter from the page and tells burfdeck of them too, so the presenter
// steps through the demo and runs its steps from Chrome as from the terminal (the script, below,
// says why and which keys). A second script
// in each page is the layer burfdeck draws a demo's marks and the phone's pointer in (page-layer.ts),
// so the presenter's Chrome and the room's copy of it show them alike.
//
// Coming back to the terminal leaves Chrome running rather than closing it. Some demos have an
// agent in the terminal working on a page the browser has open: Claude Code changing a design in
// Penpot, which it can reach only through a Penpot tab connected to it. Closing Chrome ended that
// connection, and the next browser step opened a fresh Chrome that had to be connected again in
// front of the room. So Chrome stays as it is, full screen, with its page, scroll position and
// scripts as they were, and the presenter view comes back over it (view/present.ts restores the
// presenter view, which minimised itself to show Chrome). Chrome is not minimised: asked to, a
// full-screen Chrome stayed over the presenter view on KDE Plasma, and whether a desktop will
// minimise a full-screen window is the desktop's choice, while burfdeck's own window is burfdeck's.
// A covered page would normally be slowed down by Chrome, its timers held back, until a
// connection's heartbeat went stale and the site counted the tab as gone; three switches when
// Chrome starts keep it running at full speed.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { PAGE_LAYER } from "./page-layer.js";

/** Where on the desktop a screen is, in the desktop's coordinates. */
export interface ScreenPlace {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A demo key pressed in the page: Page Down, Page Up or Enter. */
export type StepKey = "next" | "previous" | "run";

/** What the demo browser tells whoever opened it. */
export interface DemoBrowserEvents {
  /** A new picture of the page on show: a JPEG, as base64, and its size in pixels. */
  frame(data: string, width: number, height: number): void;
  /** Where the mouse is over the page, from 0 to 1 across and down; undefined when it left. */
  pointer(at: { x: number; y: number } | undefined): void;
  /** Ctrl ] was pressed in the browser: back to the demo's terminal. */
  back(): void;
  /**
   * Page Down (`next`), Page Up (`previous`) or Enter (`run`) was pressed alone in the page, and
   * kept from it: do what the key does on the demo's terminal. Only when `stepKeys` is set.
   */
  step(key: StepKey): void;
  /** The browser closed, by itself, by Alt F4, or because it was told to. */
  closed(): void;
}

export interface DemoBrowserOptions {
  /** The Chrome program. */
  executable: string;
  /** The folder Chrome keeps the demo browser's profile in: its logins. */
  profile: string;
  /** Full screen with no tabs or address bar, for showing; false is an ordinary window, for signing in. */
  kiosk: boolean;
  /** The screen to open on; Chrome's own choice when not given. */
  screen?: ScreenPlace | undefined;
  /** The largest picture sent of the page: the room's screen. */
  frameSize?: { width: number; height: number };
  /** With no window at all, for the tests. */
  headless?: boolean;
  /**
   * Whether Page Down, Page Up and Enter drive the demo rather than the page (`step` in the
   * events): true for a browser showing a demo's page, false (the default) for the browser opened
   * to sign in, where Enter has to reach the sign-in form.
   */
  stepKeys?: boolean;
}

/** The programs tried, in order, for the demo browser, when BURFDECK_BROWSER does not name one. */
const CHROMES = ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"];

/**
 * The demo browser's program: BURFDECK_BROWSER if set, or the first of Google Chrome and Chromium
 * found on the path. Undefined when there is none.
 */
export function findChrome(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = environment.BURFDECK_BROWSER;
  if (named !== undefined && named !== "") return named;
  for (const folder of (environment.PATH ?? "").split(":")) {
    if (folder === "") continue;
    for (const name of CHROMES) if (existsSync(join(folder, name))) return join(folder, name);
  }
  return undefined;
}

/**
 * The script put in every page the demo browser shows. It tells burfdeck where the mouse is (at
 * most once a frame), that it left the page, and Ctrl ], through a function Chrome gives the page
 * for this, `__burfdeck`. It runs again in each new page, so it guards against running twice in one.
 *
 * With `stepKeys`, it also keeps Page Down, Page Up and Enter from the page and tells burfdeck,
 * which steps the demo on, back, or runs the step on show, as the same keys do on the terminal.
 * Before, every key but Ctrl ] was the page's, so that a page's forms and buttons worked as usual;
 * but Page Down then scrolled the page instead of moving to the next step, and marking the page
 * meant Ctrl ] back to the terminal, Page Down there, and Enter to bring the page back marked. A
 * presenter's clicker sends Page Down and Page Up too. A form that needs Enter is clicked instead
 * (issue 266).
 *
 * Only the keys pressed alone are taken. Shift with a Page key is left to the page, as it scrolls
 * the terminal rather than stepping (view/demo-keys.ts), and Shift Enter, Ctrl Enter and Alt Enter
 * are left too, since they mean something else to a page (a new line in a box of text, sending a
 * message). The arrow keys, Space and the wheel still scroll the page. Enter pressed while an input
 * method is still putting a character together (Chinese or Japanese typing, say) is the input
 * method's, not a step. A held key repeats, as it does on the terminal.
 *
 * The listeners are on the window, in the capturing phase, and this script is put in before the
 * page's own, so they hear every key first; stopping the key there keeps it from every listener
 * the page has. The key's release is kept from the page too, for a key whose press was kept, so a
 * page that acts when Enter comes up does not act on a step's Enter. Keys typed in a frame inside
 * the page (an embedded editor) go to that frame and are not seen here.
 */
const watch = (stepKeys: boolean): string => `(() => {
  if (window.__burfdeckWatching) return;
  window.__burfdeckWatching = true;
  const tell = (message) => { try { window.__burfdeck(JSON.stringify(message)); } catch {} };
  const stepKeys = ${stepKeys ? "true" : "false"};
  let queued;
  addEventListener("mousemove", (event) => {
    const first = queued === undefined;
    queued = { at: "pointer", x: event.clientX / innerWidth, y: event.clientY / innerHeight };
    if (first) requestAnimationFrame(() => { tell(queued); queued = undefined; });
  }, { capture: true, passive: true });
  addEventListener("mouseout", (event) => { if (event.relatedTarget === null) tell({ at: "left" }); }, true);
  const kept = new Set();
  const stepKey = (event) => {
    if (!stepKeys || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return undefined;
    if (event.key === "PageDown") return "next";
    if (event.key === "PageUp") return "previous";
    if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) return "run";
    return undefined;
  };
  addEventListener("keydown", (event) => {
    if (event.ctrlKey && event.code === "BracketRight") {
      event.preventDefault();
      event.stopImmediatePropagation();
      tell({ at: "back" });
      return;
    }
    const key = stepKey(event);
    if (key === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    kept.add(event.code);
    tell({ at: "step", key });
  }, true);
  addEventListener("keyup", (event) => {
    if (!kept.delete(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
})();`;

interface Pending {
  done: (result: Record<string, unknown>) => void;
  failed: (error: Error) => void;
}

export class DemoBrowser {
  private child: ChildProcess | undefined;
  private toChrome: Writable | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  /** The page sessions open, oldest first: the last is the one shown to the room. */
  private pages: { targetId: string; sessionId: string }[] = [];
  /**
   * Every tab being watched or about to be, by its id, marked before the wait to attach to it.
   * Chrome reports the tabs it already has as new ones too, as soon as it is asked to report tabs;
   * without this the first tab was watched twice, and everything it said arrived twice.
   */
  private readonly watched = new Map<string, Promise<void>>();
  private exited: Promise<void> | undefined;
  /** Whether the page is out of the room's sight, while the presenter is back in the terminal. */
  private hidden = false;

  constructor(
    private readonly options: DemoBrowserOptions,
    private readonly events: DemoBrowserEvents,
  ) {}

  /** Whether Chrome is running. */
  get running(): boolean {
    return this.child !== undefined;
  }

  /** Whether Chrome is running but hidden, its page kept as it was. */
  get isHidden(): boolean {
    return this.child !== undefined && this.hidden;
  }

  /**
   * Takes the page out of the room's sight, leaving Chrome and its pages running, as they are on
   * the presenter's screen: the presenter is going back to the demo's terminal, and the presenter
   * view comes back over Chrome. The room's copy of the page stops while it is hidden.
   */
  hide(): void {
    if (this.child === undefined) return;
    this.hidden = true;
  }

  /**
   * Shows the page again, on the page it was left on, without loading it again: Chrome is asked to
   * come to the front (the presenter view also steps aside, in case the desktop refuses), and the
   * room is sent a fresh picture of it.
   */
  async show(): Promise<void> {
    if (this.child === undefined) return;
    this.hidden = false;
    const page = this.pages.at(-1);
    if (page === undefined) return;
    await this.call("Page.bringToFront", {}, page.sessionId).catch(() => undefined);
    // Starting the pictures again sends one now, rather than at the page's next change.
    await this.call("Page.stopScreencast", {}, page.sessionId).catch(() => undefined);
    await this.screencast(page.sessionId).catch(() => undefined);
  }

  /** Starts Chrome if it is not running, and shows `url` in it. */
  async open(url: string): Promise<void> {
    if (this.child === undefined) {
      // Chrome is started on the page itself, not on a blank page then sent there. On a blank page
      // Chrome puts the keyboard in its address bar, hidden in kiosk mode, and sending the tab to
      // another page leaves it there: every key went to the hidden bar, so Ctrl ] never reached
      // the page to bring the presenter back, until they clicked in it.
      await this.launch(url);
    } else {
      const page = this.pages.at(-1);
      if (page === undefined) throw new Error("The demo browser opened no page.");
      await this.call("Page.navigate", { url }, page.sessionId);
    }
    if (this.hidden) await this.show();
    const page = this.pages.at(-1);
    if (page !== undefined) await this.call("Page.bringToFront", {}, page.sessionId).catch(() => undefined);
  }

  /** Opens `url` in a new tab beside the open ones, starting Chrome on it if it is not running. */
  async openTab(url: string): Promise<void> {
    if (this.child === undefined) {
      await this.open(url);
      return;
    }
    // The new tab is watched as any tab is, when Chrome reports it.
    await this.call("Target.createTarget", { url });
  }

  /** How many tabs are open and watched. */
  get tabs(): number {
    return this.pages.length;
  }

  /**
   * Runs `expression` in the page on show (the tab shown to the room), waiting for it when it gives
   * a promise, and answers its value. Throws when the browser is not running, when the expression
   * throws, and when the page goes away before it has answered (a link followed meanwhile).
   */
  async evaluate(expression: string): Promise<unknown> {
    const page = this.pages.at(-1);
    if (page === undefined) throw new Error("The demo browser has no page open.");
    const answer = (await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, page.sessionId)) as {
      result?: { value?: unknown };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (answer.exceptionDetails !== undefined) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text ?? "The page's script failed.");
    return answer.result?.value;
  }

  /** Closes Chrome, and waits for it to end (forcing it after three seconds). */
  async close(): Promise<void> {
    const child = this.child;
    if (child === undefined) return;
    this.call("Browser.close").catch(() => undefined);
    const ended = this.exited ?? Promise.resolve();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    await ended;
    clearTimeout(timer);
  }

  // ───────────────────────────── inside ─────────────────────────────

  private async launch(url: string): Promise<void> {
    await mkdir(this.options.profile, { recursive: true });
    const screen = this.options.screen;
    const args = [
      `--user-data-dir=${this.options.profile}`,
      "--remote-debugging-pipe",
      "--no-first-run",
      "--no-default-browser-check",
      // Chrome closed by force last time would otherwise offer to restore its pages, over the demo.
      "--hide-crash-restore-bubble",
      // A page left running hidden, while the presenter is in the terminal, keeps its timers and
      // its full speed: without these, Chrome slows a hidden or covered page down, and a site's
      // connection to an agent in the terminal goes stale (Penpot reports the tab as suspended).
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      ...(this.options.kiosk ? ["--kiosk"] : []),
      ...(screen === undefined ? [] : [`--window-position=${screen.x},${screen.y}`, `--window-size=${screen.width},${screen.height}`]),
      // Under Wayland a window cannot ask where it goes; under XWayland it can.
      ...(process.env.WAYLAND_DISPLAY !== undefined && process.env.DISPLAY !== undefined && this.options.headless !== true ? ["--ozone-platform=x11"] : []),
      ...(this.options.headless === true ? ["--headless=new"] : []),
      url,
    ];
    // Chrome reads the protocol on its fourth file (3) and writes on its fifth (4).
    const child = spawn(this.options.executable, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], env: chromeEnvironment(process.env) });
    this.child = child;
    this.toChrome = child.stdio[3] as Writable;
    const fromChrome = child.stdio[4] as Readable;
    this.exited = new Promise((done) => {
      child.on("exit", () => done());
      child.on("error", () => done());
    });
    const failedToStart = new Promise<never>((_, failed) => {
      child.on("error", (error) => failed(new Error(`The demo browser could not be started (${this.options.executable}): ${error.message}`)));
    });
    void this.exited.then(() => this.ended());
    let buffered = "";
    fromChrome.on("data", (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      let end: number;
      while ((end = buffered.indexOf("\0")) !== -1) {
        const text = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        this.received(text);
      }
    });
    // Writing to Chrome after it ended is an error on the pipe; the end itself is reported by exit.
    this.toChrome.on("error", () => undefined);
    fromChrome.on("error", () => undefined);

    const ready = async (): Promise<void> => {
      await this.call("Target.setDiscoverTargets", { discover: true });
      const { targetInfos } = (await this.call("Target.getTargets")) as { targetInfos: { targetId: string; type: string }[] };
      const first = targetInfos.find((target) => target.type === "page");
      if (first === undefined) throw new Error("The demo browser opened no page.");
      await this.attach(first.targetId);
    };
    await Promise.race([ready(), failedToStart]);
  }

  /** Starts watching a page: the script in it, and its pictures, which stop for the page before. */
  private attach(targetId: string): Promise<void> {
    let attaching = this.watched.get(targetId);
    if (attaching === undefined) {
      attaching = this.watching(targetId);
      this.watched.set(targetId, attaching);
    }
    return attaching;
  }

  private async watching(targetId: string): Promise<void> {
    const { sessionId } = (await this.call("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    const before = this.pages.at(-1);
    this.pages.push({ targetId, sessionId });
    // The page's hook to burfdeck is given to each page only once the runtime is switched on.
    await this.call("Runtime.enable", {}, sessionId);
    await this.call("Runtime.addBinding", { name: "__burfdeck" }, sessionId);
    await this.call("Page.enable", {}, sessionId);
    const watching = watch(this.options.stepKeys === true);
    await this.call("Page.addScriptToEvaluateOnNewDocument", { source: watching }, sessionId);
    await this.call("Runtime.evaluate", { expression: watching }, sessionId).catch(() => undefined);
    // The layer marks are drawn in: in every page this tab goes to from now on, and in this one.
    await this.call("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_LAYER }, sessionId);
    await this.call("Runtime.evaluate", { expression: PAGE_LAYER }, sessionId).catch(() => undefined);
    if (before !== undefined) await this.call("Page.stopScreencast", {}, before.sessionId).catch(() => undefined);
    await this.screencast(sessionId);
  }

  private async screencast(sessionId: string): Promise<void> {
    const size = this.options.frameSize ?? { width: 1920, height: 1080 };
    await this.call("Page.startScreencast", { format: "jpeg", quality: 80, maxWidth: size.width, maxHeight: size.height }, sessionId);
  }

  /** A message from Chrome: the answer to a call, or something that happened. */
  private received(text: string): void {
    let message: { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
    try {
      message = JSON.parse(text) as typeof message;
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error !== undefined) pending?.failed(new Error(message.error.message));
      else pending?.done(message.result ?? {});
      return;
    }
    const params = message.params ?? {};
    switch (message.method) {
      case "Page.screencastFrame": {
        const metadata = params.metadata as { deviceWidth: number; deviceHeight: number };
        // Only the page shown to the room is drawn; a frame from one being left is dropped, and so
        // is any from a hidden window, while the room sees the terminal.
        if (!this.hidden && message.sessionId === this.pages.at(-1)?.sessionId) this.events.frame(params.data as string, metadata.deviceWidth, metadata.deviceHeight);
        // Chrome sends the next picture only once this one is acknowledged.
        this.call("Page.screencastFrameAck", { sessionId: params.sessionId }, message.sessionId).catch(() => undefined);
        return;
      }
      case "Runtime.bindingCalled": {
        // Only the tab shown to the room says where the mouse is, or presses a key burfdeck acts on.
        if (params.name !== "__burfdeck" || message.sessionId !== this.pages.at(-1)?.sessionId) return;
        let told: { at?: string; x?: number; y?: number; key?: string };
        try {
          told = JSON.parse(params.payload as string) as typeof told;
        } catch {
          return;
        }
        if (told.at === "back") this.events.back();
        else if (told.at === "step" && this.options.stepKeys === true && (told.key === "next" || told.key === "previous" || told.key === "run")) this.events.step(told.key);
        else if (told.at === "left") this.events.pointer(undefined);
        else if (told.at === "pointer" && typeof told.x === "number" && typeof told.y === "number") this.events.pointer({ x: told.x, y: told.y });
        return;
      }
      case "Target.targetCreated": {
        // A link opened in a new tab: that tab is what the presenter now sees, so the room does too.
        const info = params.targetInfo as { targetId: string; type: string };
        if (info.type === "page") void this.attach(info.targetId).catch(() => undefined);
        return;
      }
      case "Target.targetDestroyed": {
        const gone = params.targetId as string;
        const wasShown = this.pages.at(-1)?.targetId === gone;
        this.pages = this.pages.filter((page) => page.targetId !== gone);
        this.watched.delete(gone);
        const back = this.pages.at(-1);
        if (wasShown && back !== undefined) void this.screencast(back.sessionId).catch(() => undefined);
        return;
      }
    }
  }

  private call(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const to = this.toChrome;
    if (to === undefined || this.child === undefined) return Promise.reject(new Error("The demo browser is not running."));
    const id = this.nextId++;
    return new Promise((done, failed) => {
      this.pending.set(id, { done, failed });
      to.write(`${JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) })}\0`);
    });
  }

  private ended(): void {
    this.child = undefined;
    this.hidden = false;
    this.toChrome = undefined;
    this.pages = [];
    this.watched.clear();
    for (const pending of this.pending.values()) pending.failed(new Error("The demo browser closed."));
    this.pending.clear();
    this.events.closed();
  }
}

/** The folder the demo browser keeps its profile in: burfdeck's settings folder. */
export function demoBrowserProfile(settings: string): string {
  return join(settings, "demo-browser");
}

/**
 * The environment Chrome gets: this one, less what an AppImage sets for itself. As for the editor
 * panel's nvim (apps/desktop/src/terminal.ts), an AppImage points the library search path into its
 * own folder, and Chrome started with it would load burfdeck's libraries instead of its own.
 */
export function chromeEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = environment.APPDIR;
  if (own === undefined) return environment;
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined || ["APPDIR", "APPIMAGE", "ARGV0", "OWD"].includes(name)) continue;
    if (name === "LD_LIBRARY_PATH" || name === "PATH" || name === "XDG_DATA_DIRS") {
      const kept = value.split(":").filter((part) => part !== "" && !part.startsWith(own));
      if (kept.length > 0) cleaned[name] = kept.join(":");
      continue;
    }
    cleaned[name] = value;
  }
  return cleaned;
}
