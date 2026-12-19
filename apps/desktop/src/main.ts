// The Electron app's main process. It runs in one of three ways. Two are started by the server
// (packages/server) through measure.ts:
//
//   electron main.js --server=ws://127.0.0.1:<port>   the window: shows the pages the server sends
//   electron main.js --measure                        no window: fits pages and draws pictures
//
// The third is the app started on its own, as the AppImage is (issue 60). It runs a server of its
// own, as a child process (home.ts), for the deck named on the command line, or else shows the
// no-project screen, where the author opens a deck, starts from the sample or picks a recent one:
//
//   electron main.js [<deck folder>] [--page=<page>] [--port=<port>]
//
// Its server takes port 7330 when that is free, or the port given (0 for any free one).
//
// The app, started either way with a window (never as the measurer or the presenting windows),
// also serves the assistant tools at http://127.0.0.1:7331/mcp while it is open, or on the port
// BURFDECK_MCP_PORT gives (assistant.ts, issue 193). It tells them which decks its windows show,
// and which window was used last, since that is the deck a call is about. The phone remote's
// Bluetooth service is offered from here too, on the same deck (remote/start.ts, issue 230).
//
// Both load the same page (view/), which is the only place the engine runs, so the window, the
// exports and the assistant's pictures are all drawn by Electron's own Chromium, and only the
// measurer decides where a page splits (CLAUDE.md, the four rules).
//
// The measurer must be started with three Chromium switches, which only take effect on the
// command line (setting them from here is too late): `--ozone-platform=headless` to run with no
// display, `--ozone-override-screen-size=1920,1080` because with no display Chromium otherwise
// takes the screen to be one pixel and shrinks every window to it, and `--disable-gpu` because
// with no display there is no graphics card to draw with. measure.ts passes them. Pages are drawn
// offscreen: a hidden window never paints, so a picture of one never finishes.
//
// A picture is taken with Chromium's own screenshot command (through the window's debugger), not
// with Electron's capturePage. capturePage hands back the offscreen window's last finished frame,
// and when the computer is busy that can still be the screen drawn before: with the test suite
// running, about one picture in four of a page's second screen came out as its first, even after
// waiting for two frames and for a fresh paint. The screenshot command draws a new frame of the
// page as it is now, so a picture always shows what was just drawn.
import { readDeck } from "@burfdeck/format";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, screen, session, shell } from "electron";
import { readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { startAssistantTools, type AssistantApp, type AssistantState } from "./assistant.js";
import { type Area, placePresenting } from "./displays.js";
import { copySample, decksIn, deckTitle, recentDecks, rememberDeck, shownFolder, startOwnServer, type OwnServer } from "./home.js";
import { projectLayouts, projectTheme } from "./project.js";
import { startRemote, type Remote } from "./remote/start.js";
import { appVersion } from "./version.js";
import { nvimStart, runTerminal } from "./terminal.js";
import type { LayoutSetInput, PageInput, ProjectInput, Reply, Request } from "./protocol.js";

const VIEW = join(import.meta.dirname, "view", "index.html");

/** burfdeck's version outside a release, worked out when the app was built (build.ts, version.ts). */
declare const __BURFDECK_VERSION__: string;

/** The exit code of nvim's :BurfdeckLeave: back to the no-project screen, not out of the app. */
const LEAVE_CODE = 3;
/** Each editor window's terminal, by the window's page, so the page can ask nvim to leave. */
const terminals = new Map<number, { write(data: string): void }>();
/** The bridge a window with a terminal gives its page (preload.ts), built beside this file. */
const PRELOAD = join(import.meta.dirname, "preload.cjs");

// Every window shows burfdeck's icon in the taskbar (issue 154). On Linux the desktop takes a
// window's icon from the `.desktop` file that matches it, or else from the icon the window gives
// itself. Run as `pnpm app` there is no such file, and the windows gave none, so the taskbar showed
// Electron's own. The icon is set as each window is made, rather than in each window's options, so a
// window added later cannot be missed. The AppImage's `.desktop` file has the same icon
// (electron-builder.yml).
const ICON = nativeImage.createFromPath(join(import.meta.dirname, "icon.png"));
app.on("browser-window-created", (_event, window) => {
  window.setIcon(ICON);
});

/** A deck's title, page names and continued word, from its deck.toml. */
async function readDeckFile(folder: string): Promise<{ title: string; theme: string; pages: string[]; continued?: string; footer?: string }> {
  const file = join(folder, "deck.toml");
  const deck = readDeck(await readFile(file, "utf8"), file);
  if (deck.value === undefined) throw new Error(`${file} could not be read: ${deck.problems.map((problem) => problem.message).join(" ")}`);
  return deck.value;
}

/**
 * The project's layouts and the deck's theme: the server's copy when it sent one, which is what
 * it checks pages against, and otherwise the project's files (an export, which has no server).
 */
async function projectInput(folder: string, deck: { theme: string }, given: ProjectInput | undefined): Promise<ProjectInput> {
  if (given !== undefined) return given;
  const theme = await projectTheme(folder, deck.theme);
  return { layouts: await projectLayouts(folder), ...(theme === undefined ? {} : { theme }) };
}

/**
 * One page as the view needs it: its text (from the file unless given), where its pictures are,
 * and the project's layouts and the deck's theme, which decide the layout it is drawn in.
 */
async function pageInput(
  folder: string,
  name: string,
  text: string | undefined,
  deck: { theme: string; continued?: string },
  given?: ProjectInput,
): Promise<PageInput> {
  const pagesFolder = join(folder, "pages");
  const { continued } = deck;
  const { layouts, theme, set } = await projectInput(folder, deck, given);
  return {
    name,
    text: text ?? (await readFile(join(pagesFolder, `${name}.md`), "utf8")),
    pagesUrl: pathToFileURL(pagesFolder + "/").href,
    layouts,
    ...(theme === undefined ? {} : { theme }),
    ...(continued === undefined ? {} : { continued }),
    ...(set === undefined ? {} : { set }),
  };
}

/**
 * Paper sizes a set.toml's `print` can name, in inches. Chromium rounds a page's size on the way
 * into the PDF, so an A4 page comes out 595.92 by 841.92 points against A4's 595.28 by 841.89,
 * within a quarter of a millimetre. (Chromium's own name for the size, "A4", came out further off,
 * 842.88 points high, so it is not used.)
 */
const PAPER = { A4: { width: 210 / 25.4, height: 297 / 25.4 }, letter: { width: 8.5, height: 11 } };

/**
 * The size of a PDF's pages for one layout set, and how much each screen is scaled to fill one.
 * Without `print`, a page is the canvas's own size (1920 by 1080 pixels is 20 by 11.25 inches, at
 * 96 to the inch), unscaled. With it, a page is that paper, so a handout prints on A4 as it is,
 * and the screen is scaled to fit the paper. The paper set's canvas is already A4 to the nearest
 * pixel, so it is scaled by less than a twentieth of a percent; without that scaling its last
 * fraction of a pixel would spill each screen onto a second, blank sheet. Chromium's own scaling
 * keeps the text as text.
 */
function printedPage(set: LayoutSetInput | undefined): { pageSize?: { width: number; height: number }; scale: number; preferCSSPageSize: boolean } {
  // A set that scrolls has no one page size: each printed page carries its own, as a CSS @page
  // rule the view writes (printScroll in view.ts), and Chromium uses them only when told to.
  if (set?.scroll === true) return { scale: 1, preferCSSPageSize: true };
  const canvas = set?.canvas ?? { width: 1920, height: 1080 };
  const inches = { width: canvas.width / 96, height: canvas.height / 96 };
  if (set?.print === undefined) return { pageSize: inches, scale: 1, preferCSSPageSize: false };
  const paper = PAPER[set.print];
  const scale = Math.min(paper.width / inches.width, paper.height / inches.height);
  // Chromium takes a scale from a tenth to twice.
  return { pageSize: paper, scale: Math.min(2, Math.max(0.1, scale)), preferCSSPageSize: false };
}

/**
 * Calls one of the view's functions with plain data, and returns what it returns. An error thrown
 * in the view comes back with its own message: Electron would otherwise report only that "the
 * script failed", which says nothing about what went wrong.
 */
async function call<T>(window: BrowserWindow, name: "fit" | "draw" | "printDeck" | "endPrint" | "pageTypes", ...args: unknown[]): Promise<T> {
  // An argument left out is written as `undefined`: JSON has no word for it, and leaving a blank
  // between two commas would make the call itself unreadable to the view.
  const list = args.map((arg) => (arg === undefined ? "undefined" : JSON.stringify(arg))).join(", ");
  const result = (await window.webContents.executeJavaScript(
    `window.burfdeck.ready.then(() => window.burfdeck.${name}(${list})).then((value) => ({ value }), (error) => ({ error: error instanceof Error ? error.stack ?? error.message : String(error) }))`,
  )) as { value: T } | { error: string };
  if ("error" in result) throw new Error(`The view's ${name} failed: ${result.error}`);
  return result.value;
}

/**
 * Refuses every request to the network but the window's connection to the burfdeck server on this
 * computer, at `server`, and the videos the presenting windows stream (`streamingVideo`). Presenting
 * must never need the network, and fonts and pictures come only from the repository (CLAUDE.md, the
 * four rules); a picture linked from the web is simply not drawn (warning about one is issue 46).
 * The view's security policy (view/index.html) refuses web pictures too; either one alone is
 * enough, and both are kept so that loosening one for some other reason cannot open the app to the
 * network.
 */
function offline(server?: string): void {
  // Every server given so far stays allowed: one app can have several decks open, each window
  // talking to its own server (the assistant tools' open_deck opens another beside the first).
  // Allowing only the newest would stop the older windows reconnecting to theirs.
  if (server !== undefined) servers.add(server);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => {
    callback({ cancel: !(servers.has(details.url) || streamingVideo(details)) });
  });
  // YouTube's player refuses to play ("Error 153") unless its request says which site or app it is
  // embedded in, and a page loaded from a file sends no such thing. YouTube asks an app embedding it
  // to give its own id as an https address, which is what is sent here.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["https://www.youtube-nocookie.com/*"] }, (details, callback) => {
    if (details.webContentsId !== undefined && streamers.has(details.webContentsId)) details.requestHeaders.Referer = "https://dev.burfdeck.app/";
    callback({ requestHeaders: details.requestHeaders });
  });
}

