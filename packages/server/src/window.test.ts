// The window, connected to a real server, driven by Playwright's support for Electron: it reads
// what the window shows while a test connection, playing nvim, types, and while files change on
// disk. Everything runs with no display, using the measurer's switches, so it runs on a machine
// with no screen; BURFDECK_DISPLAY=1 opens the window on the real display instead.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client, isPage } from "./test-client.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");
const onDisplay = process.env.BURFDECK_DISPLAY === "1";

let deck = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let appWindow: Page | undefined;
let nvim: Client | undefined;
/** What the server was asked to present: the page, and the screen the window said it is on. */
const presented: { page: string; screen?: { x: number; y: number; width: number; height: number } }[] = [];

const view = (): Page => {
  if (appWindow === undefined) throw new Error("The window did not open.");
  return appWindow;
};
const editor = (): Client => {
  if (nvim === undefined) throw new Error("No editor connection.");
  return nvim;
};
const fileOf = (page: string): string => join(deck, "pages", `${page}.md`);

beforeAll(async () => {
  deck = await mkdtemp(join(tmpdir(), "burfdeck-window-"));
  await cp(SPILL_TESTS, deck, { recursive: true });
  measurer = await startMeasurer();
  // Presenting is handed to a stand-in that notes what it was asked, so no windows open.
  server = await startServer({ deck, port: 0, measurer, present: (page, screen) => presented.push({ page, ...(screen === undefined ? {} : { screen }) }) });
  app = await electron.launch({ executablePath: electronPath(), args: [...(onDisplay ? [] : NO_DISPLAY), appMain(), `--server=${server.url}`] });
  appWindow = await app.firstWindow();
  nvim = await Client.connect(server.url);
  await until(`document.querySelector(".screen") !== null`);
}, 120_000);

afterAll(async () => {
  nvim?.close();
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (deck !== "") await rm(deck, { recursive: true, force: true });
});

/**
 * Waits until `expression`, run in the window, is true, checking every `every` milliseconds. The
 * checks are passed as text because this file is Node code with no browser types to check them
 * against, and they are polled from here: Playwright's own waiting would build a function from
 * the text inside the page, which the page's security policy (no strings run as code) refuses.
 */
async function until(expression: string, every = 20, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view().evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, every));
  }
}

const firstTitleIs = (text: string, every?: number): Promise<void> =>
  until(`document.querySelector(".screen [data-burfdeck='title']")?.textContent === ${JSON.stringify(text)}`, every);

/** The titles drawn on the page's screens, in order. */
const titles = (): Promise<string[]> => view().evaluate<string[]>(`[...document.querySelectorAll(".screen [data-burfdeck='title']")].map((title) => title.textContent)`);

