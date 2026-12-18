// Presenting (issue 43): the presenting window, connected to a real server, driven by Playwright's
// support for Electron, with no display, as in window.test.ts. A test connection plays nvim.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { PresentingAction, ServerMessage } from "@burfdeck/desktop/protocol";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
/** The pages presented asking for the presenter view even on one screen (Ctrl P). */
const presenterFrom: string[] = [];

beforeAll(async () => {
  deck = await mkdtemp(join(tmpdir(), "burfdeck-present-"));
  await cp(SPILL_TESTS, deck, { recursive: true });
  measurer = await startMeasurer();
  // Presenting from the window (P) is handed to whoever can open windows; here, it is noted.
  server = await startServer({
    deck,
    port: 0,
    measurer,
    present: (page, screen, slidesOnly, presenter) => {
      presented.push(page);
      presentedFrom.set(page, screen);
      if (slidesOnly === true) slidesOnlyFrom.push(page);
      if (presenter === true) presenterFrom.push(page);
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
    const times = await view.evaluate<string[]>(`[...document.querySelectorAll("#presenter .timer:not([hidden]) .time")].map((time) => time.textContent)`);
    expect(times).toHaveLength(2);
    for (const time of times) expect(time).toMatch(/^\d\d:\d\d$/);
    // A deck with no timing plan shows only Elapsed and Clock, and has no T for the plan.
    expect(await view.evaluate<boolean>(`[...document.querySelectorAll("#presenter .plan-timer")].every((timer) => timer.hidden)`)).toBe(true);
    expect(await text(view, "#presenter .hints")).not.toContain("Timing plan");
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

  it("draws the notes as written: bold, a list with its sub-list, a quote, code and a link that opens nothing", async () => {
    const { audience: room, presenter: view } = windows();
    const notes = [
      "**Before you start:** check the projector.",
      "",
      "- Part one, the `pnpm app` demo",
      "  - Sub-point under part one",
      "- Part two",
      "",
      "> Say this word for word.",
      "",
      "See [the guide](https://example.com/guide).",
    ].join("\n");
    nvim?.send({ type: "edit", file: join(deck, "pages", "one-long-list.md"), text: "# One long list\n\n" + Array.from({ length: 24 }, (_, i) => `- Point ${i + 1}`).join("\n") + `\n\n::: notes\n${notes}\n:::\n` });
    await until(view, `document.querySelector("#presenter .notes-text")?.textContent?.includes("Say this word for word.") === true`);
    const drawn = await view.evaluate(`(() => {
      const notes = document.querySelector("#presenter .notes-text");
      const bullets = [...notes.querySelectorAll('[data-kind="bullet"]')];
      const marker = bullets[0]?.querySelector("[data-marker]");
      const code = notes.querySelector("code");
      const link = [...notes.querySelectorAll("*")].find((element) => element.textContent === "the guide");
      return {
        bold: notes.querySelector("strong")?.textContent ?? "",
        boldWeight: getComputedStyle(notes.querySelector("strong")).fontWeight,
        bullets: bullets.map((bullet) => [bullet.dataset.depth, bullet.textContent]),
        indented: parseFloat(getComputedStyle(bullets[1]).paddingLeft) > parseFloat(getComputedStyle(bullets[0]).paddingLeft),
        markerDrawn: marker !== null && parseFloat(getComputedStyle(marker, "::before").width) > 0,
        quote: notes.querySelector("blockquote")?.textContent?.trim() ?? "",
        code: code?.textContent ?? "",
        codeInMono: code !== null && getComputedStyle(code).fontFamily.includes("Atkinson Hyperlegible Mono"),
        anchors: notes.querySelectorAll("a, [href]").length,
        link: link?.className ?? "",
        size: getComputedStyle(notes.querySelector("[data-burfdeck-item]")).fontSize,
      };
    })()`);
    expect(drawn).toEqual({
      bold: "Before you start:",
      boldWeight: "700",
      bullets: [
        ["1", "Part one, the pnpm app demo"],
        ["2", "Sub-point under part one"],
        ["1", "Part two"],
      ],
      indented: true,
      markerDrawn: true,
      quote: "Say this word for word.",
      code: "pnpm app",
      codeInMono: true,
      // The link is drawn as text: nothing left in the notes that a click could follow.
      anchors: 0,
      link: "link",
      // The presenter view's own size, not the theme's.
      size: "24px",
    });
    // The notes are still the presenter's only.
    expect(await room.evaluate<boolean>(`document.body.textContent.includes("word for word")`)).toBe(false);
  }, 30_000);

  it("draws the page's cues above its notes, set apart, formatted as the notes are, and never in the room's window", async () => {
    const { audience: room, presenter: view } = windows();
    const list = "# One long list\n\n" + Array.from({ length: 24 }, (_, i) => `- Point ${i + 1}`).join("\n");
    const cues = "**Ask:** hands up if AI is taking the job.\n\n- Next: who am I to answer that?";
    nvim?.send({ type: "edit", file: join(deck, "pages", "one-long-list.md"), text: `${list}\n\n::: notes\nThe history of the compiler, briefly.\n:::\n\n::: cues\n${cues}\n:::\n` });
    await until(view, `document.querySelector("#presenter .cues-text")?.textContent?.includes("who am I") === true`);
    const drawn = await view.evaluate(`(() => {
      const pane = document.querySelector("#presenter .notes");
      const cues = pane.querySelector(".cues");
      const notes = pane.querySelector(".notes-text");
      return {
        cuesShown: !cues.hidden && cues.getBoundingClientRect().height > 0,
        cuesFirst: cues.getBoundingClientRect().bottom <= notes.getBoundingClientRect().top,
        inThePane: cues.parentElement === pane,
        label: cues.querySelector(".cues-label")?.textContent ?? "",
        bold: cues.querySelector("strong")?.textContent ?? "",
        bullet: cues.querySelector('[data-kind="bullet"]')?.textContent ?? "",
        size: getComputedStyle(cues.querySelector("[data-burfdeck-item]")).fontSize,
        setApart: getComputedStyle(cues).borderLeftWidth !== "0px" && getComputedStyle(cues).backgroundColor !== getComputedStyle(pane).backgroundColor,
        notes: notes.textContent,
        from: document.querySelector("#presenter .notes-from").textContent,
      };
    })()`);
    expect(drawn).toEqual({
      cuesShown: true,
      cuesFirst: true,
      // In the notes' pane, so ↑ and ↓ scroll both together.
      inThePane: true,
      label: "Cues",
      bold: "Ask:",
      bullet: "Next: who am I to answer that?",
      size: "24px",
      setApart: true,
      notes: "The history of the compiler, briefly.",
      from: "From ::: cues and ::: notes in pages/one-long-list.md. Never shown on the projector; cues are never printed either.",
    });
    expect(await room.evaluate<boolean>(`document.body.textContent.includes("who am I")`)).toBe(false);

    // A page with cues and no notes shows its cues, and does not say it has no notes.
    nvim?.send({ type: "edit", file: join(deck, "pages", "one-long-list.md"), text: `${list}\n\n::: cues\n**Ask:** only a cue here.\n:::\n` });
    await until(view, `document.querySelector("#presenter .cues-text")?.textContent?.includes("only a cue here") === true`);
    expect(await text(view, "#presenter .notes-text")).toBe("");
    expect(await text(view, "#presenter .notes-from")).toBe("From ::: cues in pages/one-long-list.md. Never shown on the projector; cues are never printed either.");

    // And a page with neither hides the cues' box.
    nvim?.send({ type: "edit", file: join(deck, "pages", "one-long-list.md"), text: `${list}\n` });
    await until(view, `document.querySelector("#presenter .notes-text")?.textContent === "No notes for this page."`);
    expect(await view.evaluate<boolean>(`document.querySelector("#presenter .cues").hidden`)).toBe(true);
  }, 30_000);

  it("shows the timing plan's section, time left and schedule in the presenter view alone, and the plan with T", async () => {
    const { audience: room, presenter: view } = windows();
    const file = join(deck, "deck.toml");
    const before = await readFile(file, "utf8");
    try {
      // The first page is before the plan, as a title slide left up while the room fills.
      const plan = ["", "[[timing.section]]", 'name = "Lists"', 'from = "sub-bullets-split"', "minutes = 5", "[[timing.section]]", 'from = "headings-near-the-end"', "minutes = 7", ""];
      await writeFile(file, before + plan.join("\n"));
      await view.keyboard.press("Home");
      // one-long-list is on two screens, so the first section's page is slide 3.
      await until(view, `document.querySelector("#presenter .section-name")?.textContent === "Starts at" && document.querySelector("#presenter .plan-timer .time")?.textContent === "slide 3"`);
      expect(await text(view, "#presenter .plan-timer:last-child .time")).toBe("not started");
      expect(await text(view, "#presenter .hints")).toContain("Timing plan");
      // On the first section's page, the plan starts.
      await view.keyboard.press("g");
      await view.keyboard.press("2");
      await view.keyboard.press("Enter");
      await until(view, `document.querySelector("#presenter .section-name")?.textContent === "Lists · left"`);
      expect(await text(view, "#presenter .plan-timer .time")).toMatch(/^0[45]:\d\d$/);
      expect(await text(view, "#presenter .plan-timer:last-child .time")).toBe("on time");
      // T shows the plan in place of the next screen, the section unnamed in deck.toml named by its page's title.
      await view.keyboard.press("t");
      await until(view, `!document.querySelector("#presenter .plan-panel").hidden && document.querySelector("#presenter .screen.next").hidden`);
      const rows = await view.evaluate<string[][]>(`[...document.querySelectorAll("#presenter .plan-rows li")].map((row) => [row.className, row.querySelector(".plan-name").textContent, row.querySelector(".plan-minutes").textContent])`);
      expect(rows).toEqual([
        ["plan-now", "Lists", "5 min"],
        ["plan-to-come", "Spill test: headings that must not end a screen", "7 min"],
      ]);
      await view.keyboard.press("t");
      await until(view, `document.querySelector("#presenter .plan-panel").hidden && !document.querySelector("#presenter .screen.next").hidden`);
      // Going back to the page before the plan does not restart it.
      await view.keyboard.press("Home");
      await showing(room, "one-long-list", 0);
      await until(view, `document.querySelector("#presenter .section-name")?.textContent === "Lists · left"`);
      // None of it reaches the room.
      expect(await room.evaluate<boolean>(`["Lists", "Schedule", "Starts at", "on time"].some((words) => document.body.textContent.includes(words))`)).toBe(false);
    } finally {
      await writeFile(file, before);
      await until(view, `[...document.querySelectorAll("#presenter .plan-timer")].every((timer) => timer.hidden)`);
    }
  }, 30_000);

  it("sets the plan's start time aside when rehearsing far from it, and says so in the presenter view", async () => {
    const { audience: room, presenter: view } = windows();
    const file = join(deck, "deck.toml");
    const before = await readFile(file, "utf8");
    /** The time of day `minutes` from now, as deck.toml writes it. */
    const fromNow = (minutes: number): string => {
      const at = new Date(Date.now() + minutes * 60_000);
      return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    };
    const plan = (start: string): string =>
      ["", "[timing]", `start = "${start}"`, "[[timing.section]]", 'name = "Lead-ins"', 'from = "lead-ins"', "minutes = 5", ""].join("\n");
    const schedule = `document.querySelector("#presenter .plan-timer:last-child .label")?.textContent`;
    // The plan's one section starts at a page no earlier test in this presenting session has shown:
    // a section once reached stays reached while presenting goes on, and the plan would have begun.
    try {
      // Ten minutes away, as on the night: the bar counts down to the start time, and does not say rehearsing.
      const soon = fromNow(10);
      await writeFile(file, before + plan(soon));
      await view.keyboard.press("Home");
      await until(view, `document.querySelector("#presenter .plan-timer .time")?.textContent === "${soon}" && ${schedule} === "Schedule"`);
      expect(await text(view, "#presenter .plan-timer:last-child .time")).toMatch(/^in (09|10):\d\d$/);
      // Five hours away, as a 14:00 rehearsal of a 19:00 lecture. On the title slide nothing is
      // decided yet, so it never says rehearsing there (the start time, or after midnight the first
      // section's slide); once the first section's page is shown, it is a rehearsal and says so.
      await writeFile(file, before + plan(fromNow(5 * 60)));
      await until(view, `document.querySelector("#presenter .plan-timer .time")?.textContent !== "${soon}"`);
      expect(await view.evaluate<string | undefined>(schedule)).toBe("Schedule");
      await view.keyboard.press("g");
      await view.keyboard.press("5");
      await view.keyboard.press("Enter");
      await showing(room, "lead-ins", 0);
      await until(view, `${schedule} === "Schedule · rehearsing"`);
      expect(await text(view, "#presenter .plan-timer:last-child .time")).toBe("on time");
      await view.keyboard.press("t");
      await until(view, `document.querySelector("#presenter .plan-total")?.textContent?.includes("Rehearsing: more than 30 minutes from the start time") === true`);
      await view.keyboard.press("t");
    } finally {
      await writeFile(file, before);
      await until(view, `[...document.querySelectorAll("#presenter .plan-timer")].every((timer) => timer.hidden)`);
    }
  }, 30_000);

  it("shows the section bar over the slide in the presenter view alone, its demo marked, with the pace before the demo", async () => {
    const { audience: room, presenter: view } = windows();
    const file = join(deck, "deck.toml");
    const before = await readFile(file, "utf8");
    const leadIns = join(deck, "pages", "lead-ins.md");
    const leadInsBefore = await readFile(leadIns, "utf8");
    const demo = join(deck, "demos", "sim");
    try {
      // A demo of 60 minutes on lead-ins, in a section of 7: the slides before it have no time at all.
      await mkdir(demo, { recursive: true });
      await writeFile(join(demo, "Dockerfile"), "FROM ubuntu:24.04\n");
      await writeFile(join(demo, "demo.toml"), 'title = "Sim"\nminutes = 60\n');
      await writeFile(leadIns, `${leadInsBefore}\n::: demo\nsim\n:::\n`);
      const plan = ["", "[[timing.section]]", 'name = "Lists"', 'from = "sub-bullets-split"', "minutes = 5", "[[timing.section]]", 'name = "Ends"', 'from = "headings-near-the-end"', "minutes = 7", ""];
      await writeFile(file, before + plan.join("\n"));
      // On the title slide, before any section, there is no bar.
      await view.keyboard.press("Home");
      await until(view, `document.querySelector("#presenter .section-name")?.textContent === "Starts at" || document.querySelector("#presenter .section-name")?.textContent === "Lists · left"`);
      expect(await view.evaluate<boolean>(`document.querySelector("#presenter .section-bar").hidden`)).toBe(true);
      // On the first page of the section with the demo.
      await view.keyboard.press("g");
      await view.keyboard.press("4");
      await view.keyboard.press("Enter");
      await showing(room, "headings-near-the-end", 0);
      await until(view, `document.querySelector("#presenter .section-title")?.textContent === "Ends" && document.querySelectorAll("#presenter .section-mark").length === 1`);
      const [, number, total] = /^Screen (\d+) of (\d+)$/.exec(await text(view, "#presenter .counted")) ?? [];
      expect(await text(view, "#presenter .section-where")).toBe(`Ends · slide ${number} · ${number}–${total}`);
      // The demo's title and length arrive with the demos, which are read separately from the deck.
      await until(view, `/^Demo on slide \\d+: Sim, 60 min$/.test(document.querySelector("#presenter .section-mark").title)`);
      await until(view, `/^\\d+ min short: \\d+ slides?, then the demo, 60 min$/.test(document.querySelector("#presenter .section-pace")?.textContent ?? "")`);
      expect(await view.evaluate<boolean>(`document.querySelector("#presenter .section-pace").classList.contains("warning")`)).toBe(true);
      // The plan's list notes the demo and its length on its section's row.
      await view.keyboard.press("t");
      await until(view, `document.querySelectorAll("#presenter .plan-rows li").length === 2`);
      expect(await view.evaluate<string[]>(`[...document.querySelectorAll("#presenter .plan-demo")].map((each) => each.textContent)`)).toEqual(["", "demo, 60 min"]);
      await view.keyboard.press("t");
      // None of it reaches the room.
      expect(await room.evaluate<boolean>(`document.querySelector(".section-bar") === null && !document.body.textContent.includes("then the demo")`)).toBe(true);
    } finally {
      await writeFile(file, before);
      await writeFile(leadIns, leadInsBefore);
      await rm(join(deck, "demos"), { recursive: true, force: true });
      await until(view, `document.querySelector("#presenter .section-bar").hidden`);
    }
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

  it("does what a key does when the assistant tools press it from outside, in the presenter view, and says what happened", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const { audience: room, presenter: view } = windows();
    const assistant = await Client.connect(server.url);
    let id = 100;
    /** Presses `action` as presenting_action does, and gives back the answer: what happened, or why not. */
    const pressing = async (action: PresentingAction): Promise<string> => {
      const asked = ++id;
      const from = assistant.messages.length;
      assistant.send({ type: "navigate", id: asked, action });
      const answer = await assistant.next((message): message is Extract<ServerMessage, { type: "shown" | "error" }> => (message.type === "shown" || message.type === "error") && message.id === asked, from, 10_000);
      return answer.type === "shown" ? `${answer.note ?? ""} (${answer.page}, ${answer.presenting ? "presenting" : "not presenting"})` : `refused: ${answer.message}`;
    };
    try {
      await view.keyboard.press("Home");
      await showing(room, "one-long-list", 0);
      expect(await pressing("blank")).toBe("The room's screen is blank. blank again brings it back. (one-long-list, presenting)");
      await until(room, `!document.getElementById("blank").hidden`);
      await until(view, `document.querySelector("#presenter .live")?.textContent === "Screen blanked"`);
      expect(await pressing("blank")).toBe("The room's screen is back, showing the slide. (one-long-list, presenting)");
      await until(room, `document.getElementById("blank").hidden`);
      // This deck has no timing plan, no demos and no videos: each says so, and nothing moves.
      expect(await pressing("timing")).toBe("refused: This deck has no timing plan ([timing] in deck.toml), so there is nothing to show.");
      expect(await pressing("demo")).toBe("This slide's page has no live demos. (one-long-list, presenting)");
      expect(await pressing("video")).toBe("This slide has no video. (one-long-list, presenting)");
      expect(await pressing("close")).toBe("Nothing to close: the slide is on show. (one-long-list, presenting)");
      expect(await pressing("demo-next-step")).toMatch(/^No demo is on show/);
      expect(await onShow(room)).toEqual(["one-long-list", "0", "1"]);
    } finally {
      assistant.close();
    }
  }, 30_000);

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
    expect(presenterFrom).toEqual([]);
  });

  it("passes on Ctrl P's asking for the presenter view, even on one screen (issue 225)", async () => {
    nvim?.send({ type: "present", page: "code-too-big", presenter: true });
    const deadline = Date.now() + 5000;
    while (!presented.includes("code-too-big") && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    expect(presenterFrom).toEqual(["code-too-big"]);
    expect(slidesOnlyFrom).not.toContain("code-too-big");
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
    // G counts pages from the deck the presenter view was sent, and does nothing before it has one.
    // On a busy machine the room's window could draw first, and G 3 was then lost.
    await until(windows().presenter, `document.querySelector("#presenter .counted")?.textContent?.startsWith("Screen 1 of ") === true`);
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