/** The addresses of the deck servers this app's windows may connect to (offline). */
const servers = new Set<string>();

/** The presenting windows, by their web contents' id: the only windows that may stream a video. */
const streamers = new Set<number>();

/**
 * Whether a request is a presenting window streaming a video from the web: a video file played on
 * the slide, or YouTube's player and what it loads inside its own frame. A deck allows this with
 * `stream-videos = true`, and only then do its presenting windows put a web video on a slide
 * (view/clips.ts); fitting, exporting and the window beside the editor never do, so they stay
 * offline whatever the deck says (summary, section 11, "Transitions, builds, video and sound").
 */
function streamingVideo(details: Electron.OnBeforeRequestListenerDetails): boolean {
  if (details.webContentsId === undefined || !streamers.has(details.webContentsId) || !/^https?:/.test(details.url)) return false;
  if (details.resourceType === "media") return true;
  if (details.resourceType === "subFrame" && details.url.startsWith("https://www.youtube-nocookie.com/embed/")) return true;
  try {
    return details.frame?.url.startsWith("https://www.youtube-nocookie.com/") === true;
  } catch {
    // The frame has gone (the slide moved on): nothing of it needs loading now.
    return false;
  }
}

async function measure(): Promise<void> {
  const window = new BrowserWindow({
    show: false,
    width: 1920,
    height: 1080,
    useContentSize: true,
    webPreferences: { offscreen: true },
  });
  await window.loadFile(VIEW, { query: { mode: "measure" } });
  window.webContents.debugger.attach("1.3");

  const answer = (reply: Reply): void => {
    process.stdout.write(JSON.stringify(reply) + "\n");
  };
  const handle = async (request: Request & { id: number }): Promise<void> => {
    try {
      const deck = await readDeckFile(request.deck);
      if (request.kind === "pdf" || request.kind === "sheets") {
        // Every screen laid out as a printed page (or, on a set that stacks, every sheet of stacked
        // screens), then printed by Chromium itself, so the text stays text (searchable, sharp at
        // any size) and splits exactly as on screen.
        const project = await projectInput(request.deck, deck, request.project);
        const pages = await Promise.all(deck.pages.map((name) => pageInput(request.deck, name, undefined, deck, project)));
        const screens = await call<number>(window, "printDeck", pages, deck.footer, request.slides);
        try {
          if (request.kind === "pdf") {
            const pdf = await window.webContents.printToPDF({
              printBackground: true,
              ...printedPage(project.set),
              margins: { top: 0, bottom: 0, left: 0, right: 0 },
            });
            answer({ id: request.id, ok: true, pdf: pdf.toString("base64"), screens });
          } else {
            // A picture of each printed page, where it lies on the measuring window's page: they
            // are drawn one under another, below the window's edge, so each is taken beyond it.
            const places = (await window.webContents.executeJavaScript(
              `[...document.querySelectorAll("[data-print]")].map((page) => { const box = page.getBoundingClientRect(); return [box.left + scrollX, box.top + scrollY, box.width, box.height]; })`,
            )) as [number, number, number, number][];
            const sheets: string[] = [];
            for (const [x, y, width, height] of places) {
              const shot = (await window.webContents.debugger.sendCommand("Page.captureScreenshot", {
                format: "png",
                clip: { x, y, width, height, scale: 1 },
                captureBeyondViewport: true,
              })) as { data: string };
              sheets.push(shot.data);
            }
            answer({ id: request.id, ok: true, sheets });
          }
        } finally {
          await call(window, "endPrint");
        }
        return;
      }
      if (request.kind === "page-types") {
        const { layouts, theme, set } = await projectInput(request.deck, deck, request.project);
        if (theme === undefined) {
          throw new Error(`The deck's theme "${deck.theme}" has no theme file in its project (themes/${deck.theme}/theme.toml), so there are no page types: a page's type names a layout instead.`);
        }
        answer({ id: request.id, ok: true, pageTypes: await call(window, "pageTypes", { layouts, theme, ...(set === undefined ? {} : { set }) }) });
        return;
      }
      const page = await pageInput(request.deck, request.page, request.text, deck, request.project);
      if (request.kind === "fit") {
        answer({ id: request.id, ok: true, fit: await call(window, "fit", page) });
      } else {
        await call(window, "draw", page, request.screen, request.footer);
        // The picture is the canvas, at its layout set's own size. The window is the presentation
        // canvas's 1920 by 1080, so an A4 page (794 by 1123) is taller than the window: it is
        // taken beyond the window's edge rather than cut off at it.
        //
        // A phone remote's picture (`jpeg`) is the same canvas drawn smaller, as a JPEG. Chromium
        // draws the page again at that scale rather than shrinking the full-size picture, so the
        // letters are drawn for the smaller size and stay sharp, and where each line breaks is
        // the same as on the room's screen: the layout is the canvas's, only the drawing is scaled.
        const canvas = page.set?.canvas ?? { width: 1920, height: 1080 };
        const jpeg = request.jpeg;
        const shot = (await window.webContents.debugger.sendCommand("Page.captureScreenshot", {
          ...(jpeg === undefined ? { format: "png" } : { format: "jpeg", quality: jpeg.quality }),
          clip: { x: 0, y: 0, width: canvas.width, height: canvas.height, scale: jpeg === undefined ? 1 : jpeg.width / canvas.width },
          captureBeyondViewport: true,
        })) as { data: string };
        answer({ id: request.id, ok: true, picture: shot.data });
      }
    } catch (error) {
      answer({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  // One request at a time: there is one canvas to measure on.
  let queue = Promise.resolve();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (line.trim() === "") return;
    queue = queue.then(() => handle(JSON.parse(line) as Request & { id: number }));
  });
  lines.on("close", () => {
    void queue.then(() => app.quit());
  });
  process.stdout.write(JSON.stringify({ ready: true }) + "\n");
}

/**
 * The burfdeck nvim plugin (packages/nvim): beside the app in the AppImage, where
 * electron-builder.yml puts it, and in the repository otherwise.
 */
function nvimPlugin(): string {
  return app.isPackaged ? join(process.resourcesPath, "nvim") : join(import.meta.dirname, "..", "..", "..", "..", "packages", "nvim");
}

/**
 * The colour a window shows before its page has drawn, in the system's light or dark setting, so
 * a light window does not flash dark as it opens (issue 61). These are the page's own background
 * colours from view/view.css: `inset` for the editor window, `base` for the start screen.
 */
function windowColour(which: "inset" | "base"): string {
  const dark = nativeTheme.shouldUseDarkColors;
  if (which === "inset") return dark ? "#141114" : "#ede4cf";
  return dark ? "#1a171a" : "#f6eedc";
}

/**
 * The window beside the editor: the page on show, drawn from the server's plans. Given the deck's
 * folder, it holds the editor panel too (issue 56), the author's nvim on the page on show, its
 * typing sent to this window's server (BURFDECK_PORT, which the plugin reads).
 */
async function showWindow(server: string, deck: string | undefined, page: string | undefined): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    width: 1600,
    height: 1000,
    backgroundColor: deck === undefined ? "#141114" : windowColour("inset"),
    title: "burfdeck",
    ...(deck === undefined ? {} : { webPreferences: { preload: PRELOAD } }),
  });
  await window.loadFile(VIEW, { query: { mode: "window", server, ...assistantQuery() } });
  if (deck === undefined) return window;
  const port = new URL(server).port;
  // nvim opens on a page: the one asked for, or the deck's first, the page the window shows too.
  const opening = page ?? (await readDeckFile(deck)).pages[0];
  const nvim = nvimStart(opening, nvimPlugin(), port);
  const terminal = runTerminal(window.webContents, { command: "nvim", args: nvim.args, cwd: deck, env: nvim.env });
  // Quitting nvim (:q, :qa, ZZ) closes the window, and with it the app, as quitting vim closes
  // the terminal it ran in. Left open, the window would hold a slide with no editor beside it.
  // Quitting with :BurfdeckLeave (exit code 3, packages/nvim/app/init.lua), which "Open another
  // deck" types, closes it too, but opens the no-project screen first, so the app stays open.
  terminal.onExit(({ exitCode }) => {
    void (async () => {
      if (exitCode === LEAVE_CODE) await showHome();
      if (!window.isDestroyed()) window.close();
    })();
  });
  // The id is taken now: a closed window's page can no longer be asked for it.
  const id = window.webContents.id;
  terminals.set(id, terminal);
  window.on("closed", () => terminals.delete(id));
  return window;
}

