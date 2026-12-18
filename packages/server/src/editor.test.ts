// The editor panel (issue 56), end to end: the real window, with nvim running in its terminal on
// a page, the burfdeck plugin sending what is typed to a real server, the measurer refitting it,
// and the slide beside nvim following. Keys are typed into the terminal as a person would. It
// runs with no display, as window.test.ts does. The nvim is burfdeck's own (packages/nvim/app), as
// the app always starts it; its data goes to a folder of the test's own.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { messageText, startServer, type Server } from "./server.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");

let home = "";
let deck = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let appWindow: Page | undefined;

const view = (): Page => {
  if (appWindow === undefined) throw new Error("The window did not open.");
  return appWindow;
};

/** Waits until `expression`, run in the window, is true (see window.test.ts for why it polls). */
async function until(expression: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view().evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

const terminalShows = (text: string): Promise<void> => until(`(window.burfdeckTerminalText?.() ?? "").includes(${JSON.stringify(text)})`);
/**
 * Puts the keyboard in nvim, without clicking: a click inside nvim is a click in its text, which
 * can move the cursor or start a selection, and the keys typed next would act on that.
 */
const focusEditor = (): Promise<void> => view().evaluate<void>(`document.querySelector("#editor .xterm-helper-textarea")?.focus()`);
const slideTitle = (): Promise<string> => view().evaluate<string>(`document.querySelector(".screen [data-burfdeck='title']")?.textContent ?? ""`);

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "burfdeck-editor-"));
  deck = join(home, "deck");
  await cp(SPILL_TESTS, deck, { recursive: true });
  // The sample project's layouts and theme around the deck, as a real deck has them: without a
  // layout, nothing could say a box does not belong on the page.
  await cp(join(SPILL_TESTS, "..", "layouts"), join(home, "layouts"), { recursive: true });
  await cp(join(SPILL_TESTS, "..", "themes"), join(home, "themes"), { recursive: true });
  // nvim's own configuration: nothing but a quiet start, so the test sees what it types.
  await mkdir(join(home, "config", "nvim"), { recursive: true });
  await writeFile(join(home, "config", "nvim", "init.lua"), "vim.opt.shortmess:append('I')\nvim.opt.swapfile = false\n");
  // The project as a git repository, for the title bar's chip. nvim's own files, kept in folders
  // beside the project, are not part of it.
  await writeFile(join(home, ".gitignore"), "config/\ndata*/\nstate*/\n");
  const git = (...args: string[]): void => void execFileSync("git", ["-C", home, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args]);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "The deck");
  measurer = await startMeasurer();
  server = await startServer({ deck, port: 0, page: "lead-ins", measurer });
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
  app = await electron.launch({
    executablePath: electronPath(),
    args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, `--deck=${deck}`, "--page=lead-ins"],
    env: { ...environment, XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state") },
  });
  appWindow = await app.firstWindow();
  await until(`document.querySelector(".screen") !== null`, 30_000);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (home !== "") await rm(home, { recursive: true, force: true });
});

