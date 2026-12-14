// Every box of a layout filled and fitted, with the sample project's own layout files and the
// theme's two bundled fonts. The pictures are of each of the eight layouts filled with sample
// content, to hold against the filled samples on the Penpot "Layouts" page; the colours and
// backgrounds are the theme's business (issue 35), so only where things sit and how big they are
// should match.
import { readLayout, readPage, type Page } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import codeToml from "../../../examples/layouts/presentation/code.toml?raw";
import fullImageToml from "../../../examples/layouts/presentation/full-image.toml?raw";
import quoteToml from "../../../examples/layouts/presentation/quote.toml?raw";
import sectionToml from "../../../examples/layouts/presentation/section.toml?raw";
import textImageToml from "../../../examples/layouts/presentation/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/presentation/title-body.toml?raw";
import titleToml from "../../../examples/layouts/presentation/title.toml?raw";
import twoColumnsToml from "../../../examples/layouts/presentation/two-columns.toml?raw";
import atkinsonUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import bricolageUrl from "./fonts/BricolageGrotesque.ttf?url";
import { drawCanvas, drawScreen, fitPage, picturesDecoded, type DrawnCanvas, type PageStyles } from "./index.js";

const TEXT = "Atkinson Hyperlegible Next";
const DISPLAY = "Bricolage Grotesque";

/** The burfdeck theme's styles as docs/file-formats.md writes them, for every role and box. */
const STYLES: PageStyles = {
  title: { font: DISPLAY, weight: 800, sizes: [64, 56, 48], lineHeight: 1.1, tracking: -0.01, maxLines: 2 },
  flow: {
    body: { font: TEXT, sizes: [35, 30, 25], lineHeight: 1.35 },
    code: { font: TEXT, sizes: [28, 25, 22], lineHeight: 1.45 },
    gap: 0.57,
    indent: 48 / 35,
  },
  boxes: {
    kicker: { font: TEXT, weight: 700, sizes: [24], lineHeight: 1.3, tracking: 0.08 },
    subtitle: { font: TEXT, sizes: [32, 28, 24], lineHeight: 1.3 },
    caption: { font: TEXT, sizes: [24, 22, 20], lineHeight: 1.35, maxLines: 2 },
    quote: { font: DISPLAY, weight: 500, sizes: [56, 48, 40], lineHeight: 1.2 },
    callout: { font: TEXT, weight: 700, sizes: [35, 30, 25], lineHeight: 1.35, maxLines: 2 },
    curious: { font: TEXT, sizes: [24, 22, 20], lineHeight: 1.35, maxLines: 1 },
  },
};
/** The title layout's override: a big title (docs/file-formats.md, section 5). */
const TITLE_PAGE: PageStyles = { ...STYLES, title: { ...STYLES.title, sizes: [120, 104, 88], lineHeight: 1 } };