// The app started on its own (home.ts): the servers it runs for the decks open, and the no-project
// screen while no deck is.
const ownServers = new Set<OwnServer>();
let homeWindow: BrowserWindow | undefined;

/**
 * The decks open in this app's windows, with their servers, for the assistant tools. `used` counts
 * up each time a window is focused, so the deck with the highest is the one the author used last:
 * the deck the tools work on (packages/mcp/src/which-deck.ts says why).
 */
const deckWindows: { folder: string; server: string; window: BrowserWindow; used: number }[] = [];
let lastUse = 0;

/** Tells the assistant tools about a deck's window, until it closes. */
function trackDeckWindow(folder: string, server: string, window: BrowserWindow): void {
  const entry = { folder, server, window, used: ++lastUse };
  deckWindows.push(entry);
  remote?.decksChanged();
  window.on("focus", () => {
    entry.used = ++lastUse;
    remote?.decksChanged();
  });
  window.on("closed", () => {
    const at = deckWindows.indexOf(entry);
    if (at !== -1) deckWindows.splice(at, 1);
    remote?.decksChanged();
  });
}

/**
 * The phone remote (remote/), once the app has started: offered while a deck is open, on the deck
 * the assistant tools would choose, the one whose window was used last.
 */
let remote: Remote | undefined;

