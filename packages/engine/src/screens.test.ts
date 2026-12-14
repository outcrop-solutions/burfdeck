// Runs in Chromium (the `browser` project in vitest.config.ts): whole pages are drawn on the
// presentation canvas in the title-body layout, with the burfdeck theme's title and body fonts,
// both bundled beside the tests with their licences (fonts/).
//
// The title box is 1680 wide. In it, at 64px, the first 11 words of the sentence below take one
// line and the first 19 take two; with " (continued)" after them, 11 words take two lines and 19
// take three. Those two titles are what show the title being fitted for its longer version.
import { readLayout, readPage, type Page } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import atkinsonUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import bricolageUrl from "./fonts/BricolageGrotesque.ttf?url";
import textImageToml from "../../../examples/layouts/presentation/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/presentation/title-body.toml?raw";
import { drawCanvas, drawScreen, fitPage, type Continuation, type DrawnCanvas, type PageOptions, type PagePlan, type PageStyles } from "./index.js";

/** The burfdeck theme's title and body styles on the presentation set (docs/file-formats.md, section 5). */
const STYLES: PageStyles = {
  title: { font: "Bricolage Grotesque", weight: 800, sizes: [64, 56, 48], lineHeight: 1.1, tracking: -0.01, maxLines: 2 },
  flow: {
    body: { font: "Atkinson Hyperlegible Next", sizes: [35, 30, 25], lineHeight: 1.35 },
    code: { font: "Atkinson Hyperlegible Next", sizes: [28, 25, 22], lineHeight: 1.45 },
    gap: 0.57,
    indent: 48 / 35,
  },
};

const SENTENCE =
  "Shipping code in the age of AI: what the Model Context Protocol changes for every team that builds software with assistants and agents today and tomorrow";
const titleOf = (words: number): string => SENTENCE.split(" ").slice(0, words).join(" ");

