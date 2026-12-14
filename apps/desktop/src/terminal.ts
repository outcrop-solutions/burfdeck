// The editor panel's terminal (issue 54): the author's own nvim, running in a pseudo-terminal in
// the main process, drawn by xterm.js in the page (view/terminal.ts).
//
// Why a real terminal and not an editor built into the app: building one is a large amount of
// work for a worse nvim, and a terminal runs the real nvim with the author's own configuration
// (summary, section 11).
//
// node-pty starts nvim as if in a terminal window. It is native code, compiled when it is
// installed, but against Node's stable native interface, so the one build runs in Node and in
// Electron alike and needs no rebuilding for each Electron version (docs/mvp-plan.md, section 7).
//
// The page never gets node-pty, nor anything else of Node's: the preload script (preload.ts)
// gives it three messages, keystrokes in, output out and a new size, and those are all it can
// send. The terminal answers only the page it was started for.
import { ipcMain, type WebContents } from "electron";
import { join } from "node:path";
import { spawn, type IPty } from "node-pty";

export interface TerminalOptions {
  command: string;
  args: string[];
  /** The folder it starts in: the deck's, so nvim opens its pages by their short names. */
  cwd: string;
  /** More environment for the program, such as the burfdeck server's port for the nvim plugin. */
  env?: Record<string, string>;
}

/**
 * The environment the terminal's program gets: this one, less what the AppImage sets for itself.
 * An AppImage points the library search path into its own folder so Electron finds its libraries;
 * passed on, that would make nvim, and every program nvim starts, load the AppImage's libraries
 * instead of the system's.
 */
export function terminalEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  const own = environment.APPDIR;
  const cleaned: Record<string, string> = {};
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) continue;
    if (own !== undefined && ["APPDIR", "APPIMAGE", "ARGV0", "OWD"].includes(name)) continue;
    if (own !== undefined && (name === "LD_LIBRARY_PATH" || name === "PATH" || name === "XDG_DATA_DIRS")) {
      // Keep only the parts outside the AppImage.
      const kept = value.split(":").filter((part) => part !== "" && !part.startsWith(own));
      if (kept.length > 0) cleaned[name] = kept.join(":");
      continue;
    }
    cleaned[name] = value;
  }
  return { ...cleaned, TERM: "xterm-256color", COLORTERM: "truecolor" };
}

/** Starts `options.command` in a terminal for the page in `contents`, and returns it. */
export function runTerminal(contents: WebContents, options: TerminalOptions): IPty {
  const terminal = spawn(options.command, options.args, {
    name: "xterm-256color",
    cols: 100,
    rows: 30,
    cwd: options.cwd,
    env: { ...terminalEnvironment(process.env), ...options.env },
  });
  terminal.onData((data) => {
    if (!contents.isDestroyed()) contents.send("terminal:data", data);
  });
  terminal.onExit(({ exitCode }) => {
    if (!contents.isDestroyed()) contents.send("terminal:exit", exitCode);
  });
  const input = (event: Electron.IpcMainEvent, data: unknown): void => {
    if (event.sender === contents && typeof data === "string") terminal.write(data);
  };
  const resize = (event: Electron.IpcMainEvent, cols: unknown, rows: unknown): void => {
    if (event.sender === contents && typeof cols === "number" && typeof rows === "number" && cols > 0 && rows > 0) terminal.resize(Math.floor(cols), Math.floor(rows));
  };
  ipcMain.on("terminal:input", input);
  ipcMain.on("terminal:resize", resize);
  contents.once("destroyed", () => {
    ipcMain.off("terminal:input", input);
    ipcMain.off("terminal:resize", resize);
    terminal.kill();
  });
  return terminal;
}

/**
 * How nvim is started in the editor panel: burfdeck's own nvim, on `page` if given, its typing
 * sent to the burfdeck server on `port` if given.
 *
 * It is not the author's nvim configuration but the app's (packages/nvim/app/init.lua, which says
 * why): core nvim, a few writing comforts, the burfdeck plugin and colours matching the app. It
 * keeps its own data and state apart from any nvim the author has (NVIM_APPNAME), so it never
 * reads or changes their configuration, plugins or history. `plugin` is the folder holding the
 * plugin and that configuration: the repository's packages/nvim, or its copy in the AppImage.
 */
export function nvimStart(page: string | undefined, plugin: string, port?: string): { args: string[]; env: Record<string, string> } {
  return {
    args: ["-u", join(plugin, "app", "init.lua"), ...(page === undefined ? [] : [join("pages", `${page}.md`)])],
    env: { NVIM_APPNAME: "burfdeck", BURFDECK_PLUGIN: plugin, ...(port === undefined ? {} : { BURFDECK_PORT: port }) },
  };
}
