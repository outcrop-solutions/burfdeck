// Starts the desktop app's two forms from Node: the measurer, the app with no window (main.ts,
// `--measure`), which it then talks to, and the window, which talks to the server itself. This is
// how anything in Node (the server, the export, the tests) gets a page fitted or a screen drawn,
// so all of them use Electron's own Chromium.
//
// It runs with no display at all, whether or not the computer has one, so it measures the same
// way on a desktop and on a build machine. The switches that make that work only take effect on
// the command line, which is why they are here and not in main.ts (main.ts says what each is for).
//
// The app must be built first (`pnpm --filter @burfdeck/desktop build`, or buildApp in build.ts).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { FooterRequest, JpegRequest, PageFit, PageRequest, PageTypeInfo, ProjectInput, Reply, Request } from "./protocol.js";

// The project's files as the view needs them, for the server to send the window (project.ts).
export { projectFolder, projectLayouts, projectSet, projectTheme, themeIn } from "./project.js";

export interface Measurer {
  /** How the page fits: its screens, sizes and problems. */
  fit(request: PageRequest): Promise<PageFit>;
  /**
   * One screen of the page, drawn at the canvas's full size, as a PNG, with its footer if given;
   * or, with `jpeg`, drawn at that width as a JPEG (the phone remote's pictures).
   */
  picture(request: PageRequest & { screen: number; footer?: FooterRequest; jpeg?: JpegRequest }): Promise<Buffer>;
  /**
   * The whole deck as a PDF, one page per screen, and how many screens that is: in the layouts,
   * theme and layout set given, or the project's presentation set when none are.
   */
  pdf(deck: string, project?: ProjectInput, slides?: number[]): Promise<{ pdf: Buffer; screens: number }>;
  /**
   * The deck's printed pages as PNGs, one each, as `pdf` lays them out: on a set that stacks its
   * screens, its sheets; `slides` labels each page's blocks, as for `pdf`.
   */
  sheets(deck: string, project?: ProjectInput, slides?: number[]): Promise<Buffer[]>;
  /**
   * Every page type of the deck's theme, and roughly how much each of its boxes holds: in the
   * layouts and theme given, or the project's files when none are.
   */
  pageTypes(deck: string, project?: ProjectInput): Promise<PageTypeInfo[]>;
  /** Stops the measurer, after any requests still being answered. */
  close(): Promise<void>;
}

/**
 * The switches that let Electron measure and draw with no display (see main.ts), used by the
 * measurer and by every test that starts the app.
 *
 * `--mute-audio` silences everything the process would play. Having no display does not stop
 * Chromium sending sound to the computer's speakers: the test that presents a video with sound
 * (packages/server/src/present-video.test.ts) played a second of tone through the developer's
 * speakers every time the tests ran. Muting here leaves a video's own `muted` flag, its playing
 * and its position as they were, so that test still checks the room's video plays unmuted. The
 * measurer never plays sound, and real presenting does not use these switches.
 */
export const NO_DISPLAY = ["--ozone-platform=headless", "--ozone-override-screen-size=1920,1080", "--disable-gpu", "--mute-audio"];

/**
 * The Electron program the app runs in. The app itself says which, when it starts the server
 * (BURFDECK_ELECTRON, main.ts): inside the AppImage there is no electron package to ask, only the
 * AppImage's own program.
 */
export function electronPath(): string {
  return process.env.BURFDECK_ELECTRON ?? (createRequire(import.meta.url)("electron") as string);
}

/**
 * The environment for an Electron this starts: this process's, without ELECTRON_RUN_AS_NODE. The
 * app runs the server in Electron's own runtime with that set, which makes Electron behave as plain
 * Node; the measurer and the windows the server starts would inherit it, and start as Node too,
 * with no window and no Chromium to measure with.
 */
export function electronEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/** What a presenting process is asked for on its command line (main.ts reads it back). */
export interface PresentRequest {
  page?: string;
  display?: number;
  presenter?: boolean;
  /** The slides alone, on the asking window's screen, with no presenter view (Shift P). */
  slidesOnly?: boolean;
  /** The screen the asking window is on: the corner of its usable part, and its size. */
  from?: { x: number; y: number; width: number; height: number };
}

/** The presenting process's own arguments, for `present`. */
export function presentingArgs(present: PresentRequest): string[] {
  return [
    "--present",
    ...(present.page === undefined ? [] : [`--page=${present.page}`]),
    ...(present.display === undefined ? [] : [`--display=${present.display}`]),
    ...(present.presenter === true ? ["--presenter"] : []),
    ...(present.slidesOnly === true ? ["--slides-only"] : []),
    ...(present.from === undefined ? [] : [`--from-screen=${[present.from.x, present.from.y, present.from.width, present.from.height].map(Math.round).join(",")}`]),
  ];
}

/**
 * The switches the presenting process is started with, for the desktop it runs on (issue 161).
 *
 * On a Wayland desktop that also offers XWayland (KDE and GNOME both do; DISPLAY is then set
 * beside WAYLAND_DISPLAY), the presenting windows run under XWayland. Wayland does not let an app
 * place its windows: the desktop puts each new one where it likes, usually on the screen being
 * worked on, so the audience's full-screen window could land on the laptop, or on top of the
 * presenter view and hide it. Under XWayland an app can still put a window on the screen it
 * chooses. Only the presenting process changes; the editor window stays a Wayland app. On an X11
 * desktop, or a Wayland one without XWayland, nothing is added, and Electron chooses as before.
 */
export function presentingPlatform(env: NodeJS.ProcessEnv): string[] {
  const set = (name: string): boolean => (env[name] ?? "") !== "";
  return set("WAYLAND_DISPLAY") && set("DISPLAY") ? ["--ozone-platform=x11"] : [];
}

