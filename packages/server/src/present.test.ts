// Presenting (issue 43): the presenting window, connected to a real server, driven by Playwright's
// support for Electron, with no display, as in window.test.ts. A test connection plays nvim.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client, isPage } from "./test-client.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");

let deck = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let nvim: Client | undefined;
const presented: string[] = [];
/** The screens the presenting windows were asked to open from, by page. */
const presentedFrom = new Map<string, { x: number; y: number; width: number; height: number } | undefined>();
/** The pages presented with the slides alone (Shift P). */
const slidesOnlyFrom: string[] = [];

beforeAll(async () => {
  deck = await mkdtemp(join(tmpdir(), "burfdeck-present-"));
  await cp(SPILL_TESTS, deck, { recursive: true });
  measurer = await startMeasurer();
  // Presenting from the window (P) is handed to whoever can open windows; here, it is noted.
  server = await startServer({
    deck,
    port: 0,
    measurer,
    present: (page, screen, slidesOnly) => {
      presented.push(page);
      presentedFrom.set(page, screen);
      if (slidesOnly === true) slidesOnlyFrom.push(page);
    },
  });
  nvim = await Client.connect(server.url);
}, 120_000);

afterAll(async () => {
  nvim?.close();
  await server?.close();
  await measurer?.close();
  if (deck !== "") await rm(deck, { recursive: true, force: true });
});

/** A presenting window on the deck, from `page` if given. */
async function present(page?: string): Promise<{ app: ElectronApplication; view: Page }> {
  if (server === undefined) throw new Error("The server did not start.");
  const app = await electron.launch({
    executablePath: electronPath(),
    args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", ...(page === undefined ? [] : [`--page=${page}`])],
  });
  return { app, view: await app.firstWindow() };
}

/**
 * The audience's window and the presenter view, as with a projector plugged in. There is one
 * display here, so the presenter view is asked for (--presenter), as when rehearsing. The asking
 * window's screen is given too, as the app gives it (issue 161): it is that one display.
 */
