// A deck's live demos (summary, section 11, "Demos"): each one a Docker image built from a folder
// in the deck's demos/, shown as a terminal in place of the slide while presenting.
//
// The problem they solve: a demo used to mean leaving the slides for the desktop, setting the
// machine up in front of the room, closing windows that showed private things, and copying
// commands out of a notepad. Here the demo's code lives beside the pages, runs in a container
// that shares nothing with the author's computer, and its commands are typed onto the input line
// by the app, one step at a time, for the presenter to run with Enter.
//
// Why the server holds the terminals, and not the presenting windows: the server runs as long as
// the app does, so a demo's session survives leaving it and coming back, and even the end of one
// presentation and the start of the next. And there are two presenting windows, the audience's and
// the presenter view, which must show one terminal and agree on which step is next; one copy here
// is what both draw.
//
// Docker is used through its command line, which every Docker install has, rather than its
// network interface, which would mean a client library for little gain. The terminal is
// `docker exec -it`, which needs a real terminal to talk to, so it runs in node-pty, as the editor
// panel's nvim does (apps/desktop/src/terminal.ts).
//
// What happens when:
//
//   Setup (the window)   every demo's image is built from its folder, labelled with a fingerprint
//                        of the folder's files. This is the step that may download a base image,
//                        so it is done before the lecture; presenting itself never needs the
//                        network. Then the demos' questions are asked (`[[ask]]`, such as where
//                        the presenter's SSH key is), only those never answered on this computer
//                        or whose answer no longer works, and a fresh container is started for
//                        each demo, with the files named shown inside it. Its own setup commands
//                        (`[[setup]]`) then run in a terminal the presenter can type in, to log in
//                        or unlock a key; then its cleanup commands, so whatever a rehearsal
//                        left on GitHub is gone before the lecture; and last its prepare commands
//                        (`[[prepare]]`), which stand up what the demo works on, such as a
//                        repository with its issues, in the same terminal.
//   D (presenting)       the demo's container is started if it is not running (its image is
//                        already on the computer, so this needs no network), and a shell is
//                        opened in it. The first time, its first step is put on the input line.
//   Enter on a browser   the demo browser (demo-browser.ts) opens the step's page on the
//   step                 presenter's screen, and the room sees a copy of it.
//   Enter on a mark      a `mark-page` step, or a `mark` step while the browser is on show, marks
//   step                 the part of the page it names, in the page itself (page-layer.ts). Marks
//                        add up until a step of another kind runs or the demo is left. A `mark`
//                        step while the terminal is on show is drawn on it by both presenting
//                        windows, on its text in the last command's output (terminal-marks.ts);
//                        those add up until the next command runs or the demo is left.
//   Ctrl ] in the        back to the demo's terminal. The browser is hidden, not closed: its page
//   browser              goes on running as it was, for an agent in the terminal that works
//                        through it. Ctrl Shift B, or a `show-browser` step, shows it again.
//                        It closes at Alt F4, at Reset, when presenting ends, when another demo
//                        opens a page, and when burfdeck closes.
//   Reset                the cleanup commands run, the container is thrown away, a fresh one is
//                        started from the image, and the setup and prepare commands run again.
//   The app closing      the cleanup commands run in every demo that was shown, and every
//                        container this server started or opened is removed: `--rm` and
//                        `docker rm -f`, so nothing of a demo is left behind, inside Docker or out.
//
// Why cleanup runs at Setup and Reset as well as at the end: the end may never come. burfdeck may
// crash, or the laptop's battery die, and then a repository a demo made would still be on GitHub
// at the next rehearsal, where `gh repo create` fails in front of the room. Cleaning up first is
// what makes that impossible. It does not run when presenting ends: Esc in the middle of a lecture
// must not delete what the rest of the lecture needs.
//
// Why prepare commands are a list of their own, and not more setup commands: at Setup the cleanup
// runs after the setup commands (it needs their login), so a repository made in a setup command
// was deleted straight away; and Reset runs the two the other way round. Prepare runs after both,
// at Setup and at Reset alike, so what it makes is there when the lecture starts.
//
// The answers to the demos' questions are kept on this computer (demo-answers.json in burfdeck's
// settings folder), never in the deck: they are about the presenter's computer, not the lecture,
// and the deck's files go into git.
//
// A container runs the image's own command, kept alive by a terminal of its own (`docker run -dit`),
// so a Dockerfile can start a service there (a web server the demo talks to) and the shell the
// presenter types in is a second program beside it.
import { MARKS_DEFAULTS, readDemo, type Demo, type DemoAsk, type DemoCommand, type DemoStep, type Marks } from "@burfdeck/format";
import type { DemoInfo, DemoQuestion, PointerAt, PointerStyle, ScreenPlace, ServerMessage } from "@burfdeck/desktop/protocol";
import { execFile, spawn as spawnChild } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { spawn, type IPty } from "node-pty";
import { DemoBrowser, demoBrowserProfile, findChrome } from "./demo-browser.js";
import { clearPageDrawing, clearPageMarks, markOnPage, pageMarkLook, pagePointerLook, pointerExpression, type PagePointerLook } from "./page-layer.js";
import { TerminalMarks } from "./terminal-marks.js";

/** Whoever is told about the demos: the server's connections. */
export interface DemoClients<Client> {
  send(client: Client, message: ServerMessage): void;
  broadcast(message: ServerMessage): void;
  /**
   * Page Down, Page Up or Enter was pressed in the demo browser while it was on show for a demo:
   * press the same key in a presenting window, as the phone remote's step keys are pressed. The
   * presenter view (or the slides' window, with none) knows the step on the input line and moves
   * it on there, then sends the step or the Enter here as it does for a key pressed in it, so the
   * presenter view, the room's window and the phone all follow. Stepping here directly would leave
   * the presenter view counting from the step before. Without it (some tests), the keys do nothing.
   */
  press?(action: "demo-next-step" | "demo-previous-step" | "demo-run-step"): void;
}

export interface DemoRoomOptions {
  /** The deck's folder; its demos are in `demos/` there. */
  deck: string;
  /** The Docker command; "docker" unless given (a test may name a stand-in). */
  docker?: string;
  /**
   * burfdeck's settings folder on this computer, where the answers to demos' questions and the
   * demo browser's profile are kept: $XDG_CONFIG_HOME/burfdeck (~/.config/burfdeck) unless given.
   */
  settings?: string;
  /** The demo browser: its program (Chrome, found on the path, unless given), and, for the tests, no window. */
  browser?: { executable?: string; headless?: boolean };
  /**
   * The deck's pages, as they are now, so a step naming a page the deck does not have is reported.
   * A function, since pages are added and renamed while the server runs.
   */
  pages?: () => readonly string[];
  /**
   * How the deck's theme draws marks (`marksFor`), as it is now: a function, since the theme can
   * be edited, or another named, while the server runs. The burfdeck design's look unless given.
   */
  marks?: () => Marks;
}

/** burfdeck's settings folder, as the XDG convention puts it. */
export function settingsFolder(environment: NodeJS.ProcessEnv = process.env): string {
  const base = environment.XDG_CONFIG_HOME !== undefined && environment.XDG_CONFIG_HOME !== "" ? environment.XDG_CONFIG_HOME : join(homedir(), ".config");
  return join(base, "burfdeck");
}

/** Answers kept, by deck folder, then demo, then question (`askKey`). */
type Answers = Record<string, Record<string, Record<string, string>>>;

/** What tells a demo's questions apart: the path its file is shown at, or its variable's name. */
const askKey = (ask: DemoAsk): string => ask.mount ?? `$${ask.env ?? ""}`;

/** An answer naming a file, with a leading ~/ made the home folder. */
const expandHome = (answer: string): string => (answer === "~" ? homedir() : answer.startsWith("~/") ? join(homedir(), answer.slice(2)) : answer);

