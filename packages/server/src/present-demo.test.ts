// Presenting a live demo (summary, section 11, "Demos"), in the real app with no display, against
// real Docker: the window's Demos button runs Setup; then D shows the demo's terminal in place of
// the slide with its first step waiting on the input line, Enter runs it, Page Down puts the next
// one there, the presenter view follows and lists the steps, and Ctrl ] goes back to the slide.
//
// The demo is built from ubuntu:24.04, so on a machine that has that image this needs no network.
// Without Docker it is skipped, and says so.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { PresentingAction, ServerMessage } from "@burfdeck/desktop/protocol";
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
if (!hasDocker) console.warn("Skipping presenting a demo: Docker is not installed or not running.");

const lines = (...text: string[]): string => text.join("\n") + "\n";

/** Waits until `expression`, run in the window, is true. */
async function until(view: Page, expression: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The presenting window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** The text of the demo terminal on show in a window, row by row as xterm.js draws it. */
const terminalText = `(document.querySelector(".demo-terminal .xterm-rows")?.textContent ?? "")`;

describe.skipIf(!hasDocker)("presenting a demo", { timeout: 120_000 }, () => {
  let deck = "";
  let measurer: Measurer | undefined;
  let server: Server | undefined;
  let app: ElectronApplication | undefined;
  let editorApp: ElectronApplication | undefined;
  let editorWindow: Page | undefined;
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

  beforeAll(async () => {
    deck = await mkdtemp(join(tmpdir(), "burfdeck-present-demo-"));
    await cp(SPILL_TESTS, deck, { recursive: true });
    // The first page names a demo of three steps: print a file the image was built with, a sum, and
    // a word. The first two are the first page's; the third is the second page's.
    const first = join(deck, "pages", "one-long-list.md");
    await writeFile(first, (await readFile(first, "utf8")) + lines("", "::: demo", "hello", ":::"));
    const hello = join(deck, "demos", "hello");
    await mkdir(hello, { recursive: true });
    await writeFile(join(hello, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo", "COPY greeting.txt ."));
    await writeFile(join(hello, "greeting.txt"), "hello from the demo\n");
    await writeFile(join(hello, "demo.toml"), lines(
        'title = "Hello"',
        "",
        "[[step]]",
        'page = "one-long-list"',
        'run = "cat greeting.txt"',
        'note = "Read the file."',
        "",
        "[[step]]",
        'run = "echo $((6 * 7))"',
        "",
        "[[step]]",
        'page = "sub-bullets-split"',
        'run = "echo three"',
      ),);

    measurer = await startMeasurer();
    server = await startServer({ deck, port: 0, measurer });
    // The window with nvim beside the slide, which has the title bar and its Demos button. nvim
    // keeps its files in the test's folder, as in editor.test.ts, so it never touches the
    // computer's own.
    const environment: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
    editorApp = await electron.launch({
      executablePath: electronPath(),
      args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, `--deck=${deck}`],
      env: { ...environment, XDG_CONFIG_HOME: join(deck, ".config"), XDG_DATA_HOME: join(deck, ".data"), XDG_STATE_HOME: join(deck, ".state") },
    });
    editorWindow = await editorApp.firstWindow();
  }, 120_000);

  it("offers Setup in the window's title bar once the deck has demos, and says when they are ready", async () => {
    const window = editorWindow;
    if (window === undefined) throw new Error("The window did not open.");
    await until(window, `document.querySelector(".titlebar .demos")?.textContent === "Set up demos"`);
    await window.click(".titlebar .demos");
    await until(window, `document.querySelector(".titlebar .demos")?.textContent === "Demos ready"`, 90_000);
    expect(await window.evaluate(`document.querySelector(".toast b")?.textContent`)).toBe("Demos ready");
  });

  it("presents, with the presenter view", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter"] });
    const deadline = Date.now() + 15_000;
    while (audience === undefined || presenter === undefined) {
      if (Date.now() > deadline) throw new Error("The two presenting windows did not open.");
      audience = app.windows().find((each) => /mode=present(&|$)/.test(each.url()));
      presenter = app.windows().find((each) => each.url().includes("mode=presenter"));
      await new Promise((done) => setTimeout(done, 50));
    }
    await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
  });

  afterAll(async () => {
    await app?.close();
    await editorApp?.close();
    await server?.close();
    await measurer?.close();
    // The demo's image, which outlives the server on purpose (Setup is done ahead of time), is
    // this test's own: its name carries the throwaway deck's id.
    const images = execFileSync("docker", ["images", "--format", "{{.Repository}}", "--filter", "reference=burfdeck-demo-*-hello"], { encoding: "utf8" }).split("\n");
    const deckId = createHash("sha256").update(deck).digest("hex").slice(0, 10);
    for (const image of images) if (image === `burfdeck-demo-${deckId}-hello`) execFileSync("docker", ["image", "rm", "-f", image], { stdio: "ignore" });
    if (deck !== "") await rm(deck, { recursive: true, force: true });
  });

  it("offers the page's demo in the presenter view, with D in the keys", async () => {
    await until(view(), `document.querySelector("#presenter .demo-panel button.demo-open")?.textContent === "Hello"`);
    expect(await view().evaluate(`document.querySelector("#presenter .hints")?.textContent ?? ""`)).toContain("Demo");
  });

  it("marks the slide as having a demo beside where it is in the deck, with how many of its steps are run", async () => {
    await until(view(), `document.querySelector("#presenter .progress-row .demo-badge")?.textContent === "DemoHello · 0 of 2 steps runD"`);
  });

  it("shows the demo's terminal in place of the slide on D, with the first step on the input line, not run", async () => {
    await room().keyboard.press("d");
    await until(room(), `${terminalText}.includes("cat greeting.txt")`);
    expect(await room().evaluate(`document.querySelector("#stage [data-burfdeck='canvas']") === null`)).toBe(true);
    expect(await room().evaluate<string>(terminalText)).not.toContain("hello from the demo");
    // The presenter view shows the same terminal, and the steps, the first one marked.
    await until(view(), `${terminalText}.includes("cat greeting.txt")`);
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "cat greeting.txt"`);
    // Only this slide's two steps are listed, numbered as in the whole demo, with the third counted.
    expect(await view().evaluate(`[...document.querySelectorAll("#presenter .demo-step")].map((step) => step.dataset.number + " " + step.querySelector("code").textContent)`)).toEqual(["1 cat greeting.txt", "2 echo $((6 * 7))"]);
    expect(await view().evaluate(`document.querySelector("#presenter .demo-elsewhere")?.textContent`)).toBe("1 step for later slides");
    expect(await view().evaluate(`document.querySelector("#presenter .demo-done")`)).toBeNull();
  });

  it("runs the step on Enter, and puts the next one on the line on Page Down", async () => {
    await room().keyboard.press("Enter");
    await until(room(), `${terminalText}.includes("hello from the demo")`);
    await room().keyboard.press("PageDown");
    await until(room(), `${terminalText}.includes("echo $((6 * 7))")`);
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "echo $((6 * 7))"`);
    await room().keyboard.press("Enter");
    // A row of its own holding only the answer: the rows' text runs together, so it is read row by row.
    await until(room(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "42")`);
    // Both of the slide's steps run: each ticked, and the slide's steps marked done.
    await until(view(), `document.querySelector("#presenter .demo-done")?.textContent === "✓ This slide's steps are done. Ctrl ] goes back to the slide."`);
    expect(await view().evaluate(`[...document.querySelectorAll("#presenter .demo-step")].map((step) => step.dataset.number)`)).toEqual(["✓", "✓"]);
  });

  it("puts any step on the line when it is clicked in the presenter view", async () => {
    await view().click("#presenter .demo-step >> nth=0");
    await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "cat greeting.txt"`);
  });

  it("moves on a step for every press of Page Down, however quick", async () => {
    // From the first step, two presses at once: a clicker pressed twice.
    await room().keyboard.press("PageDown");
    await room().keyboard.press("PageDown");
    // The third step is the next slide's, so it is not listed here: the count says it is on the line.
    await until(view(), `document.querySelector("#presenter .demo-elsewhere")?.textContent === "1 step for later slides, one of them on the input line"`);
    await until(room(), `${terminalText}.includes("echo three")`);
  });

  it("sends every other key to the terminal: B types a letter rather than blanking", async () => {
    await room().keyboard.press("b");
    expect(await room().evaluate(`!document.getElementById("blank").hidden`)).toBe(false);
  });

  it("goes back to the slide in both windows on Ctrl ], and back to the same session on D", async () => {
    await room().keyboard.press("Control+BracketRight");
    await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
    await until(view(), `!document.getElementById("presenter").classList.contains("in-demo")`);
    expect(await view().evaluate(`document.querySelector("#presenter .progress-row .demo-badge")?.textContent`)).toBe("DemoHello · steps done ✓D");
    await room().keyboard.press("d");
    await until(room(), `${terminalText}.includes("hello from the demo")`);
  });

  it("scrolls back through a long output in both windows together, and comes back down on typing", async () => {
    /** The rows on show in a window's demo terminal, as text. */
    const rows = (window: Page): Promise<string[]> => window.evaluate(`[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].map((row) => row.textContent.trimEnd())`);
    const atBottom = (window: Page): Promise<boolean> => window.evaluate(`[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    /** Waits until both windows show the same rows, and gives them. */
    const together = async (): Promise<string[]> => {
      const deadline = Date.now() + 5_000;
      for (;;) {
        const [seen, read] = [await rows(room()), await rows(view())];
        if (JSON.stringify(seen) === JSON.stringify(read)) return seen;
        if (Date.now() > deadline) expect(read).toEqual(seen);
        await new Promise((done) => setTimeout(done, 50));
      }
    };
    // Far more lines than a screen holds, on an emptied input line.
    await room().keyboard.press("Control+e");
    await room().keyboard.press("Control+u");
    await room().keyboard.type("seq 1 200");
    await room().keyboard.press("Enter");
    await until(room(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    await until(view(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);

    // Shift Page Up in the presenter view scrolls back a screen, and the room's window follows.
    await view().keyboard.press("Shift+PageUp");
    await until(view(), `![...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    const screenBack = await together();
    expect(await atBottom(room())).toBe(false);
    // Shift ↑ a line further.
    await view().keyboard.press("Shift+ArrowUp");
    await until(view(), `JSON.stringify([...document.querySelectorAll(".demo-terminal .xterm-rows > div")].map((row) => row.textContent.trimEnd())) !== ${JSON.stringify(JSON.stringify(screenBack))}`);
    const lineBack = await together();
    expect(lineBack).not.toEqual(screenBack);

    // The wheel in the room's window scrolls further back, and the presenter view follows.
    const box = await room().locator(".demo-terminal").boundingBox();
    if (box === null) throw new Error("The room's demo terminal is not on show.");
    await room().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await room().mouse.wheel(0, -400);
    await until(room(), `JSON.stringify([...document.querySelectorAll(".demo-terminal .xterm-rows > div")].map((row) => row.textContent.trimEnd())) !== ${JSON.stringify(JSON.stringify(lineBack))}`);
    expect(await together()).not.toEqual(lineBack);

    // A key typed into the shell brings both windows back to the bottom, where it shows.
    await view().keyboard.press("x");
    await until(room(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    await together();
    await view().keyboard.press("Backspace");

    // Plain Page Up, a clicker's key, steps rather than scrolls, and the step brings both windows
    // back down to the input line it is put on.
    await room().keyboard.press("Shift+PageUp");
    await until(view(), `![...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    await view().keyboard.press("PageUp");
    await until(room(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    await until(view(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "200")`);
    await room().keyboard.press("Control+e");
    await room().keyboard.press("Control+u");
  });

  it("passes the wheel and the scroll keys on to a program on the alternate screen, from either window", async () => {
    // The alternate screen, as vim, less and Claude Code's full-screen mode use it, with cat
    // showing what reaches it: with no lines above to scroll back to, xterm.js turns the wheel into
    // the up arrow, which the terminal echoes as ^[[A.
    await room().keyboard.type("printf '\\033[?1049h'; cat -v");
    await room().keyboard.press("Enter");
    await new Promise((done) => setTimeout(done, 500));
    const box = await view().locator("#presenter .demo-terminal").boundingBox();
    if (box === null) throw new Error("The presenter view's demo terminal is not on show.");
    await view().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await view().mouse.wheel(0, -100);
    await until(room(), `${terminalText}.includes("^[[A")`);
    // Shift ↑ there turns the wheel too, for a program that did not take the mouse an arrow key.
    await room().keyboard.press("Control+c");
    await room().keyboard.type("clear; cat -v");
    await room().keyboard.press("Enter");
    await new Promise((done) => setTimeout(done, 500));
    await view().keyboard.press("Shift+ArrowUp");
    await until(room(), `${terminalText}.includes("^[[A")`);
    // And for one that took the mouse, as Claude Code's own screen does, the wheel's mouse code (64
    // is the wheel turned up), from the presenter view's Shift Page Up as from the room's.
    await room().keyboard.press("Control+c");
    await room().keyboard.type("printf '\\033[?1000h\\033[?1006h'; clear; cat -v");
    await room().keyboard.press("Enter");
    await new Promise((done) => setTimeout(done, 500));
    await view().keyboard.press("Shift+PageUp");
    await until(room(), `${terminalText}.includes("^[[<64;")`);
    await room().keyboard.press("Control+c");
    await room().keyboard.type("clear; cat -v");
    await room().keyboard.press("Enter");
    await new Promise((done) => setTimeout(done, 500));
    await room().keyboard.press("Shift+ArrowUp");
    await until(room(), `${terminalText}.includes("^[[<64;")`);
    // Out of cat, the mouse and the alternate screen, and back to the slide.
    await room().keyboard.press("Control+c");
    await room().keyboard.type("printf '\\033[?1000l\\033[?1006l\\033[?1049l'");
    await room().keyboard.press("Enter");
    await room().keyboard.press("Control+BracketRight");
  });

  it("opens the demo, steps it, blanks over it and closes it when the assistant tools press the keys from outside", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
    const assistant = await Client.connect(server.url);
    let id = 0;
    /** The server's last answer, for what it says about the demo on show. */
    let shown: Extract<ServerMessage, { type: "shown" }> | undefined;
    /** Presses `action` as presenting_action does, and gives back what the presenting window said it did. */
    const pressing = async (action: PresentingAction): Promise<string> => {
      const asked = ++id;
      const from = assistant.messages.length;
      assistant.send({ type: "navigate", id: asked, action });
      const answer = await assistant.next((message): message is Extract<ServerMessage, { type: "shown" | "error" }> => (message.type === "shown" || message.type === "error") && message.id === asked, from, 15_000);
      shown = answer.type === "shown" ? answer : undefined;
      return answer.type === "shown" ? (answer.note ?? "") : `refused: ${answer.message}`;
    };
    try {
      expect(await pressing("demo")).toBe('Showing the demo "Hello" in place of the slide. close goes back to the slide.');
      await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']") === null && document.querySelector(".demo-terminal") !== null`);
      // Back to the first step, whichever the tests above left on the line, then on one.
      for (let press = 0; press < 4 && !(await pressing("demo-previous-step")).includes("first step is already"); press++);
      await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "cat greeting.txt"`);
      expect(await pressing("demo-next-step")).toBe("Step 2 of 3 is on the demo's input line: `echo $((6 * 7))`. demo-run-step runs it.");
      await until(view(), `document.querySelector("#presenter li.on-line code")?.textContent === "echo $((6 * 7))"`);
      // The answer says which demo is on show and lists the slide's steps, as the presenter view
      // does: the first page's two, both run by the test above, and one more for a later slide.
      expect(shown?.demo).toEqual({
        name: "hello",
        title: "Hello",
        step: 1,
        total: 3,
        steps: [
          { number: 1, kind: "run", text: "cat greeting.txt", run: "cat greeting.txt", note: "Read the file.", ran: true },
          { number: 2, kind: "run", text: "echo $((6 * 7))", run: "echo $((6 * 7))", ran: true },
        ],
        before: 0,
        after: 1,
        browsing: false,
      });
      // Enter from outside: on into the next slide's step, as Page Down allows, and run it.
      await pressing("demo-next-step");
      expect(await pressing("demo-run-step")).toBe('Pressed Enter in the demo "Hello", with step 3 of 3 on its input line: `echo three`. demo-next-step puts the next one there.');
      await until(room(), `[...document.querySelectorAll(".demo-terminal .xterm-rows > div")].some((row) => row.textContent.trim() === "three")`);
      // Blanking works over a demo from outside, where at the keyboard B goes to the shell.
      expect(await pressing("blank")).toBe("The room's screen is blank. blank again brings it back.");
      await until(room(), `!document.getElementById("blank").hidden`);
      expect(await pressing("blank")).toBe('The room\'s screen is back, showing the demo "Hello".');
      await until(room(), `document.getElementById("blank").hidden`);
      expect(await pressing("close")).toBe('Back to the slide from the demo "Hello". Its terminal carries on, for going back to.');
      expect(shown?.demo).toBeUndefined();
      // Back on the slide, the answer still says the slide has a demo, and that it is set up: a
      // phone lights its Demo key from that.
      expect(shown?.pageDemos).toEqual([{ name: "hello", title: "Hello", ready: true }]);
      expect(await pressing("demo-run-step")).toBe("No demo is on show, so there is no step to run. demo shows this page's next demo.");
      await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
      await until(view(), `!document.getElementById("presenter").classList.contains("in-demo")`);
    } finally {
      assistant.close();
    }
  });
});
