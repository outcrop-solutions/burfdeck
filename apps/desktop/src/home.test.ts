// The app started on its own (issue 60), end to end: the real app, with no display, started with
// no server, as the AppImage is. It shows the no-project screen, and opens a deck with a server it
// runs itself. The folder chooser is answered by the test, from inside the app's main process,
// since a real one would wait for a person.
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appMain, electronPath, NO_DISPLAY } from "./measure.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let home = "";
let project = "";
const running: ElectronApplication[] = [];

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "burfdeck-home-"));
  // A project with two decks: the spill tests, twice, under different names.
  project = join(home, "lectures");
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "week-1"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "week-2"), { recursive: true });
  await mkdir(join(home, "empty"), { recursive: true });
  await mkdir(join(home, "config", "nvim"), { recursive: true });
});
afterAll(async () => {
  if (home !== "") await rm(home, { recursive: true, force: true });
});
afterEach(async () => {
  for (const app of running.splice(0)) await app.close().catch(() => undefined);
});

/**
 * The app, started on its own with `args`, its settings in a folder of the test's own (`settings`,
 * so a test can start it again with what it remembered), its server on any free port.
 */
async function start(settings: string, args: string[] = []): Promise<ElectronApplication> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
  const app = await electron.launch({
    executablePath: electronPath(),
    args: [...NO_DISPLAY, appMain(), "--port=0", ...args],
    env: { ...environment, XDG_CONFIG_HOME: join(home, settings), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state") },
  });
  running.push(app);
  return app;
}

/** Answers the app's next folder choosers with `folder`, as if the author had picked it. */
async function choose(app: ElectronApplication, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [picked] });
  }, folder);
}