/** How long a cleanup command may take before it is given up on: at Setup and Reset, and as burfdeck closes. */
const CLEANUP_TIMEOUT = 60_000;
const CLEANUP_TIMEOUT_CLOSING = 30_000;

/** One demo's folder, read. */
interface DemoFolder {
  name: string;
  folder: string;
  demo?: Demo;
  problems: string[];
}

/** A shell open in a demo's container, with what it has written, for a window that opens it later. */
interface Session {
  pty: IPty;
  /** Everything it has written, up to the last MAX_BACKLOG characters. */
  backlog: string;
  cols: number;
  rows: number;
  /** Whether the shell has asked for pasted text to be marked (bracketed paste), as bash does. */
  bracketed: boolean;
  /** Set once the shell has written something: its prompt is up, so a step can be typed. */
  started: Promise<void>;
}

/** How much a terminal's output is kept for replaying to a window that opens it later. */
const MAX_BACKLOG = 400_000;
/** The label every burfdeck image carries: the fingerprint of the folder it was built from. */
const SOURCE_LABEL = "burfdeck.source";
/** The label every burfdeck container carries: the deck it belongs to, so they can be found. */
const DECK_LABEL = "burfdeck.deck";

/** The result of a command: its exit code and what it wrote. */
interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * A deck's demos, their images and containers, and their terminals. `Client` is whatever the
 * server sends messages to (a WebSocket), kept abstract so this file needs no network.
 */
export class DemoRoom<Client> {
  private readonly deckFolder: string;
  private readonly docker: string;
  /** A short, stable id for the deck, from its folder: two decks' demos never share a container. */
  private readonly deckId: string;
  private folders: DemoFolder[] = [];
  /** Each demo's state, by name, as last worked out. */
  private states = new Map<string, Pick<DemoInfo, "state" | "detail">>();
  private readonly steps = new Map<string, number>();
  /**
   * The steps the presenter has run, by demo: Enter pressed with the step on the input line. Kept
   * apart from the step on the line, which moves back and forth with Page Up and Page Down, so the
   * presenter view can say when a slide's steps have really all been run, not just stepped past.
   */
  private readonly ran = new Map<string, Set<number>>();
  /**
   * Whether each mark step found what it marks when it last ran, by demo and then by the step's
   * index: false when the room saw nothing, which the presenter view (and a phone) says beside the
   * step. Absent for a mark step not run yet.
   */
  private readonly found = new Map<string, Map<number, boolean>>();
  /** Where each demo's last command started, and the marks on its terminal (terminal-marks.ts). */
  private readonly terminalMarks = new TerminalMarks(
    (name, message) => this.toWatchers(name, message),
    (name) => this.foundIn(name),
    () => this.clients.broadcast(this.message()),
  );
  private readonly sessions = new Map<string, Session>();
  /**
   * The shells being started, by demo. The audience's window and the presenter view ask for a demo
   * at the same moment; without this each started a shell of its own in the one container, both
   * wrote to both windows, and each typed the first step.
   */
  private readonly starting = new Map<string, Promise<Session>>();
  private readonly watchers = new Map<string, Set<Client>>();
  /** The containers this server started or opened, removed when it closes. */
  private readonly used = new Set<string>();
  /** Whether something was typed on a demo's input line since its step was put there. */
  private readonly touched = new Map<string, boolean>();
  /** The demos shown since their cleanup last ran: cleaned up when burfdeck closes. */
  private readonly dirty = new Set<string>();
  /** Each presenting window that has shown a demo: which one it is, and its screen. */
  private readonly views = new Map<Client, { role?: "audience" | "presenter"; screen?: ScreenPlace }>();
  /** Setup waiting for the answers to its questions, from the window that started it. */
  private asking?: { client: Client; answered: (answers: { demo: string; key: string; answer: string }[] | undefined) => void };
  private browser?: DemoBrowser;
  /** The setup terminals the presenter stopped, by channel, so their end is reported as stopped, not failed. */
  private readonly stopped = new Set<string>();
  /** The demo whose page the demo browser shows; undefined when it is closed, hidden, or open to sign in. */
  private browsing?: string;
  /** The demo the demo browser was opened for, shown or hidden; undefined when it is closed or open to sign in. */
  private browserFor?: string;
  private readonly settings: string;
  private readonly browserOptions: { executable?: string; headless?: boolean };
  private readonly pages: () => readonly string[];
  private readonly marks: () => Marks;
  private setup?: { state: "running" | "done" | "failed"; log: string[] };
  private settingUp?: Promise<void>;
  private refreshing?: Promise<void>;
  private refreshAgain = false;
  private closed = false;
  private logSoon?: NodeJS.Timeout;

  constructor(
    options: DemoRoomOptions,
    private readonly clients: DemoClients<Client>,
  ) {
    this.deckFolder = options.deck;
    this.docker = options.docker ?? "docker";
    this.settings = options.settings ?? settingsFolder();
    this.browserOptions = options.browser ?? {};
    this.pages = options.pages ?? (() => []);
    this.marks = options.marks ?? (() => MARKS_DEFAULTS);
    this.deckId = createHash("sha256").update(options.deck).digest("hex").slice(0, 10);
  }

  /** The names of the deck's demos with a demo.toml, for the page checks. */
  names(): string[] {
    return this.folders.filter((folder) => folder.demo !== undefined).map((folder) => folder.name);
  }

  /** Whether the deck has any demo folders at all: without, the windows are never told of demos. */
  any(): boolean {
    return this.folders.length > 0;
  }

  /** What the windows are told: every demo and how Setup is going. */
  message(): ServerMessage {
    const demos: DemoInfo[] = this.folders.map((folder) => {
      const state = this.states.get(folder.name) ?? { state: "not-built" as const };
      return {
        name: folder.name,
        title: folder.demo?.title ?? folder.name,
        ...(folder.demo?.minutes === undefined ? {} : { minutes: folder.demo.minutes }),
        network: folder.demo?.network ?? false,
        steps: (folder.demo?.steps ?? []).map(({ run, open, showBrowser, mark, markPage, callout, note, page }, index) => ({
          ...(run === undefined ? {} : { run }),
          ...(open === undefined ? {} : { open }),
          ...(showBrowser === true ? { showBrowser } : {}),
          ...(mark === undefined ? {} : { mark }),
          ...(markPage === undefined ? {} : { markPage }),
          ...(callout === undefined ? {} : { callout }),
          ...(note === undefined ? {} : { note }),
          ...(page === undefined ? {} : { page }),
          ...(this.found.get(folder.name)?.has(index) === true ? { found: this.found.get(folder.name)?.get(index) } : {}),
        })),
        asks: folder.demo?.asks.length ?? 0,
        problems: [...folder.problems, ...this.unknownPages(folder)],
        state: state.state,
        ...(state.detail === undefined ? {} : { detail: state.detail }),
        step: this.steps.get(folder.name) ?? -1,
        ran: [...(this.ran.get(folder.name) ?? [])].sort((a, b) => a - b),
        browsing: this.browsing === folder.name,
        browserOpen: this.browserFor === folder.name,
      };
    });
    return { type: "demos", demos, ...(this.setup === undefined ? {} : { setup: this.setup.state, log: this.setup.log.slice(-12) }) };
  }

  /**
   * A problem for each step naming a page the deck does not have: its steps would never be listed
   * on any slide, which the presenter would only find out in front of the room. Without the deck's
   * pages (a test), nothing is reported.
   */
  private unknownPages(folder: DemoFolder): string[] {
    const pages = this.pages();
    if (pages.length === 0) return [];
    return (folder.demo?.steps ?? [])
      .filter((step) => step.page !== undefined && !pages.includes(step.page))
      .map((step) => `demos/${folder.name}/demo.toml, line ${step.line}: the deck has no page "${step.page ?? ""}", so this slide's steps are never listed. \`page\` is a page's file name without .md, as deck.toml lists it.`);
  }

