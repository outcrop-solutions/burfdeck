// Runs in Chromium (the `browser` project in vitest.config.ts): a layout's `follow` and
// `height = "content"`, measured as drawn. The pages are the lectures' short pages that left an
// empty band in the middle of the slide: a callout at the foot of a title-body slide under two
// bullets, and two cards in a row as tall as the slide with a line or two at the top of each.
import { readLayout, readPage, type Layout, type Page } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import atkinsonUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import bricolageUrl from "./fonts/BricolageGrotesque.ttf?url";
import { asBlock, drawCanvas, drawScreen, fitPage, type DrawnCanvas, type PagePlan, type PageStyles } from "./index.js";

const STYLES: PageStyles = {
  title: { font: "Bricolage Grotesque", weight: 800, sizes: [96, 80], lineHeight: 1.1, maxLines: 2 },
  flow: { body: { font: "Atkinson Hyperlegible Next", sizes: [40, 34, 28], lineHeight: 1.35 }, gap: 0.57, indent: 48 / 35 },
};
const GAP = 64;

beforeAll(async () => {
  for (const [family, url] of [
    ["Atkinson Hyperlegible Next", atkinsonUrl],
    ["Bricolage Grotesque", bricolageUrl],
  ] as const) {
    const face = new FontFace(family, `url(${url})`, { weight: "200 800" });
    await face.load();
    document.fonts.add(face);
  }
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

const layoutOf = (...lines: string[]): Layout => {
  const read = readLayout(lines.join("\n") + "\n", "t.toml", "t");
  if (read.value === undefined || read.problems.length > 0) throw new Error(read.problems.map((problem) => problem.message).join("; "));
  return read.value;
};

function canvasOf(layout: Layout): DrawnCanvas {
  const result = drawCanvas(document, layout, { canvas: { width: 1920, height: 1080 }, safeArea: { top: 96, right: 120, bottom: 120, left: 120 }, gap: GAP });
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

const pageOf = (...lines: string[]): Page => readPage(lines.join("\n") + "\n");

/** Where an element is drawn, in canvas pixels (the canvas is not scaled in these tests). */
const rect = (element: Element | null | undefined): DOMRect => {
  if (element === null || element === undefined) throw new Error("Not drawn.");
  return element.getBoundingClientRect();
};

/** The bottom of the last line drawn in a box. */
const lastLine = (box: HTMLElement | undefined): number => Math.max(...[...(box?.querySelectorAll("[data-burfdeck-item]") ?? [])].map((item) => rect(item).bottom));

describe("a box that follows the one above it", () => {
  // The lectures' title-body: the text, a callout under it, and a "Curious?" line under that.
  const titleBody = (follow: boolean): Layout =>
    layoutOf(
      'areas = """',
      "title",
      "body",
      "callout",
      "curious",
      '"""',
      'rows = "auto minmax(0, 1fr) auto auto"',
      "[box.body]",
      "flows = true",
      "[box.callout]",
      'role = "body"',
      ...(follow ? ['follow = "body"'] : []),
      "[box.curious]",
      'role = "caption"',
      ...(follow ? ['follow = "callout"'] : []),
    );
  const short = pageOf(
    "# Use what people know",
    "",
    "- A button looks like a button.",
    "- A link looks like a link.",
    "",
    "::: callout",
    "Familiar beats clever.",
    ":::",
    "",
    "::: curious",
    "Curious? Jakob's law.",
    ":::",
  );

  it("draws a short page's callout one gap under the text, and what follows it one gap under that", async () => {
    const canvas = canvasOf(titleBody(true));
    const plan = await fitPage(canvas, short, STYLES);
    drawScreen(canvas, short, STYLES, plan, 0);
    const { body, callout, curious } = canvas.boxes;
    expect(rect(callout).top - lastLine(body)).toBeCloseTo(GAP, -0.5);
    expect(rect(curious).top - rect(callout).bottom).toBeCloseTo(GAP, -0.5);
    // Moved by most of a slide: the text box is a quarter full.
    expect(plan.moved?.[0]?.callout).toBeGreaterThan(300);
    expect(plan.moved?.[0]?.curious).toBe(plan.moved?.[0]?.callout);
  });

  it("changes neither the sizes nor the split, and leaves a layout without it as it was", async () => {
    const without = canvasOf(titleBody(false));
    const before = await fitPage(without, short, STYLES);
    const canvas = canvasOf(titleBody(true));
    const after = await fitPage(canvas, short, STYLES);
    expect(before.moved).toBeUndefined();
    expect(before.boxHeights).toBeUndefined();
    // Everything but the moves is the same (toEqual counts a field set to undefined as missing).
    expect({ ...after, moved: undefined }).toEqual(before);
  });

  it("closes up on each screen of a page with more than one, by what that screen leaves empty", async () => {
    const bullets = Array.from({ length: 8 }, (_, index) => `- Point ${index + 1}, which says one thing about the design system and says it plainly.`);
    const long = pageOf("# A long page", "", ...bullets, "", "---", "", "- And one more.", "", "::: callout", "Keep it short.", ":::");
    const canvas = canvasOf(titleBody(true));
    const plan = await fitPage(canvas, long, STYLES);
    expect(plan.screens.length).toBe(2);
    for (const index of plan.screens.keys()) {
      drawScreen(canvas, long, STYLES, plan, index);
      expect(rect(canvas.boxes.callout).top - lastLine(canvas.boxes.body)).toBeCloseTo(GAP, -0.5);
    }
    // The first screen is nearly full, so the callout moves a little; on the second, most of a slide.
    expect(plan.moved?.[0]?.callout ?? 0).toBeLessThan(200);
    expect(plan.moved?.[1]?.callout).toBeGreaterThan(400);
  });

  it("is not moved on a set that stacks its screens, whose rows are already as tall as their content", async () => {
    const without = canvasOf(titleBody(false));
    const before = await fitPage(without, short, STYLES, { stack: true });
    const canvas = canvasOf(titleBody(true));
    const plan = await fitPage(canvas, short, STYLES, { stack: true });
    expect(plan.heights).toEqual(before.heights);
    drawScreen(canvas, short, STYLES, plan, 0);
    await asBlock(canvas);
    expect(canvas.boxes.callout?.style.translate).toBe("");
    expect(rect(canvas.boxes.callout).top - lastLine(canvas.boxes.body)).toBeCloseTo(GAP, -0.5);
  });
});

describe("a box only as tall as its content", () => {
  const cards = (height: boolean): Layout =>
    layoutOf(
      'areas = """',
      "title title",
      "card-1 card-2",
      "note note",
      '"""',
      'rows = "auto 1fr auto"',
      ...["card-1", "card-2"].flatMap((name) => [`[box.${name}]`, 'role = "body"', ...(height ? ['height = "content"'] : [])]),
      "[box.note]",
      'role = "caption"',
      ...(height ? ['follow = "card-1"'] : []),
    );
  const page = pageOf("# UI and UX", "", "::: card-1", "UI is what you see.", ":::", "", "::: card-2", "UX is how it feels to use: whether it does what you came for, and how it was to get there.", ":::", "", "::: note", "Both matter.", ":::");

  /** Draws the cards on a theme's panel, 32 pixels of padding all round, as the burfdeck theme does. */
  const onPanels = (canvas: DrawnCanvas): DrawnCanvas => {
    for (const name of ["card-1", "card-2"]) Object.assign(canvas.boxes[name]?.style ?? {}, { boxSizing: "border-box", padding: "32px", background: "#eef" });
    return canvas;
  };

  it("draws a row of cards only as tall as the tallest one's text, and level with each other", async () => {
    const canvas = onPanels(canvasOf(cards(true)));
    const plan: PagePlan = await fitPage(canvas, page, STYLES);
    drawScreen(canvas, page, STYLES, plan, 0);
    const [one, two] = [canvas.boxes["card-1"], canvas.boxes["card-2"]];
    const text = rect(two?.querySelector("[data-burfdeck='flow']"));
    expect(rect(one).height).toBe(rect(two).height);
    expect(rect(two).height).toBeCloseTo(text.height + 64, -0.5);
    expect(plan.boxHeights?.["card-1"]).toBe(Math.round(rect(one).height));
    // The note follows the cards up, one gap under them.
    expect(rect(canvas.boxes.note).top - rect(two).bottom).toBeCloseTo(GAP, -0.5);
  });

  it("keeps the text at the size the whole place gave it", async () => {
    const before = await fitPage(onPanels(canvasOf(cards(false))), page, STYLES);
    const after = await fitPage(onPanels(canvasOf(cards(true))), page, STYLES);
    expect(after.boxSteps).toEqual(before.boxSteps);
    expect(before.boxHeights).toBeUndefined();
  });
});
