// The assistant tools served by the app itself, at http://127.0.0.1:7331/mcp, while it is open
// (issue 193): what the app's main process tells the tools, and how it starts them.
//
// The tools used to be reachable only by starting `scripts/mcp.sh` from a burfdeck checkout,
// which builds burfdeck and serves the tools over standard input and output for one deck. Someone
// with only the AppImage could not connect an assistant at all. Now the app serves the same tools
// over HTTP, the MCP standard's other way in, at one fixed address on this computer: the
// assistant's configuration is one line, with no paths in it, and works for whichever deck is open.
//
// Why HTTP rather than putting the standard-input program in the AppImage: a program on standard
// input is started by the assistant, so its configuration has to say where the AppImage is and
// which deck to open, in every deck's repository, and each connection is tied to that one deck.
// The app is already running when the author works with an assistant; serving from it means the
// tools see every deck the app has open, and the address never changes.
//
// The tools themselves live in packages/mcp (http.ts). The app cannot import that package the
// ordinary way, because the tools already depend on the app (they start it, and use its
// protocol), and two packages that need each other's built types cannot be built. So the build
// bundles the tools into dist/app/assistant.js beside main.js (build.ts), and the main process
// loads that file when it starts. The two sides agree on the types in this file, which the tools
// import from the app as they already import its protocol.
//
// Only the app's main process, as a window beside the editor or on the no-project screen, serves
// the tools (main.ts). The measurer, the presenting windows and the exports are the same Electron
// program started another way, and never open the port: a second copy of the tools there would
// either take the port from the app or fail to, and would know nothing of the author's windows.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The port the tools take unless BURFDECK_MCP_PORT says another. One above the deck server's. */
export const ASSISTANT_PORT = 7331;

/** A deck open in one of the app's windows, as the tools are told it. */
export interface OpenDeck {
  /** The deck's folder, in full. */
  folder: string;
  /** The address of the deck's server, ws://127.0.0.1:<port>/, which the tools ask. */
  server: string;
}

/** What the tools ask of the app's main process. */
export interface AssistantApp {
  /** The decks open in the app's windows, the one whose window was used last first. */
  decks(): OpenDeck[];
  /**
   * Opens `folder` in a window of this app, beside nvim, or brings its window forward if it is open
   * already (which makes it the one used last). Says which. Throws, in words for the assistant,
   * when the deck cannot be opened.
   */
  open(folder: string): Promise<"opened" | "already open">;
  /** The decks opened lately, newest first, for list_decks when no deck is open. */
  recent(): Promise<{ folder: string; title: string }[]>;
}

export interface AssistantEndpointOptions {
  /** The port to listen on, on 127.0.0.1; 0 for any free one (the tests). */
  port: number;
  app: AssistantApp;
  /** The app's version, which the tools give the assistant as theirs. */
  version?: string;
}

/** The tools being served: the port they listen on, and how to stop them. */
export interface AssistantEndpoint {
  port: number;
  close(): Promise<void>;
}

/** What dist/app/assistant.js gives (packages/mcp/src/http.ts). */
export interface AssistantModule {
  serveTools(options: AssistantEndpointOptions): Promise<AssistantEndpoint>;
}

/**
 * Whether the tools are being served, for the window's status bar: on, and where; or off, and in
 * words why, such as another program (often a second copy of burfdeck) holding the port.
 */
export type AssistantState = { on: true; port: number; endpoint: AssistantEndpoint } | { on: false; port: number; problem: string };

/**
 * The port asked for: BURFDECK_MCP_PORT when it is a port number (0 for any free one), or 7331.
 * Anything else in it is said as a problem rather than quietly replaced by 7331, since the author
 * set it to move the tools away from something.
 */
export function assistantPort(env: NodeJS.ProcessEnv): number | { problem: string } {
  const given = env.BURFDECK_MCP_PORT;
  if (given === undefined || given.trim() === "") return ASSISTANT_PORT;
  const port = Number(given);
  if (!Number.isInteger(port) || port < 0 || port > 65535) return { problem: `BURFDECK_MCP_PORT is "${given}", which is not a port number` };
  return port;
}

/**
 * Starts the tools, from the bundle beside this file (`folder`, the built app's own folder), on the
 * port BURFDECK_MCP_PORT asks for. Never throws: when the tools cannot start, the app still opens
 * and works, and the status bar says why the tools are off.
 */
export async function startAssistantTools(folder: string, app: AssistantApp, env: NodeJS.ProcessEnv, version?: string): Promise<AssistantState> {
  const asked = assistantPort(env);
  if (typeof asked !== "number") return { on: false, port: ASSISTANT_PORT, problem: `Assistant tools off: ${asked.problem}.` };
  try {
    // The address is worked out at run time, so neither TypeScript nor the bundler tries to find
    // the tools while building the app; the build puts them there (build.ts).
    const module = (await import(pathToFileURL(join(folder, "assistant.js")).href)) as AssistantModule;
    const endpoint = await module.serveTools({ port: asked, app, ...(version === undefined ? {} : { version }) });
    return { on: true, port: endpoint.port, endpoint };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      return { on: false, port: asked, problem: `Assistant tools off: port ${asked} is in use. Set BURFDECK_MCP_PORT to another port to move them.` };
    }
    return { on: false, port: asked, problem: `Assistant tools off: ${error instanceof Error ? error.message : String(error)}` };
  }
}