async function presentWithView(): Promise<{ app: ElectronApplication; audience: Page; presenter: Page }> {
  if (server === undefined) throw new Error("The server did not start.");
  const app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter", "--from-screen=0,0,1920,1080"] });
  const deadline = Date.now() + 15_000;
  for (;;) {
    const windows = app.windows();
    const audience = windows.find((window) => window.url().includes("mode=present&") || window.url().endsWith("mode=present"));
    const presenter = windows.find((window) => window.url().includes("mode=presenter"));
    if (audience !== undefined && presenter !== undefined) return { app, audience, presenter };
    if (Date.now() > deadline) throw new Error(`The two presenting windows did not open: ${windows.map((window) => window.url()).join(", ")}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** Waits until `expression`, run in the window, is true (see window.test.ts for why it polls). */
async function until(view: Page, expression: string, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The presenting window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/** The screen on show: its page, its screen from 0, and the footer's number. */
const onShow = (view: Page): Promise<[string, string, string]> =>
  view.evaluate<[string, string, string]>(
    `(() => { const canvas = document.querySelector("#stage [data-burfdeck='canvas']"); return [canvas?.dataset.page ?? "", canvas?.dataset.screen ?? "", canvas?.querySelector("[data-footer='number']")?.textContent ?? ""]; })()`,
  );
const showing = (view: Page, page: string, screen: number): Promise<void> =>
  until(view, `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === ${JSON.stringify(page)} && document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.screen === "${screen}"`);
const blanked = (view: Page): Promise<boolean> => view.evaluate<boolean>(`!document.getElementById("blank").hidden`);

describe("presenting", () => {
  let app: ElectronApplication | undefined;
  let view: Page | undefined;
  const window = (): Page => {
    if (view === undefined) throw new Error("The presenting window did not open.");
    return view;
  };

  beforeAll(async () => {
    ({ app, view } = await present());
    await showing(window(), "one-long-list", 0);
  }, 60_000);
  afterAll(async () => {
    await app?.close();
  });

  it("fills the screen, starting at the deck's first screen", async () => {
    // With no display, Chromium cannot switch to full screen, so what is checked is what it is for:
    // the window covers the whole display it is on.
    const covers = await app?.evaluate(({ BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window === undefined) return false;
      const bounds = window.getBounds();
      const display = screen.getDisplayMatching(bounds).bounds;
      return bounds.x === display.x && bounds.y === display.y && bounds.width === display.width && bounds.height === display.height;
    });
    expect(covers).toBe(true);
    expect(await onShow(window())).toEqual(["one-long-list", "0", "1"]);
  });

  it("moves by screen, on into the next page, numbering screens across the deck", async () => {
    // The first page is two screens long, so the third screen is the second page's first.
    await window().keyboard.press("ArrowRight");
    await showing(window(), "one-long-list", 1);
    expect(await onShow(window())).toEqual(["one-long-list", "1", "2"]);
    await window().keyboard.press("Space");
    await showing(window(), "sub-bullets-split", 0);
    expect((await onShow(window()))[2]).toBe("3");
    await window().keyboard.press("ArrowLeft");
    await showing(window(), "one-long-list", 1);
  });

  it("goes to the first and the last screen", async () => {
    await window().keyboard.press("End");
    await until(window(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "table-too-long"`);
    const [page, screen] = await onShow(window());
    expect(page).toBe("table-too-long");
    expect(Number(screen)).toBeGreaterThan(0);
    await window().keyboard.press("Home");
    await showing(window(), "one-long-list", 0);
  });

  it("blanks the screen with B, and back; moving on brings it back too", async () => {
    await window().keyboard.press("b");
    await until(window(), `!document.getElementById("blank").hidden`);
    await window().keyboard.press("b");
    await until(window(), `document.getElementById("blank").hidden`);
    await window().keyboard.press(".");
    expect(await blanked(window())).toBe(true);
    await window().keyboard.press("ArrowRight");
    await showing(window(), "one-long-list", 1);
    expect(await blanked(window())).toBe(false);
  });

  it("goes to a page by its number with G, and stays put on a number out of range or Esc", async () => {
    await window().keyboard.press("g");
    await until(window(), `!document.getElementById("goto").hidden`);
    await window().keyboard.type("3");
    await window().keyboard.press("Enter");
    await showing(window(), "parent-with-many-sub-bullets", 0);
    for (const keys of [["g", "9", "9", "Enter"], ["g", "1", "Escape"]]) {
      for (const key of keys) await window().keyboard.press(key);
      await until(window(), `document.getElementById("goto").hidden`);
      expect((await onShow(window())).slice(0, 2)).toEqual(["parent-with-many-sub-bullets", "0"]);
    }
  });

  it("never reaches the network, even for a picture a page links to", async () => {
    // A web server on this computer, counting the requests it gets. Presenting must work with the
    // network off, so a picture linked from the web is never fetched, only left out.
    let requests = 0;
    const web = createServer((_request, response) => {
      requests++;
      response.end();
    });
    await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
    try {
      const { port } = web.address() as AddressInfo;
      const file = join(deck, "pages", "parent-with-many-sub-bullets.md");
      nvim?.send({ type: "edit", file, text: `# From the web\n\n![A chart](http://127.0.0.1:${port}/chart.png)\n` });
      await until(window(), `document.querySelector("#stage [data-burfdeck='title']")?.textContent === "From the web"`);
      await new Promise((done) => setTimeout(done, 300));
      expect(requests).toBe(0);
    } finally {
      web.close();
    }
  });

  it("follows an edit to the page on show", async () => {
    const file = join(deck, "pages", "parent-with-many-sub-bullets.md");
    const text = "# Fixed while presenting\n\n- One point\n";
    nvim?.send({ type: "edit", file, text });
    await until(window(), `document.querySelector("#stage [data-burfdeck='title']")?.textContent === "Fixed while presenting"`);
  });
});