describe("the window", () => {
  it("shows the page on show, with all its screens", async () => {
    expect(await titles()).toEqual(["Spill test: one long list", "Spill test: one long list (continued)"]);
    expect(await view().textContent("#about")).toContain("page 1 of 8: one-long-list · 2 screens");
  });

  it("moves between pages with the arrow keys, through the server", async () => {
    await view().keyboard.press("ArrowRight");
    await until(`document.querySelector("#about")?.textContent?.includes("page 2 of 8") === true`);
    await view().keyboard.press("ArrowLeft");
    await until(`document.querySelector("#about")?.textContent?.includes("page 1 of 8") === true`);
  });

  it("follows typing in nvim, before anything is saved", async () => {
    editor().send({ type: "edit", file: fileOf("lead-ins"), text: "# Typed in nvim\n\n- Not saved yet\n" });
    await firstTitleIs("Typed in nvim");
    expect(await titles()).toEqual(["Typed in nvim"]);
  });

  it("follows a change to a file on disk", async () => {
    await writeFile(fileOf("forced-break"), "# Changed on disk\n\n- By another program\n");
    await firstTitleIs("Changed on disk");
  });

  it("outlines the screen the nvim cursor is in", async () => {
    const file = fileOf("parent-with-many-sub-bullets");
    const lines = (await readFile(file, "utf8")).trimEnd().split("\n").length;
    editor().send({ type: "cursor", file, line: lines });
    await until(`document.querySelectorAll(".screen")[1]?.hasAttribute("data-focused") === true`);
    editor().send({ type: "cursor", file, line: 1 });
    await until(`document.querySelectorAll(".screen")[0]?.hasAttribute("data-focused") === true`);
    expect(await view().evaluate<number>(`document.querySelectorAll(".screen[data-focused]").length`)).toBe(1);
  });

  it("numbers the screens across the deck in the footer", async () => {
    // Page 1 of the spill tests is two screens, so page 2's first screen is number 3.
    await until(`document.querySelector("#about") !== null`);
    editor().send({ type: "show", page: "sub-bullets-split" });
    await until(`document.querySelector("#about")?.textContent?.includes(": sub-bullets-split ·") === true`);
    await until(`document.querySelector(".screen [data-footer='number']")?.textContent === "3"`, 20, 15_000);
  });

  it("draws a page in the layout the measurer chose for it", async () => {
    // The window's deck is a copy outside the sample project, so it has no layouts: every page is
    // the stand-in title-body, as the measurer reports.
    editor().send({ type: "show", page: "lead-ins" });
    await until(`document.querySelector("#about")?.textContent?.includes(": lead-ins ·") === true`);
    expect(await view().evaluate<string[]>(`[...document.querySelectorAll(".screen [data-burfdeck='canvas']")].map((canvas) => canvas.dataset.layout)`)).toEqual(["title-body"]);
  });

  it("asks the server to present from the page on show when P is pressed, saying which screen the window is on", async () => {
    // The screen as the window's page sees it: the presenter view opens there (issue 161).
    const seen = await view().evaluate<{ x: number; y: number; width: number; height: number }>(`({ x: screen.availLeft, y: screen.availTop, width: screen.width, height: screen.height })`);
    expect(seen.width).toBeGreaterThan(0);
    await view().keyboard.press("p");
    const deadline = Date.now() + 5000;
    while (presented.length === 0 && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    expect(presented).toEqual([{ page: "lead-ins", screen: seen }]);
  });

  it("draws every screen from the server's plan, and none overflows", async () => {
    for (const page of ["table-too-long", "parent-with-many-sub-bullets", "code-too-big"]) {
      editor().send({ type: "show", page });
      const expected = (await editor().next(isPage(page))).fit.screens.length;
      await until(`document.querySelector("#about")?.textContent?.includes(": ${page} ·") === true`);
      const overflow = await view().evaluate<number[]>(
        `[...document.querySelectorAll(".screen")].map((screen) => {
          const body = screen.querySelector("[data-box='body']");
          const flow = body?.querySelector("[data-burfdeck='flow']");
          return (flow?.getBoundingClientRect().height ?? 0) / (body?.getBoundingClientRect().height || 1);
        })`,
      );
      expect(overflow, page).toHaveLength(expected);
      for (const ratio of overflow) expect(ratio, page).toBeLessThanOrEqual(1.0001);
    }
  });

  it("shows a keystroke's new screens within a tenth of a second", async () => {
    // The live loop's whole path (issue 19): a keystroke sent as nvim sends it, the server's refit,
    // and the window drawing the new screens. Twenty edits of a page that spills; median under 100 ms.
    const base = await readFile(fileOf("one-long-list"), "utf8");
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const title = `Typed ${i}`;
      const start = performance.now();
      editor().send({ type: "edit", file: fileOf("one-long-list"), text: base.replace(/^# .*$/m, `# ${title}`) + `- Point ${"x".repeat(i)}\n` });
      await firstTitleIs(title, 2);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? Infinity;
    expect(median, `times: ${times.map((time) => time.toFixed(0)).join(", ")} ms`).toBeLessThan(100);
  });
});
