// The app started on its own, without a server (issue 60): what the no-project screen needs from
// the main process, and the server the app then runs for the deck chosen.
//
// burfdeck used to start only from the command line: `pnpm app <deck>` started the server, and the
// server started the window. Double-clicked, or run from the AppImage, there is no Node to run the
// server with, so the app now runs it itself. The server is bundled into the app (dist/app/
// server.js, build.ts) and run as a child process in Electron's own runtime, which behaves as
// plain Node with ELECTRON_RUN_AS_NODE set. It is a separate process, as it is under `pnpm app`, so
// a slow fit never holds up the window, and the server's code is the same either way.
//
// The decks opened are remembered, newest first, in the app's settings folder (recent.json), for
// the no-project screen's list. Nothing here writes into a deck except "Start from the sample",
// which copies the sample into a new folder the author chose.
import { readDeck } from "@burfdeck/format";
import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";

/** A deck the author opened, for the no-project screen's list. */
export interface RecentDeck {
  /** The deck's folder, in full. */
  deck: string;
  title: string;
  /** When it was last opened, as an ISO date. */
  opened: string;
}

/** How many decks are remembered. */
const REMEMBERED = 8;

const recentFile = (): string => join(app.getPath("userData"), "recent.json");

/** The decks opened lately, newest first, leaving out any whose folder has moved or gone. */
export async function recentDecks(): Promise<RecentDeck[]> {
  let listed: unknown;
  try {
    listed = JSON.parse(await readFile(recentFile(), "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(listed)) return [];
  return listed.filter(
    (entry): entry is RecentDeck =>
      typeof entry === "object" && entry !== null && typeof (entry as RecentDeck).deck === "string" && typeof (entry as RecentDeck).title === "string" && existsSync(join((entry as RecentDeck).deck, "deck.toml")),
  );
}

/** Remembers `deck` as the one opened last. */
export async function rememberDeck(deck: string, title: string): Promise<void> {
  const others = (await recentDecks()).filter((entry) => entry.deck !== deck);
  const list = [{ deck, title, opened: new Date().toISOString() }, ...others].slice(0, REMEMBERED);
  await mkdir(dirname(recentFile()), { recursive: true });
  await writeFile(recentFile(), JSON.stringify(list, null, 2) + "\n");
}

/** A folder as the screen shows it: under the home folder, with "~" for it. */
export function shownFolder(folder: string): string {
  const home = homedir();
  const inside = relative(home, folder);
  return inside !== "" && !inside.startsWith("..") ? `~${sep}${inside}` : folder;
}

/** The deck's title, or undefined if `folder` holds no deck file that reads. */
export async function deckTitle(folder: string): Promise<string | undefined> {
  const file = join(folder, "deck.toml");
  const text = await readFile(file, "utf8").catch(() => undefined);
  return text === undefined ? undefined : readDeck(text, file).value?.title;
}

/** Folders never looked in for decks: they hold the project's other files, or someone else's. */
const NOT_DECKS = new Set(["node_modules", "layouts", "themes", "pages", "images", "fonts", "backgrounds"]);

/**
 * The decks a folder the author chose stands for: itself, if it is a deck; the deck it is inside
 * (a deck's pages folder, say); or the decks below it, up to three folders down, if it is a
 * project or a folder of lectures. Hidden folders (.git) are skipped.
 */
export async function decksIn(folder: string): Promise<{ deck: string; title: string }[]> {
  const found: { deck: string; title: string }[] = [];
  const add = async (deck: string): Promise<boolean> => {
    const title = await deckTitle(deck);
    if (title !== undefined) found.push({ deck, title });
    return title !== undefined;
  };
  if (await add(folder)) return found;
  for (let up = dirname(folder), steps = 0; steps < 2 && up !== dirname(up); up = dirname(up), steps++) {
    if (existsSync(join(up, "deck.toml")) && (await add(up))) return found;
  }
  const walk = async (at: string, depth: number): Promise<void> => {
    if (depth > 3) return;
    const entries = await readdir(at, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || NOT_DECKS.has(entry.name)) continue;
      const below = join(at, entry.name);
      if (existsSync(join(below, "deck.toml"))) await add(below);
      else await walk(below, depth + 1);
    }
  };
  await walk(folder, 1);
  return found;
}

/**
 * The sample project: the repository's examples/ when the app runs from the repository, or the
 * copy electron-builder.yml puts beside the app in the AppImage.
 */
function sampleFolder(): string {
  return app.isPackaged ? join(process.resourcesPath, "examples") : join(import.meta.dirname, "..", "..", "..", "..", "examples");
}

/**
 * The decks "Start from the sample" copies, beside the layouts and the theme. The first is the one
 * it opens: the walk-through, which teaches burfdeck by asking the newcomer to try each thing on
 * its own pages. It used to open the MCP lecture, a real lecture of 35 pages, which shows what a
 * finished deck looks like but leaves a newcomer to find every key and button on their own.
 */
const SAMPLE_DECKS = ["getting-started", "what-is-burfdeck", "mcp-lecture"];

/**
 * Copies the sample into a new folder in `parent`, "burfdeck-sample" (or "burfdeck-sample-2", and
 * so on, if that is taken): the layouts, the burfdeck theme and the three decks of SAMPLE_DECKS.
 * Gives the folder of the deck to open, the walk-through. It does not start a git repository: what
 * the author does with git is theirs.
 */
export async function copySample(parent: string): Promise<string> {
  let target = join(parent, "burfdeck-sample");
  for (let count = 2; existsSync(target); count++) target = join(parent, `burfdeck-sample-${count}`);
  const from = sampleFolder();
  for (const part of ["layouts", "themes", ...SAMPLE_DECKS]) await cp(join(from, part), join(target, part), { recursive: true });
  return join(target, SAMPLE_DECKS[0] ?? "mcp-lecture");
}

/** The server the app runs for one deck, and how to stop it. */
export interface OwnServer {
  url: string;
  stop(): void;
  /** Called if the server stops without being asked to. */
  onExit(listener: (problem: string) => void): void;
}

/**
 * Starts the server for `deck`, as `pnpm app` would, but in a child process of this app, and gives
 * its address once it is listening. It takes `port` when given (0 for any free one); otherwise
 * port 7330 when it is free, so the assistant tools find it as they find `pnpm app`, or else any
 * free port. A deck the server cannot open is answered with the server's own words for why.
 */
export async function startOwnServer(deck: string, port?: number): Promise<OwnServer> {
  if (port !== undefined) return runServer(deck, port);
  try {
    return await runServer(deck, undefined);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("is in use")) throw error;
    return runServer(deck, 0);
  }
}

function runServer(deck: string, port: number | undefined): Promise<OwnServer> {
  const script = join(import.meta.dirname, "server.js");
  const child: ChildProcess = spawn(process.execPath, [script, resolve(deck), ...(port === undefined ? [] : ["--port", String(port)])], {
    // ELECTRON_RUN_AS_NODE makes this Electron plain Node. BURFDECK_ELECTRON tells the server which
    // Electron to start the measurer and presenting windows with: this one (measure.ts).
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", BURFDECK_ELECTRON: process.execPath },
    // The fourth is a channel to the server, used for nothing but its closing: if this app ends
    // without stopping the server (killed, or crashed), the channel closes and the server stops
    // itself rather than run on with nothing to show its pages (cli.ts).
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const errors: string[] = [];
  if (child.stderr !== null) {
    createInterface({ input: child.stderr }).on("line", (line) => {
      errors.push(line);
      if (errors.length > 40) errors.shift();
    });
  }
  // The server's own message, from the error it stopped with, rather than the stack under it.
  const problem = (): string => errors.find((line) => /^\s*Error: /.test(line))?.replace(/^\s*Error: /, "") ?? errors.at(-1) ?? "The server stopped.";
  let stopping = false;
  const exitListeners: ((problem: string) => void)[] = [];
  return new Promise((done, failed) => {
    let listening = false;
    if (child.stdout !== null) {
      createInterface({ input: child.stdout }).on("line", (line) => {
        const url = /at (ws:\/\/127\.0\.0\.1:\d+\/)/.exec(line)?.[1];
        if (url === undefined || listening) return;
        listening = true;
        done({
          url,
          stop: () => {
            stopping = true;
            child.kill("SIGTERM");
          },
          onExit: (listener) => exitListeners.push(listener),
        });
      });
    }
    child.on("exit", () => {
      if (!listening) failed(new Error(problem()));
      else if (!stopping) for (const listener of exitListeners) listener(problem());
    });
    child.on("error", (error) => {
      if (!listening) failed(error);
    });
  });
}