/** Whether the assistant tools are being served (startAssistantTools), once the app has started. */
let assistantState: AssistantState | undefined;

/**
 * What the editor window's status bar is told about the assistant tools: the port they are on, or
 * why they are off (most often another burfdeck holding the port), which it shows in place of "No
 * assistant connected".
 */
function assistantQuery(): Record<string, string> {
  if (assistantState === undefined) return {};
  return assistantState.on ? { assistantPort: String(assistantState.port) } : { assistantOff: assistantState.problem };
}

/** What the assistant tools ask of this app (assistant.ts). */
const assistantApp: AssistantApp = {
  decks: () =>
    deckWindows
      .filter((each) => !each.window.isDestroyed())
      .sort((a, b) => b.used - a.used)
      .map(({ folder, server }) => ({ folder, server })),
  open: async (folder) => {
    const real = await realpath(folder).catch(() => resolve(folder));
    for (const each of deckWindows) {
      if (each.window.isDestroyed() || (await realpath(each.folder).catch(() => each.folder)) !== real) continue;
      if (each.window.isMinimized()) each.window.restore();
      each.window.show();
      each.window.focus();
      // Counted here too: a desktop may refuse to focus a window a program asks it to.
      each.used = ++lastUse;
      remote?.decksChanged();
      return "already open";
    }
    const problem = await openDeck(folder);
    if (problem !== undefined) throw new Error(problem);
    return "opened";
  },
  recent: async () => (await recentDecks()).map((entry) => ({ folder: entry.deck, title: entry.title })),
};

