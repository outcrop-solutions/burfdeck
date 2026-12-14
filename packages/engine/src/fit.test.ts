// Runs in Chromium (the `browser` project in vitest.config.ts): every height here is measured by
// the browser drawing real text in a real font.
//
// The font is Atkinson Hyperlegible Next, the burfdeck theme's body font, bundled beside the tests
// with its licence (fonts/AtkinsonHyperlegibleNext-OFL.txt), so the measurements are the
// same on any machine and never depend on the fonts the computer happens to have.
import { readLayout, readPage, type Item } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import fontUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import { applyStep, drawCanvas, fitFlow, splitPage, type DrawnCanvas, type FlowStyles } from "./index.js";

const FONT = "Atkinson Hyperlegible Next";

/** The burfdeck theme's body style on the presentation set (docs/file-formats.md, section 5). */
const STYLES: FlowStyles = {
  body: { font: FONT, sizes: [35, 30, 25], lineHeight: 1.35 },
  code: { font: FONT, sizes: [28, 25, 22], lineHeight: 1.45 },
  gap: 0.57,
  // 48 pixels at 35: the bullet indent from the Penpot slide anatomy.
  indent: 48 / 35,
};

const TITLE_BODY = `
areas = """
title
body
"""
[box.body]
flows = true
`;