beforeAll(async () => {
  // Loaded the way a theme's fonts will be: from a file, into the page, never from the computer.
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

/** The title-body layout on the presentation canvas, empty, on the page. */
function canvas(): DrawnCanvas {
  const layout = readLayout('areas = """\ntitle\nbody\n"""\n[box.body]\nflows = true\n', "title-body.toml", "title-body").value;
  if (layout === undefined) throw new Error("title-body did not read");
  const result = drawCanvas(document, layout, {
    canvas: { width: 1920, height: 1080 },
    safeArea: { top: 96, right: 120, bottom: 120, left: 120 },
    gap: 64,
  });
  Object.assign(result.canvas.style, { background: "#FFFDF8", color: "#141114" });
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

/** A page read by `format` from markdown lines. */
const pageOf = (...lines: string[]): Page => readPage(lines.join("\n") + "\n");

/** `count` one-line bullets. */
const bullets = (count: number): string[] => Array.from({ length: count }, (_, i) => `- Short point number ${i + 1}`);

/** What a drawn screen shows, read back from the canvas. */
function shown(result: DrawnCanvas): { title: string; titleSize: string; items: number[]; overflow: number } {
  const title = result.boxes.title?.querySelector<HTMLElement>("[data-burfdeck='title']");
  const body = result.boxes.body;
  const flow = body?.querySelector<HTMLElement>("[data-burfdeck='flow']");
  return {
    title: title?.textContent ?? "",
    titleSize: title?.style.fontSize ?? "",
    items: [...(flow?.querySelectorAll<HTMLElement>("[data-page-item]") ?? [])].map((element) => Number(element.dataset.pageItem)),
    // How far the screen's items run past the foot of the body box; 0 or less when they fit.
    overflow: (flow?.getBoundingClientRect().height ?? 0) - (body?.clientHeight ?? 0),
  };
}

/** Fits `page` and draws every screen in turn, returning what each showed. */
async function everyScreen(page: Page, options: PageOptions = {}): Promise<{ plan: PagePlan; screens: ReturnType<typeof shown>[] }> {
  const result = canvas();
  const plan = await fitPage(result, page, STYLES, options);
  const screens = plan.screens.map((_, index) => {
    drawScreen(result, page, STYLES, plan, index, options);
    return shown(result);
  });
  return { plan, screens };
}

describe("a page that fits on one screen", () => {
  it("is one screen, with the title as written", async () => {
    const { plan, screens } = await everyScreen(pageOf("# Why membranes matter", "", ...bullets(5)));
    expect(plan).toMatchObject({ titleStep: 0, bodyStep: 0, problems: [] });
    expect(screens).toMatchObject([{ title: "Why membranes matter", titleSize: "64px", items: [0, 1, 2, 3, 4] }]);
    expect(screens).toHaveLength(1);
  });

  it("keeps a long title at its own size: there is no continued title to make room for", async () => {
    // Nineteen words fit at 64px alone but need 56px with " (continued)".
    const { plan, screens } = await everyScreen(pageOf(`# ${titleOf(19)}`, "", ...bullets(3)));
    expect(plan.screens).toHaveLength(1);
    expect(screens[0]?.titleSize).toBe("64px");
  });

  it("is one screen when the page has no body", async () => {
    const { plan, screens } = await everyScreen(pageOf("# Questions?"));
    expect(plan.screens).toEqual([{ items: [], pieces: [], repeated: [] }]);
    expect(screens[0]?.title).toBe("Questions?");
  });
});

describe("a page that spills", () => {
  const long = pageOf("# Why membranes matter", "", ...bullets(30));

  it("shows the title on the first screen and the title with (continued) on the rest", async () => {
    const { screens } = await everyScreen(long);
    expect(screens.length).toBeGreaterThan(1);
    expect(screens[0]?.title).toBe("Why membranes matter");
    for (const screen of screens.slice(1)) expect(screen.title).toBe("Why membranes matter (continued)");
  });

  it("shows every item once, in order, and every screen fits", async () => {
    const { screens } = await everyScreen(long);
    expect(screens.flatMap((screen) => screen.items)).toEqual(long.body.map((_, index) => index));
    for (const screen of screens) expect(screen.overflow).toBeLessThanOrEqual(0.01);
  });

  it("uses the deck's own word when it gives one", async () => {
    const { screens } = await everyScreen(long, { continued: "(suite)" });
    expect(screens[1]?.title).toBe("Why membranes matter (suite)");
  });

  it("sizes the title for its longer version and uses that size on every screen", async () => {
    // Alone, 19 words fit at 64px; with " (continued)" they take 3 lines there and need 56px.
    const { plan, screens } = await everyScreen(pageOf(`# ${titleOf(19)}`, "", ...bullets(30)));
    expect(plan.titleStep).toBe(1);
    expect(screens.map((screen) => screen.titleSize)).toEqual(screens.map(() => "56px"));
  });

  it("measures the body under the longer title, so a title that gains a line never pushes text off a screen", async () => {
    // Eleven words take one line at 64px, and two with " (continued)": later screens have a line
    // less for the body. Every count of bullets from one screen's worth to three is tried, so some
    // screen is filled to the last line whatever the exact heights are.
    for (let count = 10; count <= 36; count++) {
      const { plan, screens } = await everyScreen(pageOf(`# ${titleOf(11)}`, "", ...bullets(count)));
      expect(plan.titleStep).toBe(0);
      for (const [index, screen] of screens.entries()) {
        expect(screen.overflow, `${count} bullets, screen ${index + 1}`).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it("starts a new screen at a --- break, and titles it (continued)", async () => {
    const { screens } = await everyScreen(pageOf("# Two halves", "", "- First", "", "---", "", "- Second"));
    expect(screens.map((screen) => [screen.title, screen.items])).toEqual([
      ["Two halves", [0]],
      ["Two halves (continued)", [2]],
    ]);
  });

  it("draws no title on any screen of a page without one", async () => {
    const { screens } = await everyScreen(pageOf(...bullets(30)));
    expect(screens.length).toBeGreaterThan(1);
    for (const screen of screens) expect(screen.title).toBe("");
  });

  it("marks a parent bullet shown again at the top of a later screen", async () => {
    const page = pageOf("# Tools from the semester", "", "- Tools", ...Array.from({ length: 24 }, (_, i) => `  - Tool number ${i + 1}`));
    const result = canvas();
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens[1]?.repeated).toEqual([{ item: 0, index: 0, of: 1 }]);
    drawScreen(result, page, STYLES, plan, 1);
    const first = result.boxes.body?.querySelector<HTMLElement>("[data-page-item]");
    expect(first?.dataset.pageItem).toBe("0");
    expect(first?.dataset.repeated).toBe("");
  });
});

describe("problems", () => {
  it("reports a table row too tall for any screen, with the table's line in the page", async () => {
    // One cell of 600 words wraps to far more lines than a screen holds, even at 25px. A row is
    // never split, so this is all that can still be too big.
    const words = Array.from({ length: 600 }, (_, i) => `word${i}`).join(" ");
    const { plan } = await everyScreen(pageOf("# A long row", "", "- Before", "", "| Term | Meaning |", "|---|---|", `| Long | ${words} |`, "", "- After"));
    expect(plan.problems).toEqual([
      {
        code: "item-too-big",
        line: 5,
        message: "One row of this table is too tall for a whole screen even at the smallest size. It has a screen of its own, but does not fit on it.",
      },
    ]);
  });

  it("reports a title too long even at the smallest size", async () => {
    const { plan } = await everyScreen(pageOf(`# ${titleOf(26)}`, "", ...bullets(3)));
    expect(plan.problems).toMatchObject([{ code: "title-too-long", line: 1 }]);
  });

  it("refuses to draw a screen the page does not have", async () => {
    const result = canvas();
    const page = pageOf("# Short", "", "- One");
    const plan = await fitPage(result, page, STYLES);
    expect(() => {
      drawScreen(result, page, STYLES, plan, 1);
    }).toThrow(/has 1 screens; there is no screen 2/);
  });
});

describe("a two-screen page", () => {
  it("looks right on both screens", async () => {
    const page = pageOf(`# ${titleOf(11)}`, "", ...bullets(16));
    const result = canvas();
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens).toHaveLength(2);
    for (const index of [0, 1]) {
      drawScreen(result, page, STYLES, plan, index);
      await expect.element(browserPage.elementLocator(result.canvas)).toMatchScreenshot(`two-screen-page-${index + 1}`);
    }
  });
});

/** A table of `count` rows under a header, each row one line long. */
const table = (count: number): string[] => [
  "| Term | Meaning |",
  "|---|---|",
  ...Array.from({ length: count }, (_, i) => `| Term ${i + 1} | What term number ${i + 1} means, in a few words |`),
];

/** The rows a drawn screen shows, as the text of each row's cells. */
const rowsShown = (result: DrawnCanvas): string[] =>
  [...(result.boxes.body?.querySelectorAll("tr") ?? [])].map((row) => [...row.children].map((cell) => cell.textContent).join(" | "));

/** The widths of the first row's cells on a drawn screen. */
const columnsShown = (result: DrawnCanvas): number[] =>
  [...(result.boxes.body?.querySelector("tr")?.children ?? [])].map((cell) => Math.round(cell.getBoundingClientRect().width * 10) / 10);

describe("a table too tall for any screen", () => {
  // Forty rows: about twice what a screen holds even at 25px.
  const page = pageOf("# Glossary", "", ...table(40));

  it("is split between rows, with the header row shown again at the top of each later screen", async () => {
    const result = canvas();
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens.length).toBeGreaterThan(1);
    expect(plan.problems).toEqual([]);
    const body: string[] = [];
    for (const [index, screen] of plan.screens.entries()) {
      drawScreen(result, page, STYLES, plan, index);
      const rows = rowsShown(result);
      expect(rows[0]).toBe("Term | Meaning");
      expect(screen.repeated).toEqual(index === 0 ? [] : [{ item: 0, index: 0, of: 41 }]);
      expect(result.boxes.body?.querySelector("tr")?.dataset.repeated).toBe(index === 0 ? undefined : "");
      body.push(...rows.slice(1));
      expect(shown(result).overflow).toBeLessThanOrEqual(0.01);
    }
    // Every row once, in order.
    expect(body).toEqual(Array.from({ length: 40 }, (_, i) => `Term ${i + 1} | What term number ${i + 1} means, in a few words`));
  });

  it("draws a later screen's first row as an ordinary row when the header is not repeated", async () => {
    // An empty header (`| | |`) is not repeated, so screen 2 starts with an ordinary row. Markdown
    // would draw that row as the table's header, in bold; it must look like every other row.
    const plain = pageOf("# Glossary", "", "| | |", "|---|---|", ...table(40).slice(2));
    const result = canvas();
    const plan = await fitPage(result, plain, STYLES);
    expect(plan.screens[1]?.repeated).toEqual([]);
    drawScreen(result, plain, STYLES, plan, 1);
    const rows = [...(result.boxes.body?.querySelectorAll("tr") ?? [])];
    expect(result.boxes.body?.querySelector("thead, th")).toBeNull();
    expect(rows.every((row) => row.parentElement?.tagName === "TBODY")).toBe(true);
    expect(rows[0]?.textContent?.trim()).toMatch(/^Term \d+/);
    expect(getComputedStyle(rows[0]?.lastElementChild ?? document.body).fontWeight).toBe("400");
    expect(shown(result).overflow).toBeLessThanOrEqual(0.01);
  });

  it("keeps the whole table's column widths on every screen", async () => {
    // The first screen's rows are no wider than the later screens' would be on their own; without
    // fixed widths each screen's table would size its columns from its own rows.
    const widePage = pageOf("# Glossary", "", ...table(39), "| A much longer term at the very end | Short |");
    const result = canvas();
    const plan = await fitPage(result, widePage, STYLES);
    const widths = plan.screens.map((_, index) => {
      drawScreen(result, widePage, STYLES, plan, index);
      return columnsShown(result);
    });
    expect(widths.length).toBeGreaterThan(1);
    for (const screen of widths) expect(screen).toEqual(widths[0]);
  });

  it("stays whole when it fits a screen", async () => {
    const { plan } = await everyScreen(pageOf("# Glossary", "", "- Before", "", ...table(8), "", ...bullets(10)));
    const holding = plan.screens.filter((screen) => screen.items.includes(1));
    expect(holding).toHaveLength(1);
    expect(holding[0]?.pieces.filter((piece) => piece.item === 1)).toHaveLength(9);
  });

  it("looks right on both screens", async () => {
    const twoScreens = pageOf("# Glossary", "", ...table(26));
    const result = canvas();
    const plan = await fitPage(result, twoScreens, STYLES);
    expect(plan.screens).toHaveLength(2);
    for (const index of [0, 1]) {
      drawScreen(result, twoScreens, STYLES, plan, index);
      await expect.element(browserPage.elementLocator(result.canvas)).toMatchScreenshot(`table-split-${index + 1}`);
    }
  });
});

describe("a code block too tall for any screen", () => {
  const lines = Array.from({ length: 60 }, (_, i) => `step(${i + 1});`);
  const page = pageOf("# The whole script", "", "```", ...lines, "```");

  it("is split between lines, each shown once, in order, with nothing repeated", async () => {
    const result = canvas();
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens.length).toBeGreaterThan(1);
    expect(plan.problems).toEqual([]);
    const shownLines: string[] = [];
    for (const [index, screen] of plan.screens.entries()) {
      expect(screen.repeated).toEqual([]);
      drawScreen(result, page, STYLES, plan, index);
      shownLines.push(...[...(result.boxes.body?.querySelectorAll("[data-line]") ?? [])].map((line) => line.textContent));
      expect(shown(result).overflow).toBeLessThanOrEqual(0.01);
    }
    expect(shownLines).toEqual(lines);
  });

  it("keeps an empty line one line tall", async () => {
    const result = canvas();
    const gapped = pageOf("# Gaps", "", "```", "a();", "", "b();", "```");
    const plan = await fitPage(result, gapped, STYLES);
    drawScreen(result, gapped, STYLES, plan, 0);
    const heights = [...(result.boxes.body?.querySelectorAll<HTMLElement>("[data-line]") ?? [])].map((line) => line.getBoundingClientRect().height);
    expect(heights).toHaveLength(3);
    expect(heights[1]).toBe(heights[0]);
  });
});

describe("a code line too wide for the box (issue 151)", () => {
  // The body box is 1680 wide; 220 "x"s are wider than that even at 22, the smallest code size.
  const wide = "x".repeat(220);

  it("is wrapped, reported on the block's first line, and drawn wrapped", async () => {
    const result = canvas();
    const page = pageOf("# A wide line", "", "- A point", "", "```", wide, "```");
    const plan = await fitPage(result, page, STYLES);
    expect(plan.code).toEqual({ 1: { step: 2, wrapped: true } });
    expect(plan.problems).toEqual([
      { code: "code-wrapped", line: 5, message: "A line of this code block is too wide for its box even at 22px, the smallest code size the theme allows, so its long lines are wrapped." },
    ]);
    drawScreen(result, page, STYLES, plan, 0);
    const code = result.boxes.body?.querySelector<HTMLElement>('[data-kind="code"]');
    expect(code?.dataset.wrapped).toBe("");
    expect(code?.scrollWidth).toBeLessThanOrEqual(code?.clientWidth ?? 0);
  });

  it("is drawn on every screen of a split block as the whole block was measured, even where its own lines would fit larger", async () => {
    // Sixty short lines and one wide one at the start: the block is split over screens, and the
    // later screens hold only short lines. Drawn on their own they would fit at 28, but the whole
    // block was measured at 22, so 22 it must be, or the later screens would overflow.
    const lines = [wide, ...Array.from({ length: 60 }, (_, i) => `step(${i + 1});`)];
    const page = pageOf("# The whole script", "", "```", ...lines, "```");
    const result = canvas();
    const plan = await fitPage(result, page, STYLES);
    expect(plan.screens.length).toBeGreaterThan(1);
    const shownLines: string[] = [];
    for (const index of plan.screens.keys()) {
      drawScreen(result, page, STYLES, plan, index);
      const code = result.boxes.body?.querySelector<HTMLElement>('[data-kind="code"]');
      expect(code === null || code === undefined ? "" : getComputedStyle(code).fontSize, `screen ${index + 1}`).toBe("22px");
      expect(shown(result).overflow, `screen ${index + 1}`).toBeLessThanOrEqual(0.01);
      shownLines.push(...[...(code?.querySelectorAll("[data-line]") ?? [])].map((line) => line.textContent));
    }
    expect(shownLines).toEqual(lines);
  });
});

describe("a picture", () => {
  /** A plain picture of the given size, made in the browser, so no file is needed. */
  function picture(width: number, height: number): string {
    const drawing = document.createElement("canvas");
    Object.assign(drawing, { width, height });
    const context = drawing.getContext("2d");
    if (context !== null) {
      context.fillStyle = "#2F5BFF";
      context.fillRect(0, 0, width, height);
    }
    return drawing.toDataURL("image/png");
  }

  it("too tall for the box is drawn smaller to fit, never cut off, and reported", async () => {
    const tall = picture(400, 3000);
    const { plan, screens } = await everyScreen(pageOf("# A tall chart", "", "![A tall chart](tall.png)"), { pictureUrl: () => tall });
    expect(plan.screens).toHaveLength(1);
    expect(plan.problems).toEqual([{ code: "picture-scaled", line: 3, message: "This picture is too tall for a screen at its full width, so it is drawn smaller to fit." }]);
    expect(screens[0]?.overflow).toBeLessThanOrEqual(0.01);
  });

  it("is drawn at its own size, and not reported, when it fits", async () => {
    const small = picture(400, 200);
    const result = canvas();
    const page = pageOf("# A small chart", "", "![A small chart](small.png)");
    const plan = await fitPage(result, page, STYLES, { pictureUrl: () => small });
    drawScreen(result, page, STYLES, plan, 0, { pictureUrl: () => small });
    const drawnPicture = result.boxes.body?.querySelector("img");
    await drawnPicture?.decode();
    expect(plan.problems).toEqual([]);
    expect(drawnPicture?.getBoundingClientRect().height).toBe(200);
  });

  it("is drawn when written by reference, with its definition elsewhere on the page (issue 107)", async () => {
    const small = picture(400, 200);
    const asked: string[] = [];
    const pictureUrl = (address: string): string => {
      asked.push(address);
      return small;
    };
    const result = canvas();
    const page = pageOf("# A small chart", "", "![A small chart][chart]", "", "[chart]: small.png");
    const plan = await fitPage(result, page, STYLES, { pictureUrl });
    drawScreen(result, page, STYLES, plan, 0, { pictureUrl });
    const drawnPicture = result.boxes.body?.querySelector("img");
    await drawnPicture?.decode();
    expect(asked).toContain("small.png");
    expect(drawnPicture?.getBoundingClientRect().height).toBe(200);
    // Before, the reference was drawn as its own text.
    expect(result.boxes.body?.textContent).not.toContain("![");
  });
});

describe("a page whose layout continues as another (continues-as)", () => {
  // The sample project's own files: text-image, whose body is the narrow column beside the
  // picture and continues as title-body, whose body takes the whole width.
  function laidOut(toml: string, name: string): DrawnCanvas {
    const layout = readLayout(toml, `${name}.toml`, name).value;
    if (layout === undefined) throw new Error(`${name} did not read`);
    const result = drawCanvas(document, layout, {
      canvas: { width: 1920, height: 1080 },
      safeArea: { top: 96, right: 120, bottom: 120, left: 120 },
      gap: 64,
    });
    Object.assign(result.canvas.style, { background: "#FFFDF8", color: "#141114" });
    // Where the picture would be, so a picture of the screen shows the layout.
    if (result.boxes.figure !== undefined) result.boxes.figure.style.background = "#E8E2D4";
    document.body.style.margin = "0";
    document.body.append(result.canvas);
    drawn.push(result.canvas);
    return result;
  }
  const textImage = (): DrawnCanvas => laidOut(textImageToml, "text-image");
  const continuation = (): Continuation => ({ canvas: laidOut(titleBodyToml, "title-body"), styles: STYLES });

  /** Points that take more lines in the narrow column than across the whole width. */
  const longPoints = (count: number): string[] =>
    Array.from({ length: count }, (_, i) => `- Point ${i + 1}: a membrane lets some things through and keeps others out, which is how a cell keeps itself alive`);

  it("stays in its own layout when it fits on one screen", async () => {
    const plan = await fitPage(textImage(), pageOf("# A picture", "", ...longPoints(3)), STYLES, { continuation: continuation() });
    expect(plan.screens).toHaveLength(1);
    expect(plan.later).toBeUndefined();
  });

  it("puts its later screens in the other layout, which holds more, and every screen fits", async () => {
    const page = pageOf("# Membranes", "", ...longPoints(16));
    const first = textImage();
    const options = { continuation: continuation() };
    const plan = await fitPage(first, page, STYLES, options);
    expect(plan.screens.length).toBeGreaterThan(1);
    expect(plan.later).toBeDefined();
    // The full-width body holds more of these points than the narrow column does.
    expect(plan.screens[1]?.items.length).toBeGreaterThan(plan.screens[0]?.items.length ?? Infinity);
    // Each screen drawn in its own layout fits its own body box, and every point shows once.
    const shownItems: number[] = [];
    for (const [index] of plan.screens.entries()) {
      const canvas = index === 0 ? first : options.continuation.canvas;
      drawScreen(canvas, page, STYLES, plan, index, options);
      const screen = shown(canvas);
      expect(screen.overflow, `screen ${index + 1}`).toBeLessThanOrEqual(0.01);
      expect(screen.title).toBe(index === 0 ? "Membranes" : "Membranes (continued)");
      shownItems.push(...screen.items);
    }
    expect(shownItems).toEqual(page.body.map((_, index) => index));
  });

  it("sizes the title for its longer version, in the later layout, on every screen", async () => {
    // Nineteen words fit at 64px alone, but with " (continued)" they need 56px: the size chosen
    // for the later screens' title, and so for the first screen's too.
    const page = pageOf(`# ${titleOf(19)}`, "", ...longPoints(16));
    const first = textImage();
    const options = { continuation: continuation() };
    const plan = await fitPage(first, page, STYLES, options);
    expect(plan.screens.length).toBeGreaterThan(1);
    expect(plan.titleStep).toBe(1);
    drawScreen(first, page, STYLES, plan, 0, options);
    expect(shown(first).titleSize).toBe("56px");
    drawScreen(options.continuation.canvas, page, STYLES, plan, 1, options);
    expect(shown(options.continuation.canvas).titleSize).toBe("56px");
  });

  it("keeps a larger size than measuring every screen in the first layout would", async () => {
    // Sixteen points: measured where each screen is drawn, six and ten at the largest size;
    // measured as if every screen were the narrow column, eight and eight only at the smallest.
    const page = pageOf("# Membranes", "", ...longPoints(16));
    const continued = await fitPage(textImage(), page, STYLES, { continuation: continuation() });
    const alike = await fitPage(textImage(), page, STYLES);
    expect(continued.bodyStep).toBeLessThan(alike.bodyStep);
  });

  it("looks right on both layouts", async () => {
    const page = pageOf("# Membranes", "", ...longPoints(12));
    const first = textImage();
    const options = { continuation: continuation() };
    const plan = await fitPage(first, page, STYLES, options);
    expect(plan.screens).toHaveLength(2);
    first.canvas.dataset.testid = "first-screen";
    options.continuation.canvas.canvas.dataset.testid = "later-screen";
    drawScreen(first, page, STYLES, plan, 0, options);
    await expect.element(browserPage.getByTestId("first-screen")).toMatchScreenshot("continues-as-1");
    // The two canvases sit one above the other; the first comes off the page so the second is in view.
    first.canvas.remove();
    drawScreen(options.continuation.canvas, page, STYLES, plan, 1, options);
    await expect.element(browserPage.getByTestId("later-screen")).toMatchScreenshot("continues-as-2");
  });
});