/**
 * Opens `deck` with a server of the app's own, beside nvim, as `pnpm app` does, and remembers it.
 * Gives the reason it could not, in words for the no-project screen, or nothing once it is open.
 */
async function openDeck(deck: string, page?: string): Promise<string | undefined> {
  const folder = resolve(deck);
  const title = await deckTitle(folder);
  if (title === undefined) return `There is no deck in ${shownFolder(folder)}. A deck is a folder with a deck.toml file in it.`;
  let started: OwnServer;
  try {
    started = await startOwnServer(folder, ownPort === undefined ? undefined : Number(ownPort));
  } catch (error) {
    return `"${title}" could not be opened: ${error instanceof Error ? error.message : String(error)}`;
  }
  ownServers.add(started);
  offline(started.url);
  const window = await showWindow(started.url, folder, page);
  trackDeckWindow(folder, started.url, window);
  window.on("closed", () => {
    ownServers.delete(started);
    started.stop();
  });
  started.onExit((problem) => {
    if (window.isDestroyed()) return;
    dialog.showErrorBox("burfdeck's engine stopped", problem);
    window.close();
  });
  await rememberDeck(folder, title);
  if (homeWindow !== undefined && !homeWindow.isDestroyed()) homeWindow.close();
  return undefined;
}

/**
 * The no-project screen (view/home.ts), with `problem` shown on it if a deck named on the command
 * line could not be opened. What it asks for, it asks through the preload script's burfdeckHome.
 */
async function showHome(problem?: string): Promise<void> {
  offline();
  homeWindow = new BrowserWindow({ width: 960, height: 700, backgroundColor: windowColour("base"), title: "burfdeck", webPreferences: { preload: PRELOAD } });
  await homeWindow.loadFile(VIEW, { query: { mode: "home", ...(problem === undefined ? {} : { problem }) } });
}

/**
 * What the Export dialog can ask the main process for (preload.ts, burfdeckFiles): the system's
 * dialogs to choose where a PDF or the pictures go, and showing an exported file in the file
 * manager. The page has no way to the file system itself, and the export is the server's; these
 * only choose and show paths.
 */
function answerFiles(): void {
  ipcMain.handle("files:pdf", async (event, suggested: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = { title: "Export the PDF to", buttonLabel: "Choose", filters: [{ name: "PDF", extensions: ["pdf"] }], ...(typeof suggested === "string" ? { defaultPath: suggested } : {}) };
    const chosen = owner === null ? await dialog.showSaveDialog(options) : await dialog.showSaveDialog(owner, options);
    return chosen.canceled ? undefined : chosen.filePath;
  });
  ipcMain.handle("files:folder", async (event, suggested: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = { title: "Export the pictures into", buttonLabel: "Choose", properties: ["openDirectory" as const, "createDirectory" as const], ...(typeof suggested === "string" ? { defaultPath: suggested } : {}) };
    const chosen = owner === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(owner, options);
    return chosen.canceled ? undefined : chosen.filePaths[0];
  });
  ipcMain.on("files:show", (_event, path: unknown) => {
    if (typeof path === "string") shell.showItemInFolder(path);
  });
}

/**
 * What the demos' Setup dialog can ask the main process for (preload.ts, burfdeckSystem): the
 * clipboard, and a web page opened in the presenter's own browser. A login run in a demo's
 * container prints an address to visit and a code to copy, since it cannot open a browser in
 * there; the dialog offers both (view/demo-setup-dialog.ts).
 *
 * The page's own clipboard would need the window focused and a permission asked, and a link
 * opened from the page would open in an Electron window, with none of the presenter's sign-ins.
 * Only http and https addresses are opened: the address comes from whatever the container
 * printed, and another kind (a file, or a scheme an installed program answers) could do more than
 * show a page.
 */
function answerSystem(): void {
  ipcMain.on("system:copy", (_event, text: unknown) => {
    if (typeof text === "string") clipboard.writeText(text).catch((error: unknown) => console.error(error));
  });
  ipcMain.handle("system:paste", () => clipboard.readText());
  ipcMain.on("system:open", (_event, link: unknown) => {
    if (typeof link === "string" && /^https?:\/\//i.test(link)) void shell.openExternal(link);
  });
  // The presenter view making way for the demo browser on the presenter's screen, and coming back
  // over it (view/present.ts, stepAside). Burfdeck minimises and restores its own window rather
  // than asking Chrome to: KDE Plasma left a full-screen Chrome over the presenter view when Chrome
  // was told to minimise, while a desktop always minimises and restores an ordinary window. A
  // restored window is brought to the front and given the keyboard, so Chrome, left running full
  // screen, ends up behind it.
  // A full-screen window (the slides' own, presenting on one screen) came back from minimised as an
  // ordinary window, with the desktop's panel over the top of the slides; it is made full screen again.
  const wasFullScreen = new WeakSet<BrowserWindow>();
  ipcMain.on("system:step-aside", (event, aside: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window === null || window.isDestroyed()) return;
    if (aside === true) {
      if (window.isFullScreen()) wasFullScreen.add(window);
      window.minimize();
      return;
    }
    if (window.isMinimized()) window.restore();
    if (wasFullScreen.delete(window)) {
      // Asked at once, KDE Plasma dropped it while still restoring the window; asked again a moment
      // later, it holds.
      window.setFullScreen(true);
      setTimeout(() => {
        if (!window.isDestroyed() && !window.isFullScreen()) window.setFullScreen(true);
      }, 300);
    }
    window.show();
    window.moveTop();
    window.focus();
  });
}