beforeAll(async () => {
  // Loaded the way a theme's fonts will be: from a file, into the page, never from the computer.
  const face = new FontFace(FONT, `url(${fontUrl})`, { weight: "200 800" });
  await face.load();
  document.fonts.add(face);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

/** The title-body layout on the presentation canvas, with a 72-pixel title: a body box of 1680 by 728. */
function canvas(): DrawnCanvas {
  const layout = readLayout(TITLE_BODY, "title-body.toml", "title-body").value;
  if (layout === undefined) throw new Error("title-body did not read");
  const result = drawCanvas(document, layout, {
    canvas: { width: 1920, height: 1080 },
    safeArea: { top: 96, right: 120, bottom: 120, left: 120 },
    gap: 64,
  });
  const title = document.createElement("div");
  Object.assign(title.style, { height: "72px", font: `800 64px "${FONT}"`, lineHeight: "72px" });
  title.textContent = "What a membrane is";
  result.boxes.title?.append(title);
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

function body(result: DrawnCanvas): HTMLElement {
  const box = result.boxes.body;
  if (box === undefined) throw new Error("no body box");
  return box;
}

/** A page's body items, read by `format` from markdown. */
function items(...lines: string[]): Item[] {
  return readPage(lines.join("\n") + "\n").body;
}

/** `count` one-line bullets, each short enough never to wrap. */
function bullets(count: number): Item[] {
  return items(...Array.from({ length: count }, (_, i) => `- Short point number ${i + 1}`));
}

describe("fitFlow", () => {
  // In a 728-pixel box, a one-line bullet is 1.35 × the size tall and the gap is 0.57 × the size:
  //   at 35: 47.25 each, 19.95 between. 11 take 719.25, 12 take 786.45.
  //   at 30: 40.5 each, 17.1 between.   12 take 674.1,  13 take 731.7.
  //   at 25: 33.75 each, 14.25 between. 15 take 705.75, 16 take 753.75.
  it.each([
    { count: 3, step: 0, size: 35, fits: true },
    { count: 11, step: 0, size: 35, fits: true },
    { count: 12, step: 1, size: 30, fits: true },
    { count: 13, step: 2, size: 25, fits: true },
    { count: 15, step: 2, size: 25, fits: true },
    { count: 16, step: 2, size: 25, fits: false },
  ])("$count one-line bullets settle at step $step ($size px), fitting: $fits", async ({ count, step, size, fits }) => {
    const box = body(canvas());
    const result = await fitFlow(box, bullets(count), STYLES);
    expect(result.boxHeight).toBe(728);
    expect(result).toMatchObject({ step, fits });
    expect(result.steps[step]?.bodySize).toBe(size);
  });

  it("measures every item at every step, not only the one it settles at", async () => {
    const result = await fitFlow(body(canvas()), bullets(12), STYLES);
    expect(result.steps.map((step) => step.bodySize)).toEqual([35, 30, 25]);
    expect(result.steps.map((step) => step.heights[0])).toEqual([47.25, 40.5, 33.75]);
    expect(result.steps.map((step) => step.gap)).toEqual([35 * 0.57, 30 * 0.57, 25 * 0.57]);
    expect(result.steps[0]?.partHeights[0]).toBeCloseTo(12 * 47.25 + 11 * 19.95, 5);
  });

  it("measures a long bullet as the lines it wraps to", async () => {
    const long = "A bullet long enough to wrap onto a second line in a box that is sixteen hundred pixels wide, at thirty-five pixels.";
    const result = await fitFlow(body(canvas()), items(`- ${long}`), STYLES);
    expect(result.steps[0]?.heights[0]).toBe(2 * 47.25);
  });

  it("leaves the box drawn at the step it settles at", async () => {
    const box = body(canvas());
    await fitFlow(box, bullets(12), STYLES);
    const first = box.querySelector<HTMLElement>("[data-item]");
    expect(first === null ? "" : getComputedStyle(first).fontSize).toBe("30px");
  });

  it("steps code down with the body, from the code style's own sizes", async () => {
    const box = body(canvas());
    await fitFlow(box, items(...Array.from({ length: 12 }, (_, i) => `- Point ${i}`), "", "```", "run()", "```"), STYLES);
    const code = box.querySelector<HTMLElement>('[data-kind="code"]');
    expect(code === null ? "" : getComputedStyle(code).fontSize).toBe("25px");
  });

  it("fits each part between `---` breaks on its own", async () => {
    // Twenty bullets would never fit at once, but two parts of ten each fit at 35.
    const page = [...Array.from({ length: 10 }, (_, i) => `- First half ${i}`), "", "---", "", ...Array.from({ length: 10 }, (_, i) => `- Second half ${i}`)];
    const result = await fitFlow(body(canvas()), items(...page), STYLES);
    expect(result.parts.map((part) => part.length)).toEqual([10, 10]);
    expect(result).toMatchObject({ step: 0, fits: true });
    expect(result.steps[0]?.heights[10]).toBe(0);
  });

  it("indents sub-bullets by the theme's indent for each level", async () => {
    const box = body(canvas());
    await fitFlow(box, items("- Parent", "  - Child"), STYLES);
    const [parent, child] = [...box.querySelectorAll<HTMLElement>('[data-kind="bullet"]')];
    expect(parent?.style.paddingLeft).toBe("48px");
    expect(child?.style.paddingLeft).toBe("96px");
  });

  it("never measures in a font that has not been loaded into the page", async () => {
    const missing = { ...STYLES, body: { ...STYLES.body, font: "A Font On This Computer" } };
    await expect(fitFlow(body(canvas()), bullets(3), missing)).rejects.toThrow(/has not been loaded into the page/);
  });

  it("measures a table by row and a code block by line, adding up to the whole item", async () => {
    const box = body(canvas());
    const page = items("| Term | Meaning |", "|---|---|", "| A | One |", "| B | A meaning long enough to wrap onto a second line in a column this wide, if the column is narrow enough, which it is not |", "", "```", "a();", "", "b();", "```");
    const result = await fitFlow(box, page, STYLES);
    expect(result.pieces).toEqual([
      { item: 0, index: 0, of: 3 },
      { item: 0, index: 1, of: 3 },
      { item: 0, index: 2, of: 3 },
      { item: 1, index: 0, of: 3 },
      { item: 1, index: 1, of: 3 },
      { item: 1, index: 2, of: 3 },
    ]);
    for (const [step, measure] of result.steps.entries()) {
      // Drawn at this step, each item's whole height is the sum of its pieces'.
      const flow = box.querySelector<HTMLElement>("[data-burfdeck='flow']");
      if (flow !== null) applyStep(flow, STYLES, step);
      const whole = [...box.querySelectorAll<HTMLElement>("[data-item]")].map((element) => element.getBoundingClientRect().height);
      expect(measure.heights.slice(0, 3).reduce((a, b) => a + b, 0)).toBeCloseTo(whole[0] ?? 0, 3);
      expect(measure.heights.slice(3).reduce((a, b) => a + b, 0)).toBeCloseTo(whole[1] ?? 0, 3);
      // Each line of code is one line tall, the empty one too.
      const line = (STYLES.code?.sizes[step] ?? 0) * (STYLES.code?.lineHeight ?? 0);
      for (const height of measure.heights.slice(3)) expect(height).toBeCloseTo(line, 1);
      // No gap between the pieces of one item: a part's height is its two items and one gap.
      expect(measure.partHeights[0]).toBeCloseTo((whole[0] ?? 0) + (whole[1] ?? 0) + measure.gap, 3);
    }
  });

  it("never draws a page's raw HTML", async () => {
    const box = body(canvas());
    await fitFlow(box, items('<img src="x" onerror="window.burfdeckHacked = true">', "", "- A point"), STYLES);
    expect(box.querySelector("img")).toBeNull();
  });
});

describe("a code line too wide for the box (issue 151)", () => {
  // The body box is 1680 wide. Code is drawn in the code style's sizes, 28, 25 and 22, and keeps
  // its lines as written, so whether a line fits depends only on its width at each size.

  /** How wide `count` copies of "x" are in the code style at `size`, measured in Chromium. */
  function widthOf(count: number, size: number): number {
    const probe = document.createElement("span");
    Object.assign(probe.style, { font: `${size}px "${FONT}"`, whiteSpace: "pre", position: "absolute" });
    probe.textContent = "x".repeat(count);
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  }

  /** The fewest "x"s too wide for the box at `size`. */
  function tooWideAt(size: number): number {
    let count = 1;
    while (widthOf(count, size) <= 1680) count++;
    return count;
  }

  const codeOf = (box: HTMLElement): HTMLElement | null => box.querySelector<HTMLElement>('[data-kind="code"]');

  it("leaves a code block that fits as it was: its own size, not wrapped, nothing to report", async () => {
    const box = body(canvas());
    const result = await fitFlow(box, items("```", "run();", "```"), STYLES);
    expect(result.steps.map((step) => step.code)).toEqual([{}, {}, {}]);
    expect(getComputedStyle(codeOf(box) ?? box).fontSize).toBe("28px");
    expect(codeOf(box)?.dataset.wrapped).toBeUndefined();
  });

  it("draws a block a little too wide at the next code size down, and the body keeps its size", async () => {
    // Too wide at 28, but narrow enough at 25.
    const count = tooWideAt(28);
    expect(widthOf(count, 25)).toBeLessThan(1680);
    const box = body(canvas());
    const result = await fitFlow(box, items("- A point", "", "```", "x".repeat(count), "```"), STYLES);
    expect(result.step).toBe(0);
    expect(result.steps[0]?.code).toEqual({ 1: { step: 1, wrapped: false } });
    const code = codeOf(box);
    expect(code === null ? "" : getComputedStyle(code).fontSize).toBe("25px");
    expect(getComputedStyle(box.querySelector('[data-kind="bullet"]') ?? box).fontSize).toBe("35px");
    expect(code?.scrollWidth).toBeLessThanOrEqual(code?.clientWidth ?? 0);
    // Measured as drawn: one line at 25, not at 28.
    expect(result.steps[0]?.heights[1]).toBeCloseTo(25 * 1.45, 1);
  });

  it("wraps a block too wide even at the smallest code size, with each continuation indented, and measures it wrapped", async () => {
    const count = tooWideAt(22) * 2 + 10;
    const box = body(canvas());
    const result = await fitFlow(box, items("```", "x".repeat(count), "short();", "```"), STYLES);
    expect(result.steps[0]?.code).toEqual({ 0: { step: 2, wrapped: true } });
    const code = codeOf(box);
    expect(code?.dataset.wrapped).toBe("");
    expect(code === null ? "" : getComputedStyle(code).fontSize).toBe("22px");
    // Nothing reaches past the box's right edge.
    expect(code?.scrollWidth).toBeLessThanOrEqual(code?.clientWidth ?? 0);
    // The long line takes three lines, and the line after it one: the heights count every line.
    const line = 22 * 1.45;
    expect(result.steps[0]?.heights[0]).toBeCloseTo(3 * line, 0);
    expect(result.steps[0]?.heights[1]).toBeCloseTo(line, 1);
    // A continuation starts two characters in from where its line started.
    const first = code?.querySelector<HTMLElement>("[data-line]");
    const style = first === null || first === undefined ? undefined : getComputedStyle(first);
    expect(parseFloat(style?.paddingLeft ?? "0")).toBeGreaterThan(0);
    expect(parseFloat(style?.textIndent ?? "0")).toBe(-parseFloat(style?.paddingLeft ?? "0"));
  });

  it("starts an indented line's continuation further in than the line itself", async () => {
    const wide = "x".repeat(tooWideAt(22) + 10);
    const box = body(canvas());
    await fitFlow(box, items("```", wide, `    ${wide}`, `\t${wide}`, "```"), STYLES);
    const [flat, spaced, tabbed] = [...(codeOf(box)?.querySelectorAll<HTMLElement>("[data-line]") ?? [])].map((line) => parseFloat(getComputedStyle(line).paddingLeft));
    // Each continuation is two characters past its line's own indent: 2, 4 + 2 and 8 + 2.
    const character = (flat ?? 0) / 2;
    expect(character).toBeGreaterThan(0);
    expect(spaced).toBeCloseTo(6 * character, 1);
    expect(tabbed).toBeCloseTo(10 * character, 1);
  });

  it("draws a block as it is told, without measuring again", async () => {
    const box = body(canvas());
    await fitFlow(box, items("```", "run();", "```"), STYLES);
    const flow = box.querySelector<HTMLElement>("[data-burfdeck='flow']");
    if (flow === null) throw new Error("no flow");
    // A block that fits, told it was wrapped at the smallest size, is drawn so.
    expect(applyStep(flow, STYLES, 0, { 0: { step: 2, wrapped: true } })).toEqual({ 0: { step: 2, wrapped: true } });
    expect(getComputedStyle(codeOf(box) ?? box).fontSize).toBe("22px");
    expect(codeOf(box)?.dataset.wrapped).toBe("");
    // And told nothing, at the page's own size, not wrapped.
    expect(applyStep(flow, STYLES, 0, {})).toEqual({});
    expect(getComputedStyle(codeOf(box) ?? box).fontSize).toBe("28px");
    expect(codeOf(box)?.dataset.wrapped).toBeUndefined();
  });
});

describe("fitFlow then splitPage, on real measurements", () => {
  it("splits sixteen one-line bullets into eight and eight, back up at 35 px", async () => {
    // Sixteen do not fit even at 25 (753.75 of 728). Two screens of eight are 517.65 each at 35.
    const fit = await fitFlow(body(canvas()), bullets(16), STYLES);
    const split = splitPage(fit);
    expect(split.screens.map((screen) => screen.length)).toEqual([8, 8]);
    expect(split.step).toBe(0);
  });
});

describe("pictures", () => {
  // The same page at each step: the body visibly smaller each time, and still inside its box.
  it.each([
    { count: 11, name: "fit-step-1-35px" },
    { count: 12, name: "fit-step-2-30px" },
    { count: 15, name: "fit-step-3-25px" },
  ])("$count bullets look right at their step", async ({ count, name }) => {
    const result = canvas();
    Object.assign(result.canvas.style, { background: "#FFFDF8", color: "#141114" });
    await fitFlow(body(result), bullets(count), STYLES);
    await expect.element(page.elementLocator(result.canvas)).toMatchScreenshot(name);
  });
});
