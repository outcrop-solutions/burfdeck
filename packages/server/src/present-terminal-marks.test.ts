// A demo's `mark` steps drawn on its terminal while presenting (docs/file-formats.md, section 9,
// "Marks"), in the real app with no display, against real Docker: a command prints known text,
// Enter on a mark step draws a mark on that text in both presenting windows, the marks build up
// with their callouts numbered, stay on their lines as the terminal scrolls, a mark whose text is
// not there is reported as not found, and the next command clears them.
//
// The demo is built from ubuntu:24.04, so on a machine that has that image this needs no network.
// Without Docker it is skipped, and says so.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { DemoInfo, ServerMessage } from "@burfdeck/desktop/protocol";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client } from "./test-client.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");
const hasDocker = ((): boolean => {
  try {
    execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
if (!hasDocker) console.warn("Skipping marks on a demo's terminal: Docker is not installed or not running.");

const lines = (...text: string[]): string => text.join("\n") + "\n";

/** Waits until `expression`, run in the window, is true. */
async function until(view: Page, expression: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The presenting window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** The rows of the demo terminal on show, as xterm.js draws them. */
const ROWS = `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")]`;

/**
 * Where a mark is drawn, against the row its text is on: the row (the first whose text starts with
 * `starts`), the mark's distance from the row's top and left edge, and its width and height, all in
 * the window's pixels. The mark is the element xterm.js keeps over its text (`.terminal-mark`), so
 * its box is the text's own cells.
 */
const placeOf = (step: number, starts: string): string => `(() => {
  const mark = document.querySelector('.demo-terminal .terminal-mark[data-step="${step}"]');
  const row = ${ROWS}.find((each) => each.textContent.startsWith(${JSON.stringify(starts)}));
  if (mark === null || row === undefined || mark.style.display === "none") return null;
  const at = mark.getBoundingClientRect();
  const line = row.getBoundingClientRect();
  return { top: at.top - line.top, left: at.left - line.left, width: at.width, height: at.height, rowTop: line.top, rowHeight: line.height };
})()`;

type Place = { top: number; left: number; width: number; height: number; rowTop: number; rowHeight: number };

describe.skipIf(!hasDocker)("marks on a demo's terminal", { timeout: 180_000 }, () => {
  let deck = "";
  let measurer: Measurer | undefined;
  let server: Server | undefined;
  let app: ElectronApplication | undefined;
  let watcher: Client | undefined;
  let audience: Page | undefined;
  let presenter: Page | undefined;
  const room = (): Page => {
    if (audience === undefined) throw new Error("The audience's window did not open.");
    return audience;
  };
  const view = (): Page => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    return presenter;
  };
  /** The demo as the server last told the windows. */
  const board = (): DemoInfo | undefined =>
    watcher?.messages
      .filter((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos")
      .at(-1)
      ?.demos.find((demo) => demo.name === "board");

  /** Waits until the demo, as the server last told the windows, is as `check` wants. */
  const serverSays = async (check: (demo: DemoInfo) => boolean): Promise<void> => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const demo = board();
      if (demo !== undefined && check(demo)) return;
      if (Date.now() > deadline) throw new Error(`The server never said so; it said ${JSON.stringify(demo)}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };

  beforeAll(async () => {
    deck = await mkdtemp(join(tmpdir(), "burfdeck-terminal-marks-"));
    await cp(SPILL_TESTS, deck, { recursive: true });
    const first = join(deck, "pages", "one-long-list.md");
    await writeFile(first, (await readFile(first, "utf8")) + lines("", "::: demo", "board", ":::"));
    // A command that prints more than a screen, so the terminal has lines to scroll back through,
    // ending with a menu of tools, as `mcp tools/list` prints one in the sample lecture.
    const folder = join(deck, "demos", "board");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo", "COPY tools.txt ."));
    await writeFile(
      join(folder, "tools.txt"),
      lines("list_cards   List the cards in one column of the board", "  column (string, required)", "move_card    Move one card to another column", "  number (integer, required)", "  to (string, required)"),
    );
    await writeFile(
      join(folder, "demo.toml"),
      lines(
        'title = "Board"',
        "",
        "[[step]]",
        'run = "seq 1 80; cat tools.txt"',
        "",
        "[[step]]",
        'mark = "list_cards"',
        `callout = "The tool's name"`,
        "",
        "[[step]]",
        'mark = "column (string, required)"',
        'callout = "What it needs"',
        "",
        "[[step]]",
        'mark = "no_such_tool"',
        "",
        "[[step]]",
        'run = "echo done"',
      ),
    );

    measurer = await startMeasurer();
    server = await startServer({ deck, port: 0, measurer });
    // Setup, as the window's Demos button runs it: the demo has no questions or setup commands, so
    // a plain connection can ask for it.
    watcher = await Client.connect(server.url);
    watcher.send({ type: "demos-setup" });
    await watcher.next((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos" && message.setup === "done", 0, 150_000);
    app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter"] });
    const deadline = Date.now() + 15_000;
    while (audience === undefined || presenter === undefined) {
      if (Date.now() > deadline) throw new Error("The two presenting windows did not open.");
      audience = app.windows().find((each) => /mode=present(&|$)/.test(each.url()));
      presenter = app.windows().find((each) => each.url().includes("mode=presenter"));
      await new Promise((done) => setTimeout(done, 50));
    }
    await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
  }, 180_000);

  afterAll(async () => {
    watcher?.close();
    await app?.close();
    await server?.close();
    await measurer?.close();
    // The demo's image outlives the server on purpose (Setup is done ahead of time); this one is the test's own.
    const deckId = createHash("sha256").update(deck).digest("hex").slice(0, 10);
    execFileSync("docker", ["image", "rm", "-f", `burfdeck-demo-${deckId}-board`], { stdio: "ignore" });
    if (deck !== "") await rm(deck, { recursive: true, force: true });
  });

  it("runs the command that prints the tools", async () => {
    await room().keyboard.press("d");
    await until(room(), `${ROWS}.some((row) => row.textContent.includes("seq 1 80; cat tools.txt"))`);
    await room().keyboard.press("Enter");
    await until(room(), `${ROWS}.some((row) => row.textContent.trimEnd() === "  to (string, required)")`);
    await until(view(), `${ROWS}.some((row) => row.textContent.trimEnd() === "  to (string, required)")`);
    await room().keyboard.press("PageDown");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "list_cards"`);
  });

  it("marks the text on Enter in both windows, on its own row and columns", async () => {
    await room().keyboard.press("Enter");
    for (const window of [room(), view()]) {
      await until(window, `${placeOf(1, "list_cards")} !== null`);
      const place = await window.evaluate<Place>(placeOf(1, "list_cards"));
      // On the row with the text, as tall as it, starting at its first column.
      expect(place.top).toBeCloseTo(0, 0);
      expect(place.height).toBeCloseTo(place.rowHeight, 0);
      expect(place.left).toBeCloseTo(0, 0);
    }
    expect(await room().evaluate(`document.querySelectorAll(".demo-terminal .terminal-mark").length`)).toBe(1);
    await until(view(), `document.querySelector("#presenter .demo-step .demo-not-found") === null`);
  });

  it("builds up the marks, numbering their callouts, with the second on its text two columns in", async () => {
    await room().keyboard.press("PageDown");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "column (string, required)"`);
    await room().keyboard.press("Enter");
    for (const window of [room(), view()]) {
      await until(window, `${placeOf(2, "  column (string, required)")} !== null`);
      const first = await window.evaluate<Place>(placeOf(1, "list_cards"));
      const second = await window.evaluate<Place>(placeOf(2, "  column (string, required)"));
      // Ten characters and 25: the same width a character. The second starts two characters in.
      const cell = first.width / 10;
      expect(second.width / 25).toBeCloseTo(cell, 1);
      expect(second.left).toBeCloseTo(2 * cell, 0);
      expect(second.top).toBeCloseTo(0, 0);
      // The first is still there, on its row.
      expect(first.top).toBeCloseTo(0, 0);
      // Each mark's words, numbered in the order they came in, with a badge of the same number on the mark.
      expect(await window.evaluate(`[...document.querySelectorAll(".demo-terminal .terminal-mark-callout")].map((callout) => callout.textContent)`)).toEqual(["1The tool's name", "2What it needs"]);
      expect(await window.evaluate(`[...document.querySelectorAll(".demo-terminal .terminal-mark-badge")].map((badge) => badge.textContent)`)).toEqual(["1", "2"]);
    }
    await serverSays((demo) => JSON.stringify(demo.steps.map((step) => step.found)) === JSON.stringify([undefined, true, true, undefined, undefined]));
  });

  it("keeps each mark on its line as the terminal scrolls, in both windows", async () => {
    const before = [await room().evaluate<Place>(placeOf(1, "list_cards")), await view().evaluate<Place>(placeOf(1, "list_cards"))];
    // Three lines back: the rows move down three, and the marks with them. The presenter view follows.
    for (let press = 0; press < 3; press++) await room().keyboard.press("Shift+ArrowUp");
    for (const [index, window] of [room(), view()].entries()) {
      const was = before[index];
      if (was === undefined) throw new Error("The mark was not drawn before scrolling.");
      await until(window, `(${placeOf(1, "list_cards")})?.rowTop > ${was.rowTop + 2.5 * was.rowHeight}`);
      const after = await window.evaluate<Place>(placeOf(1, "list_cards"));
      expect(after.rowTop - was.rowTop).toBeCloseTo(3 * was.rowHeight, 0);
      for (const [step, starts] of [
        [1, "list_cards"],
        [2, "  column (string, required)"],
      ] as const) {
        expect((await window.evaluate<Place>(placeOf(step, starts))).top).toBeCloseTo(0, 0);
      }
    }
  });

  it("draws nothing for text that is not there, and the presenter view and the server say it was not found", async () => {
    // Page Down brings both windows back to the bottom, where the step goes.
    await room().keyboard.press("PageDown");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "no_such_tool"`);
    await room().keyboard.press("Enter");
    await until(view(), `document.querySelector("#presenter li.on-line .demo-not-found")?.textContent === "Not found: the text is not there, so nothing was marked"`);
    expect(await room().evaluate(`document.querySelectorAll(".demo-terminal .terminal-mark").length`)).toBe(2);
    await serverSays((demo) => JSON.stringify(demo.steps.map((step) => step.found)) === JSON.stringify([undefined, true, true, false, undefined]));
    // The phone remote is told the same, beside each step, through what the server knows of the demo on show.
    if (watcher === undefined) throw new Error("No connection to the server.");
    const from = watcher.messages.length;
    watcher.send({ type: "navigate", id: 1 });
    const shown = await watcher.next((message): message is Extract<ServerMessage, { type: "shown" }> => message.type === "shown" && message.id === 1, from, 15_000);
    expect(shown.demo?.steps.map((step) => [step.number, step.found])).toEqual([
      [1, undefined],
      [2, true],
      [3, true],
      [4, false],
      [5, undefined],
    ]);
  });

  it("clears the marks when the demo is left, and finds the last command's output again on coming back", async () => {
    await room().keyboard.press("Control+BracketRight");
    await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
    await room().keyboard.press("d");
    await until(room(), `${ROWS}.some((row) => row.textContent.trimEnd() === "  to (string, required)")`);
    expect(await room().evaluate(`document.querySelectorAll(".demo-terminal .terminal-mark").length`)).toBe(0);
    // The terminal was drawn again from what the server kept, and still knows where the last
    // command's output starts: the first step's mark lands on the tool's name again.
    await view().click("#presenter .demo-step >> nth=1");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "list_cards"`);
    await room().keyboard.press("Enter");
    for (const window of [room(), view()]) {
      await until(window, `${placeOf(1, "list_cards")} !== null`);
      expect((await window.evaluate<Place>(placeOf(1, "list_cards"))).top).toBeCloseTo(0, 0);
    }
  });

  it("clears the marks in both windows when the next command runs", async () => {
    await view().click("#presenter .demo-step >> nth=4");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "echo done"`);
    await room().keyboard.press("Enter");
    await until(room(), `${ROWS}.some((row) => row.textContent.trimEnd() === "done")`);
    for (const window of [room(), view()]) await until(window, `document.querySelectorAll(".demo-terminal .terminal-mark").length === 0`);
    // A mark step now looks only in what `echo done` printed.
    await view().click("#presenter .demo-step >> nth=1");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "list_cards"`);
    await room().keyboard.press("Enter");
    await until(view(), `document.querySelector("#presenter li.on-line .demo-not-found") !== null`);
    expect(await room().evaluate(`document.querySelectorAll(".demo-terminal .terminal-mark").length`)).toBe(0);
  });
});