/** What the no-project screen can ask the main process for (preload.ts, burfdeckHome). */
function answerHome(): void {
  ipcMain.handle("home:recent", async () => (await recentDecks()).map((entry) => ({ ...entry, folder: shownFolder(entry.deck) })));
  ipcMain.handle("home:choose", async () => {
    const chosen = await dialog.showOpenDialog({ title: "Open a deck or project", buttonLabel: "Open", properties: ["openDirectory"] });
    const folder = chosen.filePaths[0];
    if (chosen.canceled || folder === undefined) return { canceled: true };
    const decks = await decksIn(folder);
    return { folder: shownFolder(folder), decks: decks.map((each) => ({ ...each, folder: shownFolder(each.deck) })) };
  });
  // "Open another deck", from the editor window: nvim is asked to leave, in normal mode (Ctrl-\
  // Ctrl-N gets there from any mode). It asks about unsaved pages itself, and the window gives way
  // to the no-project screen only once nvim has quit (showWindow).
  ipcMain.on("home:leave", (event) => {
    terminals.get(event.sender.id)?.write("\x1c\x0e:BurfdeckLeave\r");
  });
  ipcMain.handle("home:open", async (_event, deck: unknown) => ({ problem: typeof deck === "string" ? await openDeck(deck) : "No deck was named." }));
  ipcMain.handle("home:sample", async () => {
    const chosen = await dialog.showOpenDialog({
      title: "Choose where to put the sample",
      buttonLabel: "Put the sample here",
      properties: ["openDirectory", "createDirectory"],
    });
    const parent = chosen.filePaths[0];
    if (chosen.canceled || parent === undefined) return { canceled: true };
    let lecture: string;
    try {
      lecture = await copySample(parent);
    } catch (error) {
      return { problem: `The sample could not be copied into ${shownFolder(parent)}: ${error instanceof Error ? error.message : String(error)}` };
    }
    return { problem: await openDeck(lecture) };
  });
}

/** A window holding only the editor panel: nvim in `folder`, for trying the terminal by hand. */
async function showTerminal(folder: string): Promise<void> {
  const window = new BrowserWindow({ width: 1200, height: 800, backgroundColor: "#141114", title: "burfdeck · nvim", webPreferences: { preload: PRELOAD } });
  await window.loadFile(VIEW, { query: { mode: "terminal" } });
  const nvim = nvimStart(undefined, nvimPlugin());
  runTerminal(window.webContents, { command: "nvim", args: nvim.args, cwd: folder, env: nvim.env });
}

/**
 * Proves the editor panel works where it runs (issue 54): nvim started in the terminal as the
 * editor panel starts it (with burfdeck's own configuration, nvimStart), drawn by xterm.js,
 * answering what it is typed. It runs with no window on screen (start it with the measurer's
 * switches), types a command that writes nvim's version, the configuration file it read (its
 * folder and name, "app/init.lua", short enough to fit the screen) and whether the burfdeck plugin
 * loaded into a new buffer, reads the terminal's screen until that
 * line appears, prints it, quits nvim and exits: 0 if nvim answered, 1 if not.
 *
 * It is what the AppImage is checked with, on a clean machine and on the author's own: the panel
 * depends on node-pty's native code, on nvim being found, on the plugin working with that nvim
 * and on the AppImage not leaking its own libraries into nvim, and only running it there shows
 * they are all right.
 */
async function proveTerminal(): Promise<number> {
  const window = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { offscreen: true, preload: PRELOAD } });
  await window.loadFile(VIEW, { query: { mode: "terminal" } });
  const nvim = nvimStart(undefined, nvimPlugin());
  const terminal = runTerminal(window.webContents, { command: "nvim", args: nvim.args, cwd: app.getPath("home"), env: nvim.env });
  const screenText = (): Promise<string> => window.webContents.executeJavaScript("window.burfdeckTerminalText?.() ?? ''") as Promise<string>;
  const until = async (found: (text: string) => boolean, timeout: number): Promise<string | undefined> => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const text = await screenText();
      if (found(text)) return text;
      await new Promise((done) => setTimeout(done, 100));
    }
    return undefined;
  };
  // nvim has drawn its first screen; a moment more for a configuration's plugins to settle.
  if ((await until((text) => text.trim() !== "", 20_000)) === undefined) {
    console.error("burfdeck: nvim drew nothing in the terminal within 20 seconds.");
    return 1;
  }
  await new Promise((done) => setTimeout(done, 2000));
  // The answer goes into a buffer of its own, where no message area or popup can hide it. Its
  // pattern has a version number after "nvim ", which the typed command line itself does not.
  terminal.write("\x1b:enew\r");
  // Unwrapped, so the answer stays on one line of the screen whatever its length.
  terminal.write("\x1b:setlocal nowrap\r");
  terminal.write(
    "\x1b:call setline(1, 'BURFDECK-PROOF nvim ' . matchstr(execute('version'), 'NVIM v\\zs[^\\n]*') . ' config ' . ($MYVIMRC ==# '' ? 'none' : fnamemodify($MYVIMRC, ':h:t') . '/' . fnamemodify($MYVIMRC, ':t')) . ' plugins ' . (luaeval('package.loaded[\"burfdeck\"] ~= nil') ? 'burfdeck' : 'none'))\r",
  );
  const PROOF = /BURFDECK-PROOF nvim \d+\.\d+\.\d+\S* config \S+ plugins \S+/;
  const answered = await until((text) => PROOF.test(text), 20_000);
  terminal.write("\x1b:qa!\r");
  if (answered === undefined) {
    console.error(`burfdeck: nvim did not answer. The terminal showed:\n${await screenText()}`);
    return 1;
  }
  console.log(PROOF.exec(answered)?.[0]);
  return 0;
}