describe("the presenter view, beside the audience's window", () => {
  let app: ElectronApplication | undefined;
  let audience: Page | undefined;
  let presenter: Page | undefined;
  const windows = (): { audience: Page; presenter: Page } => {
    if (audience === undefined || presenter === undefined) throw new Error("The presenting windows did not open.");
    return { audience, presenter };
  };
  const text = (view: Page, selector: string): Promise<string> => view.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);

  beforeAll(async () => {
    // Notes for the first page, which only the presenter sees.
    nvim?.send({ type: "edit", file: join(deck, "pages", "one-long-list.md"), text: "# One long list\n\n" + Array.from({ length: 24 }, (_, i) => `- Point ${i + 1}`).join("\n") + "\n\n::: notes\nAsk who has seen a soap bubble up close.\n:::\n" });
    ({ app, audience, presenter } = await presentWithView());
    await showing(windows().audience, "one-long-list", 0);
    await until(windows().presenter, `document.querySelector("#presenter .counted")?.textContent?.startsWith("Screen 1 of ") === true`);
  }, 60_000);
  afterAll(async () => {
    await app?.close().catch(() => undefined);
  });

  it("shows the screen on show, how far through the deck it is, the next screen, the notes and the timers", async () => {
    const { presenter: view } = windows();
    expect(await text(view, "#presenter .current [data-burfdeck='canvas']") === "").toBe(false);
    expect(await text(view, "#presenter .where")).toBe("page 1 · screen 1 of 2");
    await until(view, `document.querySelector("#presenter .next-what")?.textContent === "1.2 · same page, continued"`);
    expect(await view.evaluate<string>(`document.querySelector("#presenter .next [data-burfdeck='canvas']")?.dataset.screen ?? ""`)).toBe("1");
    await until(view, `document.querySelector("#presenter .notes-text")?.textContent === "Ask who has seen a soap bubble up close."`);
    expect(await text(view, "#presenter .notes-from")).toBe("From ::: notes in pages/one-long-list.md. Never shown on the projector.");
    const times = await view.evaluate<string[]>(`[...document.querySelectorAll("#presenter .time")].map((time) => time.textContent)`);
    expect(times).toHaveLength(2);
    for (const time of times) expect(time).toMatch(/^\d\d:\d\d$/);
    // The notes are the presenter's only: nothing of them reaches the audience's window.
    expect(await windows().audience.evaluate<boolean>(`document.body.textContent.includes("soap bubble")`)).toBe(false);
  });

  it("moves the audience's window when the presenter moves, and the other way round", async () => {
    const { audience: room, presenter: view } = windows();
    await view.keyboard.press("ArrowRight");
    await showing(room, "one-long-list", 1);
    await until(view, `document.querySelector("#presenter .counted")?.textContent?.startsWith("Screen 2 of ") === true`);
    await until(view, `document.querySelector("#presenter .next-what")?.textContent === "2 · Spill test: sub-bullets that a split falls between"`);
    await room.keyboard.press("ArrowRight");
    await until(view, `document.querySelector("#presenter .where")?.textContent?.startsWith("page 2 · screen 1 of ") === true`);
    await view.keyboard.press("Home");
    await showing(room, "one-long-list", 0);
  }, 30_000);

  it("scrolls the notes with the up and down arrows in the presenter view, leaving the slide where it is", async () => {
    const { audience: room, presenter: view } = windows();
    // Notes far longer than their pane.
    const notes = Array.from({ length: 30 }, (_, i) => `Note paragraph ${i + 1}, long enough to take a line or two of the pane.`).join("\n\n");
    nvim?.send({ type: "edit", file: join(deck, "pages", "one-long-list.md"), text: "# One long list\n\n" + Array.from({ length: 24 }, (_, i) => `- Point ${i + 1}`).join("\n") + `\n\n::: notes\n${notes}\n:::\n` });
    await until(view, `document.querySelector("#presenter .notes-text")?.textContent?.includes("Note paragraph 30") === true`);
    const scrolled = `document.querySelector("#presenter .notes").scrollTop`;
    expect(await view.evaluate<number>(scrolled)).toBe(0);
    await view.keyboard.press("ArrowDown");
    await until(view, `${scrolled} > 0`);
    expect(await text(view, "#presenter .where")).toBe("page 1 · screen 1 of 2");
    await view.keyboard.press("ArrowUp");
    await until(view, `${scrolled} === 0`);
    // The audience's window has no notes: there, down is still the next screen.
    await room.keyboard.press("ArrowDown");
    await showing(room, "one-long-list", 1);
    await view.keyboard.press("Home");
    await showing(room, "one-long-list", 0);
  }, 30_000);

  it("blanks the audience's screen from the presenter view, and says so there", async () => {
    const { audience: room, presenter: view } = windows();
    await view.keyboard.press("b");
    await until(room, `!document.getElementById("blank").hidden`);
    await until(view, `document.querySelector("#presenter .live")?.textContent === "Screen blanked"`);
    // The presenter still sees the screen: only the audience's goes black.
    expect(await view.evaluate<boolean>(`document.getElementById("blank") === null`)).toBe(true);
    await view.keyboard.press("b");
    await until(room, `document.getElementById("blank").hidden`);
    await until(view, `document.querySelector("#presenter .live")?.textContent === "On projector"`);
  });

  it("ends both windows with End", async () => {
    const closed = new Promise<void>((done) => app?.once("close", () => done()));
    await windows().presenter.click("#presenter .end");
    await closed;
  }, 20_000);
});

