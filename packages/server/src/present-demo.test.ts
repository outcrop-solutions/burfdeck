// Presenting a live demo (summary, section 11, "Demos"), in the real app with no display, against
// real Docker: the window's Demos button runs Setup; then D shows the demo's terminal in place of
// the slide with its first step waiting on the input line, Enter runs it, Page Down puts the next
// one there, the presenter view follows and lists the steps, and Ctrl ] goes back to the slide.
//
// The demo is built from ubuntu:24.04, so on a machine that has that image this needs no network.
// Without Docker it is skipped, and says so.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";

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
    await room().keyboard.press("Control+BracketRight");
  });
});