/**
 * The presenting windows (view/present.ts), both starting at `page`, or the deck's first: the
 * audience's, full screen, and the presenter view, maximized. Which screen each goes on is
 * displays.ts's rule (issue 161): the presenter view on the screen `from` describes, the one the
 * author's burfdeck window is on; the audience's on another, an external one first, or on display
 * number `display` (from 1) if given. With one screen, only the audience's, unless `presenter`
 * asks for the presenter view too (to rehearse). With `slidesOnly` (Shift P), only the audience's,
 * on the author's own screen, for a quick look at the slides. The two keep step through the server.
 *
 * On a Wayland desktop this process runs under XWayland (measure.ts, presentingPlatform), because
 * Wayland would ignore the positions given here and put both windows where it liked.
 */
async function showPresenting(server: string, page: string | undefined, display: number | undefined, presenter: boolean, from: Area | undefined, slidesOnly: boolean): Promise<void> {
  const placed = placePresenting(screen.getAllDisplays(), screen.getPrimaryDisplay().id, {
    ...(display === undefined ? {} : { display }),
    ...(from === undefined ? {} : { from }),
    presenter,
    slidesOnly,
  });
  const query = { server, ...(page === undefined ? {} : { page }) };
  // Both start hidden, and are shown, moved and only then made full screen or maximized: see
  // placeOn. Each is put on its screen while its page loads.
  // A clip with sound must start in the room's window when → is pressed in the presenter view,
  // which the browser would otherwise refuse: it lets a video play sound only in a window that was
  // itself clicked or typed in.
  const webPreferences = { autoplayPolicy: "no-user-gesture-required" } as const;
  // Alone (one screen, no presenter view), the slides' window steps aside for the demo browser and
  // comes back over it itself (view/present.ts), which needs the preload's stepAside.
  const alone = placed.presenter === undefined;
  const audience = new BrowserWindow({
    show: false,
    ...placed.audience.bounds,
    backgroundColor: "#000000",
    autoHideMenuBar: true,
    title: "burfdeck · presenting",
    webPreferences: alone ? { ...webPreferences, preload: PRELOAD } : webPreferences,
  });
  streamers.add(audience.webContents.id);
  const showing = audience.loadFile(VIEW, { query: { mode: "present", ...query, ...(alone ? { alone: "1" } : {}) } });
  if (placed.presenter === undefined) {
    await placeOn(audience, placed.audience, "full screen");
    await showing;
    return;
  }
  // The presenter view can run the demos' Setup, whose dialog uses the clipboard (answerSystem).
  const view = new BrowserWindow({ show: false, ...placed.presenter.workArea, backgroundColor: "#141114", autoHideMenuBar: true, title: "burfdeck · presenter view", webPreferences: { ...webPreferences, preload: PRELOAD } });
  streamers.add(view.webContents.id);
  // Ending in one window ends both; so does closing either.
  for (const [window, other] of [
    [audience, view],
    [view, audience],
  ] as const) {
    window.on("closed", () => {
      if (!other.isDestroyed()) other.close();
    });
  }
  const viewing = view.loadFile(VIEW, { query: { mode: "presenter", ...query } });
  await placeOn(audience, placed.audience, "full screen");
  // Rehearsing on one screen, the presenter view stays a window over the slides, to switch between.
  await placeOn(view, placed.presenter, placed.presenter.id === placed.audience.id ? "as it is" : "maximized");
  await Promise.all([showing, viewing]);
  view.focus();
}

/**
 * Shows `window` on `display`, then makes it full screen or maximizes it there (issue 161).
 *
 * A desktop does not have to put a new window where the app asks, and KDE Plasma did not: the
 * presenter view, created at the laptop's position, opened maximized on the monitor. What a
 * desktop does honour is moving a window once it is on screen. So the window is shown first, then
 * moved, and checked: if it is not on its screen yet, it is moved again, a few times. Full screen
 * and maximized both apply to the screen a window is on, so they come last; made full screen
 * before the move, the slides filled whichever screen the desktop chose. On a desktop that will
 * not move windows at all (Wayland without XWayland), the moves do nothing and its placement
 * stands. A tiling script, such as Karousel on KDE, places windows itself and undoes the moves,
 * unless a rule of its own leaves burfdeck's presenting windows floating (README, "Present").
 */