describe("presenting, started and stopped", () => {
  it("starts at the page asked for, and Esc ends it", async () => {
    const { app, view } = await present("lead-ins");
    try {
      await showing(view, "lead-ins", 0);
      const closed = new Promise<void>((done) => app.once("close", () => done()));
      // The window closes as the key goes down, before the press ends, so the press itself fails.
      await view.keyboard.press("Escape").catch(() => undefined);
      await closed;
    } finally {
      await app.close().catch(() => undefined);
    }
  }, 60_000);
});

describe("the slides only (Shift P)", () => {
  // Full screen is asked for as with one display (main.ts, placeOn); with no display at all, as
  // here, the request is not carried out, so it is not checked.
  it("opens the slides with no presenter view, even where one would otherwise open", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    // --presenter would add the presenter view on this one display; the slides only leaves it out.
    const app = await electron.launch({
      executablePath: electronPath(),
      args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter", "--slides-only", "--page=lead-ins", "--from-screen=0,0,1920,1080"],
    });
    try {
      const view = await app.firstWindow();
      await showing(view, "lead-ins", 0);
      // Long enough for a second window to have opened, had one been going to.
      await new Promise((done) => setTimeout(done, 1000));
      expect(app.windows().map((window) => new URL(window.url()).searchParams.get("mode"))).toEqual(["present"]);
      // It presents as usual: → moves on.
      await view.keyboard.press("ArrowRight");
      await until(view, `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page !== "lead-ins" || document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.screen !== "0"`);
    } finally {
      await app.close().catch(() => undefined);
    }
  }, 60_000);
});