beforeAll(async () => {
  for (const [family, url] of [
    [TEXT, atkinsonUrl],
    [DISPLAY, bricolageUrl],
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

function laidOut(toml: string, name: string): DrawnCanvas {
  const layout = readLayout(toml, `${name}.toml`, name).value;
  if (layout === undefined) throw new Error(`${name} did not read`);
  const result = drawCanvas(document, layout, { canvas: { width: 1920, height: 1080 }, safeArea: { top: 96, right: 120, bottom: 120, left: 120 }, gap: 64 });
  Object.assign(result.canvas.style, { background: "#FFFDF8", color: "#141114" });
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

const pageOf = (...lines: string[]): Page => readPage(lines.join("\n") + "\n");

/** A picture of the given size, made in the browser: a cobalt band on cream, so it shows. */
function picture(width: number, height: number): string {
  const drawing = document.createElement("canvas");
  Object.assign(drawing, { width, height });
  const context = drawing.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#E8E2D4";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#2F5BFF";
    context.fillRect(width * 0.1, height * 0.4, width * 0.8, height * 0.2);
  }
  return drawing.toDataURL("image/png");
}
const wide = picture(1600, 900);

/** A box's rectangle on the canvas, to a tenth of a pixel. */
function rectOf(result: DrawnCanvas, selector: string): { x: number; y: number; width: number; height: number } {
  const canvas = result.canvas.getBoundingClientRect();
  const rect = result.canvas.querySelector(selector)?.getBoundingClientRect();
  if (rect === undefined) throw new Error(`nothing at ${selector}`);
  const tenth = (value: number): number => Math.round(value * 10) / 10;
  return { x: tenth(rect.left - canvas.left), y: tenth(rect.top - canvas.top), width: tenth(rect.width), height: tenth(rect.height) };
}

/** Fits and draws the first screen of a page in a layout, and returns the canvas. */
async function firstScreen(toml: string, name: string, page: Page, styles = STYLES): Promise<DrawnCanvas> {
  const result = laidOut(toml, name);
  const options = { pictureUrl: () => wide };
  const plan = await fitPage(result, page, styles, options);
  drawScreen(result, page, styles, plan, 0, options);
  await picturesDecoded(result.canvas);
  return result;
}

describe("the other boxes", () => {
  it("draws each box the page fills in its own style", async () => {
    const result = await firstScreen(titleToml, "title", pageOf("::: kicker", "Shipping code · lecture 9", ":::", "", "# MCP", "", "::: subtitle", "How AI assistants get hands", ":::"), TITLE_PAGE);
    const kicker = result.boxes.kicker?.querySelector<HTMLElement>("[data-item]");
    expect(kicker?.textContent).toBe("Shipping code · lecture 9");
    expect(kicker?.style.fontWeight).toBe("700");
    expect(kicker?.style.fontSize).toBe("24px");
    expect(result.boxes.subtitle?.querySelector<HTMLElement>("[data-item]")?.style.fontSize).toBe("32px");
  });

  it("steps a box down through its sizes until it fits its lines", async () => {
    // A callout that takes three lines at 35px, more than the two the style allows; smaller, two.
    const callout =
      "Every server speaks the same protocol, so one model can use a calendar, a file store, a database, a ticket board and a design tool without learning a new way to talk to each of them, and nothing has to change in the model when a new server arrives.";
    const result = await firstScreen(titleBodyToml, "title-body", pageOf("# Why MCP", "", "- A point", "", "::: callout", callout, ":::"));
    const item = result.boxes.callout?.querySelector<HTMLElement>("[data-item]");
    expect(item?.style.fontSize).not.toBe("35px");
    // Two lines at the size chosen.
    expect(Math.round((item?.getBoundingClientRect().height ?? 0) / (parseFloat(item?.style.fontSize ?? "0") * 1.35))).toBe(2);
  });

  it("reports a box too long even at its smallest size, on the line that opens it", async () => {
    const curious = Array.from({ length: 30 }, () => "far too much for one line").join(" ");
    const layout = laidOut(titleBodyToml, "title-body");
    const plan = await fitPage(layout, pageOf("# Why MCP", "", "- A point", "", "::: curious", curious, ":::"), STYLES);
    expect(plan.problems).toEqual([
      { code: "box-too-long", line: 5, message: "The `curious` box takes 5 lines, more than the 1 the theme allows, even at 20px, the smallest size the theme allows." },
    ]);
  });

  it("scales a figure's picture to fill its box, keeping its proportions, never cropping", async () => {
    const result = await firstScreen(textImageToml, "text-image", pageOf("# A picture", "", "- A point", "", "::: figure", "![The membrane](membrane.png)", ":::"));
    // The picture's element is the picture as drawn: as large as the box allows at the picture's
    // own shape (1600 by 900), centred in the box, and wholly inside it.
    const box = rectOf(result, "[data-box='figure']");
    const drawnPicture = rectOf(result, "[data-box='figure'] img");
    const scale = Math.min(box.width / 1600, box.height / 900);
    expect(drawnPicture.width).toBeCloseTo(1600 * scale, 0);
    expect(drawnPicture.height).toBeCloseTo(900 * scale, 0);
    expect(drawnPicture.x + drawnPicture.width / 2).toBeCloseTo(box.x + box.width / 2, 0);
    expect(drawnPicture.y + drawnPicture.height / 2).toBeCloseTo(box.y + box.height / 2, 0);
    // The column is taller than a wide picture needs: the picture takes its whole width and less
    // than its height, so the element is not simply the box.
    expect(drawnPicture.width).toBeCloseTo(box.width, 0);
    expect(drawnPicture.height).toBeLessThan(box.height);
  });

  it("draws a picture still loading as before, filling its box with the picture fitted inside it", async () => {
    const result = laidOut(textImageToml, "text-image");
    const page = pageOf("# A picture", "", "- A point", "", "::: figure", "![The membrane](membrane.png)", ":::");
    // Fitted with the picture, then drawn with an address that never loads: its shape is unknown.
    const plan = await fitPage(result, page, STYLES, { pictureUrl: () => wide });
    drawScreen(result, page, STYLES, plan, 0, { pictureUrl: () => "data:image/png;base64," });
    expect(rectOf(result, "[data-box='figure'] img")).toEqual(rectOf(result, "[data-box='figure']"));
    expect(getComputedStyle(result.boxes.figure?.querySelector("img") ?? document.body).objectFit).toBe("contain");
  });

  it("enlarges a picture smaller than its box, so a full-slide picture fills the slide", async () => {
    // 1600 by 900, on a 1920 by 1080 canvas: the same shape, so it fills it exactly.
    const result = await firstScreen(fullImageToml, "full-image", pageOf("::: figure", "![The membrane](membrane.png)", ":::"));
    expect(rectOf(result, "[data-box='figure'] img")).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it("gives the text less room for a box that takes some", async () => {
    const plain = await fitPage(laidOut(titleBodyToml, "title-body"), pageOf("# A page", "", "- A point"), STYLES);
    const canvas = laidOut(titleBodyToml, "title-body");
    const withCallout = await fitPage(canvas, pageOf("# A page", "", "- A point", "", "::: callout", "The one thing to remember.", ":::"), STYLES);
    // The callout's own height and one gap (64), to within a pixel: the box's height is read in
    // whole pixels, so 616.75 is 616.
    const callout = canvas.boxes.callout?.getBoundingClientRect().height ?? 0;
    expect(callout).toBeGreaterThan(40);
    expect(Math.abs(plain.boxHeight - withCallout.boxHeight - (callout + 64))).toBeLessThan(1);
  });

  it("shows a box again on every screen of a spilled page", async () => {
    const page = pageOf("# Long", "", ...Array.from({ length: 30 }, (_, i) => `- Point ${i + 1}`), "", "::: curious", "Read more in the notes.", ":::");
    const result = laidOut(titleBodyToml, "title-body");
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens.length).toBeGreaterThan(1);
    for (const index of plan.screens.keys()) {
      drawScreen(result, page, STYLES, plan, index);
      expect(result.boxes.curious?.textContent).toBe("Read more in the notes.");
    }
  });

  it("draws the boxes on a canvas other than the one measured, as the window does", async () => {
    const page = pageOf("# A page", "", "- A point", "", "::: callout", "The one thing to remember.", ":::");
    const plan = await fitPage(laidOut(titleBodyToml, "title-body"), page, STYLES);
    const fresh = laidOut(titleBodyToml, "title-body");
    drawScreen(fresh, page, STYLES, plan, 0);
    expect(fresh.boxes.callout?.textContent).toBe("The one thing to remember.");
    expect(fresh.boxes.callout?.querySelector<HTMLElement>("[data-item]")?.style.fontWeight).toBe("700");
  });

  it("drops a box on later screens whose layout does not have it", async () => {
    // text-image's figure is not in title-body, which its later screens continue in.
    const points = Array.from({ length: 16 }, (_, i) => `- Point ${i + 1}: a membrane lets some things through and keeps others out, which is how a cell keeps itself alive`);
    const page = pageOf("# Membranes", "", ...points, "", "::: figure", "![The membrane](membrane.png)", ":::");
    const first = laidOut(textImageToml, "text-image");
    const options = { continuation: { canvas: laidOut(titleBodyToml, "title-body"), styles: STYLES }, pictureUrl: () => wide };
    const plan = await fitPage(first, page, STYLES, options);
    expect(plan.screens.length).toBeGreaterThan(1);
    drawScreen(first, page, STYLES, plan, 0, options);
    expect(first.boxes.figure?.querySelector("img")).not.toBeNull();
    drawScreen(options.continuation.canvas, page, STYLES, plan, 1, options);
    expect(options.continuation.canvas.canvas.querySelector("img")).toBeNull();
  });
});

describe("the eight layouts, filled", () => {
  const samples: [string, string, string[], PageStyles?][] = [
    ["title", titleToml, ["::: kicker", "SHIPPING CODE · LECTURE 9", ":::", "", "# MCP: how AI assistants get hands", "", "::: subtitle", "1 December 2026", ":::"], TITLE_PAGE],
    ["section", sectionToml, ["::: kicker", "PART TWO", ":::", "", "# The protocol"]],
    [
      "title-body",
      titleBodyToml,
      [
        "# What a model can't do",
        "",
        "- Read your calendar",
        "- Look in your files",
        "- Change anything outside the chat",
        "",
        "::: callout",
        "A model only reads and writes text.",
        ":::",
        "",
        "::: curious",
        "Curious? See the notes for the paper.",
        ":::",
      ],
    ],
    ["two-columns", twoColumnsToml, ["# Before and after", "", "- Before: one connector per app", "- After: one protocol for all"]],
    ["text-image", textImageToml, ["# A membrane", "", "- Lets some things through", "- Keeps others out", "", "::: figure", "![A membrane](membrane.png)", ":::", "", "::: caption", "A membrane up close.", ":::"]],
    ["full-image", fullImageToml, ["::: figure", "![A membrane](membrane.png)", ":::", "", "::: caption", "A membrane up close: 5 nanometres thick, and every cell has one.", ":::"]],
    ["quote", quoteToml, ["::: quote", "The model never touches the server; the app does.", ":::", "", "::: caption", "— The whole point of MCP", ":::"]],
    ["code", codeToml, ["# A tool call", "", "```json", '{ "name": "move_card", "arguments": { "number": 1387 } }', "```"]],
  ];

  it.each(samples)("%s", async (name, toml, lines, styles) => {
    const result = await firstScreen(toml, name, pageOf(...lines), styles ?? STYLES);
    await expect.element(browserPage.elementLocator(result.canvas)).toMatchScreenshot(`filled-${name}`);
  });
});

describe("two-columns", () => {
  /** Each column's points on a drawn screen, and how far each runs past the foot of the body. */
  function columnsShown(result: DrawnCanvas): { points: string[]; overflow: number }[] {
    const body = result.boxes.body;
    return [...(body?.querySelectorAll<HTMLElement>("[data-column]") ?? [])].map((column) => ({
      points: [...column.querySelectorAll<HTMLElement>("[data-item]")].map((item) => item.textContent),
      overflow: (column.querySelector("[data-burfdeck='flow']")?.getBoundingClientRect().height ?? 0) - (body?.clientHeight ?? 0),
    }));
  }
  const points = (count: number): string[] => Array.from({ length: count }, (_, i) => `- Point ${i + 1}: what changes when every tool speaks one protocol`);

  it("measures the text at a column's width, where it wraps sooner", async () => {
    const page = pageOf("# Before and after", "", ...points(4));
    const narrow = await fitPage(laidOut(twoColumnsToml, "two-columns"), page, STYLES);
    const wide = await fitPage(laidOut(titleBodyToml, "title-body"), page, STYLES);
    expect(narrow.lanes?.count).toBe(2);
    expect(narrow.lanes?.width).toBeCloseTo((1680 - 64) / 2, 1);
    expect(wide.lanes).toBeUndefined();
    // Eight balanced into two columns of two; each point takes more lines beside another column.
    expect(narrow.screens[0]?.columns?.map((column) => column.pieces.length)).toEqual([2, 2]);
  });

  it("fills the left column, then the right, then the next screen, and every column fits", async () => {
    const page = pageOf("# Before and after", "", ...points(36));
    const result = laidOut(twoColumnsToml, "two-columns");
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens.length).toBeGreaterThan(1);
    const shown: string[] = [];
    for (const index of plan.screens.keys()) {
      drawScreen(result, page, STYLES, plan, index);
      const columns = columnsShown(result);
      expect(columns.length).toBeLessThanOrEqual(2);
      for (const column of columns) expect(column.overflow).toBeLessThanOrEqual(0.01);
      shown.push(...columns.flatMap((column) => column.points));
    }
    expect(shown).toEqual(points(36).map((point) => point.slice(2)));
  });

  it("says how full each screen is by its fullest column", async () => {
    const plan = await fitPage(laidOut(twoColumnsToml, "two-columns"), pageOf("# Before and after", "", ...points(36)), STYLES);
    expect(plan.fullness).toHaveLength(plan.screens.length);
    for (const full of plan.fullness) {
      expect(full).toBeGreaterThan(0.5);
      expect(full).toBeLessThanOrEqual(1);
    }
    const short = await fitPage(laidOut(twoColumnsToml, "two-columns"), pageOf("# Before and after", "", ...points(2)), STYLES);
    expect(short.fullness[0]).toBeLessThan(0.2);
  });

  it("looks right over two screens", async () => {
    const page = pageOf("# Before and after", "", ...points(36));
    const result = laidOut(twoColumnsToml, "two-columns");
    result.canvas.dataset.testid = "two-columns";
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens).toHaveLength(2);
    for (const index of [0, 1]) {
      drawScreen(result, page, STYLES, plan, index);
      await expect.element(browserPage.getByTestId("two-columns")).toMatchScreenshot(`two-columns-${index + 1}`);
    }
  });
});
