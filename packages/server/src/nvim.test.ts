// The live loop's editor half for real: a headless nvim with the burfdeck plugin, talking to the
// real server and its measurer, on a copy of the spill-test deck. A test connection plays the
// window. nvim is driven from outside through its own remote control (`nvim --server ...
// --remote-expr`), as another program would, so nothing here depends on a Node library for nvim.
import { startMeasurer, type Measurer } from "@burfdeck/desktop";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client, isFocus, isPage } from "./test-client.js";

const run = promisify(execFile);
const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");
const PLUGIN = join(import.meta.dirname, "..", "..", "nvim");

let deck = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let window: Client | undefined;
let nvim: ChildProcess | undefined;
let address = "";

const fileOf = (page: string): string => join(deck, "pages", `${page}.md`);
const view = (): Client => {
  if (window === undefined) throw new Error("No window connection.");
  return window;
};

/** Evaluates a Lua expression in the running nvim and returns what it gives, as text. */
async function lua(expression: string): Promise<string> {
  const { stdout } = await run("nvim", ["--server", address, "--remote-expr", `luaeval(${JSON.stringify(expression)})`]);
  return stdout.trim();
}

/** Replaces line `line` (from 1) of the page in nvim, as typing would. */
const setLine = (line: number, text: string): Promise<string> =>
  lua(`vim.api.nvim_buf_set_lines(0, ${line - 1}, ${line}, false, { ${JSON.stringify(text)} }) or 0`);

async function until(what: string, check: () => Promise<boolean>, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

beforeAll(async () => {
  deck = await mkdtemp(join(tmpdir(), "burfdeck-nvim-"));
  await cp(SPILL_TESTS, deck, { recursive: true });
  measurer = await startMeasurer();
  server = await startServer({ deck, port: 0, measurer });
  window = await Client.connect(server.url);
  address = join(deck, "nvim.sock");
  nvim = spawn(
    "nvim",
    [
      "--headless", "-u", "NONE", "--listen", address,
      "--cmd", `set runtimepath^=${PLUGIN}`, "--cmd", "set hidden",
      "-c", `lua require("burfdeck").setup({ port = ${server.port} })`,
      fileOf("lead-ins"),
    ],
    { stdio: "ignore" },
  );
  await until("nvim to connect to the server", async () => (await lua(`require("burfdeck").status()`).catch(() => "")) === "connected", 10_000);
}, 60_000);

afterAll(async () => {
  nvim?.kill();
  window?.close();
  await server?.close();
  await measurer?.close();
  if (deck !== "") await rm(deck, { recursive: true, force: true });
});

describe("nvim with the burfdeck plugin", () => {
  it("sends what is typed, and the window gets the page refitted", async () => {
    const from = view().messages.length;
    await setLine(1, "# Typed in nvim");
    const page = await view().next((message): message is Extract<typeof message, { type: "page" }> => isPage("lead-ins")(message) && message.text.startsWith("# Typed in nvim\n"), from);
    expect(page.source).toBe("typed");
  });

  it("shows the page's problems on their lines in nvim", async () => {
    // A title far too long for two lines even at the smallest size.
    await setLine(1, `# ${Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ")}`);
    await until("the warning", async () => (await lua("#vim.diagnostic.get(0)")) === "1");
    expect(await lua("vim.diagnostic.get(0)[1].lnum")).toBe("0");
    expect(await lua("vim.diagnostic.get(0)[1].message")).toMatch(/^The title takes \d+ lines even at 48px/);
    await setLine(1, "# Short again");
    await until("the warning to clear", async () => (await lua("#vim.diagnostic.get(0)")) === "0");
  });

  it("shows a mistake in the page on its line in nvim", async () => {
    // A second `#` heading on line 3.
    await lua(`vim.api.nvim_buf_set_lines(0, 0, -1, false, { "# The title", "", "# A second title", "", "- A point" }) or 0`);
    await until("the warning", async () => (await lua("#vim.diagnostic.get(0)")) === "1");
    expect(await lua("vim.diagnostic.get(0)[1].lnum")).toBe("2");
    expect(await lua("vim.diagnostic.get(0)[1].message")).toMatch(/^A page has one title/);
  });

  it("reaches the server and comes back refitted within a tenth of a second", async () => {
    // From the moment nvim is told to change the line (which includes starting the remote
    // control's own process, ~10 ms) to the refitted page arriving where the window would be.
    const times: number[] = [];
    for (let i = 0; i < 10; i++) {
      const title = `# Timed ${i}`;
      const from = view().messages.length;
      const start = performance.now();
      await setLine(1, title);
      await view().next((message): message is Extract<typeof message, { type: "page" }> => isPage("lead-ins")(message) && message.text.startsWith(`${title}\n`), from);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? Infinity;
    expect(median, `times: ${times.map((time) => time.toFixed(0)).join(", ")} ms`).toBeLessThan(100);
  });

  it("follows the cursor to another page, and to the screen it is on", async () => {
    // A page of twenty-four points, two screens: its last line is on the second, its first line
    // on the first. nvim moves there as a person would, with keys.
    const from = view().messages.length;
    await run("nvim", ["--server", address, "--remote-send", `<Esc>:edit ${fileOf("one-long-list")}<CR>G`]);
    expect((await view().next(isPage("one-long-list"), from)).fit.screens).toHaveLength(2);
    await view().next(isFocus("one-long-list", 1), from);
    const top = view().messages.length;
    await run("nvim", ["--server", address, "--remote-send", "gg"]);
    await view().next(isFocus("one-long-list", 0), top);
    await run("nvim", ["--server", address, "--remote-send", `<Esc>:buffer ${fileOf("lead-ins")}<CR>`]);
  });

  it("goes back to the file when nvim quits without saving", async () => {
    const saved = await readFile(fileOf("lead-ins"), "utf8");
    const from = view().messages.length;
    await run("nvim", ["--server", address, "--remote-send", "<Esc>:qa!<CR>"]).catch(() => undefined);
    expect((await view().next(isPage("lead-ins", saved), from)).source).toBe("disk");
  });
});
