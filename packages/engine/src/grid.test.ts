// Runs in Chromium (the `browser` project in vitest.config.ts): positions come from the browser's
// own grid, not from arithmetic in the test.
import { readLayout, type Layout } from "@burfdeck/format";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import codeToml from "../../../examples/layouts/presentation/code.toml?raw";
import fullImageToml from "../../../examples/layouts/presentation/full-image.toml?raw";
import quoteToml from "../../../examples/layouts/presentation/quote.toml?raw";
import sectionToml from "../../../examples/layouts/presentation/section.toml?raw";
import textImageToml from "../../../examples/layouts/presentation/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/presentation/title-body.toml?raw";
import titleToml from "../../../examples/layouts/presentation/title.toml?raw";
import twoColumnsToml from "../../../examples/layouts/presentation/two-columns.toml?raw";
import { drawCanvas, leaveOutEmpty, planGrid, scaleCanvas, type DrawnCanvas, type Frame } from "./index.js";

// The two layouts the issue names, as docs/file-formats.md writes them.
const TITLE_BODY = `
areas = """
title
body
"""

[box.title]
required = true

[box.body]
flows = true
required = true
`;
const TEXT_IMAGE = `
areas = """
title title
body  figure
body  caption
"""
columns = "3fr 2fr"
rows = "auto 1fr auto"

[box.title]
required = true

[box.body]
flows = true
continues-as = "title-body"

[box.figure]
required = true
`;

/** The presentation set's canvas, with the burfdeck theme's safe area and gap. */
const PRESENTATION: Frame = {
  canvas: { width: 1920, height: 1080 },
  safeArea: { top: 96, right: 120, bottom: 120, left: 120 },
  gap: 64,
};

function layout(toml: string, name: string): Layout {
  const read = readLayout(toml, `${name}.toml`, name);
  expect(read.problems).toEqual([]);
  if (read.value === undefined) throw new Error(`${name} did not read`);
  return read.value;
}

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

/**
 * Draws a layout onto the page, with each box filled by a block of a known height (and width,
 * when given as [width, height]: a box drawn over another is as wide as its content), in `frame`,
 * the presentation set's unless another is given.
 */