describe("the editor panel", { timeout: 30_000 }, () => {
  it("runs nvim on the page on show, beside its slide", async () => {
    await terminalShows("# Spill test: lines that lead into a list");
    expect(await slideTitle()).toBe("Spill test: lines that lead into a list");
    const panels = await view().evaluate<string[]>(`[...document.getElementById("workspace").children].map((panel) => panel.id || panel.className || panel.tagName.toLowerCase())`);
    // The panels, and the hint of the slide's keys, shown over it while it has the keyboard.
    expect(panels).toEqual(["editor", "splitter", "main", "keys-hint slide"]);
  });

  it("says which page, screen and page type is shown, with the layout set switcher", async () => {
    const toolbar = await view().evaluate<Record<string, string>>(`(() => {
      const text = (selector) => document.querySelector(selector)?.textContent ?? "";
      return { page: text("main .crumbs .page"), name: text("main .crumbs .name"), screen: text("main .crumbs .on-screen"), chip: text("main .chip"), file: text("#editor-file") };
    })()`);
    expect(toolbar).toEqual({ page: "Page 5", name: "lead-ins", screen: "Screen 1 of 2", chip: "title-body", file: "pages/lead-ins.md" });
    const sets = await view().evaluate<string[]>(`[...document.querySelectorAll("main .switcher .set")].map((set) => set.textContent + ":" + set.getAttribute("aria-pressed"))`);
    // The sets the burfdeck theme lists, in its order, each of which the project has a folder for.
    expect(sets).toEqual(["Presentation:true", "Paper:false", "Phone:false"]);
  });

  it("switches the page on show, its fit report and the filmstrip to paper and phone, and back", async () => {
    const canvas = `document.querySelector("main .stage [data-burfdeck='canvas']")`;
    const shows = (set: string, width: number): string =>
      `document.querySelector("main .switcher .set[aria-pressed='true']")?.dataset.set === "${set}" && ${canvas}?.style.width === "${width}px" && document.querySelector("main .report-about")?.textContent.startsWith("page 5 · ${set}") && document.querySelector(".statusbar")?.textContent.includes("burfdeck · ${set}")`;
    // The number on the slide's footer: on paper, the label above the page's block gives it.
    const slide = await view().evaluate<string>(`document.querySelector("main .stage [data-footer='number']")?.textContent ?? ""`);
    expect(slide).toMatch(/^\d+$/);
    await view().click("main .switcher .set[data-set='paper']");
    await until(shows("paper", 794));
    // The sample's paper set stacks its pages down each sheet, so the page on show is drawn as it
    // will sit on the handout: its block, only as tall as its text, under its slide label. A
    // title-body page of a few lines is far shorter than a sheet, so its frame is wider than tall.
    await until(`document.querySelector("main .stage [data-strip] [data-burfdeck='block-label']")?.textContent === "Slide ${slide}"`);
    const stage = await view().evaluate<{ wide: boolean; strip: number; footer: boolean }>(`(() => {
      const frame = document.querySelector("main .stage .screen").getBoundingClientRect();
      return { wide: frame.width > frame.height, strip: parseFloat(document.querySelector("main .stage [data-strip]").style.height), footer: document.querySelector("main .stage [data-footer]") !== null };
    })()`);
    expect(stage.wide).toBe(true);
    expect(stage.strip).toBeLessThan(1123);
    // A stacked handout numbers its sheets, not its screens, so a block has no footer.
    expect(stage.footer).toBe(false);
    // The fit report gives the share of a sheet the screen takes, not how full its text box is.
    await until(`/^\\d+% of a sheet$/.test(document.querySelector("main .row[data-box='body'] .percent")?.textContent ?? "")`);
    // Every thumbnail is drawn again on paper, the speaker notes' box and all, and cut to its block.
    await until(`[...document.querySelectorAll(".filmstrip .frame > [data-burfdeck='canvas']")].every((each) => each.style.width === "794px" && each.dataset.block !== undefined && parseFloat(each.style.height) < 1123)`);
    await view().click("main .switcher .set[data-set='phone']");
    await until(shows("phone", 390));
    // The phone scrolls as one column (issue 136): the page on show is its block under its slide
    // label, as it will be in the phone's PDF, shorter than a whole screen and with no footer.
    await until(`document.querySelector("main .stage [data-strip] [data-burfdeck='block-label']")?.textContent === "Slide ${slide}"`);
    const phone = await view().evaluate<{ strip: number; footer: boolean }>(`(() => ({ strip: parseFloat(document.querySelector("main .stage [data-strip]").style.height), footer: document.querySelector("main .stage [data-footer]") !== null }))()`);
    expect(phone.strip).toBeLessThan(844);
    expect(phone.footer).toBe(false);
    // With no sheets, the fit report gives the share of a phone screen.
    await until(`/^\\d+% of a screen$/.test(document.querySelector("main .row[data-box='body'] .percent")?.textContent ?? "")`);
    await view().click("main .switcher .set[data-set='presentation']");
    await until(shows("presentation", 1920));
    await until(`[...document.querySelectorAll(".filmstrip .frame [data-burfdeck='canvas']")].every((each) => each.style.width === "1920px")`);
  });

  it("shows the screen nvim's cursor is in", async () => {
    await focusEditor();
    await view().keyboard.press("Escape");
    await view().keyboard.press("Escape");
    await view().keyboard.type("G");
    await until(`document.querySelector("main .crumbs .on-screen")?.textContent === "Screen 2 of 2"`);
    await view().keyboard.type("gg");
    await until(`document.querySelector("main .crumbs .on-screen")?.textContent === "Screen 1 of 2"`);
  });

  it("steps through the screens with ‹ and ›, on into the next page and back", async () => {
    const at = (): Promise<string> => view().evaluate<string>(`document.querySelector("main .crumbs .page").textContent + " " + document.querySelector("main .crumbs .on-screen").textContent`);
    await view().click("main .nav[title='The next screen']");
    await until(`document.querySelector("main .crumbs .on-screen")?.textContent === "Screen 2 of 2"`);
    await view().click("main .nav[title='The next screen']");
    await until(`document.querySelector("main .crumbs .page")?.textContent === "Page 6"`);
    expect(await at()).toBe("Page 6 Screen 1 of 2");
    await view().click("main .nav[title='The screen before']");
    await until(`document.querySelector("main .crumbs .page")?.textContent === "Page 5"`);
    expect(await at()).toBe("Page 5 Screen 2 of 2");
  });

  it("shows how the page fitted, box by box, under the slide", async () => {
    const report = await view().evaluate<{ header: string; rows: string[]; note: string }>(`(() => {
      const panel = document.querySelector("main .fit-report");
      return {
        header: panel.querySelector(".report-about").textContent,
        rows: [...panel.querySelectorAll(".row")].map((row) => [row.querySelector(".name").textContent, row.querySelector(".px").textContent, row.querySelector(".badge .label").textContent].join(" ")),
        note: panel.querySelector(".note-heading").textContent,
      };
    })()`);
    expect(report.header).toMatch(/^page 5 · presentation( · fitted in \d+ ms)?$/);
    // lead-ins spills onto a second screen, as check_deck says.
    expect(report.rows).toEqual(["title 64px Fits", "body 35px 2 screens"]);
    expect(report.note).toMatch(/^Spilled at line \d+$/);
  });

  it("takes nvim to a problem's line when it is clicked", async () => {
    await focusEditor();
    await view().keyboard.press("Escape");
    // A box the layout does not have, at the end of the page, typed in nvim: a problem on its line.
    await view().keyboard.type("Go");
    // A blank line first: straight after a list item, the box would be read as more of the item.
    await view().keyboard.press("Enter");
    await view().keyboard.type("::: nope");
    await view().keyboard.press("Enter");
    await view().keyboard.type("Not shown");
    await view().keyboard.press("Enter");
    await view().keyboard.type(":::");
    await view().keyboard.press("Escape");
    await until(`[...document.querySelectorAll("main .problems .where")].some((where) => where.textContent.startsWith("pages/lead-ins.md:"))`);
    const where = await view().evaluate<string>(`document.querySelector("main .problems .where").textContent`);
    const line = Number(where.split(":").at(-1));
    // Back to the top, then the click.
    await view().keyboard.type("gg");
    await view().click("main .problems button");
    await until(`(window.burfdeckTerminalText?.() ?? "").split("\\n").some((row) => /\\b${line},1\\b/.test(row))`);
    // And the keyboard is nvim's again.
    expect(await view().evaluate<boolean>(`document.activeElement?.classList.contains("xterm-helper-textarea") === true`)).toBe(true);
    // The page's thumbnails in the filmstrip have the problem's red dot.
    await until(`document.querySelector(".filmstrip .group[data-page='lead-ins'] .problem-dot") !== null`);
    // Leave the page as it was; the dot goes with the problem.
    await view().keyboard.press("Escape");
    await view().keyboard.type("u");
    await until(`document.querySelector(".filmstrip .group[data-page='lead-ins'] .problem-dot") === null`);
  });

  it("refits the slide as nvim is typed in, before anything is saved", async () => {
    await focusEditor();
    await view().keyboard.press("Escape");
    // Replace the title line, in nvim, keystroke by keystroke.
    await view().keyboard.type("ggcc# Typed in the app");
    // The screen shown may be the page's second, titled "… (continued)".
    await until(`document.querySelector(".screen [data-burfdeck='title']")?.textContent?.startsWith("Typed in the app") === true`);
    await view().keyboard.press("Escape");
    // Nothing was saved: the file is as it was.
    expect((await readFile(join(deck, "pages", "lead-ins.md"), "utf8")).split("\n")[0]).toBe("# Spill test: lines that lead into a list");
  });

  it("keeps keys typed in nvim for nvim: not the arrows that move between pages, nor P to present", async () => {
    await focusEditor();
    await view().keyboard.press("Escape");
    await view().keyboard.press("ArrowRight");
    await view().keyboard.press("ArrowDown");
    // P in the window asks the server to present; this server cannot, and would say so.
    await view().keyboard.press("p");
    await new Promise((done) => setTimeout(done, 300));
    expect(await view().evaluate<string>(`document.querySelector("main .crumbs .name")?.textContent ?? ""`)).toBe("lead-ins");
    expect(await view().evaluate<string>(`document.querySelector("main .fit-report .notice")?.textContent ?? ""`)).not.toContain("cannot open a presenting window");
  });

  it("shows every screen in the filmstrip, a page of several screens grouped and labelled page.screen", async () => {
    // Every page is fetched for the strip.
    await until(`[...document.querySelectorAll(".filmstrip .group")].every((group) => group.querySelector(".thumb") !== null)`);
    const groups = await view().evaluate<{ page: string; several: boolean; labels: string[] }[]>(`[...document.querySelectorAll(".filmstrip .group")].map((group) => ({
      page: group.dataset.page,
      several: group.classList.contains("several"),
      labels: [...group.querySelectorAll(".label")].map((label) => label.textContent),
    }))`);
    expect(groups.map((group) => group.page)).toEqual(["one-long-list", "sub-bullets-split", "parent-with-many-sub-bullets", "headings-near-the-end", "lead-ins", "forced-break", "code-too-big", "table-too-long"]);
    groups.forEach((group, index) => {
      // A page of one screen is labelled by its number; one of several, by number and screen.
      const expected = group.labels.length === 1 ? [String(index + 1)] : group.labels.map((_, screen) => `${index + 1}.${screen + 1}`);
      expect(group.labels, group.page).toEqual(expected);
      expect(group.several, group.page).toBe(group.labels.length > 1);
    });
    expect(groups.find((group) => group.page === "lead-ins")?.labels).toEqual(["5.1", "5.2"]);
    const current = await view().evaluate<string>(`[...document.querySelectorAll(".filmstrip .thumb[aria-current]")].map((thumb) => thumb.parentElement.dataset.page + ":" + thumb.dataset.screen).join()`);
    expect(current).toMatch(/^lead-ins:[01]$/);
  });

  it("moves the slide and nvim to a thumbnail's page and screen when it is clicked", async () => {
    await view().click(".filmstrip .group[data-page='forced-break'] .thumb[data-screen='1']");
    await until(`document.querySelector("main .crumbs .page")?.textContent === "Page 6" && document.querySelector("main .crumbs .on-screen")?.textContent === "Screen 2 of 2"`);
    await until(`document.getElementById("editor-file")?.textContent === "pages/forced-break.md"`);
    await until(`(window.burfdeckTerminalText?.() ?? "").includes("# Spill test: a forced break")`);
    expect(await view().evaluate<string>(`[...document.querySelectorAll(".filmstrip .thumb[aria-current]")].map((thumb) => thumb.parentElement.dataset.page + ":" + thumb.dataset.screen).join()`)).toBe("forced-break:1");
    // Back to where the other tests expect nvim to be.
    await view().click(".filmstrip .group[data-page='lead-ins'] .thumb[data-screen='0']");
    await until(`document.getElementById("editor-file")?.textContent === "pages/lead-ins.md"`);
  });

  it("names the deck, its folder and its git state in the title bar", async () => {
    const title = await view().evaluate<Record<string, string>>(`(() => {
      const text = (selector) => document.querySelector(selector)?.textContent ?? "";
      return { title: text(".titlebar .deck-title"), folder: text(".titlebar .deck-folder"), branch: text(".titlebar .git .branch"), changed: text(".titlebar .git .changed") };
    })()`);
    expect(title).toEqual({ title: "Spill tests", folder: "deck", branch: "main", changed: "0 changed" });
    // A new file in the deck: one change, and the amber dot. burfdeck never commits it.
    await writeFile(join(deck, "pages", "draft.md"), "# A draft\n");
    await until(`document.querySelector(".titlebar .git .changed")?.textContent === "1 changed" && document.querySelector(".titlebar .git").classList.contains("dirty")`);
    await rm(join(deck, "pages", "draft.md"));
    await until(`document.querySelector(".titlebar .git .changed")?.textContent === "0 changed"`);
  });

  it("says in the status bar where the engine is, the deck's problems, the assistant, theme and size", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const status = await view().evaluate<Record<string, string>>(`(() => {
      const text = (selector) => document.querySelector(selector)?.textContent ?? "";
      return { engine: text(".statusbar .engine"), assistant: text(".statusbar .assistant"), theme: text(".statusbar .theme"), size: text(".statusbar .size"), problems: text(".statusbar .problems") };
    })()`);
    expect(status.engine).toBe(`Engine running · localhost:${server.port}`);
    expect(status.assistant).toContain("No assistant connected");
    expect(status.theme).toBe("theme burfdeck · presentation");
    expect(status.size).toMatch(/^8 pages · \d+ screens$/);
    expect(status.problems).toMatch(/\d+ problems?$/);
  });

  it("goes to the next page with problems from the status bar, and presents from the title bar", async () => {
    // A problem on a later page: a box its layout lacks, written into its file.
    const file = join(deck, "pages", "forced-break.md");
    const saved = await readFile(file, "utf8");
    await writeFile(file, saved + "\n::: nope\nNot shown\n:::\n");
    try {
      await until(`document.querySelector(".filmstrip .group[data-page='forced-break'] .problem-dot") !== null`);
      // From lead-ins, the next page with problems is forced-break.
      await view().click(".filmstrip .group[data-page='lead-ins'] .thumb[data-screen='0']");
      await until(`document.querySelector("main .crumbs .name")?.textContent === "lead-ins"`);
      await view().click(".statusbar .problems");
      await until(`document.querySelector("main .crumbs .name")?.textContent === "forced-break" && document.querySelectorAll("main .fit-report .problems .problem").length > 0`);
    } finally {
      await writeFile(file, saved);
    }
    // This server cannot open a presenting window, and says so: the button reached it.
    await view().click(".titlebar .present");
    await until(`(document.querySelector("main .fit-report .notice")?.textContent ?? "").includes("cannot open a presenting window")`);
  });

  it("redraws in a theme saved while the app runs, and says so", async () => {
    // Every page of the deck uses title-body; the theme puts it in the dark look.
    const file = join(home, "themes", "burfdeck", "theme.toml");
    const saved = await readFile(file, "utf8");
    await writeFile(file, saved.replace('title-body = { layout = "title-body" }', 'title-body = { layout = "title-body", look = "dark" }'));
    const inDark = `(document.querySelector("main .toolbar .chip")?.title ?? "").includes("in the dark look")`;
    try {
      await until(`document.querySelector(".toast b")?.textContent === "Theme and layouts reloaded"`, 30_000);
      await until(inDark);
      // The theme is in the project's repository: the git chip counts it at once, not only at
      // the next read every 5 seconds.
      await until(`document.querySelector(".titlebar .git .changed")?.textContent === "1 changed"`, 2500);
    } finally {
      await writeFile(file, saved);
    }
    await until(`!${inDark}`, 30_000);
  });

  it("says, until closed, when the theme supports a layout set that lacks one of its layouts", async () => {
    // The sample's theme supports paper, and its paper set loses full-image while the app runs.
    const file = join(home, "layouts", "paper", "full-image.toml");
    const saved = await readFile(file, "utf8");
    await rm(file);
    const notice = `document.querySelector(".toast b")?.textContent === "The theme's layout sets do not fit together"`;
    const said = `${notice} && document.querySelector(".toast")?.classList.contains("stays") && (document.querySelector(".toast p")?.textContent ?? "").startsWith("Not compatible: paper is missing full-image.")`;
    try {
      await until(said, 30_000);
      // A window opened on the project as it now is says so too, with no reload to set it off:
      // the notice comes with the deck itself.
      if (server === undefined) throw new Error("The server did not start.");
      const environment: Record<string, string> = {};
      for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
      const other = await electron.launch({
        executablePath: electronPath(),
        args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, `--deck=${deck}`, "--page=lead-ins"],
        env: { ...environment, XDG_DATA_HOME: join(home, "data-3"), XDG_STATE_HOME: join(home, "state-3") },
      });
      try {
        const window = await other.firstWindow();
        const deadline = Date.now() + 20_000;
        while (!(await window.evaluate<boolean>(said))) {
          if (Date.now() > deadline) throw new Error("A window opened on the project never said its sets do not fit together.");
          await new Promise((done) => setTimeout(done, 100));
        }
      } finally {
        await other.close();
      }
    } finally {
      await writeFile(file, saved);
    }
    // Put right, the notice gives way to the usual one.
    await until(`document.querySelector(".toast b")?.textContent === "Theme and layouts reloaded"`, 30_000);
  });

  it("closes the window when nvim is quit, as vim closes its terminal", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    // A window of its own, opened with no page named: nvim opens on the deck's first page.
    const environment: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
    const other = await electron.launch({
      executablePath: electronPath(),
      args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, `--deck=${deck}`],
      env: { ...environment, XDG_DATA_HOME: join(home, "data-2"), XDG_STATE_HOME: join(home, "state-2") },
    });
    try {
      const window = await other.firstWindow();
      const deadline = Date.now() + 20_000;
      const shows = async (text: string): Promise<boolean> => (await window.evaluate<string>(`window.burfdeckTerminalText?.() ?? ""`)).includes(text);
      while (!(await shows("# Spill test: one long list"))) {
        if (Date.now() > deadline) throw new Error("nvim did not open the deck's first page.");
        await new Promise((done) => setTimeout(done, 100));
      }
      // The header is filled in when the slide's first page arrives, which may be a moment after nvim draws.
      while ((await window.evaluate<string>(`document.getElementById("editor-file")?.textContent ?? ""`)) !== "pages/one-long-list.md") {
        if (Date.now() > deadline) throw new Error("The editor's header never named the deck's first page.");
        await new Promise((done) => setTimeout(done, 100));
      }
      const closed = new Promise<void>((done) => other.once("close", () => done()));
      await window.evaluate<void>(`document.querySelector("#editor .xterm-helper-textarea")?.focus()`);
      await window.keyboard.press("Escape");
      await window.keyboard.type(":qa");
      // Enter closes nvim, and the window with it, before the key press has finished.
      await window.keyboard.press("Enter").catch(() => undefined);
      await closed;
    } finally {
      await other.close().catch(() => undefined);
    }
  });

  it("resizes the panels from the bar between them", async () => {
    const width = (): Promise<number> => view().evaluate<number>(`document.getElementById("editor").getBoundingClientRect().width`);
    const before = await width();
    const bar = await view().evaluate<{ x: number; y: number }>(
      `(() => { const r = document.getElementById("splitter").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await view().mouse.move(bar.x, bar.y);
    await view().mouse.down();
    await view().mouse.move(bar.x + 200, bar.y, { steps: 5 });
    await view().mouse.up();
    expect(await width()).toBeGreaterThan(before + 150);
  });

  it("opens the search box with Ctrl K, even from nvim, and gives the keys back to nvim with Esc", async () => {
    await focusEditor();
    await view().keyboard.press("Control+k");
    await until(`document.querySelector(".search-overlay")?.hidden === false && document.activeElement?.classList.contains("search-input") === true`);
    // Every page, then the deck file, the theme, the 8 layouts of each of the 3 sets, "Present",
    // "Present the slides only", "Present with the presenter view", "Export…" and "Open another deck".
    expect(await view().evaluate<number>(`document.querySelectorAll(".search-item").length`)).toBe(8 + 26 + 5);
    expect(await view().evaluate<string[]>(`[...document.querySelectorAll(".search-item .label")].map((label) => label.textContent).filter((label) => label.startsWith("Present"))`)).toEqual([
      "Present",
      "Present the slides only",
      "Present with the presenter view",
    ]);
    await view().keyboard.type("lead");
    expect(await view().evaluate<string[]>(`[...document.querySelectorAll(".search-item .label")].map((label) => label.textContent)`)).toEqual(["lead-ins", 'New page "lead"']);
    await view().keyboard.press("Escape");
    await until(`document.querySelector(".search-overlay")?.hidden === true && document.activeElement?.classList.contains("xterm-helper-textarea") === true`);
  });

  it("opens the theme in nvim from the search box, and the editor's header names it", async () => {
    await view().click(".titlebar .search");
    await view().keyboard.type("theme.toml");
    await view().keyboard.press("Enter");
    await terminalShows('name = "burfdeck"');
    await until(`document.getElementById("editor-file")?.textContent === "themes/burfdeck/theme.toml"`);
    // And back to a page, the same way.
    await view().keyboard.press("Control+k");
    await view().keyboard.type("forced-break");
    await view().keyboard.press("Enter");
    await terminalShows("# Spill test: a forced break");
    await until(`document.getElementById("editor-file")?.textContent === "pages/forced-break.md" && document.querySelector("main .crumbs .name")?.textContent === "forced-break"`);
  });

  it("adds a page after the page on show from the search box, and refuses a name that cannot be one", async () => {
    const deckFile = join(deck, "deck.toml");
    const saved = await readFile(deckFile, "utf8");
    try {
      await view().keyboard.press("Control+k");
      await view().keyboard.type("osmosis");
      await view().keyboard.press("Enter");
      await until(`document.querySelector("main .crumbs .name")?.textContent === "osmosis" && document.querySelector(".filmstrip .group[data-page='osmosis']") !== null`);
      await terminalShows("# Osmosis");
      await until(`document.getElementById("editor-file")?.textContent === "pages/osmosis.md"`);
      expect(await readFile(deckFile, "utf8")).toContain('  "forced-break",\n  "osmosis",\n');
      // A name with capitals and a space: the reason is shown, the box stays open, and nothing is written.
      await view().keyboard.press("Control+k");
      await view().keyboard.type("Bad Name!");
      await view().keyboard.press("Enter");
      await until(`(document.querySelector(".search-problem")?.textContent ?? "").includes("cannot be a page's name")`);
      expect(await view().evaluate<boolean>(`document.querySelector(".search-overlay").hidden`)).toBe(false);
      await view().keyboard.press("Escape");
    } finally {
      await writeFile(deckFile, saved);
      await rm(join(deck, "pages", "osmosis.md"), { force: true });
    }
  });

  it("exports the deck from the title bar's Export button, in the set chosen, to the path given", async () => {
    const dialog = `document.querySelector(".export-overlay")`;
    // The deck back to its 8 pages after the page added by the test before.
    await until(`(document.querySelector(".statusbar .size")?.textContent ?? "").startsWith("8 pages")`);
    await view().click(".titlebar .export");
    await until(`${dialog}?.hidden === false && document.activeElement?.classList.contains("export-go") === true`);
    // It opens on the set on view, offering every set the switcher does, each saying what it makes
    // from its own set.toml.
    const opened = await view().evaluate<{ sets: string[]; makes: string; pdf: string; png: string; pngOn: boolean }>(`(() => ({
      sets: [...document.querySelectorAll(".export-sets .set")].map((set) => set.textContent + ":" + set.getAttribute("aria-pressed")),
      makes: document.querySelector(".export-makes").textContent,
      pdf: document.querySelector("[data-kind='pdf'] .export-path").value,
      png: document.querySelector("[data-kind='png'] .export-path").value,
      pngOn: document.querySelector("[data-kind='png'] .export-check").checked,
    }))()`);
    expect(opened).toEqual({
      sets: ["Presentation:true", "Paper:false", "Phone:false"],
      makes: "1920 × 1080 screens, as presented",
      pdf: join(deck, "exports", "deck-presentation.pdf"),
      png: join(deck, "exports", "deck-presentation"),
      pngOn: false,
    });
    // The count comes from the server's fit report for the set: the 8 pages and all their screens.
    await until(`/^\\d+ screens from 8 pages · footers and screen numbers included$/.test(document.querySelector(".export-count")?.textContent ?? "")`);
    // Paper stacks its pages onto A4 sheets, so it says so, and counts blocks rather than screens.
    await view().click(".export-sets .set[data-set='paper']");
    await until(`document.querySelector(".export-makes")?.textContent === "A4 sheets, pages stacked under their slide numbers" && (document.querySelector(".export-count")?.textContent ?? "").startsWith("8 pages, ")`);
    expect(await view().evaluate<string>(`document.querySelector("[data-kind='pdf'] .export-path").value`)).toBe(join(deck, "exports", "deck-paper.pdf"));
    // The phone scrolls: a PDF page per page, each as tall as it is, and no sheets to count.
    await view().click(".export-sets .set[data-set='phone']");
    await until(`document.querySelector(".export-makes")?.textContent === "390-pixel-wide pages, each as tall as its content, to scroll through" && / from 8 pages, each a PDF page as tall as it is · slide labels included$/.test(document.querySelector(".export-count")?.textContent ?? "")`);
    expect(await view().evaluate<string[]>(`[...document.querySelectorAll(".export-each")].map((each) => each.textContent)`)).toEqual(["one PDF page per page, as tall as it is", "one file per page"]);
    await view().click(".export-sets .set[data-set='paper']");
    await until(`document.querySelector(".export-makes")?.textContent === "A4 sheets, pages stacked under their slide numbers"`);
    // A path typed by hand, with a P in it that is part of the path, not "present".
    const target = join(deck, "exports", "handout.pdf");
    await view().fill("[data-kind='pdf'] .export-path", target);
    await view().click(".export-go");
    await until(`(document.querySelector(".export-made")?.textContent ?? "").startsWith("Exported ")`, 60_000);
    const made = await view().evaluate<string>(`document.querySelector(".export-made").textContent`);
    expect(made).toMatch(/^Exported \d+ sheets: 1 file\.$/);
    expect((await readFile(target)).subarray(0, 5).toString()).toBe("%PDF-");
    // The exports folder keeps itself out of git, so the author's repository sees only their pages.
    expect(await readdir(join(deck, "exports"))).toEqual([".gitignore", "handout.pdf"]);
    expect(execFileSync("git", ["-C", home, "status", "--porcelain", "--", "deck/exports"], { encoding: "utf8" })).toBe("");
    // The switcher has not moved, and nothing was presented.
    expect(await view().evaluate<string>(`document.querySelector("main .switcher .set[aria-pressed='true']")?.dataset.set ?? ""`)).toBe("presentation");
    // Esc closes it, and the keys go back to nvim.
    await view().keyboard.press("Escape");
    await until(`${dialog}?.hidden === true && document.activeElement?.classList.contains("xterm-helper-textarea") === true`);
    await rm(join(deck, "exports"), { recursive: true, force: true });
  });

  it("opens the Export dialog from the search box too", async () => {
    await view().keyboard.press("Control+k");
    await view().keyboard.type("export");
    await view().keyboard.press("Enter");
    await until(`document.querySelector(".export-overlay")?.hidden === false && document.querySelector(".search-overlay")?.hidden === true`);
    await view().click(".export-cancel");
    await until(`document.querySelector(".export-overlay")?.hidden === true`);
  });

  it("shows the slide the assistant asks for, and takes nvim there, by screen and by a step back", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    // The assistant tools, as their connection asks (packages/mcp/src/connection.ts).
    const assistant = new WebSocket(server.url);
    await new Promise((open) => assistant.once("open", open));
    const ask = (request: Record<string, unknown>): Promise<{ type: string; page?: string; screen?: number }> =>
      new Promise((answer) => {
        const id = Math.floor(Math.random() * 1e9);
        const listen = (data: Parameters<typeof messageText>[0]): void => {
          const message = JSON.parse(messageText(data)) as { type: string; id?: number };
          if (message.id !== id) return;
          assistant.off("message", listen);
          answer(message);
        };
        assistant.on("message", listen);
        assistant.send(JSON.stringify({ type: "navigate", id, ...request }));
      });
    const crumbs = `document.querySelector("main .crumbs .name")?.textContent + " " + document.querySelector("main .crumbs .on-screen")?.textContent`;
    try {
      expect(await ask({ page: "one-long-list", screen: 1 })).toMatchObject({ type: "shown", page: "one-long-list", screen: 1 });
      await until(`${crumbs} === "one-long-list Screen 2 of 2" && document.getElementById("editor-file")?.textContent === "pages/one-long-list.md"`);
      // nvim's cursor went to that screen's first line, so the window, which follows it, stays.
      await new Promise((done) => setTimeout(done, 500));
      expect(await view().evaluate<string>(crumbs)).toBe("one-long-list Screen 2 of 2");
      expect(await ask({ move: "previous" })).toMatchObject({ page: "one-long-list", screen: 0 });
      await until(`${crumbs} === "one-long-list Screen 1 of 2"`);
    } finally {
      assistant.close();
    }
  });
});
