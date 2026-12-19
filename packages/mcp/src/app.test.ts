// The burfdeck app serving the assistant tools while it is open (issue 193), end to end: the real
// app, with no display, as the AppImage starts it, and the MCP SDK's own HTTP client calling it as
// Claude Code would. It sits with the tools rather than the app because the client is the tools'
// dependency, not the app's.
//
// Every test gives the app a free port of its own in BURFDECK_MCP_PORT, so it never clashes with a
// burfdeck the developer has open on 7331.
import { appMain, electronPath, NO_DISPLAY, startMeasurer } from "@burfdeck/desktop";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server as NetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let home = "";
let project = "";
const running: ElectronApplication[] = [];
const clients: Client[] = [];

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "burfdeck-app-tools-"));
  project = join(home, "lectures");
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "week-1"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "week-2"), { recursive: true });
  await mkdir(join(home, "config", "nvim"), { recursive: true });
});
afterAll(async () => {
  if (home !== "") await rm(home, { recursive: true, force: true });
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  for (const app of running.splice(0)) await app.close().catch(() => undefined);
});

/** A port nothing listens on: one the system hands out, then let go. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise<void>((done) => probe.close(() => done()));
  if (address === null || typeof address === "string") throw new Error("No port.");
  return address.port;
}

/** Whether something already listens on `port` on this computer. */
async function taken(port: number): Promise<boolean> {
  const probe = createServer();
  return new Promise((answer) => {
    probe.once("error", () => answer(true));
    probe.listen(port, "127.0.0.1", () => probe.close(() => answer(false)));
  });
}

/** The app started on its own with `args`, its assistant tools asked for on `mcpPort`. */
async function start(settings: string, mcpPort: number, args: string[] = []): Promise<ElectronApplication> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
  const app = await electron.launch({
    executablePath: electronPath(),
    args: [...NO_DISPLAY, appMain(), "--port=0", ...args],
    env: { ...environment, BURFDECK_MCP_PORT: String(mcpPort), XDG_CONFIG_HOME: join(home, settings), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state") },
  });
  running.push(app);
  return app;
}

/** Waits until `expression`, run in `page`, is true. */
async function until(page: Page, expression: string, timeout = 30_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await page.evaluate<boolean>(expression).catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${expression}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** The app's editor windows, once there are `count` of them, each drawn with nvim beside it. */
async function editorWindows(app: ElectronApplication, count: number): Promise<Page[]> {
  const deadline = Date.now() + 40_000;
  for (;;) {
    const windows = app.windows().filter((each) => each.url().includes("mode=window"));
    if (windows.length >= count) {
      for (const window of windows) await until(window, `(window.burfdeckTerminalText?.() ?? "").includes("# Spill test") && document.querySelector(".screen") !== null`);
      return windows;
    }
    if (Date.now() > deadline) throw new Error(`${count} editor windows did not open.`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** An assistant connected to the tools at `port`, as Claude Code connects with `"type": "http"`. */
async function assistant(port: number): Promise<Client> {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  clients.push(client);
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;

const textIn = (result: CallToolResult): string =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");

describe("the app serving the assistant tools", { timeout: 120_000 }, () => {
  it("serves them while open, on the deck in its window, and opens another deck in a window of its own", async () => {
    const port = await freePort();
    const app = await start("settings-serve", port, [join(project, "week-1")]);
    const [window] = await editorWindows(app, 1);
    if (window === undefined) throw new Error("No window.");
    expect(await window.evaluate<string>(`document.querySelector(".statusbar .assistant").title`)).toContain(`http://127.0.0.1:${port}/mcp`);
    const client = await assistant(port);
    expect((await client.listTools()).tools).toHaveLength(11);
    expect(textIn(await call(client, "check_deck")).split("\n")[0]).toMatch(/^Spill tests, presentation layouts: 8 pages/);
    expect(textIn(await call(client, "current_slide"))).toMatch(/^Slide 1 of \d+: page 1/);
    // The status bar says an assistant is connected, once the tools have asked the deck's server.
    await until(window, `document.querySelector(".statusbar .assistant").textContent.includes("Assistant connected")`);

    // Another deck opens in this app, not in a second one, and the tools turn to it.
    expect(textIn(await call(client, "open_deck", { deck: "week-2" }))).toBe(`Opened "Spill tests" (${join(project, "week-2")}), 8 pages. The tools now work on this deck.`);
    await editorWindows(app, 2);
    const report = textIn(await call(client, "check_deck")).split("\n");
    expect(report[0]).toBe(`About "Spill tests" (${join(project, "week-2")}), the deck in the burfdeck window used last, of 2 open.`);
    // Asked for the first deck again, its window is brought forward and the tools follow.
    expect(textIn(await call(client, "open_deck", { deck: "week-1" }))).toContain("Already open:");
    expect(textIn(await call(client, "check_deck")).split("\n")[0]).toContain(`(${join(project, "week-1")})`);

    await app.close();
    running.splice(running.indexOf(app), 1);
    // Closing the app stops the tools.
    expect(await taken(port)).toBe(false);
  });

  it("serves them on the no-project screen, saying a deck must be opened first", async () => {
    const port = await freePort();
    const app = await start("settings-none", port);
    await app.firstWindow();
    const client = await assistant(port);
    const refused = await call(client, "check_deck");
    expect(refused.isError).toBe(true);
    expect(textIn(refused)).toContain("burfdeck is open, but on no deck");
    // The briefing and the guides need no deck. The app's tools are a bundle with the guides'
    // text in it (apps/desktop/src/build.ts): the bundle sits in apps/desktop/dist/app/, where no
    // docs/ folder is found three folders up, so this passes only if the text was built in, as the
    // AppImage needs.
    expect(client.getInstructions()).toContain("The working loop:");
    const guide = await call(client, "read_guide", { section: "when-a-page-spills" });
    expect(guide.isError).toBeFalsy();
    expect(textIn(guide).split("\n")[0]).toBe("## When a page spills");
    expect(textIn(await call(client, "read_guide", { guide: "file-formats", section: "7" })).split("\n")[0]).toBe("## 7. Pages");
  });

  it("opens as usual when the port is taken, and says so in the status bar", async () => {
    const holder: NetServer = createServer();
    await new Promise<void>((done) => holder.listen(0, "127.0.0.1", done));
    const address = holder.address();
    if (address === null || typeof address === "string") throw new Error("No port.");
    try {
      const app = await start("settings-taken", address.port, [join(project, "week-1")]);
      const [window] = await editorWindows(app, 1);
      if (window === undefined) throw new Error("No window.");
      const said = await window.evaluate<string>(`document.querySelector(".statusbar .assistant").textContent`);
      expect(said).toContain(`Assistant tools off: port ${address.port} is in use. Set BURFDECK_MCP_PORT to another port to move them.`);
    } finally {
      await new Promise<void>((done) => holder.close(() => done()));
    }
  });

  it("are never served by the measurer", async () => {
    const port = await freePort();
    const before = process.env.BURFDECK_MCP_PORT;
    process.env.BURFDECK_MCP_PORT = String(port);
    try {
      const measurer = await startMeasurer();
      try {
        expect(await taken(port)).toBe(false);
      } finally {
        await measurer.close();
      }
    } finally {
      if (before === undefined) delete process.env.BURFDECK_MCP_PORT;
      else process.env.BURFDECK_MCP_PORT = before;
    }
  });
});