async function placeOn(window: BrowserWindow, display: Electron.Display, finish: "full screen" | "maximized" | "as it is"): Promise<void> {
  const target = finish === "maximized" ? display.workArea : display.bounds;
  window.show();
  for (let attempt = 0; attempt < 5 && !window.isDestroyed(); attempt++) {
    window.setBounds(target);
    await new Promise((done) => setTimeout(done, 100));
    if (screen.getDisplayMatching(window.getBounds()).id === display.id) break;
  }
  if (window.isDestroyed()) return;
  if (finish === "full screen") window.setFullScreen(true);
  else if (finish === "maximized") window.maximize();
}

/**
 * The app's menu: Electron's own default, File, Edit, View and Window, except that Close has no
 * shortcut (issue 157). The default closes the window on Ctrl W, which on the slide starts the key
 * that gives the keyboard back to nvim (Ctrl W then h or ←), and which nvim's users press out of
 * habit to move between windows. The page also stops Ctrl W itself; taking it off the menu makes
 * sure no Ctrl W, however it arrives, closes a window with unsaved pages in its nvim.
 */
function setMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "fileMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }, { label: "Close", click: (_item, window) => window?.close() }] },
    ]),
  );
}

// The app's own arguments: everything after this file (or after the program, once packaged),
// leaving out Chromium's switches. Switches such as the measurer's come before this file on the
// command line, so it cannot simply be taken as the second argument.
const self = process.argv.findIndex((arg) => arg.endsWith(".js") && resolve(arg) === resolve(import.meta.filename));
const args = process.argv.slice(app.isPackaged ? 1 : self + 1);
const measuring = args.includes("--measure");
const server = args.find((arg) => arg.startsWith("--server="))?.slice("--server=".length);
const presenting = args.includes("--present");
const presentPage = args.find((arg) => arg.startsWith("--page="))?.slice("--page=".length);
const presentDisplay = args.find((arg) => arg.startsWith("--display="))?.slice("--display=".length);
const presenterView = args.includes("--presenter");
const slidesOnly = args.includes("--slides-only");
// The screen the window that asked to present is on, as x,y,width,height (measure.ts, openWindow).
const fromScreen = ((): Area | undefined => {
  const parts = args.find((arg) => arg.startsWith("--from-screen="))?.slice("--from-screen=".length).split(",").map(Number);
  if (parts?.length !== 4 || parts.some((part) => !Number.isFinite(part))) return undefined;
  const [x = 0, y = 0, width = 0, height = 0] = parts;
  return { x, y, width, height };
})();
const provingTerminal = args.includes("--prove-terminal");
const terminalFolder = args.find((arg) => arg.startsWith("--terminal="))?.slice("--terminal=".length);
const editorDeck = args.find((arg) => arg.startsWith("--deck="))?.slice("--deck=".length);
const ownPort = args.find((arg) => arg.startsWith("--port="))?.slice("--port=".length);
if (measuring || provingTerminal) app.disableHardwareAcceleration();

app
  .whenReady()
  .then(async () => {
    if (measuring) {
      offline();
      await measure();
      return;
    }
    if (provingTerminal) {
      offline();
      app.exit(await proveTerminal());
      return;
    }
    if (terminalFolder !== undefined) {
      offline();
      await showTerminal(resolve(terminalFolder));
      return;
    }
    setMenu();
    // The assistant tools, before any window, so the status bar can say whether they are on. Only
    // here: the measurer, the presenting windows and the terminal-only windows returned above, and
    // never open the port.
    if (!presenting) {
      // burfdeck's own version, not Electron's, which is what app.getVersion() gives outside a release.
      const version = appVersion(app.isPackaged, app.getVersion(), __BURFDECK_VERSION__);
      assistantState = await startAssistantTools(import.meta.dirname, assistantApp, process.env, version);
      if (!assistantState.on) console.error(`burfdeck: ${assistantState.problem}`);
      remote = startRemote({ settings: app.getPath("userData"), version, decks: () => assistantApp.decks(), env: process.env });
    }
    // The no-project screen can be reached from any editor window ("Open another deck").
    answerHome();
    answerFiles();
    answerSystem();
    if (server === undefined) {
      // Started on its own: the deck named, or the no-project screen.
      const deck = editorDeck ?? args.find((arg) => !arg.startsWith("-"));
      const problem = deck === undefined ? undefined : await openDeck(deck, presentPage);
      if (deck === undefined || problem !== undefined) await showHome(problem);
      return;
    }
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/$/.test(server)) throw new Error(`--server must be ws://127.0.0.1:<port>/, not ${server}.`);
    offline(server);
    if (presenting) await showPresenting(server, presentPage, presentDisplay === undefined ? undefined : Number(presentDisplay), presenterView, fromScreen, slidesOnly);
    else {
      const deck = editorDeck === undefined ? undefined : resolve(editorDeck);
      const window = await showWindow(server, deck, presentPage);
      if (deck !== undefined) trackDeckWindow(deck, server, window);
    }
  })
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });

// The servers the app started for itself stop with it, and so do the assistant tools.
app.on("will-quit", () => {
  for (const each of ownServers) each.stop();
  if (assistantState?.on === true) void assistantState.endpoint.close();
  void remote?.close();
});

app.on("window-all-closed", () => {
  if (!measuring) app.quit();
});