/** Waits until `expression`, run in `page`, is true. */
async function until(page: Page, expression: string, timeout = 20_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await page.evaluate<boolean>(expression).catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${expression}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** The app's editor window, once it has opened and nvim shows `text`. */
async function editorWindow(app: ElectronApplication, text: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const window = app.windows().find((each) => each.url().includes("mode=window"));
    if (window !== undefined) {
      await until(window, `(window.burfdeckTerminalText?.() ?? "").includes(${JSON.stringify(text)}) && document.querySelector(".screen") !== null`, 30_000);
      return window;
    }
    if (Date.now() > deadline) throw new Error("The editor window did not open.");
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** Whether anything is listening at the server's address (ws://127.0.0.1:<port>/). */
function answers(url: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(Number(new URL(url).port), "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

describe("the app started on its own", { timeout: 90_000 }, () => {
  it("shows the no-project screen, with nothing recent yet", async () => {
    const app = await start("settings-empty");
    const window = await app.firstWindow();
    await until(window, `document.querySelector(".home .recent .none") !== null`);
    const shown = await window.evaluate<{ name: string; actions: string[]; recent: string }>(`({
      name: document.querySelector(".home .name").textContent,
      actions: [...document.querySelectorAll(".home .action b")].map((b) => b.textContent),
      recent: document.querySelector(".home .recent .none").textContent,
    })`);
    expect(shown).toEqual({ name: "burfdeck", actions: ["Open a deck or project…", "Start from the sample"], recent: "Decks you open will be listed here." });
  });

  it("gives every window it makes burfdeck's icon, a window made later too (issue 154)", async () => {
    const app = await start("settings-icon");
    await app.firstWindow();
    // Each icon a window is given, recorded from inside the app; then a window is made, as any
    // later feature of the app would make one.
    const given = await app.evaluate(({ BrowserWindow }) => {
      const icons: { window: number; size: { width: number; height: number } }[] = [];
      // Kept to be called on each window in turn, with that window as `this`.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const setIcon = BrowserWindow.prototype.setIcon;
      BrowserWindow.prototype.setIcon = function (this: InstanceType<typeof BrowserWindow>, icon: Parameters<typeof setIcon>[0]) {
        icons.push({ window: this.id, size: typeof icon === "string" ? { width: 0, height: 0 } : icon.getSize() });
        setIcon.call(this, icon);
      };
      const made = new BrowserWindow({ show: false });
      const found = icons.filter((each) => each.window === made.id);
      made.destroy();
      return found;
    });
    expect(given).toEqual([{ window: expect.any(Number) as number, size: { width: 256, height: 256 } }]);
  });

  it("opens a deck chosen beside nvim, stops its server with the window, and lists it next time", async () => {
    const app = await start("settings-remember");
    const window = await app.firstWindow();
    await until(window, `document.querySelector(".home .recent h2") !== null`);
    await choose(app, join(project, "week-1"));
    await window.click(".home .action.primary");
    const editor = await editorWindow(app, "# Spill test: one long list");
    // The server the app started for it, at the address the window was given.
    const server = new URL(editor.url()).searchParams.get("server") ?? "";
    expect(await answers(server)).toBe(true);
    const settings = await app.evaluate(({ app: electronApp }) => electronApp.getPath("userData"));
    const remembered = JSON.parse(await readFile(join(settings, "recent.json"), "utf8")) as { deck: string; title: string }[];
    expect(remembered.map(({ deck, title }) => ({ deck, title }))).toEqual([{ deck: join(project, "week-1"), title: "Spill tests" }]);
    await app.close();
    // Closing the window stopped the server.
    expect(await answers(server)).toBe(false);

    // Started again: the deck is listed, and opens from the list.
    const again = await start("settings-remember");
    const second = await again.firstWindow();
    await until(second, `document.querySelector(".home .recent .deck") !== null`);
    const listed = await second.evaluate<{ title: string; folder: string; when: string }>(`(() => {
      const deck = document.querySelector(".home .recent .deck");
      return { title: deck.querySelector(".title").textContent, folder: deck.querySelector(".folder").textContent, when: deck.querySelector(".when").textContent };
    })()`);
    expect(listed).toEqual({ title: "Spill tests", folder: join(project, "week-1"), when: "today" });
    await second.click(".home .recent .deck");
    // The row clicked says so while its server and nvim start, which takes seconds, so the
    // window is still there to ask.
    expect(await second.evaluate<string | undefined>(`document.querySelector(".home .recent .deck[data-opening] .opening")?.textContent`)).toBe("Opening…");
    await editorWindow(again, "# Spill test: one long list");
  });

  it("lists the decks of a project to choose from, and says when a folder holds none", async () => {
    const app = await start("settings-project");
    const window = await app.firstWindow();
    await until(window, `document.querySelector(".home .recent h2") !== null`);
    await choose(app, project);
    await window.click(".home .action.primary");
    await until(window, `document.querySelectorAll(".home .found .deck").length === 2`);
    expect(await window.evaluate<string[]>(`[...document.querySelectorAll(".home .found .deck")].map((deck) => deck.dataset.deck)`)).toEqual([join(project, "week-1"), join(project, "week-2")]);
    await choose(app, join(home, "empty"));
    await window.click(".home .action.primary");
    await until(window, `(document.querySelector(".home .message")?.textContent ?? "").startsWith("There is no deck in")`);
    expect(await window.evaluate<boolean>(`document.querySelector(".home .found").hidden`)).toBe(true);
  });

  it("stops saying a deck is opening when it could not be opened", async () => {
    // A project whose second deck is deleted after it was listed.
    const fading = join(home, "fading");
    await cp(join(EXAMPLES, "spill-tests"), join(fading, "kept"), { recursive: true });
    await cp(join(EXAMPLES, "spill-tests"), join(fading, "gone"), { recursive: true });
    const app = await start("settings-fading");
    const window = await app.firstWindow();
    await until(window, `document.querySelector(".home .recent h2") !== null`);
    await choose(app, fading);
    await window.click(".home .action.primary");
    await until(window, `document.querySelectorAll(".home .found .deck").length === 2`);
    await rm(join(fading, "gone", "deck.toml"));
    await window.click(`.home .found .deck[data-deck="${join(fading, "gone")}"]`);
    await until(window, `(document.querySelector(".home .message")?.textContent ?? "").startsWith("There is no deck in")`);
    const after = await window.evaluate<{ marked: number; labels: number; disabled: number }>(`({
      marked: document.querySelectorAll(".home .deck[data-opening]").length,
      labels: document.querySelectorAll(".home .deck .opening").length,
      disabled: document.querySelectorAll(".home button:disabled").length,
    })`);
    expect(after).toEqual({ marked: 0, labels: 0, disabled: 0 });
  });

  it("copies the sample into a folder chosen, and opens its walk-through", async () => {
    const parent = join(home, "where-the-sample-goes");
    await mkdir(parent, { recursive: true });
    const app = await start("settings-sample");
    const window = await app.firstWindow();
    await until(window, `document.querySelector(".home .recent h2") !== null`);
    await choose(app, parent);
    await window.click(".home .action:not(.primary)");
    await editorWindow(app, "Welcome to BurfDeck");
    const sample = join(parent, "burfdeck-sample");
    const files = ["layouts/presentation/title.toml", "themes/burfdeck/theme.toml", "getting-started/deck.toml", "what-is-burfdeck/deck.toml", "mcp-lecture/deck.toml"];
    expect(files.filter((file) => !existsSync(join(sample, file)))).toEqual([]);
    // The app starts no git repository: that is the author's to do.
    expect(existsSync(join(sample, ".git"))).toBe(false);
  });

  it("opens a deck named on the command line straight away", async () => {
    const app = await start("settings-command-line", [join(project, "week-2")]);
    await editorWindow(app, "# Spill test: one long list");
    expect(app.windows().some((window) => window.url().includes("mode=home"))).toBe(false);
  });

  it("opens in nvim the page the window's arrow keys move to (issue 156)", async () => {
    const app = await start("settings-arrows", [join(project, "week-2")]);
    const editor = await editorWindow(app, "# Spill test: one long list");
    // The keys reach the slide only when nvim's panel does not have them.
    await editor.evaluate<void>(`(document.activeElement instanceof HTMLElement) && document.activeElement.blur()`);
    await editor.keyboard.press("ArrowRight");
    await until(editor, `(window.burfdeckTerminalText?.() ?? "").includes("# Spill test: sub-bullets")`);
    expect(await editor.evaluate<string>(`window.burfdeckTerminalText()`)).not.toContain("# Spill test: one long list");
    await editor.keyboard.press("ArrowLeft");
    await until(editor, `(window.burfdeckTerminalText?.() ?? "").includes("# Spill test: one long list")`);
  });

  it("stays on the last screen of the page the window's ‹ steps back into, with nvim there too (issue 156)", async () => {
    const app = await start("settings-step-back", [join(project, "week-2"), "--page=headings-near-the-end"]);
    const editor = await editorWindow(app, "# Spill test: headings that must not end a screen");
    // The page before has two screens. Stepping back lands on its second.
    await editor.click(`button[title="The screen before"]`);
    await until(editor, `!(window.burfdeckTerminalText?.() ?? "").includes("# Spill test: headings that must not end a screen")`);
    await until(editor, `document.querySelector(".crumbs .name")?.textContent === "parent-with-many-sub-bullets"`);
    // nvim's cursor, moved into that page, is reported back to the window: it must not pull the
    // window to the page's first screen.
    await new Promise((done) => setTimeout(done, 1500));
    expect(await editor.evaluate<string | undefined>(`document.querySelector(".crumbs .on-screen")?.textContent`)).toBe("Screen 2 of 2");
  });

  it("moves the keyboard between nvim and the slide with Ctrl W, framing the pane that has it (issue 157)", async () => {
    const app = await start("settings-keys", [join(project, "week-2")]);
    const editor = await editorWindow(app, "# Spill test: one long list");
    const keysAre = (pane: string): Promise<void> => until(editor, `document.getElementById("workspace")?.dataset.keys === ${JSON.stringify(pane)}`);
    const shows = (selector: string, pseudo = ""): Promise<string> => editor.evaluate<string>(`getComputedStyle(document.querySelector(${JSON.stringify(selector)}), ${JSON.stringify(pseudo || null)}).${pseudo ? "borderTopWidth" : "display"}`);
    const terminal = (text: string): Promise<void> => until(editor, `(window.burfdeckTerminalText?.() ?? "").includes(${JSON.stringify(text)})`);
    // nvim has the keyboard at the start: its frame and its hint.
    await keysAre("nvim");
    expect(await shows("#editor", "::after")).toBe("2px");
    expect(await shows("#editor .keys-hint.nvim")).not.toBe("none");
    expect(await shows("#workspace .keys-hint.slide")).toBe("none");
    // Ctrl W then l: the slide, framed, and its arrow keys turn the page.
    await editor.keyboard.press("Control+w");
    await editor.keyboard.press("l");
    await keysAre("slide");
    expect(await shows("#workspace main", "::after")).toBe("2px");
    expect(await shows("#workspace .keys-hint.slide")).not.toBe("none");
    expect(await shows("#editor .keys-hint.nvim")).toBe("none");
    await editor.keyboard.press("ArrowRight");
    await until(editor, `document.querySelector(".crumbs .page")?.textContent === "Page 2"`);
    // Ctrl W then anything but h or ← is dropped: no page turned, the keyboard still the slide's.
    await editor.keyboard.press("Control+w");
    await editor.keyboard.press("ArrowRight");
    await new Promise((done) => setTimeout(done, 300));
    expect(await editor.evaluate<string | undefined>(`document.querySelector(".crumbs .page")?.textContent`)).toBe("Page 2");
    // Ctrl W then ←: back to nvim, typing there.
    await editor.keyboard.press("Control+w");
    await editor.keyboard.press("ArrowLeft");
    await keysAre("nvim");
    expect(await editor.evaluate<boolean>(`document.activeElement?.classList.contains("xterm-helper-textarea") === true`)).toBe(true);
    // Ctrl W in insert mode still deletes a word, and the keyboard stays, even when the next word
    // typed starts with the l of Ctrl W then l.
    await editor.keyboard.press("Escape");
    await editor.keyboard.type("oAlpha beta");
    await editor.keyboard.press("Control+w");
    await editor.keyboard.type("lambda");
    await editor.keyboard.press("Escape");
    await terminal("Alpha lambda");
    expect(await editor.evaluate<string>(`document.getElementById("workspace")?.dataset.keys ?? ""`)).toBe("nvim");
    // With a second nvim window to the right, Ctrl W then l moves to it, and only from there to
    // the slide.
    await editor.keyboard.type(":vsplit");
    await editor.keyboard.press("Enter");
    await editor.keyboard.press("Control+w");
    await editor.keyboard.press("l");
    await editor.keyboard.type(":echo 'window ' . winnr()");
    await editor.keyboard.press("Enter");
    await terminal("window 2");
    expect(await editor.evaluate<string>(`document.getElementById("workspace")?.dataset.keys ?? ""`)).toBe("nvim");
    await editor.keyboard.press("Control+w");
    await editor.keyboard.press("ArrowRight");
    await keysAre("slide");
    // A click in nvim gives it the keyboard as well.
    await editor.click("#editor .terminal-host");
    await keysAre("nvim");
    // The search box has the keyboard while it is open: neither pane is framed.
    await editor.keyboard.press("Control+k");
    await keysAre("none");
    // nvim quit without saving, as an author would: killed with the app instead, it would leave
    // its swap file for the page typed in, and the next test's nvim would stop to ask about it.
    await editor.keyboard.press("Escape");
    await keysAre("nvim");
    await editor.keyboard.type(":qa!");
    await editor.keyboard.press("Enter");
    const deadline = Date.now() + 20_000;
    while (app.windows().some((window) => window.url().includes("mode=window"))) {
      if (Date.now() > deadline) throw new Error("Quitting nvim did not close the window.");
      await new Promise((done) => setTimeout(done, 100));
    }
  });

  it("never closes a window on Ctrl W: the menu's Close has no shortcut (issue 157)", async () => {
    const app = await start("settings-menu", [join(project, "week-2")]);
    await editorWindow(app, "# Spill test: one long list");
    const items = await app.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items ?? []).flatMap((item) => (item.submenu?.items ?? []).map((sub) => ({ label: sub.label, accelerator: sub.accelerator ?? "" }))),
    );
    expect(items.some((item) => item.label === "Close")).toBe(true);
    expect(items.filter((item) => /^(CommandOrControl|CmdOrCtrl|Ctrl|Control)\+W$/i.test(item.accelerator))).toEqual([]);
    // The rest of the default menu is still there.
    expect(items.map((item) => item.label)).toEqual(expect.arrayContaining(["Quit", "Copy", "Paste", "Reload", "Toggle Developer Tools", "Minimize"]));
  });

  it("follows the system's light or dark setting while open, and keeps nvim's terminal dark", async () => {
    // The system's setting reaches a page as its preferred colour scheme, which is what the test
    // sets, through Chromium's own emulation of it. Electron's switch for the setting
    // (nativeTheme.themeSource) would be closer to the desktop's, but with no display, as the
    // tests run, it does not reach the page at all; on a desktop it does, as Chromium's own.
    const system = (page: Page, colorScheme: "light" | "dark"): Promise<void> => page.emulateMedia({ colorScheme });
    const colours = (page: Page, selectors: string[]): Promise<string[]> =>
      page.evaluate<string[]>(`${JSON.stringify(selectors)}.map((selector) => getComputedStyle(document.querySelector(selector)).backgroundColor)`);

    const app = await start("settings-scheme");
    const startScreen = await app.firstWindow();
    await until(startScreen, `document.querySelector(".home .recent h2") !== null`);
    await system(startScreen, "light");
    // The primary action is cobalt in both, with light words on it; the other card is the raised
    // colour of each.
    expect(await colours(startScreen, ["body", ".home .action.primary", ".home .action:not(.primary)"])).toEqual(["rgb(246, 238, 220)", "rgb(47, 91, 255)", "rgb(255, 253, 248)"]);
    expect(await startScreen.evaluate(`getComputedStyle(document.querySelector(".home .action.primary b")).color`)).toBe("rgb(255, 253, 248)");
    await system(startScreen, "dark");
    expect(await colours(startScreen, ["body", ".home .action.primary", ".home .action:not(.primary)"])).toEqual(["rgb(26, 23, 26)", "rgb(47, 91, 255)", "rgb(42, 37, 41)"]);

    await choose(app, join(project, "week-1"));
    await startScreen.click(".home .action.primary");
    const editor = await editorWindow(app, "# Spill test: one long list");
    const parts = [".titlebar", "#workspace main", ".statusbar", "#editor .terminal-host"];
    await system(editor, "dark");
    expect(await colours(editor, parts)).toEqual(["rgb(26, 23, 26)", "rgb(32, 28, 32)", "rgb(26, 23, 26)", "rgb(20, 17, 20)"]);
    await system(editor, "light");
    // The bars and the slide panel turn light; the terminal stays nvim's dark.
    expect(await colours(editor, parts)).toEqual(["rgb(246, 238, 220)", "rgb(255, 253, 248)", "rgb(246, 238, 220)", "rgb(20, 17, 20)"]);
  });

  it("goes back to the start screen from the title bar's mark, asking nvim about unsaved pages first", async () => {
    const deck = join(project, "week-1");
    const page = join(deck, "pages", "one-long-list.md");
    const saved = await readFile(page, "utf8");
    const app = await start("settings-leave", [deck]);
    const editor = await editorWindow(app, "# Spill test: one long list");
    const server = new URL(editor.url()).searchParams.get("server") ?? "";
    // A line typed and not saved.
    await editor.evaluate<void>(`document.querySelector("#editor .xterm-helper-textarea")?.focus()`);
    await editor.keyboard.press("Escape");
    await editor.keyboard.type("oNot saved yet");
    await editor.keyboard.press("Escape");
    await until(editor, `(window.burfdeckTerminalText?.() ?? "").includes("Not saved yet")`);
    // nvim asks; Cancel keeps everything.
    await editor.click(".titlebar .app-mark");
    await until(editor, `(window.burfdeckTerminalText?.() ?? "").includes("before opening another deck?")`);
    await editor.keyboard.press("c");
    await new Promise((done) => setTimeout(done, 500));
    expect(app.windows().some((window) => window.url().includes("mode=home"))).toBe(false);
    expect(await answers(server)).toBe(true);
    // Asked again, Discard: the start screen, the deck's server stopped, the file as it was.
    await editor.click(".titlebar .app-mark");
    await until(editor, `(window.burfdeckTerminalText?.() ?? "").includes("before opening another deck?")`);
    await editor.keyboard.press("d");
    const deadline = Date.now() + 20_000;
    while (!app.windows().some((window) => window.url().includes("mode=home")) || app.windows().some((window) => window.url().includes("mode=window"))) {
      if (Date.now() > deadline) throw new Error("The start screen did not replace the editor window.");
      await new Promise((done) => setTimeout(done, 100));
    }
    const back = app.windows().find((window) => window.url().includes("mode=home"));
    if (back === undefined) throw new Error("No start screen.");
    await until(back, `document.querySelector(".home .recent .deck") !== null`);
    expect(await readFile(page, "utf8")).toBe(saved);
    await until(back, "true");
    const stopped = Date.now() + 10_000;
    while (await answers(server)) {
      if (Date.now() > stopped) throw new Error("The deck's server did not stop.");
      await new Promise((done) => setTimeout(done, 100));
    }
  });
});
