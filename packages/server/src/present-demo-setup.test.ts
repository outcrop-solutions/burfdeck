// A demo that asks before it can run, and shows a web page, in the real app with no display,
// against real Docker and a Chrome with no window: the window's Demos button asks Setup's question
// in a dialog and then shows the demo's setup command in a terminal there, which prints a login's
// code and address, as gh auth login does, and asks for a passphrase, pasted in; while
// presenting, Enter on a step that opens a web page shows a live copy of the page in place of the
// terminal, in both presenting windows, until the browser is closed; and Page Down, Page Up and
// Enter pressed in that page drive the demo's steps, as they do on the terminal.
//
// Built from ubuntu:24.04, so on a machine that has that image this needs no network. Skipped
// without Docker; the browser part is skipped without Chrome.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { testChrome } from "./test-chrome.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");
const hasDocker = ((): boolean => {
  try {
    execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
if (!hasDocker) console.warn("Skipping a demo's setup and browser steps in the app: Docker is not installed or not running.");
const chrome = await testChrome();

const lines = (...text: string[]): string => text.join("\n") + "\n";

/** Waits until `expression`, run in the window, is true. */
async function until(view: Page, expression: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** The text of a terminal in a window, row by row as xterm.js draws it. */
const terminalText = (within: string): string => `(document.querySelector("${within} .xterm-rows")?.textContent ?? "")`;

describe.skipIf(!hasDocker)("a demo's setup and browser steps, in the app", { timeout: 120_000 }, () => {
  let deck = "";
  let site: HttpServer | undefined;
  // Keys for the pages under /keys/ to press in themselves, one each time they ask, and what the
  // page last said of itself: which page it is, and how many marks are drawn on it.
  const keys: string[] = [];
  let told: { at: string; pieces: number } | undefined;
  let measurer: Measurer | undefined;
  let server: Server | undefined;
  let editorApp: ElectronApplication | undefined;
  let editor: Page | undefined;
  let app: ElectronApplication | undefined;
  let audience: Page | undefined;
  let presenter: Page | undefined;
  const window = (): Page => {
    if (editor === undefined) throw new Error("The window did not open.");
    return editor;
  };
  const room = (): Page => {
    if (audience === undefined) throw new Error("The audience's window did not open.");
    return audience;
  };
  const view = (): Page => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    return presenter;
  };

  beforeAll(async () => {
    deck = await mkdtemp(join(tmpdir(), "burfdeck-present-demo-setup-"));
    await cp(SPILL_TESTS, deck, { recursive: true });
    // The page presses Ctrl ] itself, once, a moment after it loads, as the presenter would.
    // Pages under /keys/ press nothing of their own: they ask the test, every tenth of a second,
    // for a key to press, as the presenter would press it in Chrome, and say how they are.
    site = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/next-key") {
        told = { at: url.searchParams.get("at") ?? "", pieces: Number(url.searchParams.get("pieces")) };
        response.end(keys.shift() ?? "");
      } else if (url.pathname.startsWith("/keys/")) {
        response.end(
          `<body style="margin:0;background:#1f9d63;color:white;font:80px sans-serif"><h1>${url.pathname}</h1><script>
            setInterval(async () => {
              const pieces = document.querySelector("burfdeck-layer")?.shadowRoot?.querySelectorAll(".piece").length ?? 0;
              const key = await (await fetch("/next-key?at=" + encodeURIComponent(location.pathname) + "&pieces=" + pieces)).text();
              if (key !== "") dispatchEvent(new KeyboardEvent("keydown", { key, code: key }));
            }, 100);
          </script></body>`,
        );
      } else {
        response.end(
          `<body style="margin:0;background:#2f5bff;color:white;font:80px sans-serif">The repository<script>setTimeout(() => dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, code: "BracketRight", key: "]" })), 1500)</script></body>`,
        );
      }
    });
    await new Promise<void>((done) => site?.listen(0, "127.0.0.1", done));
    const address = site.address();
    const page = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/`;

    const first = join(deck, "pages", "one-long-list.md");
    await writeFile(first, (await readFile(first, "utf8")) + lines("", "::: demo", "repo", ":::"));
    const repo = join(deck, "demos", "repo");
    await mkdir(repo, { recursive: true });
    await writeFile(join(repo, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo"));
    await writeFile(
      join(repo, "demo.toml"),
      lines(
        'title = "A repository"',
        "[[ask]]",
        'question = "Your GitHub user name?"',
        'env = "GITHUB_USER"',
        "[[setup]]",
        `run = 'printf "! First copy your one-time code: \\033[1m4B2C-8D1E\\033[0m\\nOpen https://github.com/login/device in your browser.\\n"; read -r -p "Passphrase: " phrase; echo "$phrase" > /tmp/unlocked'`,
        "[[step]]",
        'run = "echo user=$GITHUB_USER unlocked=$(cat /tmp/unlocked)"',
        "[[step]]",
        `open = "${page}"`,
        'note = "The repository, on GitHub."',
        // Driven from Chrome: two pages with a mark between them, then a command.
        "[[step]]",
        `open = "${page}keys/one"`,
        "[[step]]",
        'mark-page = "h1"',
        "[[step]]",
        `open = "${page}keys/two"`,
        "[[step]]",
        'run = "echo after the browser"',
      ),
    );

    measurer = await startMeasurer();
    server = await startServer({
      deck,
      port: 0,
      measurer,
      settings: join(deck, ".config", "burfdeck"),
      ...(chrome === undefined ? {} : { browser: { executable: chrome, headless: true } }),
    });
    const environment: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
    editorApp = await electron.launch({
      executablePath: electronPath(),
      args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, `--deck=${deck}`],
      env: { ...environment, XDG_CONFIG_HOME: join(deck, ".config"), XDG_DATA_HOME: join(deck, ".data"), XDG_STATE_HOME: join(deck, ".state") },
    });
    editor = await editorApp.firstWindow();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await editorApp?.close();
    await server?.close();
    await measurer?.close();
    site?.close();
    const deckId = createHash("sha256").update(deck).digest("hex").slice(0, 10);
    try {
      execFileSync("docker", ["image", "rm", "-f", `burfdeck-demo-${deckId}-repo`], { stdio: "ignore" });
    } catch {
      // Never built.
    }
    if (deck !== "") await rm(deck, { recursive: true, force: true });
  });

  it("asks Setup's question in a dialog, then shows the setup command's terminal for the passphrase", async () => {
    await until(window(), `document.querySelector(".titlebar .demos")?.textContent === "Set up demos"`);
    await window().click(".titlebar .demos");
    await until(window(), `document.querySelector(".demo-setup-overlay:not([hidden]) .demo-question")?.textContent === "Your GitHub user name?"`, 90_000);
    await window().fill(".demo-ask input", "octocat");
    await window().click(".demo-setup-go");
    await until(window(), `${terminalText(".demo-setup-overlay")}.includes("Passphrase:")`, 30_000);
    expect(await window().evaluate(`document.querySelector(".demo-setup-overlay .export-title")?.textContent`)).toBe("Setting up A repository");
    // A way out, while the commands run: every other key is theirs.
    expect(await window().evaluate(`document.querySelector(".demo-setup-overlay .demo-setup-stop")?.textContent`)).toBe("Stop setup");
    // The login's code is on the clipboard already, and its address has a button that opens it in
    // the presenter's own browser (here, a stand-in that only notes the address).
    const desktop = editorApp;
    if (desktop === undefined) throw new Error("The app did not start.");
    await until(window(), `document.querySelector(".demo-setup-finds .demo-find-code")?.textContent === "4B2C-8D1E"`);
    expect(await window().evaluate(`document.querySelector(".demo-setup-finds .demo-find-copy")?.textContent`)).toBe("Copied");
    expect(await desktop.evaluate(({ clipboard }) => clipboard.readText())).toBe("4B2C-8D1E");
    await desktop.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { opened });
      shell.openExternal = (link: string) => {
        opened.push(link);
        return Promise.resolve();
      };
    });
    expect(await window().evaluate(`document.querySelector(".demo-setup-finds .demo-find-open")?.textContent`)).toBe("Open github.com/login/device");
    await window().click(".demo-setup-finds .demo-find-open");
    await new Promise((done) => setTimeout(done, 300));
    expect(await desktop.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(["https://github.com/login/device"]);
    // The passphrase, pasted with Ctrl Shift V: the next test sees it arrived.
    await desktop.evaluate(({ clipboard }) => clipboard.writeText("hunter2"));
    await window().keyboard.press("Control+Shift+KeyV");
    await until(window(), `${terminalText(".demo-setup-overlay")}.includes("Passphrase: hunter2")`);
    await window().keyboard.press("Enter");
    await until(window(), `document.querySelector(".demo-setup-overlay")?.hidden === true`);
    await until(window(), `document.querySelector(".titlebar .demos")?.textContent === "Demos ready"`);
  });

  it("presents the demo with the answer and the setup command's work in place", async () => {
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
    await room().keyboard.press("d");
    await until(room(), `${terminalText("#stage")}.includes("echo user=")`);
    await room().keyboard.press("Enter");
    await until(room(), `${terminalText("#stage")}.includes("user=octocat unlocked=hunter2")`);
  });

  it.skipIf(chrome === undefined)("shows a browser step's page in place of the terminal on Enter, back to the terminal on Ctrl ] with the page left running, and again on Ctrl Shift B, until the browser is closed", async () => {
    await room().keyboard.press("PageDown");
    await until(view(), `document.querySelector("#presenter li.on-line .demo-opens")?.textContent === "Opens in the browser"`);
    expect(await view().evaluate(`document.querySelector("#presenter .hints")?.textContent ?? ""`)).toContain("Open the page");
    await room().keyboard.press("Enter");
    const copy = `document.querySelector(".demo-browser:not([hidden]) img")?.getAttribute("src")?.startsWith("data:image/jpeg") === true`;
    await until(room(), copy);
    await until(view(), copy);
    // The presenter view has stepped aside, minimised, to show Chrome on the presenter's screen.
    const minimised = async (): Promise<boolean | undefined> =>
      app?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes("mode=presenter"))?.isMinimized());
    const started = Date.now();
    while ((await minimised()) !== true && Date.now() - started < 5000) await new Promise((done) => setTimeout(done, 50));
    expect(await minimised()).toBe(true);
    // Ctrl ] in the page: the terminal again, the presenter view back over Chrome, and it offers the browser back.
    await until(room(), `document.querySelector(".demo-browser")?.hidden === true`);
    const back = Date.now();
    while ((await minimised()) !== false && Date.now() - back < 5000) await new Promise((done) => setTimeout(done, 50));
    expect(await minimised()).toBe(false);
    await until(view(), `document.querySelector("#presenter .demo-show-browser")?.textContent === "Back to the browser"`);
    expect(await view().evaluate(`document.querySelector("#presenter .hints")?.textContent ?? ""`)).toContain("Ctrl Shift B");
    await room().keyboard.press("Control+Shift+KeyB");
    await until(room(), copy);
    await until(view(), `document.querySelector("#presenter .demo-show-browser") === null`);
    expect(await view().evaluate(`document.querySelector("#presenter .demo-close-browser")?.textContent`)).toBe("Close browser");
    await view().click("#presenter .demo-close-browser");
    await until(room(), `document.querySelector(".demo-browser")?.hidden === true`);
    await until(view(), `document.querySelector("#presenter .demo-close-browser") === null`);
  });

  it.skipIf(chrome === undefined)("steps the demo with Page Down and Page Up pressed in the browser's page, and runs the step with Enter there, marking the page in place", async () => {
    const onLine = `document.querySelector("#presenter li.on-line code")?.textContent`;
    const copy = `document.querySelector(".demo-browser:not([hidden]) img")?.getAttribute("src")?.startsWith("data:image/jpeg") === true`;
    /** Waits until the page in Chrome says `ready` of itself. */
    const pageSays = async (ready: (page: { at: string; pieces: number }) => boolean, what: string): Promise<void> => {
      const started = Date.now();
      while (told === undefined || !ready(told)) {
        if (Date.now() - started > 15_000) throw new Error(`The page never said ${what}.`);
        await new Promise((done) => setTimeout(done, 50));
      }
    };
    await room().keyboard.press("PageDown");
    await until(view(), `${onLine}?.endsWith("/keys/one") === true`);
    await room().keyboard.press("Enter");
    await until(room(), copy);
    await pageSays((page) => page.at === "/keys/one", "it is the first page");
    // The presenter view says which keys work in the browser.
    const hints = `document.querySelector("#presenter .hints")?.textContent ?? ""`;
    await until(view(), `(${hints}).includes("next and previous step")`);
    expect(await view().evaluate(hints)).toContain("Scroll the page");

    // Page Down in the page: the mark step on the input line, in the presenter view, the browser still on show.
    keys.push("PageDown");
    await until(view(), `${onLine} === "h1"`);
    expect(await view().evaluate(hints)).toContain("Mark it");
    // Enter in the page: marked in place, with no trip back to the terminal.
    keys.push("Enter");
    await pageSays((page) => page.at === "/keys/one" && page.pieces === 1, "it is marked");
    await until(view(), `document.querySelector("#presenter li.on-line .demo-step")?.dataset.number === "✓"`);
    expect(await room().evaluate(`document.querySelector(".demo-browser")?.hidden`)).toBe(false);
    // Page Up and Page Down go back to the first page and on to the second; the room's copy follows.
    keys.push("PageUp");
    await until(view(), `${onLine}?.endsWith("/keys/one") === true`);
    keys.push("PageDown", "PageDown");
    await until(view(), `${onLine}?.endsWith("/keys/two") === true`);
    await pageSays((page) => page.at === "/keys/two", "it is the second page");
    await until(room(), copy);
    // On to a command: back to the terminal in both windows, the command on the line and not run.
    keys.push("PageDown");
    await until(view(), `${onLine} === "echo after the browser"`);
    await until(room(), `document.querySelector(".demo-browser")?.hidden === true`);
    await until(room(), `${terminalText("#stage")}.includes("echo after the browser")`);
    // Once on the input line, not twice, as it would be with the command's output under it.
    expect(await room().evaluate(`${terminalText("#stage")}.split("after the browser").length - 1`)).toBe(1);
    await view().click("#presenter .demo-close-browser");
    await until(view(), `document.querySelector("#presenter .demo-close-browser") === null`);
  });
});