function draw(layoutToDraw: Layout, contentHeights: Record<string, number | [number, number]>, frame: Frame = PRESENTATION): DrawnCanvas {
  const result = drawCanvas(document, layoutToDraw, frame);
  for (const [name, size] of Object.entries(contentHeights)) {
    const block = document.createElement("div");
    const [width, height] = typeof size === "number" ? [undefined, size] : size;
    block.style.height = `${height}px`;
    if (width !== undefined) block.style.width = `${width}px`;
    result.boxes[name]?.append(block);
  }
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

/**
 * Where a box sits on the canvas, in canvas pixels, to a tenth of a pixel. Chromium places boxes on
 * a grid of 1/64 of a pixel, so a column worked out as 969.6 comes back as 969.59375; rounding
 * keeps the expectations readable without hiding a real difference.
 */
function placeOf(result: DrawnCanvas, box: string): { x: number; y: number; width: number; height: number } {
  const canvas = result.canvas.getBoundingClientRect();
  const rect = result.boxes[box]?.getBoundingClientRect();
  if (rect === undefined) throw new Error(`no box ${box}`);
  const tenth = (value: number): number => Math.round(value * 10) / 10;
  return { x: tenth(rect.left - canvas.left), y: tenth(rect.top - canvas.top), width: tenth(rect.width), height: tenth(rect.height) };
}

/** Gives each box a flat colour by role, so a picture of the layout shows where each box is. */
function paint(result: DrawnCanvas): void {
  const colours: Record<string, string> = { title: "#141114", body: "#2F5BFF", figure: "#1F9D63", caption: "#D99A00", quote: "#7A3DB8", code: "#0E7C86" };
  result.canvas.style.background = "#FFFDF8";
  for (const element of Object.values(result.boxes)) element.style.background = colours[element.dataset.role ?? ""] ?? "#A0978A";
}

describe("planGrid", () => {
  it("writes the drawing as grid areas, one quoted row per row", () => {
    expect(planGrid(layout(TEXT_IMAGE, "text-image")).areas).toBe('"title title" "body figure" "body caption"');
  });

  it("uses the layout's own columns and rows when it gives them", () => {
    expect(planGrid(layout(TEXT_IMAGE, "text-image"))).toMatchObject({ columns: "3fr 2fr", rows: "auto 1fr auto" });
  });

  it("makes columns equal, and gives the flowing box's rows what is left, when the layout does not say", () => {
    expect(planGrid(layout(TITLE_BODY, "title-body"))).toMatchObject({ columns: "minmax(0, 1fr)", rows: "auto minmax(0, 1fr)" });
  });
});

describe("drawCanvas", () => {
  it("draws the canvas at its layout set's own size", () => {
    const result = draw(layout(TITLE_BODY, "title-body"), {});
    expect(result.canvas.getBoundingClientRect()).toMatchObject({ width: 1920, height: 1080 });
  });

  it("places title-body's boxes as drawn, inside the safe area", () => {
    // The safe area is 1680 wide and 864 tall, from (120, 96). The title is as tall as its 72
    // pixels of content; the body takes the rest, below a 64-pixel gap.
    const result = draw(layout(TITLE_BODY, "title-body"), { title: 72 });
    expect(placeOf(result, "title")).toEqual({ x: 120, y: 96, width: 1680, height: 72 });
    expect(placeOf(result, "body")).toEqual({ x: 120, y: 232, width: 1680, height: 728 });
  });

  it("places text-image's boxes as drawn, inside the safe area", () => {
    // Columns 3fr and 2fr share 1616 pixels (1680 less one 64-pixel gap): 969.6 and 646.4.
    // Rows: the title's 72, the caption's 64, and the figure's row takes the other 600.
    const result = draw(layout(TEXT_IMAGE, "text-image"), { title: 72, caption: 64 });
    expect(placeOf(result, "title")).toEqual({ x: 120, y: 96, width: 1680, height: 72 });
    expect(placeOf(result, "body")).toEqual({ x: 120, y: 232, width: 969.6, height: 728 });
    expect(placeOf(result, "figure")).toEqual({ x: 1153.6, y: 232, width: 646.4, height: 600 });
    expect(placeOf(result, "caption")).toEqual({ x: 1153.6, y: 896, width: 646.4, height: 64 });
  });

  it("keeps a too-full box its drawn size, so the fitting code can see it overflow", () => {
    const result = draw(layout(TITLE_BODY, "title-body"), { title: 72, body: 5000 });
    expect(placeOf(result, "body").height).toBe(728);
    const body = result.boxes.body;
    expect(body !== undefined && body.scrollHeight > body.clientHeight).toBe(true);
  });

  it("keeps a layout's own columns at their drawn width when content is wider", () => {
    // text-image writes its columns as plain "3fr 2fr", which on their own would widen to fit
    // a long unbreakable line (a web address in a code block, say) and squeeze the figure.
    const result = draw(layout(TEXT_IMAGE, "text-image"), { title: 72 });
    const wide = document.createElement("div");
    wide.style.width = "3000px";
    result.boxes.body?.append(wide);
    expect(placeOf(result, "body").width).toBe(969.6);
    expect(placeOf(result, "figure").width).toBe(646.4);
  });

  it("does not paint a too-full box's content outside the box", () => {
    const result = draw(layout(TITLE_BODY, "title-body"), { title: 72, body: 5000 });
    // A point in the footer area, below the safe area: the body's overflow must not be there.
    const below = document.elementFromPoint(400, 1020);
    expect(result.boxes.body?.contains(below)).toBe(false);
  });

  it("puts the frame's own row and column gaps between the boxes, in place of the set's", () => {
    // Rows 24 apart and columns 100 apart: the title sits 24 above the body, and the two columns
    // share 1580 pixels (1680 less 100) three to two, 948 and 632.
    const result = draw(layout(TEXT_IMAGE, "text-image"), { title: 72, caption: 64 }, { ...PRESENTATION, rowGap: 24, columnGap: 100 });
    expect(placeOf(result, "body")).toEqual({ x: 120, y: 96 + 72 + 24, width: 948, height: 864 - 72 - 24 });
    expect(placeOf(result, "figure")).toMatchObject({ x: 120 + 948 + 100, width: 632 });
    expect(placeOf(result, "caption").y).toBe(960 - 64);
  });

  it("uses a layout's own gap when the frame gives none, as a page with no theme is drawn", () => {
    const tight = layout(`row-gap = 16\n${TITLE_BODY}`, "title-body");
    const result = draw(tight, { title: 72 });
    expect(placeOf(result, "body")).toMatchObject({ y: 96 + 72 + 16, height: 864 - 72 - 16 });
  });

  it("adds the boxes in reading order and marks each with its name and role", () => {
    const result = draw(layout(TEXT_IMAGE, "text-image"), {});
    expect([...result.grid.children].map((element) => (element as HTMLElement).dataset.box)).toEqual(["title", "body", "figure", "caption"]);
    expect(result.boxes.caption?.dataset.role).toBe("caption");
  });
});

describe("scaleCanvas", () => {
  it("scales the whole canvas to fit, keeping its proportions and its layout", () => {
    const result = draw(layout(TITLE_BODY, "title-body"), { title: 72 });
    expect(scaleCanvas(result.canvas, { width: 960, height: 1080 })).toBe(0.5);
    expect(result.canvas.getBoundingClientRect()).toMatchObject({ width: 960, height: 540 });
    // The box is half the size on screen, and exactly where it was in canvas pixels.
    expect(result.boxes.body?.getBoundingClientRect()).toMatchObject({ width: 840, height: 364 });
    expect(result.boxes.body?.offsetTop).toBe(136);
  });
});

describe("pictures", () => {
  // Flat colours and fixed-size blocks only, so the pictures depend on no font.
  it("title-body looks as drawn", async () => {
    const result = draw(layout(TITLE_BODY, "title-body"), { title: 72 });
    paint(result);
    await expect.element(page.elementLocator(result.canvas)).toMatchScreenshot("title-body");
  });

  it("text-image looks as drawn", async () => {
    const result = draw(layout(TEXT_IMAGE, "text-image"), { title: 72, caption: 64 });
    paint(result);
    await expect.element(page.elementLocator(result.canvas)).toMatchScreenshot("text-image");
  });
});

describe("the eight presentation layouts in examples/layouts/presentation", () => {
  // The files a deck uses, drawn as flat blocks by role, so each picture can be held up against
  // its wireframe on the Penpot "Layouts" page. Boxes that grow with their text get a block of a
  // typical height; the rest take what their rows give them.
  const typical: Record<string, number | [number, number]> = { title: 72, kicker: 40, subtitle: 48, caption: 48, quote: 200, callout: 56, curious: 40 };
  const layouts: [string, string][] = [
    ["title", titleToml],
    ["section", sectionToml],
    ["title-body", titleBodyToml],
    ["two-columns", twoColumnsToml],
    ["text-image", textImageToml],
    ["full-image", fullImageToml],
    ["quote", quoteToml],
    ["code", codeToml],
  ];

  it.each(layouts)("%s looks as in Penpot", async (name, toml) => {
    const sizes = name === "full-image" ? { ...typical, caption: [800, 48] as [number, number] } : typical;
    const result = draw(layout(toml, name), sizes);
    paint(result);
    await expect.element(page.elementLocator(result.canvas)).toMatchScreenshot(`layout-${name}`);
  });

  it("runs full-image's picture to the canvas's edges, with its caption in the safe area's bottom-left corner", () => {
    const result = draw(layout(fullImageToml, "full-image"), { caption: [800, 48] });
    expect(placeOf(result, "figure")).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    // 120 in from the left and up from the bottom: the safe area's corner.
    expect(placeOf(result, "caption")).toEqual({ x: 120, y: 1080 - 120 - 48, width: 800, height: 48 });
    // The caption is drawn after (so on top of) the picture.
    const order = [...result.canvas.querySelectorAll("[data-box]")].map((element) => element.getAttribute("data-box"));
    expect(order.indexOf("caption")).toBeGreaterThan(order.indexOf("figure"));
  });

  it("keeps a caption drawn over a picture inside the safe area, however long it is", () => {
    const result = draw(layout(fullImageToml, "full-image"), { caption: [4000, 48] });
    expect(placeOf(result, "caption").width).toBe(1920 - 120 - 120);
  });
});

describe("leaveOutEmpty", () => {
  // title-body's callout and "Curious?" rows, empty, would each cost a gap of the text's room.
  it("gives a page with no callout and no Curious? line all the text room title-body had without them", () => {
    const withBoxes = draw(layout(titleBodyToml, "title-body"), { title: 72 });
    leaveOutEmpty(withBoxes, new Set());
    const without = draw(layout(TITLE_BODY, "title-body"), { title: 72 });
    expect(placeOf(withBoxes, "body")).toEqual(placeOf(without, "body"));
    expect(withBoxes.boxes.callout?.style.display).toBe("none");
  });

  it("keeps a row the page fills, and takes the text's room for it", () => {
    const result = draw(layout(titleBodyToml, "title-body"), { title: 72, callout: 56 });
    leaveOutEmpty(result, new Set(["callout"]));
    // The body loses the callout (56) and one gap (64); the empty Curious? row costs nothing.
    expect(placeOf(result, "body").height).toBe(728 - 56 - 64);
    expect(placeOf(result, "callout")).toMatchObject({ y: 96 + 72 + 64 + (728 - 56 - 64) + 64, height: 56 });
    expect(result.boxes.curious?.style.display).toBe("none");
  });

  it("starts again from the layout each time", () => {
    const result = draw(layout(titleBodyToml, "title-body"), { title: 72, callout: 56 });
    leaveOutEmpty(result, new Set());
    leaveOutEmpty(result, new Set(["callout"]));
    expect(result.boxes.callout?.style.display).toBe("");
    expect(placeOf(result, "body").height).toBe(728 - 56 - 64);
  });

  it("keeps a row with anything else in it, the layout's own spacing, and the title", () => {
    // text-image's empty caption shares its row with the body, so the row stays, explicit size and all.
    const image = draw(layout(textImageToml, "text-image"), { title: 72 });
    leaveOutEmpty(image, new Set());
    expect(image.grid.style.gridTemplateRows).toBe("auto 1fr auto");
    // The title layout's `.` rows are its spacing; only the empty kicker and subtitle rows go.
    const title = draw(layout(titleToml, "title"), { title: 72 });
    leaveOutEmpty(title, new Set());
    expect(title.grid.style.gridTemplateAreas).toBe('"." "title" "."');
  });

  it("hides an empty optional box in a row that stays, keeping its place and every other box's", () => {
    // text-image's caption shares a row with the body. On a panel, left showing, it was a bare
    // coloured bar under the picture; hidden in place, the picture and the body do not move.
    const before = draw(layout(textImageToml, "text-image"), { title: 72 });
    const places = ["title", "body", "figure", "caption"].map((name) => placeOf(before, name));
    leaveOutEmpty(before, new Set());
    expect(before.boxes.caption?.style.visibility).toBe("hidden");
    expect(before.boxes.caption?.style.display).toBe("");
    expect(["title", "body", "figure", "caption"].map((name) => placeOf(before, name))).toEqual(places);
    // The required figure and the title are never hidden, empty or not.
    expect(before.boxes.figure?.style.visibility).toBe("");
    expect(before.boxes.title?.style.visibility).toBe("");
  });

  it("shows the box again once the page fills it", () => {
    const result = draw(layout(textImageToml, "text-image"), { title: 72, caption: 48 });
    leaveOutEmpty(result, new Set());
    leaveOutEmpty(result, new Set(["caption"]));
    expect(result.boxes.caption?.style.visibility).toBe("");
  });

  it("hides an empty caption drawn over a picture", () => {
    const result = draw(layout(fullImageToml, "full-image"), {});
    leaveOutEmpty(result, new Set(["figure"]));
    expect(result.boxes.caption?.style.visibility).toBe("hidden");
  });
});
