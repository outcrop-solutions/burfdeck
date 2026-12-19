// The layer burfdeck draws a demo's marks and the phone's pointer in, in a real Chrome with no
// window, through the demo browser: a mark lands on the part of the page it names, stays on it as
// the page scrolls and reflows, says when what it names is not there, and never moves the page or
// catches its clicks; the pointer's dot lands where it is sent, glides, and goes when told or when
// the phone falls silent; the lines drawn from the phone stay where they were drawn until cleared,
// and go when the page scrolls under them.
// Google Chrome when it is installed, otherwise Playwright's Chromium; skipped when there is neither.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PointerAt } from "@burfdeck/desktop/protocol";
import { MARKS_DEFAULTS, type Marks } from "@burfdeck/format";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoBrowser } from "./demo-browser.js";
import { CLEAR_MARKS, markExpression, pageMarkLook, pagePointerLook, pointerExpression, type PageMark, type PagePointerLook } from "./page-layer.js";
import { testChrome } from "./test-chrome.js";

const chrome = await testChrome();
if (chrome === undefined) console.warn("Skipping the page layer tests: neither Google Chrome nor Playwright's Chromium is installed.");

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * A page like the approved design's: a header, a list of issues, and enough below to scroll. Its
 * own script counts the clicks on the first title, to show a click on a mark reaches the page.
 */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; font: 16px sans-serif; background: #fff; color: #1f2328; }
  header { height: 56px; background: #f6f8fa; padding: 0 24px; line-height: 56px; }
  main { padding: 24px; }
  h2 { display: inline-block; margin: 8px 0; font-size: 18px; }
  .dark { background: #141114; color: #dfd5bf; padding: 12px; }
  .hidden-copy { display: none; }
  .scroller { height: 80px; overflow: auto; }
  .tall { height: 3000px; }
</style></head><body>
  <header>demo-org / mcp-board · Issues</header>
  <main>
    <span class="hidden-copy">Give the phone the demo’s steps</span>
    <div><h2 id="first">Show the section’s time left in the top bar</h2></div>
    <div><h2 id="second">Give the phone the <em>demo’s</em> steps</h2></div>
    <div class="dark"><code id="code">list_cards</code></div>
    <div class="scroller"><p style="height: 40px">above</p><p id="inner">inside a part that scrolls</p><p style="height: 200px"></p></div>
    <div class="tall"></div>
  </main>
  <script>window.clicks = 0; document.getElementById("first").addEventListener("click", () => window.clicks++);</script>
</body></html>`;

describe.skipIf(chrome === undefined)("the marks layer in the demo browser's page", { timeout: 30_000 }, () => {
  let profile = "";
  let browser: DemoBrowser;
  const look = (change: Partial<Marks["mark"]> = {}, callout: Partial<Marks["callout"]> = {}) =>
    pageMarkLook({ ...MARKS_DEFAULTS, mark: { ...MARKS_DEFAULTS.mark, effect: "appear", ...change }, callout: { ...MARKS_DEFAULTS.callout, ...callout } });
  const mark = async (spec: PageMark, how = look(), wait = 0): Promise<boolean> => {
    const answer = (await browser.evaluate(markExpression(spec, how, wait))) as { found: boolean };
    return answer.found;
  };
  /** Runs `body` in the page and answers its value: `body` is a function's text, as the page has no access to this file. */
  const inPage = async <T>(body: string): Promise<T> => (await browser.evaluate(`(async () => { ${body} })()`)) as T;
  /** The boxes of what is drawn in the layer, on the screen, by kind. */
  const drawn = (kind: "piece" | "badge" | "words" | "tail"): Promise<Box[]> =>
    inPage<Box[]>(`
      const layer = document.querySelector("burfdeck-layer");
      if (layer === null) return [];
      return [...layer.shadowRoot.querySelectorAll(".${kind}")].map((each) => { const r = each.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
    `);
  const rectOf = (selector: string): Promise<Box> =>
    inPage<Box>(`const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };`);
  const nextFrame = (): Promise<unknown> => inPage("await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));");

  beforeAll(async () => {
    profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    browser = new DemoBrowser(
      { executable: chrome ?? "", profile, kiosk: true, headless: true, screen: { x: 0, y: 0, width: 1040, height: 585 } },
      { frame: () => undefined, pointer: () => undefined, back: () => undefined, step: () => undefined, closed: () => undefined },
    );
    await browser.open(`data:text/html,${encodeURIComponent(PAGE)}`);
  });

  afterAll(async () => {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  });

  it("is in every page before anything is marked, and draws nothing until then", async () => {
    expect(await inPage("return typeof window.__burfdeckLayer;")).toBe("object");
    expect(await inPage(`return document.querySelector("burfdeck-layer");`)).toBeNull();
  });

  it("draws a mark-page mark round the element it names, in the colour that shows on its background", async () => {
    expect(await mark({ id: 1, selector: "#first" })).toBe(true);
    const title = await rectOf("#first");
    const [outline] = await drawn("piece");
    // The approved design's outline: 8 pixels either side of the title and 5 above and below, to
    // the middle of a line three pixels thick (the theme's 4, on a web page).
    expect(outline?.left).toBeCloseTo(title.left - 8 - 1.5, 0);
    expect(outline?.right).toBeCloseTo(title.right + 8 + 1.5, 0);
    expect(outline?.top).toBeCloseTo(title.top - 5 - 1.5, 0);
    expect(outline?.bottom).toBeCloseTo(title.bottom + 5 + 1.5, 0);
    // On the white page, the theme's colour for light backgrounds.
    expect(await inPage(`return document.querySelector("burfdeck-layer").shadowRoot.querySelector("rect").getAttribute("stroke");`)).toBe(MARKS_DEFAULTS.mark.colourOnLight);
    await browser.evaluate(CLEAR_MARKS);
    expect(await drawn("piece")).toEqual([]);
  });

  it("finds text across the page's own elements and curly quotes, skipping a hidden copy, and marks it in the dark colour on a dark part", async () => {
    expect(await mark({ id: 1, text: "Give the phone the demo's steps" })).toBe(true);
    const title = await rectOf("#second");
    const [outline] = await drawn("piece");
    expect(outline?.left).toBeCloseTo(title.left - 9.5, 0);
    expect(outline?.top).toBeCloseTo(title.top - 6.5, 0);
    expect(await mark({ id: 2, text: "list_cards" })).toBe(true);
    expect(await inPage(`return [...document.querySelector("burfdeck-layer").shadowRoot.querySelectorAll("rect")].map((each) => each.getAttribute("stroke"));`)).toEqual([
      MARKS_DEFAULTS.mark.colourOnLight,
      MARKS_DEFAULTS.mark.colour,
    ]);
    await browser.evaluate(CLEAR_MARKS);
  });

  it("stays on what it marks as the page scrolls and reflows, and as a part of it scrolls on its own", async () => {
    expect(await mark({ id: 1, selector: "#first" })).toBe(true);
    const offset = async (selector: string): Promise<{ x: number; y: number }> => {
      const [outline] = await drawn("piece");
      const target = await rectOf(selector);
      return { x: (outline?.left ?? 0) - target.left, y: (outline?.top ?? 0) - target.top };
    };
    const before = await offset("#first");
    await inPage("scrollTo(0, 40);");
    await nextFrame();
    expect((await rectOf("#first")).top).toBeLessThan(80);
    expect(await offset("#first")).toEqual(before);
    // The page reflows: the title moves down and across.
    await inPage(`document.getElementById("first").style.marginLeft = "120px"; document.querySelector("header").style.height = "130px";`);
    await nextFrame();
    expect(await offset("#first")).toEqual(before);
    await inPage("scrollTo(0, 0);");
    await browser.evaluate(CLEAR_MARKS);

    expect(await mark({ id: 1, selector: "#inner" })).toBe(true);
    const inside = await offset("#inner");
    await inPage(`document.querySelector(".scroller").scrollTop = 30;`);
    await nextFrame();
    expect(await offset("#inner")).toEqual(inside);
    await browser.evaluate(CLEAR_MARKS);
  });

  it("says when what a mark names is not on the page, and draws nothing for it", async () => {
    expect(await mark({ id: 1, selector: "#no-such-part" })).toBe(false);
    expect(await mark({ id: 2, text: "No such words on the page" })).toBe(false);
    // Not a CSS selector at all: not found, rather than an error.
    expect(await mark({ id: 3, selector: "#first[" })).toBe(false);
    expect(await drawn("piece")).toEqual([]);
  });

  it("waits a moment for a part of the page still arriving", async () => {
    await inPage(`setTimeout(() => { const late = document.createElement("p"); late.id = "late"; late.textContent = "arrived late"; document.querySelector("main").prepend(late); }, 300);`);
    expect(await mark({ id: 1, selector: "#late" }, look(), 2000)).toBe(true);
    await inPage(`document.getElementById("late").remove();`);
    await browser.evaluate(CLEAR_MARKS);
  });

  it("adds marks up, numbering their callouts in order, and draws the same step's mark only once", async () => {
    expect(await mark({ id: 4, selector: "#first", callout: "The tool's name" })).toBe(true);
    expect(await mark({ id: 5, selector: "#second" })).toBe(true);
    expect(await mark({ id: 6, selector: "#code", callout: "What it needs" })).toBe(true);
    expect(await mark({ id: 6, selector: "#code", callout: "What it needs" })).toBe(true);
    expect(await drawn("piece")).toHaveLength(3);
    // "margin": a badge on each mark with words, and the words beside it, covering none of the others.
    expect(await drawn("badge")).toHaveLength(2);
    expect(await inPage(`return [...document.querySelector("burfdeck-layer").shadowRoot.querySelectorAll(".words")].map((each) => each.textContent);`)).toEqual(["1The tool's name", "2What it needs"]);
    const [first, second] = await drawn("words");
    const title = await rectOf("#first");
    expect(first?.left).toBeGreaterThan(title.right);
    expect(first !== undefined && second !== undefined && (first.bottom <= second.top || second.bottom <= first.top)).toBe(true);
    await browser.evaluate(CLEAR_MARKS);

    // "under": only the newest mark's words, in a bubble under it.
    const under = look({}, { placement: "under" });
    expect(await mark({ id: 1, selector: "#first", callout: "One" }, under)).toBe(true);
    expect(await mark({ id: 2, selector: "#second", callout: "Two" }, under)).toBe(true);
    const words = await drawn("words");
    expect(words).toHaveLength(1);
    expect(await drawn("badge")).toEqual([]);
    expect(words[0]?.top).toBeGreaterThan((await rectOf("#second")).bottom);
    expect(await inPage(`return document.querySelector("burfdeck-layer").shadowRoot.querySelector(".words").textContent;`)).toBe("2Two");
    await browser.evaluate(CLEAR_MARKS);
  });

  it("draws underlines and highlighter washes too, each a line of the text", async () => {
    expect(await mark({ id: 1, selector: "#first" }, look({ style: "underline" }))).toBe(true);
    const title = await rectOf("#first");
    const [line] = await drawn("piece");
    expect(line?.top).toBeGreaterThanOrEqual(title.bottom);
    expect(line?.left).toBeCloseTo(title.left, 0);
    await browser.evaluate(CLEAR_MARKS);
    expect(await mark({ id: 1, selector: "#first" }, look({ style: "highlighter", effect: "draw" }))).toBe(true);
    const [wash] = await drawn("piece");
    expect(wash?.top).toBeLessThan(title.top);
    expect(wash?.bottom).toBeGreaterThan(title.bottom);
    await browser.evaluate(CLEAR_MARKS);
  });

  it("changes nothing about the page's layout, and lets clicks through to the page", async () => {
    const measure = `return { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, first: document.getElementById("first").getBoundingClientRect().toJSON(), body: document.body.getBoundingClientRect().toJSON() };`;
    const before = await inPage<unknown>(measure);
    // A mark on the header, which runs to the page's right edge, with words that must fit beside it.
    expect(await mark({ id: 1, selector: "header", callout: "The page's header, which is as wide as the page" })).toBe(true);
    expect(await mark({ id: 2, selector: "#first", callout: "A title" })).toBe(true);
    await nextFrame();
    expect(await inPage<unknown>(measure)).toEqual(before);
    // The point on the mark's outline, left of the title: the page's own part is there, not the layer.
    const [, outline] = await drawn("piece");
    const title = await rectOf("#first");
    const x = (outline?.left ?? 0) + 1;
    const y = (title.top + title.bottom) / 2;
    expect(await inPage(`return document.elementFromPoint(${x}, ${y}).tagName;`)).not.toBe("BURFDECK-LAYER");
    expect(await inPage(`return document.elementFromPoint(${(title.left + title.right) / 2}, ${y}).id;`)).toBe("first");
    // The words beside the title: a click there lands on the page.
    const [, words] = await drawn("words");
    expect(await inPage(`return document.elementFromPoint(${((words?.left ?? 0) + (words?.right ?? 0)) / 2}, ${((words?.top ?? 0) + (words?.bottom ?? 0)) / 2}).tagName;`)).not.toBe("BURFDECK-LAYER");
    await browser.evaluate(CLEAR_MARKS);
  });

  it("is in the next page the tab goes to, with nothing drawn in it", async () => {
    expect(await mark({ id: 1, selector: "#first" })).toBe(true);
    await browser.open(`data:text/html,${encodeURIComponent("<h1 id=next>The next page</h1>")}`);
    await new Promise((done) => setTimeout(done, 300));
    expect(await inPage("return typeof window.__burfdeckLayer;")).toBe("object");
    expect(await drawn("piece")).toEqual([]);
    // Taken from the page itself, not from the expression's own copy of the script.
    expect(await browser.evaluate(`window.__burfdeckLayer.mark({ id: 1, selector: "#next" }, ${JSON.stringify(look())}, 0)`)).toEqual({ found: true });
  });
});

describe("the pointer's look in a web page", () => {
  it("starts as the theme says, and takes the phone's size, trail and colour in its place", () => {
    // The default theme: red, halfway between 16 and 64 pixels, a 300 ms trail.
    expect(pagePointerLook(MARKS_DEFAULTS)).toEqual({ colour: "#E0383E", size: 40, trail: 300 });
    expect(pagePointerLook(MARKS_DEFAULTS, { size: 1, trail: 0, colour: "cobalt" })).toEqual({ colour: "#2F5BFF", size: 64, trail: 0 });
    expect(pagePointerLook(MARKS_DEFAULTS, { size: 0, trail: 1500, colour: "white" })).toEqual({ colour: "#FFFDF8", size: 16, trail: 1500 });
  });
});

describe.skipIf(chrome === undefined)("the phone's pointer in the demo browser's page", { timeout: 30_000 }, () => {
  let profile = "";
  let browser: DemoBrowser;
  const look: PagePointerLook = pagePointerLook(MARKS_DEFAULTS);
  const point = (x: number, y: number, kind: PointerAt["kind"] = "point", how = look, stroke = 0): Promise<unknown> => browser.evaluate(pointerExpression({ kind, stroke, x, y }, how));
  const inPage = async <T>(body: string): Promise<T> => (await browser.evaluate(`(async () => { ${body} })()`)) as T;
  const wait = (milliseconds: number): Promise<unknown> => new Promise((done) => setTimeout(done, milliseconds));
  const frames = (count = 2): Promise<unknown> =>
    inPage(`for (let at = 0; at < ${count}; at++) await new Promise((done) => requestAnimationFrame(done));`);
  interface Dot {
    x: number;
    y: number;
    width: number;
    shown: boolean;
    colour: string;
    opacity: number;
  }
  /** The pointer's dots as drawn: the trail's beads, newest first, then the dot itself; none while it is off. */
  const dots = (): Promise<Dot[]> =>
    inPage<Dot[]>(`
      const screen = document.querySelector("burfdeck-layer")?.shadowRoot.querySelector(".screen");
      if (!screen || getComputedStyle(screen).display === "none") return [];
      return [...screen.querySelectorAll(".dot")].map((each) => {
        const r = each.getBoundingClientRect();
        const style = getComputedStyle(each);
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, shown: style.visibility !== "hidden", colour: style.backgroundColor, opacity: Number(style.opacity) };
      });
    `);
  const pointerDot = async (): Promise<Dot | undefined> => (await dots()).at(-1);
  const windowSize = (): Promise<{ width: number; height: number }> => inPage("return { width: visualViewport.width, height: visualViewport.height };");

  beforeAll(async () => {
    profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    browser = new DemoBrowser(
      { executable: chrome ?? "", profile, kiosk: true, headless: true, screen: { x: 0, y: 0, width: 1040, height: 585 } },
      { frame: () => undefined, pointer: () => undefined, back: () => undefined, step: () => undefined, closed: () => undefined },
    );
    await browser.open(`data:text/html,${encodeURIComponent(PAGE)}`);
  });

  afterAll(async () => {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  });

  it("draws the dot where it is sent, the theme's size scaled to the window, ringed in white and dark", async () => {
    expect(await dots()).toEqual([]);
    await point(0.25, 0.5);
    await frames();
    const size = await windowSize();
    const dot = await pointerDot();
    expect(dot?.x).toBeCloseTo(size.width * 0.25, 0);
    expect(dot?.y).toBeCloseTo(size.height * 0.5, 0);
    // 40 pixels on a 1920 by 1080 screen, fitted to this window as a slide would be.
    expect(dot?.width).toBeCloseTo(40 * Math.min(size.width / 1920, size.height / 1080), 0);
    expect(dot?.colour).toBe("rgb(224, 56, 62)");
    const rings = await inPage<string>(`return getComputedStyle([...document.querySelector("burfdeck-layer").shadowRoot.querySelectorAll(".dot")].at(-1)).boxShadow;`);
    expect(rings).toContain("rgb(255, 253, 248)");
    expect(rings).toContain("rgb(20, 17, 20)");
    await point(0, 0, "off");
  });

  it("glides to a new place rather than jumping, leaving a fading trail behind it", async () => {
    await point(0.1, 0.5);
    await frames();
    await point(0.9, 0.5);
    await frames(1);
    const size = await windowSize();
    // The dot and its trail read together, on one frame.
    const drawnNow = await dots();
    const moving = drawnNow.at(-1);
    // On its way: past where it was, not yet where it is going.
    expect(moving?.x).toBeGreaterThan(size.width * 0.1 + 1);
    expect(moving?.x).toBeLessThan(size.width * 0.9 - 0.5);
    // The trail: beads behind it, the newest first, each smaller and fainter the further back, and
    // none under the dot itself.
    const trail = drawnNow.slice(0, -1).filter((each) => each.shown);
    expect(trail.length).toBeGreaterThan(1);
    expect(trail[0]?.x).toBeLessThan((moving?.x ?? 0) - (moving?.width ?? 0));
    for (let at = 1; at < trail.length; at++) {
      expect(trail[at]?.opacity).toBeLessThan(trail[at - 1]?.opacity ?? 0);
      expect(trail[at]?.width).toBeLessThan(trail[at - 1]?.width ?? 0);
      expect(trail[at]?.x).toBeLessThan(trail[at - 1]?.x ?? 0);
    }
    await wait(350);
    expect((await pointerDot())?.x).toBeCloseTo(size.width * 0.9, 0);
    // With no trail, none is drawn.
    await point(0.5, 0.5, "point", { ...look, trail: 0 });
    await frames();
    expect((await dots()).slice(0, -1).filter((each) => each.shown)).toEqual([]);
    await point(0, 0, "off");
  });

  it("goes at once when the pointer is turned off or a line is lifted, and after half a second with no position", async () => {
    await point(0.5, 0.5);
    await frames();
    expect(await pointerDot()).toBeDefined();
    await point(0, 0, "off");
    expect(await dots()).toEqual([]);
    // Drawing shows the dot at the pen, and so does lifting the pen; the pointer is still on.
    await point(0.5, 0.5, "draw");
    await frames();
    expect(await pointerDot()).toBeDefined();
    await point(0.5, 0.5, "lift");
    await frames();
    expect(await pointerDot()).toBeDefined();
    await inPage("window.__burfdeckLayer.clearDrawing();");
    await point(0, 0, "off");
    expect(await dots()).toEqual([]);
    // The phone fell silent: the dot is still there a moment later, and gone after half a second.
    await point(0.5, 0.5);
    await wait(250);
    expect(await pointerDot()).toBeDefined();
    await wait(400);
    await frames();
    expect(await dots()).toEqual([]);
  });

  it("changes colour and size as the phone says", async () => {
    await point(0.5, 0.5, "point", pagePointerLook(MARKS_DEFAULTS, { size: 1, trail: 300, colour: "cobalt" }));
    await frames();
    const size = await windowSize();
    const dot = await pointerDot();
    expect(dot?.colour).toBe("rgb(47, 91, 255)");
    expect(dot?.width).toBeCloseTo(64 * Math.min(size.width / 1920, size.height / 1080), 0);
    await point(0.5, 0.5, "point", pagePointerLook(MARKS_DEFAULTS, { size: 0, trail: 300, colour: "green" }));
    await frames();
    expect((await pointerDot())?.colour).toBe("rgb(31, 157, 99)");
    expect((await pointerDot())?.width).toBeCloseTo(16 * Math.min(size.width / 1920, size.height / 1080), 0);
    await point(0, 0, "off");
  });

  it("changes nothing about the page's layout, lets clicks through, and stays on the window as the page scrolls", async () => {
    const measure = `return { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, first: document.getElementById("first").getBoundingClientRect().toJSON(), body: document.body.getBoundingClientRect().toJSON() };`;
    const before = await inPage<unknown>(measure);
    const size = await windowSize();
    const title = await inPage<{ x: number; y: number }>(`const r = document.getElementById("first").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
    // On the title: a click there still reaches it.
    await point(title.x / size.width, title.y / size.height);
    await frames();
    expect(await inPage(`return document.elementFromPoint(${title.x}, ${title.y}).id;`)).toBe("first");
    await inPage(`window.clicks = 0; document.elementFromPoint(${title.x}, ${title.y}).click();`);
    expect(await inPage("return window.clicks;")).toBe(1);
    // In the far corner, where its ring and glow would hang past the page's edge.
    await point(1, 1);
    await wait(250);
    await frames();
    expect(await inPage<unknown>(measure)).toEqual(before);
    // The page scrolls under it; the dot stays where it was on the window.
    await point(0.5, 0.5);
    await wait(250);
    const still = await pointerDot();
    await inPage("scrollTo(0, 200);");
    await frames();
    expect(await inPage("return scrollY;")).toBe(200);
    expect((await pointerDot())?.y).toBeCloseTo(still?.y ?? 0, 0);
    await inPage("scrollTo(0, 0);");
    await point(0, 0, "off");
  });

  interface InkLine {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    colour: string;
    edge: number;
  }
  /** The lines drawn from the phone, oldest first: each one's box on the window, width, colour, and its edge's width. */
  const inkLines = (): Promise<InkLine[]> =>
    inPage<InkLine[]>(`
      const ink = document.querySelector("burfdeck-layer")?.shadowRoot.querySelector(".ink");
      if (!ink || getComputedStyle(ink).display === "none") return [];
      const [edges, lines] = ink.querySelectorAll("g");
      return [...lines.querySelectorAll("path")].map((path, at) => {
        const r = path.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: Number(path.getAttribute("stroke-width")), colour: path.getAttribute("stroke"), edge: Number(edges.children[at].getAttribute("stroke-width")) };
      });
    `);
  /** Draws line `stroke` across the window at height `y`, from `from` to `to` across, as the phone sends it, and lifts the pen. */
  const drawAcross = async (stroke: number, y: number, from: number, to: number, how = look): Promise<void> => {
    for (let at = 0; at <= 10; at++) await point(from + ((to - from) * at) / 10, y, "draw", how, stroke);
    await point(to, y, "lift", how, stroke);
  };

  it("draws a line where the pen went, in the pointer's colour with a faint dark edge, and keeps it after the pen lifts", async () => {
    // The page's scroll back to the top in the test before is told on the page's next frame.
    await frames();
    const size = await windowSize();
    await drawAcross(1, 0.4, 0.2, 0.6);
    await point(0.7, 0.7);
    await frames();
    const drawnNow = await inkLines();
    expect(drawnNow).toHaveLength(1);
    const line = drawnNow[0];
    expect(line?.left).toBeCloseTo(size.width * 0.2, -1);
    expect(line?.right).toBeCloseTo(size.width * 0.6, -1);
    expect(((line?.top ?? 0) + (line?.bottom ?? 0)) / 2).toBeCloseTo(size.height * 0.4, 0);
    // A quarter of the dot's 40 pixels at 1920 by 1080, fitted to this window; the edge a little wider.
    const scale = Math.min(size.width / 1920, size.height / 1080);
    expect(line?.width).toBeCloseTo(10 * scale, 1);
    expect(line?.edge).toBeGreaterThan(line?.width ?? 0);
    expect(line?.colour).toBe("#E0383E");
    // A second line, after the first was lifted, is a line of its own.
    await drawAcross(2, 0.6, 0.2, 0.6);
    await frames();
    expect(await inkLines()).toHaveLength(2);
    // The pointer turned off: the lines stay; they never fade.
    await point(0, 0, "off");
    await wait(600);
    await frames();
    expect(await inkLines()).toHaveLength(2);
    await inPage("window.__burfdeckLayer.clearDrawing();");
    expect(await inkLines()).toEqual([]);
  });

  it("changes nothing about the page's layout while lines are drawn, lets clicks through, and takes them away when the page scrolls", async () => {
    const measure = `return { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight };`;
    const before = await inPage<unknown>(measure);
    await drawAcross(3, 0.98, 0, 1);
    await frames();
    expect(await inkLines()).toHaveLength(1);
    expect(await inPage<unknown>(measure)).toEqual(before);
    const title = await inPage<{ x: number; y: number }>(`const r = document.getElementById("first").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
    expect(await inPage(`return document.elementFromPoint(${title.x}, ${title.y}).id;`)).toBe("first");
    // The page moves under the line: it would be over the wrong thing, so it goes.
    await inPage("scrollTo(0, 120);");
    await frames();
    expect(await inkLines()).toEqual([]);
    await inPage("scrollTo(0, 0);");
    await frames();
    // A part of the page scrolling on its own moves what is under the lines too.
    await drawAcross(4, 0.5, 0.2, 0.4);
    await frames();
    expect(await inkLines()).toHaveLength(1);
    await inPage(`document.querySelector(".scroller").scrollTop = 30;`);
    await frames();
    expect(await inkLines()).toEqual([]);
    await inPage(`document.querySelector(".scroller").scrollTop = 0;`);
    await frames();
    await point(0, 0, "off");
  });

  it("starts a new piece of a line when the pen comes back after a silence, rather than joining it with a straight stroke", async () => {
    await point(0.2, 0.3, "draw", look, 5);
    await point(0.3, 0.3, "draw", look, 5);
    // Half a second and more with nothing: the dot goes, and the line being drawn ends.
    await wait(650);
    await frames();
    await point(0.7, 0.3, "draw", look, 5);
    await point(0.8, 0.3, "draw", look, 5);
    await frames();
    const pieces = await inkLines();
    expect(pieces).toHaveLength(2);
    const size = await windowSize();
    expect(pieces[0]?.right).toBeLessThan(size.width * 0.5);
    expect(pieces[1]?.left).toBeGreaterThan(size.width * 0.5);
    await inPage("window.__burfdeckLayer.clearDrawing();");
    await point(0, 0, "off");
  });

  it("is drawn in the next page the tab goes to, in the look sent with it", async () => {
    await point(0.5, 0.5, "point", pagePointerLook(MARKS_DEFAULTS, { size: 0.5, trail: 300, colour: "amber" }));
    await browser.open(`data:text/html,${encodeURIComponent("<h1>The next page</h1>")}`);
    await wait(300);
    expect(await dots()).toEqual([]);
    await point(0.3, 0.6, "point", pagePointerLook(MARKS_DEFAULTS, { size: 0.5, trail: 300, colour: "amber" }));
    await frames();
    const size = await windowSize();
    const dot = await pointerDot();
    expect(dot?.x).toBeCloseTo(size.width * 0.3, 0);
    expect(dot?.colour).toBe("rgb(217, 154, 0)");
  });
});