  /**
   * Reads the deck's demos/ folder again, and works out whether each demo's image is built from
   * its folder as it is now. Called when the server starts and whenever a file in demos/ changes.
   * Resolves once the folders are read; the Docker checks finish in the background and are sent
   * when done, since Docker can take a second or more to answer and the page checks should not
   * wait for it.
   */
  async read(): Promise<void> {
    this.folders = await this.readFolders();
    void this.refresh();
  }

  /** Works out every demo's state again, and sends it. One at a time; a call meanwhile runs once more after. */
  refresh(): Promise<void> {
    if (this.refreshing !== undefined) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    const run = async (): Promise<void> => {
      do {
        this.refreshAgain = false;
        const missing = await this.dockerMissing();
        const states = new Map<string, Pick<DemoInfo, "state" | "detail">>();
        for (const folder of this.folders) {
          const before = this.states.get(folder.name);
          // A build running, or one that failed and has not been tried again, says so until Setup ends.
          if (before?.state === "building" || before?.state === "failed") states.set(folder.name, before);
          else if (missing !== undefined) states.set(folder.name, { state: "no-docker", detail: missing });
          else states.set(folder.name, await this.imageState(folder));
        }
        if (this.closed) return;
        this.states = states;
        this.clients.broadcast(this.message());
      } while (this.refreshAgain);
    };
    this.refreshing = run().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  /**
   * Setup: builds every demo's image, asks the demos' questions, then starts a fresh container for
   * each, throwing away any it had, open shells included, so a rehearsal leaves nothing behind for
   * the lecture; then runs each demo's setup commands, in a terminal sent to `client` (the window
   * that asked), its cleanup commands, and its prepare commands in the same terminal. A demo that
   * fails is reported and the others carry on.
   * Asked again while running, it waits for that one. `ask` asks every question again, answered or
   * not, to change an answer.
   */
  runSetup(client?: Client, ask = false): Promise<void> {
    if (this.settingUp !== undefined) return this.settingUp;
    const run = async (): Promise<void> => {
      this.folders = await this.readFolders();
      this.setup = { state: "running", log: [] };
      const missing = await this.dockerMissing();
      if (missing !== undefined) {
        for (const folder of this.folders) this.states.set(folder.name, { state: "no-docker", detail: missing });
        this.setup = { state: "failed", log: [missing] };
        this.clients.broadcast(this.message());
        return;
      }
      for (const folder of this.folders) this.states.set(folder.name, { state: "building" });
      this.clients.broadcast(this.message());
      let failed = false;
      const fail = (folder: DemoFolder, problem: string): void => {
        failed = true;
        this.states.set(folder.name, { state: "failed", detail: problem });
        this.log(`${folder.name}: ${problem}`);
        this.clients.broadcast(this.message());
      };
      const built: DemoFolder[] = [];
      for (const folder of this.folders) {
        if (this.closed) return;
        const problem = await this.build(folder).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        if (problem === undefined) built.push(folder);
        else fail(folder, problem);
      }
      const unanswered = await this.askQuestions(built, client, ask);
      for (const folder of built) {
        if (this.closed) return;
        if (unanswered.has(folder.name)) {
          fail(folder, "Its questions were not answered, so it was not started.");
          continue;
        }
        // Cleaned up after its setup commands, which log in, and before its prepare commands.
        const problem = await this.startAndSetUp(folder, client, true);
        if (problem !== undefined) {
          fail(folder, problem);
          continue;
        }
        this.states.set(folder.name, { state: "ready" });
        this.clients.broadcast(this.message());
      }
      this.setup = { state: failed ? "failed" : "done", log: this.setup?.log ?? [] };
      this.clients.broadcast(this.message());
    };
    this.settingUp = run().finally(() => {
      this.settingUp = undefined;
    });
    return this.settingUp;
  }

  /** The answers to Setup's questions, from the window it asked; undefined when it cancelled. */
  answer(client: Client, answers: { demo: string; key: string; answer: string }[] | undefined): void {
    if (this.asking?.client !== client) return;
    const asking = this.asking;
    this.asking = undefined;
    asking.answered(answers);
  }

  /**
   * A window shows `name`: it is sent the terminal's output from now on, and what it wrote before.
   * The container is started and a shell opened in it if need be; the first time a demo is shown,
   * its first step is put on the input line.
   */
  async open(
    client: Client,
    name: string,
    size?: { cols?: number | undefined; rows?: number | undefined },
    view?: { role?: "audience" | "presenter" | undefined; screen?: ScreenPlace | undefined },
  ): Promise<void> {
    if (view?.role !== undefined) this.views.set(client, { role: view.role, ...(view.screen === undefined ? {} : { screen: view.screen }) });
    const folder = this.folders.find((each) => each.name === name);
    if (folder?.demo === undefined) throw new Error(`The deck has no demo "${name}" with a demo.toml.`);
    let watchers = this.watchers.get(name);
    if (watchers === undefined) this.watchers.set(name, (watchers = new Set()));
    watchers.add(client);
    const demo = folder.demo;
    let session = this.sessions.get(name);
    if (session === undefined) {
      let start = this.starting.get(name);
      if (start === undefined) {
        start = (async () => {
          const started = await this.startSession(folder, demo, size);
          // A step is typed onto the shell's input line only once its prompt is up.
          if ((this.steps.get(name) ?? -1) === -1 && demo.steps.length > 0) {
            await started.started;
            this.step(name, 0);
          }
          return started;
        })();
        this.starting.set(name, start);
        void start.then(
          () => this.starting.delete(name),
          () => this.starting.delete(name),
        );
      }
      session = await start;
    } else if (size?.cols !== undefined && size.rows !== undefined) {
      this.resize(name, size.cols, size.rows);
    }
    this.clients.send(client, { type: "demo-size", demo: name, cols: session.cols, rows: session.rows });
    // The replay, split where the last command ran, and the marks on show (terminal-marks.ts).
    for (const message of this.terminalMarks.replay(name, session.backlog)) this.clients.send(client, message);
  }

  /** A window no longer shows `name`; with no name, the window has gone. */
  leave(client: Client, name?: string): void {
    for (const [demo, watchers] of this.watchers) if (name === undefined || demo === name) watchers.delete(client);
    // The demo is left: its marks and the phone's lines go from the page, so they are not there
    // when it is shown again.
    if (this.browserFor !== undefined && this.watchers.get(this.browserFor)?.size === 0) {
      void clearPageMarks(this.browser);
      void clearPageDrawing(this.browser);
    }
    if (name !== undefined) {
      // Leaving the demo clears the marks on its terminal, in the windows and here.
      this.terminalMarks.left(name);
      return;
    }
    this.views.delete(client);
    // The window answering Setup's questions closed: Setup carries on as if they were cancelled.
    if (this.asking?.client === client) this.answer(client, undefined);
  }

  input(name: string, data: string): void {
    const session = this.sessions.get(name);
    if (session === undefined) return;
    // Enter with a step on the line runs it. Typing after the step was put there still counts: the
    // presenter may have fixed a typo, or answered the step's own question.
    if (data.includes("\r")) {
      this.markRan(name);
      // A command run clears the page's marks, and the phone's lines: they were about what the
      // page showed before it.
      if (this.browserFor === name) {
        void clearPageMarks(this.browser);
        void clearPageDrawing(this.browser);
      }
      // A command runs: the windows clear their marks, and the next mark looks in what it prints.
      if (!name.endsWith("#setup")) this.terminalMarks.commandRan(name, session.backlog.length);
    }
    this.touched.set(name, true);
    session.pty.write(data);
  }

  /** A presenting window says whether it found mark step `step`'s text on demo `name`'s terminal. */
  markFound(name: string, step: number, found: boolean): void {
    this.terminalMarks.report(name, step, found);
  }

  /** Records the step on a demo's input line as run, and tells the windows when that is news. */
  private markRan(name: string): void {
    const index = this.steps.get(name);
    if (index === undefined || index < 0) return;
    let ran = this.ran.get(name);
    if (ran === undefined) this.ran.set(name, (ran = new Set()));
    if (ran.has(index)) return;
    ran.add(index);
    this.clients.broadcast(this.message());
  }

  /**
   * Enter, on a step that opens a web page: the demo browser opens it; on a `show-browser` step, the
   * demo browser is shown again as it was left. If the presenter has typed on the input line since
   * the step was put there, the Enter is theirs, for the shell.
   */
  async enter(name: string): Promise<void> {
    // Every step run takes the phone's lines off the page, a mark step's too: the presenting
    // windows take theirs away for the same step (view/pointer-layer.ts), so the two never differ.
    if (this.browserFor === name) await clearPageDrawing(this.browser);
    const index = this.steps.get(name) ?? -1;
    const step = this.folders.find((folder) => folder.name === name)?.demo?.steps[index];
    // A mark step (`mark`, `mark-page`) highlights what is already on show, so its Enter is not the
    // shell's: passed on, it would run an empty command and scroll the output being marked. A
    // `mark-page` step, and a `mark` step while the demo browser is on show, mark the page; a
    // `mark` step over the terminal is drawn by the presenting windows (terminal-marks.ts).
    if ((step?.mark !== undefined || step?.markPage !== undefined) && this.touched.get(name) !== true) {
      this.markRan(name);
      if (step.markPage !== undefined || this.browsing === name) await this.markPage(name, index, step);
      else if (step.mark !== undefined) this.terminalMarks.enter(name, index, step.mark, step.callout);
      return;
    }
    if ((step?.open === undefined && step?.showBrowser !== true) || this.touched.get(name) === true) {
      this.input(name, "\r");
      return;
    }
    // A step of another kind clears the page's marks, as a command run does.
    if (this.browserFor === name) await clearPageMarks(this.browser);
    if (step.open !== undefined) {
      this.markRan(name);
      await this.openBrowser(name, step.open);
      return;
    }
    await this.showBrowser(name);
    this.markRan(name);
  }

  /** Whether each of demo `name`'s mark steps found what it marks (`found`), made when first needed. */
  private foundIn(name: string): Map<number, boolean> {
    let found = this.found.get(name);
    if (found === undefined) this.found.set(name, (found = new Map<number, boolean>()));
    return found;
  }

  /**
   * Marks the part of the demo browser's page that mark step `index` names, beside the marks
   * already there, and records whether it was found. With the browser left running behind the
   * terminal (Ctrl ]), it is shown again first, as a `show-browser` step would: the room has to see
   * what is marked, and a presenter at the keyboard can only step from the terminal, since in
   * Chrome the keys are the page's. With no page open for this demo, there is nothing to find.
   */
  private async markPage(name: string, index: number, step: DemoStep): Promise<void> {
    let found = false;
    const browser = this.browser;
    if (browser !== undefined && this.browserFor === name) {
      if (this.browsing !== name) await this.showBrowser(name);
      found = await markOnPage(browser, index, step, pageMarkLook(this.marks()));
    }
    this.foundIn(name).set(index, found);
    this.clients.broadcast(this.message());
  }

  /**
   * Shows demo `name`'s browser again, in place of its terminal, exactly as it was left when the
   * presenter came back to the terminal: same page, same place on it, nothing loaded again. For
   * Ctrl Shift B and `show-browser` steps. Refused when no step of this demo has opened the
   * browser, or it has been closed since, since there is then no page to go back to.
   */
  async showBrowser(name: string): Promise<void> {
    const browser = this.browser;
    if (browser === undefined || this.browserFor !== name) {
      throw new Error("The demo browser is not open for this demo: a step that opens a page (`open`) opens it, and Ctrl ] then leaves it running to come back to.");
    }
    await browser.show();
    this.browsing = name;
    this.clients.broadcast(this.message());
  }

  /**
   * The phone's pointer, about 60 times a second while it is on, with how it looks (`style`, the
   * phone's last choice, or the theme's starting look when it has made none). While the presenting
   * windows show the demo browser's page (`onShow` is the demo they show, and the browser is on show
   * for it rather than its terminal), the dot is drawn in the page itself, which both the presenter's
   * Chrome and the room's copy of it show (page-layer.ts says why there). Otherwise the windows draw
   * it over what they show, and the page is told to hide its dot, once, if it was showing one.
   *
   * Never waited for, and never queued: while one position is on its way into the page, a newer one
   * replaces any still waiting, so a slow page drops positions rather than falling further behind.
   */
  pointer(at: PointerAt, style: PointerStyle | undefined, onShow: string | undefined): void {
    const browser = this.browser;
    const shown = browser?.running === true && !browser.isHidden && this.browsing !== undefined && this.browsing === onShow;
    if (!shown && !this.pointerInPage) return;
    const sent: PointerAt = shown ? at : { kind: "off", stroke: 0, x: 0, y: 0 };
    this.pointerInPage = sent.kind !== "off";
    const waiting = this.pointerWaiting;
    // A position that only moves the dot is replaced by a newer one. A pen's position is a piece of
    // its line, so it is kept, and every one waiting goes into the page together.
    if (sent.kind === "point" && waiting.at(-1)?.kind === "point") waiting.pop();
    waiting.push(sent);
    // A page stuck for seconds would otherwise gather positions without end: past this many, the
    // oldest go, and the line has a straight piece where they were.
    if (waiting.length > 240) waiting.splice(0, waiting.length - 240);
    this.pointerLook = pagePointerLook(this.marks(), style);
    void this.sendPointer();
  }

  /** Whether the page may be showing the pointer's dot: the last position it was sent showed one. */
  private pointerInPage = false;
  /** The positions waiting to go into the page, oldest first, and the look to draw them in. */
  private readonly pointerWaiting: PointerAt[] = [];
  private pointerLook?: PagePointerLook;
  private pointerSending = false;

  /** Sends the waiting pointer positions into the page, all that are waiting at once, until none is. */
  private async sendPointer(): Promise<void> {
    if (this.pointerSending) return;
    this.pointerSending = true;
    try {
      while (this.pointerWaiting.length > 0 && this.pointerLook !== undefined) {
        const next = pointerExpression(this.pointerWaiting.splice(0), this.pointerLook);
        const browser = this.browser;
        if (browser?.running !== true) {
          this.pointerInPage = false;
          break;
        }
        // A page gone meanwhile (a link followed) has no dot to move: the next position goes to the new one.
        await browser.evaluate(next).catch(() => undefined);
      }
    } finally {
      this.pointerSending = false;
    }
  }

  /** The phone's Clear: its lines go from the demo browser's page, if one is open. */
  clearDrawing(): void {
    void clearPageDrawing(this.browser);
  }

  /**
   * Stops a demo's setup commands, when the presenter wants out of the setup terminal: a command
   * waiting for something they cannot give, or a passphrase they do not have to hand. The demo is
   * left not ready, saying so; Setup or Reset runs the commands again.
   */
  stopSetup(channel: string): void {
    const session = channel.endsWith("#setup") ? this.sessions.get(channel) : undefined;
    if (session === undefined) return;
    this.stopped.add(channel);
    session.pty.kill();
  }

  /** Closes the demo browser; the windows show the demo's terminal again. */
  async closeBrowser(): Promise<void> {
    await this.browser?.close();
  }

  /**
   * Opens the demo browser as an ordinary window, for the presenter to sign in to the sites the
   * demos show: once on each computer, since the browser keeps its logins from then on. Nothing
   * about any site is built in: it opens a tab for each site the deck's demos open a page on, in
   * the order they first appear, so the presenter can see they are signed in to every one before
   * the lecture. Each tab is the site's home page, not the step's own page, since a demo's pages
   * (the pull request it makes, say) do not exist until the demo has run. With no such step, a
   * blank page; the address bar is there to go anywhere else.
   */
  async signIn(): Promise<void> {
    const sites = [
      ...new Set(
        this.folders
          .flatMap((folder) => folder.demo?.steps ?? [])
          .flatMap((step) => (step.open === undefined ? [] : [new URL(step.open).origin])),
      ),
    ];
    await this.browser?.close();
    const browser = this.newBrowser(undefined, false);
    await browser.open(sites[0] ?? "about:blank");
    for (const site of sites.slice(1)) await browser.openTab(site);
  }

  resize(name: string, cols: number, rows: number): void {
    const session = this.sessions.get(name);
    if (session === undefined || !(cols > 0 && rows > 0)) return;
    session.cols = Math.floor(cols);
    session.rows = Math.floor(rows);
    session.pty.resize(session.cols, session.rows);
    this.toWatchers(name, { type: "demo-size", demo: name, cols: session.cols, rows: session.rows });
  }

  /**
   * One window showing `name` scrolled its terminal: the others showing it scroll to the same
   * place, so the class reads the lines the presenter is reading. Not sent back to the window that
   * scrolled, which is already there; sending it back could fight a presenter still scrolling.
   */
  scroll(client: Client, name: string, up: number): void {
    if (!Number.isFinite(up)) return;
    const message: ServerMessage = { type: "demo-scroll", demo: name, up: Math.max(0, Math.floor(up)) };
    for (const watcher of this.watchers.get(name) ?? []) if (watcher !== client) this.clients.send(watcher, message);
  }

  /**
   * Puts step `index` on the demo's input line, replacing whatever is there, and never runs it:
   * Enter is always the presenter's. The line is cleared with Ctrl E and Ctrl U (to the line's end,
   * then everything before the cursor), which bash, zsh and Python's prompt all understand, and so
   * does a plain terminal's own line editing, for a shell with none.
   *
   * A step on one line is typed, as the presenter would. A step over several lines is sent as
   * pasted text, when the shell has asked for that (bash does), so its line breaks land on the line
   * rather than pressing Enter. Every step is not pasted because bash draws pasted text highlighted,
   * which the room would see on every step.
   *
   * While the demo browser is on show for this demo, stepping moves what the room sees with it:
   * onto a step that opens a page, the page opens in the same browser at once; onto a command, the
   * browser goes behind the terminal (left running, as Ctrl ] leaves it) with the command on the
   * input line. Without this, a run of pages meant leaving the browser for the terminal, stepping,
   * and opening the browser again for every page, a dozen presses for what the room sees as "next
   * page". Opening a page runs nothing, so stepping still never runs a command: Enter is still the
   * only way a command runs.
   */
  step(name: string, index: number): void {
    const steps = this.folders.find((folder) => folder.name === name)?.demo?.steps ?? [];
    const step = steps[index];
    const session = this.sessions.get(name);
    if (step === undefined || session === undefined) return;
    this.steps.set(name, index);
    this.touched.set(name, false);
    // Moving to another step takes the phone's lines away, as the presenting windows do.
    if (this.browserFor === name) void clearPageDrawing(this.browser);
    // Back to the bottom in every window, where the step is going: a presenter scrolled up to read
    // an earlier output would otherwise not see the step arrive.
    this.toWatchers(name, { type: "demo-scroll", demo: name, up: 0 });
    const browsing = this.browsing === name;
    if (step.run === undefined) {
      // A step that opens a web page leaves the input line empty: Enter opens the page.
      session.pty.write("\x05\x15");
      this.clients.broadcast(this.message());
      if (browsing && step.open !== undefined) {
        const url = step.open;
        // Opened as Enter opens it, so it counts as run.
        this.openBrowser(name, url).then(
          () => this.markRan(name),
          (error: unknown) => this.clients.broadcast({ type: "error", demo: name, message: error instanceof Error ? error.message : String(error) }),
        );
      }
      return;
    }
    if (browsing) {
      this.browser?.hide();
      this.browsing = undefined;
    }
    const text = session.bracketed && step.run.includes("\n") ? `\x1b[200~${step.run}\x1b[201~` : step.run;
    session.pty.write(`\x05\x15${text}`);
    this.clients.broadcast(this.message());
  }

  /**
   * Starts the demo over: its cleanup commands run in the container it has, which is then thrown
   * away, a fresh one started, and its setup and prepare commands run again in a terminal sent to
   * `client`. A window showing it gets a fresh shell, from its first step.
   *
   * With no container running (burfdeck restarted, or the demos were cleaned up), there is nothing
   * to run the cleanup in first, so it runs after the setup commands instead, as at Setup: the
   * prepare commands then never meet what an earlier run left.
   */
  async reset(name: string, client?: Client): Promise<void> {
    const folder = this.folders.find((each) => each.name === name);
    if (folder?.demo === undefined) throw new Error(`The deck has no demo "${name}" with a demo.toml.`);
    const session = this.sessions.get(name);
    const size = session === undefined ? undefined : { cols: session.cols, rows: session.rows };
    if (this.browserFor === name) await this.closeBrowser();
    const running = await this.running(name);
    if (running) await this.cleanUp(folder, CLEANUP_TIMEOUT);
    this.endSession(name);
    this.steps.delete(name);
    this.ran.delete(name);
    this.found.delete(name);
    this.terminalMarks.ended(name);
    const problem = await this.startAndSetUp(folder, client, !running);
    if (problem !== undefined) {
      this.states.set(name, { state: "failed", detail: problem });
      this.clients.broadcast(this.message());
      throw new Error(problem);
    }
    this.states.set(name, { state: "ready" });
    this.clients.broadcast(this.message());
    // Anyone showing it now shows the fresh one, from its first step.
    const watchers = [...(this.watchers.get(name) ?? [])];
    this.watchers.delete(name);
    for (const watcher of watchers) await this.open(watcher, name, size);
  }

  /** Ends every shell and removes every container this server started or opened. */
  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.logSoon);
    if (this.asking !== undefined) this.answer(this.asking.client, undefined);
    // Setup's own commands may be waiting for the presenter (a sign-in, a passphrase), and Setup
    // waits for them. They are ended first: waiting for Setup with them running kept burfdeck from
    // ever closing, holding its port, after the window had gone.
    for (const name of [...this.sessions.keys()]) this.endSession(name);
    await this.settingUp?.catch(() => undefined);
    await this.closeBrowser();
    for (const name of [...this.sessions.keys()]) this.endSession(name);
    // What the demos shown did outside their containers is undone before the containers go.
    for (const name of this.dirty) {
      const folder = this.folders.find((each) => each.name === name);
      if (folder !== undefined && (await this.running(name))) await this.cleanUp(folder, CLEANUP_TIMEOUT_CLOSING);
    }
    if (this.used.size > 0) await this.run(["rm", "-f", ...this.used]);
  }

  /**
   * Undoes now what the demos did outside their containers, as closing burfdeck would: the demo
   * browser closes, every demo's terminal ends, each running demo's cleanup commands run (a
   * repository it made on GitHub deleted), and the containers go. For a presenter who wants the
   * lecture's leftovers gone without closing the app, which was the only way before.
   *
   * The demos stay built. A demo shown afterwards starts a fresh container, but one with setup
   * commands (an unlocked key, a sign-in) refuses until Setup runs them again, as after a restart.
   */
  async cleanUpNow(): Promise<void> {
    if (this.settingUp !== undefined) throw new Error("Setup is running: clean up the demos once it is done.");
    await this.closeBrowser();
    for (const name of [...this.sessions.keys()]) this.endSession(name);
    const cleaned: string[] = [];
    for (const folder of this.folders) {
      if (folder.demo === undefined || !(await this.running(folder.name))) continue;
      if (folder.demo.cleanup.length > 0) cleaned.push(folder.demo.title ?? folder.name);
      await this.cleanUp(folder, CLEANUP_TIMEOUT);
      this.steps.delete(folder.name);
      this.ran.delete(folder.name);
      this.found.delete(folder.name);
    }
    if (this.used.size > 0) await this.run(["rm", "-f", ...this.used]);
    this.used.clear();
    this.clients.broadcast(this.message());
    this.clients.broadcast({ type: "demos-cleaned-up", demos: cleaned });
  }

  // ───────────────────────────── inside ─────────────────────────────

  private image(name: string): string {
    return `burfdeck-demo-${this.deckId}-${name}`;
  }

  private container(name: string): string {
    return `burfdeck-demo-${this.deckId}-${name}`;
  }

  private async readFolders(): Promise<DemoFolder[]> {
    const demos = join(this.deckFolder, "demos");
    if (!existsSync(demos)) return [];
    const entries = await readdir(demos, { withFileTypes: true });
    const folders: DemoFolder[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const folder = join(demos, entry.name);
      const problems: string[] = [];
      const file = join(folder, "demo.toml");
      let demo: Demo | undefined;
      if (!existsSync(file)) problems.push(`demos/${entry.name}/ has no demo.toml, so it is not a demo yet.`);
      else {
        const read = readDemo(await readFile(file, "utf8"), `demos/${entry.name}/demo.toml`);
        demo = read.value;
        for (const problem of read.problems) problems.push(`${problem.file}, line ${problem.line}: ${problem.message}`);
      }
      if (!existsSync(join(folder, "Dockerfile"))) problems.push(`demos/${entry.name}/ has no Dockerfile, so it cannot be built.`);
      folders.push({ name: entry.name, folder, problems, ...(demo === undefined ? {} : { demo }) });
    }
    return folders;
  }

  /** Why Docker cannot be used, or undefined when it can. */
  private async dockerMissing(): Promise<string | undefined> {
    const ran = await this.run(["version", "--format", "{{.Server.Version}}"]);
    if (ran.code === 0) return undefined;
    if (ran.code === 127) return "Demos need Docker, and it is not installed.";
    return `Docker is installed but not answering, so demos cannot run: is it started? (${firstLine(ran.stderr)})`;
  }

  /**
   * A fingerprint of everything in a demo's folder: each file's path and contents. An image keeps
   * the fingerprint it was built from, so a folder changed since is noticed without building.
   */
  private async fingerprint(folder: string): Promise<string> {
    const hash = createHash("sha256");
    const files = (await readdir(folder, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort();
    for (const file of files) {
      hash.update(relative(folder, file).split(sep).join("/"));
      hash.update("\0");
      hash.update(await readFile(file));
      hash.update("\0");
    }
    return hash.digest("hex").slice(0, 16);
  }

  private async imageState(folder: DemoFolder): Promise<Pick<DemoInfo, "state" | "detail">> {
    const ran = await this.run(["image", "inspect", "--format", `{{index .Config.Labels "${SOURCE_LABEL}"}}`, this.image(folder.name)]);
    if (ran.code !== 0) return { state: "not-built" };
    return ran.stdout.trim() === (await this.fingerprint(folder.folder)) ? { state: "ready" } : { state: "changed" };
  }

  /** Builds a demo's image from its folder, with Docker's output in Setup's log. */
  private async build(folder: DemoFolder): Promise<void> {
    if (folder.demo === undefined || !existsSync(join(folder.folder, "Dockerfile"))) throw new Error(folder.problems.join(" "));
    const source = await this.fingerprint(folder.folder);
    this.log(`Building ${folder.name}…`);
    const output: string[] = [];
    const code = await new Promise<number>((done) => {
      const child = spawnChild(this.docker, ["build", "--label", `${SOURCE_LABEL}=${source}`, "--tag", this.image(folder.name), folder.folder], { stdio: ["ignore", "pipe", "pipe"] });
      const take = (chunk: Buffer): void => {
        for (const line of chunk.toString("utf8").split("\n")) {
          if (line.trim() === "") continue;
          output.push(line);
          this.log(line);
        }
      };
      child.stdout.on("data", take);
      child.stderr.on("data", take);
      child.on("error", () => done(127));
      child.on("close", (exit) => done(exit ?? 1));
    });
    if (code !== 0) throw new Error(`Its image could not be built: ${output.slice(-3).join(" ") || "Docker gave no reason."}`);
  }

  /**
   * Removes the demo's container, if it has one, and starts a fresh one from its image. Undefined
   * when it started; otherwise why not.
   */
  private async startFresh(folder: DemoFolder): Promise<string | undefined> {
    this.endSession(folder.name);
    const name = this.container(folder.name);
    await this.run(["rm", "-f", name]);
    this.used.add(name);
    const network = folder.demo?.network === true ? [] : ["--network", "none"];
    // The answers to its questions: each file shown read-only where the demo asked, each text in its variable.
    const kept = (await this.answers())[this.deckFolder]?.[folder.name] ?? {};
    const given: string[] = [];
    for (const ask of folder.demo?.asks ?? []) {
      const answer = kept[askKey(ask)];
      if (answer === undefined) return `It has a question not answered yet ("${ask.question}"): run Setup to answer it.`;
      const problem = answerProblem(ask, answer);
      if (problem !== undefined) return `${problem} Run Setup to answer again.`;
      if (ask.mount !== undefined) given.push("--volume", `${expandHome(answer)}:${ask.mount}:ro`);
      else if (ask.env !== undefined) given.push("--env", `${ask.env}=${answer}`);
    }
    const ran = await this.run(["run", "-dit", "--rm", "--name", name, "--label", `${DECK_LABEL}=${this.deckId}`, ...network, ...given, this.image(folder.name)]);
    if (ran.code !== 0) return `Its container could not be started: ${firstLine(ran.stderr)}`;
    // A container whose command ends at once is gone again: say so, rather than fail on D.
    await new Promise((done) => setTimeout(done, 300));
    if (!(await this.running(folder.name))) return "Its container stopped as soon as it started, because the image's command (CMD) ended. Give the Dockerfile a CMD that keeps running, such as a shell, or leave the base image's.";
    return undefined;
  }

  private async running(name: string): Promise<boolean> {
    const ran = await this.run(["container", "inspect", "--format", "{{.State.Running}}", this.container(name)]);
    return ran.code === 0 && ran.stdout.trim() === "true";
  }

  /** Opens a shell in the demo's container, starting the container first if it is not running. */
  private async startSession(folder: DemoFolder, demo: Demo, size?: { cols?: number | undefined; rows?: number | undefined }): Promise<Session> {
    if (!(await this.running(folder.name))) {
      const built = await this.run(["image", "inspect", "--format", "{{.Id}}", this.image(folder.name)]);
      if (built.code !== 0) throw new Error(`The demo "${folder.name}" is not set up: run Setup before presenting.`);
      // Its setup commands need the presenter at a terminal (a passphrase, a login), which only
      // Setup and Reset give; and its prepare commands stand up what it works on, which only they
      // run, after the cleanup.
      if (demo.setup.length > 0) throw new Error(`The demo "${folder.name}" is not running, and it has setup commands to run first: press Reset, or run Setup.`);
      if (demo.prepare.length > 0) throw new Error(`The demo "${folder.name}" is not running, and it has prepare commands to run first: press Reset, or run Setup.`);
      const problem = await this.startFresh(folder);
      if (problem !== undefined) throw new Error(problem);
    }
    this.used.add(this.container(folder.name));
    this.dirty.add(folder.name);
    const cols = Math.max(20, Math.floor(size?.cols ?? 100));
    const rows = Math.max(5, Math.floor(size?.rows ?? 30));
    const pty = spawn(this.docker, ["exec", "-it", "-e", "TERM=xterm-256color", "-e", "COLORTERM=truecolor", this.container(folder.name), demo.shell], {
      name: "xterm-256color",
      cols,
      rows,
      env: process.env,
    });
    let begun: () => void = () => undefined;
    const started = new Promise<void>((done) => (begun = done));
    const session: Session = { pty, backlog: "", cols, rows, bracketed: false, started };
    // Waits a moment after the shell's first output, so its whole prompt is drawn before a step is
    // typed after it; and gives up waiting after five seconds, for a shell that prints nothing.
    let quiet: NodeJS.Timeout | undefined;
    const giveUp = setTimeout(begun, 5000);
    pty.onData((data) => {
      // The shell turning bracketed paste on or off (bash does on every prompt).
      const on = data.lastIndexOf("\x1b[?2004h");
      const off = data.lastIndexOf("\x1b[?2004l");
      if (on !== off) session.bracketed = on > off;
      session.backlog += data;
      if (session.backlog.length > MAX_BACKLOG) {
        // Cut at a line's start, so the replay never begins halfway through an escape sequence.
        const cut = session.backlog.indexOf("\n", session.backlog.length - MAX_BACKLOG);
        const removed = cut === -1 ? session.backlog.length - MAX_BACKLOG : cut + 1;
        session.backlog = session.backlog.slice(removed);
        this.terminalMarks.trimmed(folder.name, removed);
      }
      this.toWatchers(folder.name, { type: "demo-output", demo: folder.name, data });
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        clearTimeout(giveUp);
        begun();
      }, 150);
    });
    pty.onExit(() => {
      clearTimeout(giveUp);
      begun();
      if (this.sessions.get(folder.name)?.pty !== pty) return;
      this.sessions.delete(folder.name);
      this.terminalMarks.ended(folder.name);
      this.toWatchers(folder.name, { type: "demo-ended", demo: folder.name });
    });
    this.sessions.set(folder.name, session);
    // A fresh shell has run no command yet, whatever the one before it did.
    this.terminalMarks.ended(folder.name);
    return session;
  }

  private endSession(name: string): void {
    const session = this.sessions.get(name);
    if (session === undefined) return;
    this.sessions.delete(name);
    session.pty.kill();
  }

  private toWatchers(name: string, message: ServerMessage): void {
    for (const watcher of this.watchers.get(name) ?? []) this.clients.send(watcher, message);
  }

  /** Adds a line to Setup's log, which the window shows while it runs, sent at most four times a second. */
  private log(line: string): void {
    if (this.setup === undefined) return;
    this.setup.log.push(line);
    if (this.setup.log.length > 200) this.setup.log.splice(0, this.setup.log.length - 200);
    this.logSoon ??= setTimeout(() => {
      this.logSoon = undefined;
      if (!this.closed) this.clients.broadcast(this.message());
    }, 250);
  }

  /** Runs Docker with `args`. Given `timeout`, a command still running then is stopped, and its code is -1. */
  private run(args: string[], timeout?: number): Promise<Ran> {
    return new Promise((done) => {
      execFile(this.docker, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...(timeout === undefined ? {} : { timeout }) }, (error, stdout, stderr) => {
        const code =
          error === null ? 0 : error.killed ? -1 : (error as NodeJS.ErrnoException).code === "ENOENT" ? 127 : typeof error.code === "number" ? error.code : 1;
        done({ code, stdout, stderr });
      });
    });
  }

  /** The answers kept on this computer; none when the file is missing or unreadable. */
  private async answers(): Promise<Answers> {
    try {
      const read: unknown = JSON.parse(await readFile(join(this.settings, "demo-answers.json"), "utf8"));
      return typeof read === "object" && read !== null ? (read as Answers) : {};
    } catch {
      return {};
    }
  }

  private async keepAnswers(answers: Answers): Promise<void> {
    const file = join(this.settings, "demo-answers.json");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(answers, null, 2)}\n`);
  }

  /**
   * Asks `client` the questions of `folders` that have never been answered on this computer, or
   * whose answer no longer works (a key file moved), or all of them when `everything`. Asks again,
   * saying why, while an answer does not work. Returns the demos left without answers: all those
   * with questions to ask, when the window cancelled or there is none to ask.
   */
  private async askQuestions(folders: DemoFolder[], client: Client | undefined, everything: boolean): Promise<Set<string>> {
    const answers = await this.answers();
    const mine = (answers[this.deckFolder] ??= {});
    const toAsk = (): DemoQuestion[] =>
      folders.flatMap((folder) => {
        const asks = folder.demo?.asks ?? [];
        const kept = mine[folder.name] ?? {};
        const needed = asks.some((ask) => {
          const answer = kept[askKey(ask)];
          return everything || answer === undefined || answerProblem(ask, answer) !== undefined;
        });
        if (!needed) return [];
        // A demo with one question to ask shows all of its questions, the others filled in, so they read together.
        return asks.map((ask) => {
          const answer = kept[askKey(ask)];
          const problem = answer === undefined ? undefined : answerProblem(ask, answer);
          return {
            demo: folder.name,
            title: folder.demo?.title ?? folder.name,
            key: askKey(ask),
            question: ask.question,
            answer: answer ?? ask.default ?? "",
            file: ask.mount !== undefined,
            ...(problem === undefined ? {} : { problem }),
          };
        });
      });
    let questions = toAsk();
    while (questions.length > 0) {
      if (client === undefined || this.closed) return new Set(questions.map((question) => question.demo));
      const asked = client;
      const given = await new Promise<{ demo: string; key: string; answer: string }[] | undefined>((answered) => {
        this.asking = { client: asked, answered };
        this.clients.send(asked, { type: "demos-ask", questions });
      });
      if (given === undefined) return new Set(questions.map((question) => question.demo));
      for (const { demo, key, answer } of given) {
        if (!questions.some((question) => question.demo === demo && question.key === key)) continue;
        (mine[demo] ??= {})[key] = answer.trim();
      }
      await this.keepAnswers(answers);
      everything = false;
      questions = toAsk();
    }
    return new Set();
  }

  /**
   * Starts a fresh container for the demo and runs its setup commands, then (when `cleanFirst`) its
   * cleanup commands, then its prepare commands, the two lists of commands in one terminal sent to
   * `client`. Undefined when it is ready; otherwise why not.
   */
  private async startAndSetUp(folder: DemoFolder, client: Client | undefined, cleanFirst: boolean): Promise<string | undefined> {
    const problem = await this.startFresh(folder);
    if (problem !== undefined) return problem;
    const setup = folder.demo?.setup ?? [];
    const prepare = folder.demo?.prepare ?? [];
    if (setup.length === 0 && prepare.length === 0) {
      if (cleanFirst) await this.cleanUp(folder, CLEANUP_TIMEOUT);
      return undefined;
    }
    if (client === undefined) return "Its setup commands need a window to type in, and none asked for Setup.";
    this.states.set(folder.name, { state: "setting-up" });
    this.clients.broadcast(this.message());
    const terminal = this.openSetupTerminal(folder, client);
    let failed: string | undefined;
    if (setup.length > 0) failed = await terminal.run(setup, "A setup command");
    if (failed === undefined && cleanFirst) {
      if (prepare.length > 0) terminal.say("Cleaning up what an earlier run left…");
      await this.cleanUp(folder, CLEANUP_TIMEOUT);
    }
    // Not as burfdeck closes: closing ends the setup terminal, which can look like success, and
    // what prepare stood up would then only be cleaned up again straight away.
    if (failed === undefined && prepare.length > 0 && !this.closed) {
      terminal.say("Preparing what the demo works on…");
      // What they make is outside the container, so it is undone when burfdeck closes even if the
      // demo is never shown, and even if a later prepare command failed.
      this.dirty.add(folder.name);
      failed = await terminal.run(prepare, "A prepare command");
    }
    terminal.end(failed);
    return failed;
  }

  /**
   * The terminal, shown in `client`'s window, that a demo's setup and prepare commands run in, for
   * the presenter to answer what they ask and watch them work. Each list runs as one script that
   * stops at the first command that fails, since a later command usually needs an earlier one
   * (ssh-add needs the agent started). The terminal's output and keys use the channel
   * "<demo>#setup", kept apart from the demo's own; it stays open from the first list to the last,
   * and `end` says once, at the end, whether everything worked.
   */
  private openSetupTerminal(folder: DemoFolder, client: Client): { run: (commands: DemoCommand[], which: string) => Promise<string | undefined>; say: (line: string) => void; end: (problem: string | undefined) => void } {
    const demo = folder.demo;
    const channel = `${folder.name}#setup`;
    const title = demo?.title ?? folder.name;
    this.watchers.set(channel, new Set([client]));
    this.clients.send(client, { type: "demo-setup-terminal", demo: folder.name, title, channel, state: "running" });
    const output = (data: string): void => this.toWatchers(channel, { type: "demo-output", demo: channel, data });
    const run = (commands: DemoCommand[], which: string): Promise<string | undefined> => {
      const script = ["set -e", ...commands.map((command) => command.run)].join("\n");
      const pty = spawn(this.docker, ["exec", "-it", "-e", "TERM=xterm-256color", "-e", "COLORTERM=truecolor", this.container(folder.name), demo?.shell ?? "bash", "-c", script], {
        name: "xterm-256color",
        cols: 100,
        rows: 24,
        env: process.env,
      });
      const session: Session = { pty, backlog: "", cols: 100, rows: 24, bracketed: false, started: Promise.resolve() };
      this.sessions.set(channel, session);
      pty.onData((data) => {
        session.backlog += data;
        output(data);
      });
      return new Promise((done) => {
        pty.onExit(({ exitCode }) => {
          this.sessions.delete(channel);
          if (this.stopped.delete(channel)) done("Its setup was stopped before it finished: run Setup again when ready.");
          else done(exitCode === 0 ? undefined : `${which} failed (it ended with code ${exitCode}): its terminal shows why.`);
        });
      });
    };
    return {
      run,
      // A line of the app's own between the lists, dimmed, so the presenter can tell what is running.
      say: (line) => output(`\r\n\x1b[2m${line}\x1b[0m\r\n`),
      end: (problem) => {
        this.watchers.delete(channel);
        this.clients.send(client, { type: "demo-setup-terminal", demo: folder.name, title, channel, state: problem === undefined ? "done" : "failed", ...(problem === undefined ? {} : { detail: problem }) });
      },
    };
  }

  /**
   * Runs the demo's cleanup commands in its container, out of sight, each given `timeout`, and
   * tells the windows which failed. Each runs even when one before it failed: cleaning up as much
   * as can be is the point, and one thing already gone must not keep the rest.
   */
  private async cleanUp(folder: DemoFolder, timeout: number): Promise<void> {
    const demo = folder.demo;
    this.dirty.delete(folder.name);
    if (demo === undefined || demo.cleanup.length === 0) return;
    const problems: string[] = [];
    for (const command of demo.cleanup) {
      const ran = await this.run(["exec", this.container(folder.name), demo.shell, "-c", command.run], timeout);
      if (ran.code === 0) continue;
      const why = ran.code === -1 ? `it did not finish within ${timeout / 1000} seconds` : firstLine(ran.stderr.trim().split("\n").at(-1) ?? "") || `it ended with code ${ran.code}`;
      problems.push(`${firstLine(command.run)}: ${why}`);
    }
    // Said even as burfdeck closes: a window still open (the presenter view) shows it.
    this.clients.broadcast({ type: "demo-cleaned", demo: folder.name, title: demo.title ?? folder.name, problems });
  }

  /** Opens `url` in the demo browser, full screen on the presenter's screen, for demo `name`. */
  private async openBrowser(name: string, url: string): Promise<void> {
    // One demo browser at a time: one left running for another demo, or open to sign in, closes.
    if (this.browser !== undefined && this.browserFor !== name) await this.browser.close();
    const views = [...this.views.values()];
    const presenter = views.find((view) => view.role === "presenter" && view.screen !== undefined)?.screen;
    const audience = views.find((view) => view.role === "audience" && view.screen !== undefined)?.screen;
    const browser = this.browser ?? this.newBrowser(name, true, presenter ?? audience, audience);
    this.browsing = name;
    this.browserFor = name;
    this.clients.broadcast(this.message());
    await browser.open(url);
  }

  /**
   * A demo browser: full screen and shown to the room for demo `name`, or an ordinary window when
   * `kiosk` is false, for signing in. Only one is open at a time.
   */
  private newBrowser(name: string | undefined, kiosk: boolean, screen?: ScreenPlace, room?: ScreenPlace): DemoBrowser {
    const executable = this.browserOptions.executable ?? findChrome();
    if (executable === undefined) throw new Error("Browser steps need Google Chrome (or Chromium), and neither is installed. Install Google Chrome, or name the browser to use in BURFDECK_BROWSER.");
    const browser: DemoBrowser = new DemoBrowser(
      {
        executable,
        profile: demoBrowserProfile(this.settings),
        kiosk,
        screen,
        ...(room === undefined ? {} : { frameSize: { width: room.width, height: room.height } }),
        ...(this.browserOptions.headless === true ? { headless: true } : {}),
        // The browser opened to sign in shows no demo, and its sign-in forms need Enter.
        stepKeys: name !== undefined,
      },
      {
        frame: (data, width, height) => {
          if (name !== undefined) this.toWatchers(name, { type: "demo-frame", demo: name, data, width, height });
        },
        pointer: (at) => {
          if (name !== undefined) this.toWatchers(name, { type: "demo-pointer", demo: name, ...(at ?? {}) });
        },
        // Back to the terminal, leaving the page running (demo-browser.ts says why). The browser
        // opened to sign in shows no demo, so there it closes, as it always did.
        back: () => {
          if (this.browser !== browser) return;
          if (name === undefined) {
            void browser.close();
            return;
          }
          // The phone's lines were drawn over this page as it was on show; hidden, they go.
          void clearPageDrawing(browser);
          browser.hide();
          this.browsing = undefined;
          this.clients.broadcast(this.message());
        },
        // Page Down, Page Up and Enter in the page, passed to a presenting window as the phone's
        // step keys are (DemoClients.press). Only while the page is on show for its demo: with
        // the presenter back in the terminal, Chrome is behind the presenter view and has no keys
        // of the presenter's to give.
        step: (key) => {
          if (this.browser !== browser || name === undefined || this.browsing !== name || browser.isHidden) return;
          this.clients.press?.(key === "next" ? "demo-next-step" : key === "previous" ? "demo-previous-step" : "demo-run-step");
        },
        closed: () => {
          if (this.browser !== browser) return;
          this.browser = undefined;
          this.browsing = undefined;
          this.browserFor = undefined;
          if (!this.closed) this.clients.broadcast(this.message());
        },
      },
    );
    this.browser = browser;
    return browser;
  }
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

/** Why an answer to a question will not do, or undefined when it will. */
function answerProblem(ask: DemoAsk, answer: string): string | undefined {
  if (answer.trim() === "") return `"${ask.question}" has no answer.`;
  if (ask.mount !== undefined && !existsSync(expandHome(answer.trim()))) return `There is no file or folder at ${answer.trim()}, the answer to "${ask.question}".`;
  return undefined;
}