describe("the server, for presenting", () => {
  it("sends a page asked for to the one who asked, and leaves the page on show alone", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const other = await Client.connect(server.url);
    const asker = await Client.connect(server.url);
    try {
      await other.next(isPage());
      const before = other.messages.length;
      asker.send({ type: "get", page: "code-too-big" });
      await asker.next(isPage("code-too-big"));
      await new Promise((done) => setTimeout(done, 200));
      expect(other.messages.slice(before).filter((message) => message.type === "page")).toEqual([]);
    } finally {
      other.close();
      asker.close();
    }
  });

  it("hands P in the window to whoever opens presenting windows, with the page on show", async () => {
    nvim?.send({ type: "present", page: "forced-break" });
    const deadline = Date.now() + 5000;
    while (!presented.includes("forced-break") && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    expect(presented).toContain("forced-break");
    expect(presentedFrom.get("forced-break")).toBeUndefined();
  });

  it("passes on the screen the window is on, so the presenter view opens there (issue 161)", async () => {
    const screen = { x: -1920, y: 32, width: 1920, height: 1200 };
    nvim?.send({ type: "present", page: "lead-ins", screen });
    const deadline = Date.now() + 5000;
    while (!presented.includes("lead-ins") && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    expect(presentedFrom.get("lead-ins")).toEqual(screen);
    expect(slidesOnlyFrom).toEqual([]);
  });

  it("passes on Shift P's asking for the slides alone, with no presenter view", async () => {
    nvim?.send({ type: "present", page: "one-long-list", slidesOnly: true });
    const deadline = Date.now() + 5000;
    while (!presented.includes("one-long-list") && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    expect(slidesOnlyFrom).toEqual(["one-long-list"]);
  });
});

describe("a page that builds, its bullets coming in one at a time", () => {
  let app: ElectronApplication | undefined;
  let audience: Page | undefined;
  let presenter: Page | undefined;
  const windows = (): { audience: Page; presenter: Page } => {
    if (audience === undefined || presenter === undefined) throw new Error("The presenting windows did not open.");
    return { audience, presenter };
  };
  /** Each bullet's text on the screen, and whether it can be seen. */
  const bullets = (view: Page, where: string): Promise<[string, boolean][]> =>
    view.evaluate<[string, boolean][]>(
      `[...document.querySelectorAll(${JSON.stringify(`${where} [data-kind='bullet']`)})].map((bullet) => [bullet.textContent.trim(), getComputedStyle(bullet).visibility !== "hidden" && getComputedStyle(bullet).opacity === "1"])`,
    );
  const seen = async (view: Page, where: string): Promise<string[]> => (await bullets(view, where)).filter(([, visible]) => visible).map(([text]) => text);

  beforeAll(async () => {
    // The third page: two bullets, the first with a sub-bullet, and a callout written after them.
    nvim?.send({ type: "edit", file: join(deck, "pages", "parent-with-many-sub-bullets.md"), text: "---\nbuild: true\n---\n# Building\n\n- First\n  - Under the first\n- Second\n" });
    ({ app, audience, presenter } = await presentWithView());
    await showing(windows().audience, "one-long-list", 0);
    await windows().presenter.keyboard.press("g");
    await windows().presenter.keyboard.type("3");
    await windows().presenter.keyboard.press("Enter");
    await showing(windows().audience, "parent-with-many-sub-bullets", 0);
  }, 60_000);
  afterAll(async () => {
    await app?.close().catch(() => undefined);
  });

  it("arrives with the title alone, every bullet kept in its place but hidden", async () => {
    const { audience: room } = windows();
    await until(room, `document.querySelectorAll("#stage [data-kind='bullet']").length === 3`);
    expect(await seen(room, "#stage")).toEqual([]);
    expect(await room.evaluate<string>(`document.querySelector("#stage [data-burfdeck='title']")?.textContent ?? ""`)).toBe("Building");
  });

  it("shows the presenter every bullet, those to come faint, and what the next press shows", async () => {
    const { presenter: view } = windows();
    await until(view, `document.querySelector("#presenter .where")?.textContent?.endsWith("bullet 0 of 2") === true`);
    expect(await view.evaluate<string[]>(`[...document.querySelectorAll("#presenter .current [data-kind='bullet']")].map((bullet) => getComputedStyle(bullet).opacity)`)).toEqual(["0.3", "0.3", "0.3"]);
    await until(view, `document.querySelector("#presenter .next-what")?.textContent === "bullet 1 of 2"`);
    expect(await seen(view, "#presenter .next")).toEqual(["First", "Under the first"]);
  });

  it("brings in each bullet with its sub-bullets on →, then moves on to the next page", async () => {
    const { audience: room, presenter: view } = windows();
    await view.keyboard.press("ArrowRight");
    await until(room, `[...document.querySelectorAll("#stage [data-kind='bullet']")].filter((bullet) => getComputedStyle(bullet).visibility !== "hidden").length === 2`);
    // Wait for the arrival to finish before reading the bullets' opacity.
    await new Promise((done) => setTimeout(done, 600));
    expect(await seen(room, "#stage")).toEqual(["First", "Under the first"]);
    await room.keyboard.press("ArrowRight");
    await until(view, `document.querySelector("#presenter .where")?.textContent?.endsWith("bullet 2 of 2") === true`);
    await view.keyboard.press("ArrowRight");
    await showing(room, "headings-near-the-end", 0);
  }, 30_000);

  it("goes back a screen shown whole, then a bullet at a time", async () => {
    const { audience: room, presenter: view } = windows();
    await view.keyboard.press("ArrowLeft");
    await showing(room, "parent-with-many-sub-bullets", 0);
    await new Promise((done) => setTimeout(done, 600));
    expect(await seen(room, "#stage")).toEqual(["First", "Under the first", "Second"]);
    await view.keyboard.press("ArrowLeft");
    await until(room, `[...document.querySelectorAll("#stage [data-kind='bullet']")].filter((bullet) => getComputedStyle(bullet).visibility !== "hidden").length === 2`);
  }, 30_000);
});