/**
 * The built app's main process. This file runs from src/ in tests, and bundled into the app's
 * server (dist/app/server.js) when the app starts its own; either way, the app's folder is the
 * nearest one above holding a package.json. Inside the AppImage that is the app's archive.
 */
export function appMain(): string {
  for (let folder = dirname(fileURLToPath(import.meta.url)); folder !== dirname(folder); folder = dirname(folder)) {
    if (existsSync(join(folder, "package.json"))) return join(folder, "dist", "app", "main.js");
  }
  throw new Error("The desktop app's folder could not be found.");
}

export async function startMeasurer(): Promise<Measurer> {
  const main = appMain();
  if (!existsSync(main)) throw new Error(`The desktop app has not been built (${main} is missing). Run: pnpm --filter @burfdeck/desktop build`);
  // Without a display variable Electron cannot even try to reach one, so the measurer behaves
  // the same whether or not this computer has a screen.
  const env = electronEnvironment();
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  const child = spawn(electronPath(), [...NO_DISPLAY, main, "--measure"], { env, stdio: ["pipe", "pipe", "pipe"] });

  // Chromium writes its own warnings to the error output; the last few are kept for a failure.
  const errors: string[] = [];
  createInterface({ input: child.stderr }).on("line", (line) => {
    errors.push(line);
    if (errors.length > 20) errors.shift();
  });

  const waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
  let nextId = 1;
  let ready: () => void = () => undefined;
  let failed: (error: Error) => void = () => undefined;
  const started = new Promise<void>((resolve, reject) => {
    ready = resolve;
    failed = reject;
  });

  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // Not one of ours: Electron itself printed something.
    }
    if (typeof message === "object" && message !== null && "ready" in message) {
      ready();
      return;
    }
    const reply = message as Reply;
    waiting.get(reply.id)?.resolve(reply);
    waiting.delete(reply.id);
  });

  const exited = new Promise<void>((resolve) => {
    child.on("exit", (code) => {
      const error = new Error(`The measurer stopped (exit code ${code ?? "none"}). Its last messages:\n${errors.join("\n")}`);
      failed(error);
      for (const pending of waiting.values()) pending.reject(error);
      waiting.clear();
      resolve();
    });
  });

  const ask = async (request: Request): Promise<Reply> => {
    const id = nextId++;
    const reply = new Promise<Reply>((resolve, reject) => waiting.set(id, { resolve, reject }));
    child.stdin.write(JSON.stringify({ ...request, id }) + "\n");
    const answer = await reply;
    if (!answer.ok) throw new Error(answer.error);
    return answer;
  };

  await started;
  return {
    async fit(request) {
      const reply = await ask({ kind: "fit", ...request });
      if (!("fit" in reply)) throw new Error("The measurer did not answer with a fit.");
      return reply.fit;
    },
    async picture(request) {
      const reply = await ask({ kind: "picture", ...request });
      if (!("picture" in reply)) throw new Error("The measurer did not answer with a picture.");
      return Buffer.from(reply.picture, "base64");
    },
    async pdf(deck, project, slides) {
      const reply = await ask({ kind: "pdf", deck, ...(project === undefined ? {} : { project }), ...(slides === undefined ? {} : { slides }) });
      if (!("pdf" in reply)) throw new Error("The measurer did not answer with a PDF.");
      return { pdf: Buffer.from(reply.pdf, "base64"), screens: reply.screens };
    },
    async sheets(deck, project, slides) {
      const reply = await ask({ kind: "sheets", deck, ...(project === undefined ? {} : { project }), ...(slides === undefined ? {} : { slides }) });
      if (!("sheets" in reply)) throw new Error("The measurer did not answer with pictures of its sheets.");
      return reply.sheets.map((sheet) => Buffer.from(sheet, "base64"));
    },
    async pageTypes(deck, project) {
      const reply = await ask({ kind: "page-types", deck, ...(project === undefined ? {} : { project }) });
      if (!("pageTypes" in reply)) throw new Error("The measurer did not answer with page types.");
      return reply.pageTypes;
    },
    async close() {
      child.stdin.end();
      await exited;
    },
  };
}

/**
 * Opens the window, connected to the server at `server` (ws://127.0.0.1:<port>/). It shows the
 * pages the server sends and draws them from the server's plans, so it never decides a split
 * itself. Its tests (packages/server/src/window.test.ts) open it through Playwright instead, to
 * read what it shows.
 *
 * With `editor`, the window also holds the editor panel: the author's nvim, in the deck's folder,
 * on `page`.
 *
 * With `present`, it is the presenting windows instead (view/present.ts): the presenter view on
 * the screen `from` describes (the asking window's), and the audience's, full screen, on another,
 * or on display number `display` (from 1, in the system's order); with one screen, the audience's
 * only, unless `presenter` asks for the presenter view too; with `slidesOnly`, the audience's only,
 * on the asking window's screen. Both start from `page`. Which screen
 * gets which is decided in the presenting process (displays.ts), from the screens it sees.
 */
export function openWindow(
  server: string,
  present?: PresentRequest,
  editor?: { deck: string; page?: string },
): ChildProcess {
  const main = appMain();
  if (!existsSync(main)) throw new Error(`The desktop app has not been built (${main} is missing). Run: pnpm --filter @burfdeck/desktop build`);
  const presenting = present === undefined ? [] : presentingArgs(present);
  const editing = editor === undefined ? [] : [`--deck=${editor.deck}`, ...(editor.page === undefined ? [] : [`--page=${editor.page}`])];
  const platform = present === undefined ? [] : presentingPlatform(process.env);
  return spawn(electronPath(), [...platform, main, `--server=${server}`, ...presenting, ...editing], { env: electronEnvironment(), stdio: ["ignore", "ignore", "pipe"] });
}
