// What a theme can draw since issue 138, in Chromium: boxes on rounded panels, a bullet for each
// list level, numbers in filled circles, colour slots of the theme's own, a safe area for a whole
// look, and headings inside a box in a font of their own.
//
// The theme is the sample burfdeck theme with those fields added, as a theme author would write
// them, and the layouts are the sample's, plus a four-card layout written here. The lectures'
// own theme, which these fields were added for, lives in its author's repository; this only shows
// each field doing what docs/file-formats.md says.
//
// It also holds the test for issue 144: a page whose look or layout narrows its safe area keeps
// its footer where every other page has it, since the art look here is the case that showed it.
// And six things found while the lectures' theme was built on these: a gap between the boxes and
// the footer's rule, a gap of a layout's own, an empty box on a panel left unpainted when the box
// beside it is filled, a figure's `radius` rounding the picture itself, code inside a sentence in
// the code role's font (with an optional tint), and space above a heading that follows other
// text, counted wherever the split puts the heading.
import { readLayout, readPage, readTheme, resolvePageType, type Layout, type ResolvedPageType, type Theme } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import paperTextImageToml from "../../../examples/layouts/paper/text-image.toml?raw";
import paperTitleBodyToml from "../../../examples/layouts/paper/title-body.toml?raw";
import fullImageToml from "../../../examples/layouts/presentation/full-image.toml?raw";
import textImageToml from "../../../examples/layouts/presentation/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/presentation/title-body.toml?raw";
import twoColumnsToml from "../../../examples/layouts/presentation/two-columns.toml?raw";
import themeToml from "../../../examples/themes/burfdeck/theme.toml?raw";
import { asBlock, drawFooter, drawScreen, fitPage, footerLookOf, loadThemeFonts, pageStylesOf, picturesDecoded, themedCanvas, type DrawnCanvas, type PagePlan, type PageStyles } from "./index.js";

const PAPER = { width: 794, height: 1123 };

/** Four cards under a title, two by two, each on a panel of its own. */
const CARDS_TOML = `areas = """
title title
c1 c2
c3 c4
"""
rows = "auto minmax(0, 1fr) minmax(0, 1fr)"

[box.title]
required = true

[box.c1]
role = "body"

[box.c2]
role = "body"

[box.c3]
role = "body"

[box.c4]
role = "body"
`;

/**
 * Text, then an optional callout beside an optional caption, in one row: the lectures' callout
 * beside a picture, with a caption standing in for the picture.
 */
const CALLOUT_BESIDE_TOML = `areas = """
title   title
body    body
callout aside
"""

[box.title]
required = true

[box.body]
flows = true

[box.callout]
role = "body"

[box.aside]
role = "caption"
`;

const card = (box: string): string[] => [
  `[layout.cards-4.box.${box}]`,
  'background = "code-bg"',
  "padding = 32",
  "radius = 16",
  "sizes = [30, 25, 20]",
  'heading = { font = "Bricolage Grotesque", weight = 800, size = 1.1, colour = "title" }',
];

/**
 * The burfdeck theme with every new field in use: three colour slots of its own, one of which the
 * dark look changes; bullets by level and numbers in circles for the body; a callout on a butter
 * panel; four cards on cream panels with headings in the title font; and an "art" look whose
 * drawing on the right keeps every layout's text short of it. `extra` is added at the end.
 */
function themeText(...extra: string[]): string {
  const replace = (text: string, from: string, to: string): string => {
    if (!text.includes(from)) throw new Error(`The sample theme no longer has ${from}`);
    return text.replace(from, to);
  };
  let text = themeToml;
  text = replace(text, 'layouts = ["title", "section", "title-body", "two-columns", "text-image", "full-image", "quote", "code"]', 'layouts = ["title", "section", "title-body", "two-columns", "text-image", "full-image", "quote", "code", "cards-4", "callout-beside"]');
  text = replace(text, 'rule = "#DFD5BF"  # neutral.200', 'rule = "#DFD5BF"  # neutral.200\nspark = "#FFD23F"\nink = "#141114"\nmark-bowl = "#2F5BFF"');
  text = replace(text, "[look.dark.colours]  # look/dark", '[look.dark.colours]  # look/dark\nmark-bowl = "#FFD23F"');
  text = replace(
    text,
    'bullet = { shape = "square", colour = "accent" }',
    'bullet = [{ shape = "chevron", colour = "accent" }, { shape = "dash", colour = "muted" }]\nnumber = { shape = "circle", background = "accent", colour = "bg", weight = 700, size = 0.8, suffix = "" }',
  );
  // The new tables go just before [page-types], and the new page types just after its header.
  const tables = [
    "[look.art]",
    "safe-area = { right = 640 }",
    "[layout.title-body.box.callout]",
    'background = "spark"',
    // Ink on butter in every look: the title colour turns cream on the dark look, which on butter
    // could not be read. A slot no look changes is how a panel keeps one colour everywhere.
    'colour = "ink"',
    "padding = 40",
    "radius = 12",
    "[layout.callout-beside.box.callout]",
    'background = "spark"',
    'colour = "ink"',
    "padding = 40",
    "radius = 12",
    ...card("c1"),
    ...card("c2"),
    ...card("c3"),
    ...card("c4"),
    ...extra,
    "",
  ].join("\n");
  const pageTypes = ['cards = { layout = "cards-4" }', 'cards-dark = { layout = "cards-4", look = "dark" }', 'art = { layout = "title-body", look = "art" }', 'art-columns = { layout = "two-columns", look = "art" }', 'callout-beside = { layout = "callout-beside" }'];
  return replace(text, "\n[page-types]\n", `\n${tables}\n[page-types]\n${pageTypes.join("\n")}\n`);
}

function readTestTheme(...extra: string[]): Theme {
  const read = readTheme(themeText(...extra), "theme.toml");
  if (read.value === undefined || read.problems.length > 0) throw new Error(`The theme did not read: ${read.problems.map((problem) => `${problem.line}: ${problem.message}`).join(" ")}`);
  return read.value;
}

function layoutOf(name: string, text: string): Layout {
  const layout = readLayout(text, `${name}.toml`, name).value;
  if (layout === undefined) throw new Error(`${name} did not read`);
  return layout;
}

let theme: Theme;
const presentation: Record<string, Layout> = {};
const paper: Record<string, Layout> = {};

beforeAll(async () => {
  theme = readTestTheme();
  presentation["title-body"] = layoutOf("title-body", titleBodyToml);
  presentation["two-columns"] = layoutOf("two-columns", twoColumnsToml);
  presentation["cards-4"] = layoutOf("cards-4", CARDS_TOML);
  presentation["callout-beside"] = layoutOf("callout-beside", CALLOUT_BESIDE_TOML);
  presentation["text-image"] = layoutOf("text-image", textImageToml);
  presentation["full-image"] = layoutOf("full-image", fullImageToml);
  paper["text-image"] = layoutOf("text-image", paperTextImageToml);
  paper["title-body"] = layoutOf("title-body", paperTitleBodyToml);
  paper["cards-4"] = layoutOf("cards-4", CARDS_TOML);
  await loadThemeFonts(document, theme.fonts, `${location.origin}/examples/themes/burfdeck/`);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

const BULLETS = "# Why cells need membranes\n\n- Keeps the inside in\n  - Enzymes and DNA stay put\n  - Ions stay where they are needed\n- Controls what crosses, and how fast\n\n::: callout\nA membrane is about 5 nm thick: ten thousand of them make a sheet of paper.\n:::\n";
const NUMBERS = "# Four steps of osmosis\n\n1. Water meets the membrane\n2. Solutes cannot cross\n3. Water moves toward the solutes\n4. The cell swells or shrinks\n";
const CARDS = [
  "# Four ways across",
  "::: c1\n### Diffusion\nDown the gradient, no energy.\n:::",
  "::: c2\n### Osmosis\nWater follows the solutes.\n:::",
  "::: c3\n### Channels\nOne kind of ion each.\n:::",
  "::: c4\n### Pumps\nAgainst the gradient, using ATP.\n:::",
].join("\n\n");

interface Drawn {
  canvas: DrawnCanvas;
  resolved: ResolvedPageType;
  plan: PagePlan;
}

/** A page of `pageType` with `content`, fitted, its first screen drawn with the footer, on the page. */
async function draw(
  pageType: string,
  content: string,
  options: { set?: "presentation" | "paper"; from?: Theme; background?: string; mark?: string; pictureUrl?: (src: string) => string } = {},
): Promise<Drawn> {
  const set = options.set ?? "presentation";
  const layouts = set === "paper" ? paper : presentation;
  const resolved = resolvePageType(options.from ?? theme, set, pageType, layouts).value;
  if (resolved === undefined) throw new Error(`${pageType} did not resolve on ${set}`);
  const layout = layouts[resolved.layout];
  if (layout === undefined) throw new Error(`no ${resolved.layout} layout`);
  const page = readPage(`---\ntype: ${pageType}\n---\n${content}`);
  const canvas = themedCanvas(document, layout, resolved, options.background, set === "paper" ? PAPER : undefined);
  document.body.style.margin = "0";
  document.body.append(canvas.canvas);
  drawn.push(canvas.canvas);
  const styles = pageStylesOf(resolved, layout);
  const pictures = options.pictureUrl === undefined ? {} : { pictureUrl: options.pictureUrl };
  const plan = await fitPage(canvas, page, styles, pictures);
  drawScreen(canvas, page, styles, plan, 0, pictures);
  await picturesDecoded(canvas.canvas);
  const footer = footerLookOf(resolved, options.mark);
  if (footer !== undefined) drawFooter(canvas, footer, "BIO 101 · Cell Biology 1: Membranes", 7);
  return { canvas, resolved, plan };
}

const rgb = (hex: string): string => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
const box = (canvas: DrawnCanvas, name: string): HTMLElement => {
  const element = canvas.boxes[name];
  if (element === undefined) throw new Error(`no ${name} box`);
  return element;
};
const markers = (element: HTMLElement): HTMLElement[] => [...element.querySelectorAll<HTMLElement>('[data-kind="bullet"] > [data-marker]')];

describe("panels", () => {
  it("draws a callout on a rounded panel in the slot the theme names, its text inset by the padding", async () => {
    const { canvas, plan } = await draw("title-body", BULLETS);
    expect(plan.problems).toEqual([]);
    const callout = box(canvas, "callout");
    const style = getComputedStyle(callout);
    expect(style.backgroundColor).toBe(rgb("#FFD23F"));
    expect(style.borderTopLeftRadius).toBe("12px");
    const outer = callout.getBoundingClientRect();
    const text = callout.querySelector<HTMLElement>("[data-burfdeck='flow']")?.getBoundingClientRect();
    if (text === undefined) throw new Error("the callout drew no text");
    expect(text.left - outer.left).toBeCloseTo(40, 0);
    expect(text.top - outer.top).toBeCloseTo(40, 0);
    expect(outer.right - text.right).toBeGreaterThanOrEqual(40 - 0.5);
    expect(outer.bottom - text.bottom).toBeGreaterThanOrEqual(40 - 0.5);
  });

  it("steps a card too long for its panel down, and reports it when even the smallest size does not fit", async () => {
    const long = CARDS.replace("Down the gradient, no energy.", Array.from({ length: 30 }, () => "Down the gradient, with no energy spent.").join(" "));
    const { canvas, plan } = await draw("cards", long);
    expect(plan.boxSteps.c1).toBe(2);
    expect(plan.problems.map((problem) => problem.message)).toEqual(["The `c1` box does not fit its space even at 20px, the smallest size the theme allows."]);
    // The other cards are as they were.
    expect(plan.boxSteps.c2).toBe(0);
    // A card that fits keeps its text inside the panel's padding.
    const fits = box(canvas, "c2");
    const text = fits.querySelector<HTMLElement>("[data-burfdeck='flow']")?.getBoundingClientRect();
    expect(text === undefined ? Infinity : fits.getBoundingClientRect().bottom - text.bottom).toBeGreaterThanOrEqual(32 - 0.5);
  });

  it("fits a flowing box on a panel inside its padding, so it splits sooner than one without", async () => {
    const long = `# Many points\n\n${Array.from({ length: 11 }, (_, index) => `- Point ${index + 1}, which takes a line of its own`).join("\n")}\n`;
    const plain = await draw("title-body", long);
    const padded = await draw("title-body", long, { from: readTestTheme("[layout.title-body.box.body]", 'background = "spark"', "padding = 120") });
    expect(plain.plan.screens).toHaveLength(1);
    expect(padded.plan.screens.length).toBeGreaterThan(1);
    expect(padded.plan.boxHeight).toBeCloseTo(plain.plan.boxHeight - 240, 0);
  });

  it("leaves code blocks on their own panel, as before", async () => {
    const { canvas } = await draw("title-body", "# Code\n\n```\nconst apps = 5;\n```\n");
    const code = canvas.canvas.querySelector<HTMLElement>('[data-kind="code"]');
    if (code === null) throw new Error("no code drawn");
    expect(getComputedStyle(code).backgroundColor).toBe(rgb("#F6EEDC"));
    expect(box(canvas, "body").dataset.panel).toBeUndefined();
  });
});

describe("code blocks on a padded panel", () => {
  // The sample theme pads and rounds its own code panels (`pnpm theme` writes a padding and the
  // design's radius into each set's code table, issue 199). These tests take them out first, so
  // each can say exactly what it is drawing with, and so the "no padding" case still has a theme
  // without any.
  const OWN_PANEL = /^padding = \d+\nradius = \d+ {2}# \w+\.radius\.code\n/gm;
  const fields = (text: string, from: string, to: string): string => {
    if (!text.includes(from)) throw new Error(`The sample theme no longer has ${from}`);
    return text.replace(from, to);
  };
  const withoutOwnPanel = (): string => {
    const text = themeText();
    if ((text.match(OWN_PANEL) ?? []).length !== 3) throw new Error("The sample theme no longer pads its code panels in its three sets as these tests expect.");
    return text.replace(OWN_PANEL, "");
  };
  const themeOf = (text: string): Theme => {
    const read = readTheme(text, "theme.toml");
    if (read.value === undefined || read.problems.length > 0) throw new Error(`The theme did not read: ${read.problems.map((problem) => problem.message).join(" ")}`);
    return read.value;
  };
  // The lectures' code: cream monospace on a black panel, with room around the text. Values
  // unlike the sample theme's own, so a test can tell which were used.
  const padded = (): Theme => {
    let text = withoutOwnPanel();
    text = fields(text, 'colour = "code-text"\nbackground = "code-bg"\n', 'colour = "bg"\nbackground = "ink"\npadding = 28\nradius = 12\n');
    text = fields(text, "[set.paper.role.code]  # size.paper.code.*\nsizes = [13, 12, 11]\n", "[set.paper.role.code]  # size.paper.code.*\nsizes = [13, 12, 11]\npadding = 12\nradius = 6\n");
    return themeOf(text);
  };
  const COMMANDS = '# Setting up\n\n```\ngh auth refresh -s project\ngh project field-create 1 --owner "@me" --name Size --data-type SINGLE_SELECT --single-select-options "XS,S,M,L,XL"\n```\n';
  const codeOf = (canvas: DrawnCanvas): HTMLElement => {
    const code = box(canvas, "body").querySelector<HTMLElement>('[data-kind="code"]');
    if (code === null) throw new Error("no code drawn");
    return code;
  };
  /** Where the code's letters are drawn, line by line, measured from the letters themselves. */
  const textEdges = (code: HTMLElement): DOMRect[] =>
    [...code.querySelectorAll<HTMLElement>("[data-line]")].filter((line) => line.textContent !== "").map((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      return range.getBoundingClientRect();
    });

  it("puts the padding between the text and the panel's edge on all four sides, and rounds the corners", async () => {
    const { canvas, plan } = await draw("title-body", COMMANDS, { from: padded() });
    expect(plan.problems).toEqual([]);
    expect(plan.screens).toHaveLength(1);
    const code = codeOf(canvas);
    const style = getComputedStyle(code);
    expect(style.backgroundColor).toBe(rgb("#141114"));
    expect(style.borderTopLeftRadius).toBe("12px");
    expect(style.boxShadow).toBe("none");
    const panel = code.getBoundingClientRect();
    const lines = textEdges(code);
    // The long command fills the box's width, so the text reaches the padding on the right.
    for (const line of lines) {
      expect(line.left - panel.left).toBeGreaterThanOrEqual(28 - 0.5);
      expect(panel.right - line.right).toBeGreaterThanOrEqual(28 - 0.5);
    }
    expect((lines[0]?.top ?? 0) - panel.top).toBeGreaterThanOrEqual(28 - 0.5);
    expect(panel.bottom - (lines.at(-1)?.bottom ?? Infinity)).toBeGreaterThanOrEqual(28 - 0.5);
    // The panel stays inside its box, so nothing of it is clipped.
    const outer = box(canvas, "body").getBoundingClientRect();
    expect(panel.left).toBeGreaterThanOrEqual(outer.left - 0.5);
    expect(panel.right).toBeLessThanOrEqual(outer.right + 0.5);
  });

  it("draws code as before for a theme that gives the code role no padding", async () => {
    const { canvas } = await draw("title-body", COMMANDS, { from: themeOf(withoutOwnPanel()) });
    const style = getComputedStyle(codeOf(canvas));
    expect(style.paddingTop).toBe("0px");
    expect(style.boxShadow).not.toBe("none");
  });

  it("splits a long block between lines, each screen's piece on a padded panel that its box holds whole", async () => {
    const lines = Array.from({ length: 60 }, (_, index) => `step ${index + 1}: run the next command`);
    const long = `# A long script\n\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`;
    const theme = padded();
    const { canvas, resolved, plan } = await draw("title-body", long, { from: theme });
    expect(plan.screens.length).toBeGreaterThan(1);
    expect(plan.problems).toEqual([]);
    const layout = presentation[resolved.layout];
    if (layout === undefined) throw new Error("no title-body layout");
    const styles = pageStylesOf(resolved, layout);
    const page = readPage(`---\ntype: title-body\n---\n${long}`);
    const shown: string[] = [];
    for (let screen = 0; screen < plan.screens.length; screen++) {
      drawScreen(canvas, page, styles, plan, screen);
      const code = codeOf(canvas);
      expect(getComputedStyle(code).paddingTop).toBe("28px");
      const panel = code.getBoundingClientRect();
      const drawnLines = textEdges(code);
      expect(panel.bottom - (drawnLines.at(-1)?.bottom ?? Infinity)).toBeGreaterThanOrEqual(28 - 0.5);
      // The whole panel, its bottom padding included, is inside the box: nothing is cut off.
      expect(panel.bottom).toBeLessThanOrEqual(box(canvas, "body").getBoundingClientRect().bottom + 0.5);
      // What the split counted for this screen is what is drawn: a screen that starts or stops
      // part-way through the block has the padding of that end counted too, so the split never
      // puts more lines on a screen than its box holds.
      const flow = box(canvas, "body").querySelector<HTMLElement>("[data-burfdeck='flow']");
      expect(Math.abs((flow?.getBoundingClientRect().height ?? 0) - (plan.fullness[screen] ?? 0) * plan.boxHeight)).toBeLessThan(0.5);
      shown.push(...[...code.querySelectorAll("[data-line]")].map((line) => line.textContent));
    }
    // Every line once, in order: split between lines, none lost or repeated.
    expect(shown).toEqual(lines);
  });

  it("takes the paper set's own padding and rounding", async () => {
    const { canvas } = await draw("title-body", COMMANDS, { from: padded(), set: "paper" });
    const style = getComputedStyle(codeOf(canvas));
    expect(style.paddingLeft).toBe("12px");
    expect(style.borderTopLeftRadius).toBe("6px");
  });
});

describe("bullets by level", () => {
  it("draws chevron, dash, dash, chevron, in the accent and muted colours of the page's look", async () => {
    for (const [pageType, accent, muted] of [
      ["title-body", "#2F5BFF", "#5A5350"],
      ["title-body-dark", "#7C95FF", "#A0978A"],
    ] as const) {
      const { canvas } = await draw(pageType, BULLETS);
      const drawnMarkers = markers(box(canvas, "body")).map((marker) => {
        const before = getComputedStyle(marker, "::before");
        return { chevron: before.maskImage.includes("svg"), wide: parseFloat(before.width) > parseFloat(before.height) * 2, colour: before.backgroundColor };
      });
      expect(drawnMarkers, pageType).toEqual([
        { chevron: true, wide: false, colour: rgb(accent) },
        { chevron: false, wide: true, colour: rgb(muted) },
        { chevron: false, wide: true, colour: rgb(muted) },
        { chevron: true, wide: false, colour: rgb(accent) },
      ]);
    }
  });

  it("draws a theme's one bullet table at every level", async () => {
    const { canvas } = await draw("title-body", BULLETS, { from: readTheme(themeToml, "theme.toml").value });
    const shapes = markers(box(canvas, "body")).map((marker) => getComputedStyle(marker, "::before"));
    expect(shapes.map((before) => [before.width, before.maskImage, before.backgroundColor])).toEqual(Array.from({ length: 4 }, () => ["14px", "none", rgb("#2F5BFF")]));
  });
});

describe("numbers", () => {
  /** Each numeral's circle against its item's first line and the bullet column. */
  const circles = (element: HTMLElement) =>
    [...element.querySelectorAll<HTMLElement>('[data-kind="bullet"]')].map((item) => {
      const numeral = item.querySelector<HTMLElement>("[data-numeral]");
      if (numeral === null) throw new Error("an item with no number");
      const circle = numeral.getBoundingClientRect();
      const row = item.getBoundingClientRect();
      const style = getComputedStyle(item);
      // The line height is computed in pixels: the first line's height.
      const firstLine = parseFloat(style.lineHeight);
      const column = parseFloat(style.paddingLeft);
      return {
        text: numeral.textContent,
        round: getComputedStyle(numeral).borderTopLeftRadius === "50%",
        square: Math.abs(circle.width - circle.height) < 0.5,
        centred: Math.abs(circle.top + circle.height / 2 - (row.top + firstLine / 2)) < 1,
        inColumn: circle.left >= row.left - 0.5 && circle.right <= row.left + column,
        fits: numeral.scrollWidth <= numeral.clientWidth + 0.5,
      };
    });

  it("draws four numbers in circles, each centred on its item's first line, no wider than the bullet column", async () => {
    const { canvas } = await draw("title-body", NUMBERS);
    const body = box(canvas, "body");
    const numerals = [...body.querySelectorAll<HTMLElement>("[data-numeral]")];
    expect(numerals.map((numeral) => [numeral.textContent, getComputedStyle(numeral).backgroundColor, getComputedStyle(numeral).color])).toEqual(
      ["1", "2", "3", "4"].map((text) => [text, rgb("#2F5BFF"), rgb("#FFFDF8")]),
    );
    expect(circles(body)).toEqual(["1", "2", "3", "4"].map((text) => ({ text, round: true, square: true, centred: true, inColumn: true, fits: true })));
  });

  it("still fits numbers of two digits in their circles", async () => {
    const twelve = `# Twelve\n\n${Array.from({ length: 12 }, (_, index) => `${index + 1}. Step`).join("\n")}\n`;
    const { canvas } = await draw("title-body", twelve);
    const all = circles(box(canvas, "body"));
    expect(all.map((each) => each.text)).toEqual(Array.from({ length: 12 }, (_, index) => String(index + 1)));
    expect(all.every((each) => each.fits && each.inColumn && each.square)).toBe(true);
  });

  it("writes the number and its full stop, as before, for a theme that does not style numbers", async () => {
    const { canvas } = await draw("title-body", NUMBERS, { from: readTheme(themeToml, "theme.toml").value });
    expect([...box(canvas, "body").querySelectorAll("[data-numeral]")].map((numeral) => numeral.textContent)).toEqual(["1.", "2.", "3.", "4."]);
    expect(box(canvas, "body").dataset.number).toBeUndefined();
  });
});

describe("colour slots of the theme's own", () => {
  // Read as XML, where every attribute needs a value, so the test's markers are written ="".
  const BOWLS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><rect data-bowl="" x="1500" y="700" width="300" height="300" fill="var(--colour-spark)"/></svg>`;
  const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect data-tile="" width="10" height="10" fill="var(--colour-title)"/><circle data-mark-bowl="" cx="5" cy="5" r="3" fill="var(--colour-mark-bowl)"/></svg>`;

  it("draws a background's spark in butter on every look, and the footer mark's bowl in each look's own colour", async () => {
    for (const [pageType, bowl] of [
      ["title-body", "#2F5BFF"],
      ["title-body-dark", "#FFD23F"],
    ] as const) {
      const { canvas } = await draw(pageType, BULLETS, { background: BOWLS, mark: MARK });
      const fill = (selector: string): string => {
        const element = canvas.canvas.querySelector(selector);
        return element === null ? "" : getComputedStyle(element).fill;
      };
      expect(fill("[data-bowl]"), pageType).toBe(rgb("#FFD23F"));
      expect(fill("[data-mark-bowl]"), pageType).toBe(rgb(bowl));
    }
  });
});

describe("a look's safe area", () => {
  it("keeps the text of every layout in the look short of the drawing on the right, with no per-layout table", async () => {
    for (const pageType of ["art", "art-columns"]) {
      const { canvas } = await draw(pageType, NUMBERS);
      const left = canvas.canvas.getBoundingClientRect().left;
      const rightmost = Math.max(...Object.values(canvas.boxes).map((element) => element.getBoundingClientRect().right - left));
      expect(rightmost, pageType).toBeLessThanOrEqual(1920 - 640 + 0.5);
    }
    const plain = await draw("title-body", NUMBERS);
    expect(box(plain.canvas, "body").getBoundingClientRect().right - plain.canvas.canvas.getBoundingClientRect().left).toBeCloseTo(1920 - 120, 0);
  });
});

describe("the footer, on a page whose look or layout narrows its safe area (issue 144)", () => {
  /** The footer's band, its rule's colour, and the number's right edge, measured on the canvas. */
  const footerOf = (canvas: DrawnCanvas) => {
    const at = (selector: string): DOMRect => {
      const element = canvas.canvas.querySelector(selector);
      if (element === null) throw new Error(`no ${selector}`);
      return element.getBoundingClientRect();
    };
    const origin = canvas.canvas.getBoundingClientRect();
    const band = at("[data-burfdeck='footer']");
    const number = at("[data-footer='number']");
    const words = at("[data-footer='words']");
    return { left: band.left - origin.left, right: band.right - origin.left, top: band.top - origin.top, height: band.height, words: words.left - origin.left, number: number.right - origin.left };
  };
  // The set's safe area: 120 at each side, 120 at the bottom of a 1080 canvas.
  const SET_FOOTER = { left: 120, right: 1800, top: 960, height: 120, words: 120 };

  it("stays where the set's safe area puts it, while the page's text stops short of the drawing", async () => {
    const plain = await draw("title-body", NUMBERS);
    const art = await draw("art", NUMBERS);
    expect(footerOf(plain.canvas)).toMatchObject(SET_FOOTER);
    expect(footerOf(art.canvas)).toMatchObject(SET_FOOTER);
    expect(footerOf(art.canvas).number).toBeCloseTo(footerOf(plain.canvas).number, 1);
    expect(footerOf(art.canvas).number).toBeCloseTo(1800, 0);
    // Only the footer stays: the art page's text still stops 640 pixels from the right.
    expect(box(art.canvas, "body").getBoundingClientRect().right - art.canvas.canvas.getBoundingClientRect().left).toBeCloseTo(1920 - 640, 0);
    expect(art.plan.bodyStep).toBe(plain.plan.bodyStep);
  });

  it("stays at the set's bottom margin when a layout's override raises the bottom of its boxes", async () => {
    const raised = await draw("title-body", NUMBERS, { from: readTestTheme("[layout.title-body]", "safe-area = { bottom = 300 }") });
    expect(footerOf(raised.canvas)).toMatchObject(SET_FOOTER);
    expect(box(raised.canvas, "callout").getBoundingClientRect().bottom - raised.canvas.canvas.getBoundingClientRect().top).toBeLessThanOrEqual(1080 - 300 + 0.5);
  });

  it("still lays words long enough to reach a drawing out as before: words on the left, number on the right", async () => {
    const { canvas, resolved } = await draw("art", NUMBERS);
    const look = footerLookOf(resolved);
    if (look === undefined) throw new Error("the theme has no footer");
    drawFooter(canvas, look, "BIO 101 · Cell Biology 1: Membranes · Week 3 · Professor of Things That Cross Borders, Department of Biology", 12);
    const footer = footerOf(canvas);
    expect(footer).toMatchObject({ left: 120, right: 1800, words: 120 });
    expect(footer.number).toBeCloseTo(1800, 0);
  });
});

/** The theme with `[footer] gap` set, for every set. */
function withFooterGap(gap: number, ...extra: string[]): Theme {
  const text = themeText(...extra).replace('mark = "backgrounds/deck-mark.svg"', `mark = "backgrounds/deck-mark.svg"\ngap = ${gap}`);
  const read = readTheme(text, "theme.toml");
  if (read.value === undefined || read.problems.length > 0) throw new Error(`The theme did not read: ${read.problems.map((problem) => problem.message).join(" ")}`);
  return read.value;
}

/** Where an element sits on its canvas, in canvas pixels. */
const placeOn = (canvas: DrawnCanvas, element: Element): { top: number; bottom: number; left: number; right: number } => {
  const origin = canvas.canvas.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  return { top: rect.top - origin.top, bottom: rect.bottom - origin.top, left: rect.left - origin.left, right: rect.right - origin.left };
};

const LONG_LIST = `# Many points\n\n${Array.from({ length: 14 }, (_, index) => `- Point ${index + 1}, which takes a line of its own`).join("\n")}\n`;

describe("the footer's gap", () => {
  it("keeps the boxes that far above the rule, which stays where it was", async () => {
    const plain = await draw("title-body", LONG_LIST);
    const gapped = await draw("title-body", LONG_LIST, { from: withFooterGap(32) });
    const footer = (canvas: DrawnCanvas): Element => {
      const element = canvas.canvas.querySelector("[data-burfdeck='footer']");
      if (element === null) throw new Error("no footer");
      return element;
    };
    // The rule is the top of the footer's band: 120 above the canvas's foot on both pages.
    expect(placeOn(plain.canvas, footer(plain.canvas)).top).toBeCloseTo(960, 0);
    expect(placeOn(gapped.canvas, footer(gapped.canvas)).top).toBeCloseTo(960, 0);
    // The body, the last row with anything in it, stops 32 above the rule, and is fitted in
    // that smaller room, so the text is measured in the space it is drawn in.
    expect(placeOn(plain.canvas, box(plain.canvas, "body")).bottom).toBeCloseTo(960, 0);
    expect(placeOn(gapped.canvas, box(gapped.canvas, "body")).bottom).toBeCloseTo(960 - 32, 0);
    expect(gapped.plan.boxHeight).toBeCloseTo(plain.plan.boxHeight - 32, 0);
    expect(gapped.plan.problems).toEqual([]);
  });

  it("leaves a page with no footer its whole room", async () => {
    const { resolved } = await draw("title-body", NUMBERS, { from: withFooterGap(32) });
    expect(resolved.safeArea.bottom).toBe(152);
    const title = resolvePageType(withFooterGap(32), "presentation", "title-body", { "title-body": { ...layoutOf("title-body", titleBodyToml), footer: false } }).value;
    expect(title?.safeArea.bottom).toBe(120);
  });
});

describe("a layout's own gap", () => {
  it("puts the theme's row gap for one layout between its boxes, and leaves other layouts the set's", async () => {
    const tight = readTestTheme("[layout.title-body]", "row-gap = 24");
    const { canvas } = await draw("title-body", NUMBERS, { from: tight });
    expect(placeOn(canvas, box(canvas, "body")).top - placeOn(canvas, box(canvas, "title")).bottom).toBeCloseTo(24, 0);
    const cards = await draw("cards", CARDS, { from: tight });
    expect(placeOn(cards.canvas, box(cards.canvas, "c1")).top - placeOn(cards.canvas, box(cards.canvas, "title")).bottom).toBeCloseTo(64, 0);
  });

  it("spaces two columns of text by the layout's column gap", async () => {
    const wide = readTestTheme("[layout.two-columns]", "column-gap = 160");
    const { plan } = await draw("two-columns", LONG_LIST, { from: wide });
    const plain = await draw("two-columns", LONG_LIST);
    expect(plan.lanes?.gap).toBe(160);
    expect(plain.plan.lanes?.gap).toBe(64);
    // Both columns share what the gap leaves of the safe area's 1680 pixels.
    expect(plan.lanes?.width).toBeCloseTo((1680 - 160) / 2, 0);
  });
});

describe("an empty box beside a filled one", () => {
  const ASIDE = "# Membranes\n\nA membrane keeps the inside in.\n\n::: aside\nPhoto: a red blood cell, 8 µm across.\n:::\n";

  it("draws no panel for a callout the page leaves empty, and keeps every box where it was", async () => {
    const { canvas, plan } = await draw("callout-beside", ASIDE);
    expect(plan.problems).toEqual([]);
    const callout = box(canvas, "callout");
    expect(getComputedStyle(callout).visibility).toBe("hidden");
    // Its place is kept: still as tall as its panel's padding, so its row, and the room the
    // body was measured in, are what they were before empty boxes were hidden.
    expect(callout.getBoundingClientRect().height).toBeCloseTo(80, 0);
    const middle = callout.getBoundingClientRect();
    expect(callout.contains(document.elementFromPoint(middle.left + middle.width / 2, middle.top + middle.height / 2))).toBe(false);
    expect(getComputedStyle(box(canvas, "aside")).visibility).toBe("visible");
  });

  it("draws the callout's panel when the page writes one", async () => {
    const { canvas } = await draw("callout-beside", `${ASIDE}\n::: callout\nAbout 5 nm thick.\n:::\n`);
    const callout = box(canvas, "callout");
    expect(getComputedStyle(callout).visibility).toBe("visible");
    expect(getComputedStyle(callout).backgroundColor).toBe(rgb("#FFD23F"));
  });

  it("looks right, with the footer's gap", async () => {
    const { canvas } = await draw("callout-beside", ASIDE, { from: withFooterGap(32) });
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("empty-callout-beside-footer-gap");
  });
});

describe("headings inside a box", () => {
  it("draws a card's heading in the title font, in the title colour, above text in the body font", async () => {
    const { canvas, plan } = await draw("cards", CARDS);
    expect(plan.problems).toEqual([]);
    const c1 = box(canvas, "c1");
    const heading = c1.querySelector<HTMLElement>('[data-kind="heading"]');
    const text = c1.querySelector<HTMLElement>('[data-kind="paragraph"]');
    if (heading === null || text === null) throw new Error("the card drew no heading or text");
    expect(getComputedStyle(heading)).toMatchObject({ fontFamily: '"Bricolage Grotesque"', fontWeight: "800", fontSize: "33px", color: rgb("#141114") });
    expect(getComputedStyle(text)).toMatchObject({ fontFamily: '"Atkinson Hyperlegible Next"', fontSize: "30px" });
  });

  it("shrinks the heading with its card when the card steps down", async () => {
    const longer = CARDS.replace(
      "Water follows the solutes.",
      // About 330 letters: more than a card holds at 30px, less than it holds at 25px.
      "Water follows the solutes, from where there are few to where there are many, until the two sides even out, the cell swells, or a cell with no wall bursts. Plants lean on it to stand up: a wilted leaf is one whose cells have lost water. Red blood cells in pure water swell and burst within minutes.",
    );
    const { canvas, plan } = await draw("cards", longer);
    const step = plan.boxSteps.c2 ?? 0;
    expect(step).toBeGreaterThan(0);
    const heading = box(canvas, "c2").querySelector<HTMLElement>('[data-kind="heading"]');
    // The card's text size at that step, times the heading's 1.1.
    const size = [30, 25, 20][step] ?? 0;
    expect(parseFloat(heading === null ? "" : getComputedStyle(heading).fontSize)).toBeCloseTo(size * 1.1, 1);
  });
});

describe("tables", () => {
  const TABLE = "# Three ways to cross\n\n| | Speed | Needs energy |\n|---|---|---|\n| Diffusion | Slow | No |\n| Channels | Fast | No |\n| Pumps | Slow | Yes |\n";
  const cellOf = (canvas: DrawnCanvas, tag: "th" | "td"): HTMLElement => {
    const cell = box(canvas, "body").querySelector<HTMLElement>(tag);
    if (cell === null) throw new Error(`the table drew no ${tag}`);
    return cell;
  };

  it("draws no lines when the theme says nothing, as before", async () => {
    const { canvas } = await draw("title-body", TABLE);
    expect(getComputedStyle(cellOf(canvas, "td")).borderTopWidth).toBe("0px");
  });

  it("boxes every cell in the rule's colour, pads the cells, and draws the header row on a panel", async () => {
    const ruled = readTestTheme("[role.body.table]", 'lines = "grid"', 'rule = "muted"', "rule-width = 3", 'header-background = "accent"', 'header-colour = "bg"');
    const { canvas, plan } = await draw("title-body", TABLE, { from: ruled });
    expect(plan.problems).toEqual([]);
    const td = getComputedStyle(cellOf(canvas, "td"));
    expect(td).toMatchObject({ borderTopWidth: "3px", borderLeftStyle: "solid", borderLeftColor: rgb(ruled.colours.muted ?? "") });
    // Padded on the left too, so the words stand clear of the line before them.
    expect(parseFloat(td.paddingLeft)).toBeGreaterThan(0);
    const th = getComputedStyle(cellOf(canvas, "th"));
    expect(th).toMatchObject({ backgroundColor: rgb(ruled.colours.accent ?? ""), color: rgb(ruled.colours.bg ?? "") });
  });

  it("draws a line under each row only, in the rule slot when the theme names none", async () => {
    const rows = readTestTheme("[role.body.table]", 'lines = "rows"');
    const { canvas } = await draw("title-body", TABLE, { from: rows });
    const row = box(canvas, "body").querySelector<HTMLElement>("tbody tr");
    if (row === null) throw new Error("the table drew no rows");
    expect(getComputedStyle(row)).toMatchObject({ borderBottomWidth: "1px", borderBottomColor: rgb(rows.colours.rule ?? "") });
    expect(getComputedStyle(cellOf(canvas, "td")).borderLeftWidth).toBe("0px");
  });

  it("draws the header row again, on its panel, over the rows of a later screen", async () => {
    const ruled = readTestTheme("[role.body.table]", 'lines = "grid"', 'header-background = "accent"', 'header-colour = "bg"');
    // Forty rows: too tall for one screen even at the smallest step, so the table is split.
    const rows = Array.from({ length: 40 }, (_, i) => `| Row ${i + 1} | Slow | No |`).join("\n");
    const long = `# Many ways to cross\n\n| | Speed | Needs energy |\n|---|---|---|\n${rows}\n`;
    const { canvas, resolved } = await draw("title-body", long, { from: ruled });
    const layout = presentation[resolved.layout];
    if (layout === undefined) throw new Error("no title-body layout");
    const styles = pageStylesOf(resolved, layout);
    const page = readPage(`---\ntype: title-body\n---\n${long}`);
    const plan = await fitPage(canvas, page, styles);
    expect(plan.screens.length).toBeGreaterThan(1);
    drawScreen(canvas, page, styles, plan, 1);
    const th = getComputedStyle(cellOf(canvas, "th"));
    expect(th).toMatchObject({ backgroundColor: rgb(ruled.colours.accent ?? ""), color: rgb(ruled.colours.bg ?? "") });
    expect(cellOf(canvas, "td").textContent).not.toBe("Row 1");
  });
});

/** A picture of the given size, made in the browser: a cobalt band on cream, so its corners show. */
function photo(width: number, height: number): string {
  const drawing = document.createElement("canvas");
  Object.assign(drawing, { width, height });
  const context = drawing.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#2F5BFF";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#FFD23F";
    context.fillRect(width * 0.1, height * 0.4, width * 0.8, height * 0.2);
  }
  return drawing.toDataURL("image/png");
}

/** An element's rectangle on its canvas. */
function rectOn(canvas: DrawnCanvas, element: Element | null | undefined): { x: number; y: number; width: number; height: number } {
  if (element === null || element === undefined) throw new Error("nothing drawn there");
  const origin = canvas.canvas.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  return { x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height };
}

describe("a figure's rounded picture", () => {
  const FIGURE = "# A membrane\n\n- Lets some things through\n\n::: figure\n![A membrane](membrane.png)\n:::\n";
  const rounded = (...extra: string[]): Theme => readTestTheme("[layout.text-image.box.figure]", "radius = 24", ...extra);

  /** The picture as drawn, against the room its box gives it, for a picture `width` by `height`. */
  const fitted = (canvas: DrawnCanvas, width: number, height: number) => {
    const room = rectOn(canvas, box(canvas, "figure"));
    const picture = rectOn(canvas, box(canvas, "figure").querySelector("img"));
    const scale = Math.min(room.width / width, room.height / height);
    return {
      size: Math.abs(picture.width - width * scale) < 0.5 && Math.abs(picture.height - height * scale) < 0.5,
      centred: Math.abs(picture.x + picture.width / 2 - (room.x + room.width / 2)) < 0.5 && Math.abs(picture.y + picture.height / 2 - (room.y + room.height / 2)) < 0.5,
      inside: picture.x >= room.x - 0.5 && picture.y >= room.y - 0.5 && picture.x + picture.width <= room.x + room.width + 0.5 && picture.y + picture.height <= room.y + room.height + 0.5,
    };
  };

  it("rounds the picture as drawn, a wide one and a tall one, centred and whole in its box", async () => {
    for (const [width, height] of [
      [1600, 900],
      [600, 1200],
    ] as const) {
      const { canvas } = await draw("text-image", FIGURE, { from: rounded(), pictureUrl: () => photo(width, height) });
      const picture = box(canvas, "figure").querySelector("img");
      if (picture === null) throw new Error("no picture drawn");
      expect(getComputedStyle(picture).borderTopLeftRadius, `${width} by ${height}`).toBe("24px");
      expect(fitted(canvas, width, height), `${width} by ${height}`).toEqual({ size: true, centred: true, inside: true });
      // The box itself is not rounded: the theme gave it no panel.
      expect(getComputedStyle(box(canvas, "figure")).borderTopLeftRadius).toBe("0px");
    }
  });

  it("rounds the panel, not the picture, of a figure on a panel, so a logo on it keeps its corners", async () => {
    const { canvas } = await draw("text-image", FIGURE, { from: rounded('background = "spark"', "padding = 16"), pictureUrl: () => photo(1600, 900) });
    expect(getComputedStyle(box(canvas, "figure")).borderTopLeftRadius).toBe("24px");
    expect(getComputedStyle(box(canvas, "figure").querySelector("img") ?? document.body).borderTopLeftRadius).toBe("0px");
  });

  it("leaves a picture's corners square when the theme gives no radius, drawn at the same size", async () => {
    const { canvas } = await draw("text-image", FIGURE, { pictureUrl: () => photo(1600, 900) });
    expect(getComputedStyle(box(canvas, "figure").querySelector("img") ?? document.body).borderTopLeftRadius).toBe("0px");
    expect(fitted(canvas, 1600, 900)).toEqual({ size: true, centred: true, inside: true });
  });

  it("rounds a video's still, which arrives after the page is drawn", async () => {
    // A video on the web is drawn as a widescreen placeholder, made without the network.
    const { canvas } = await draw("text-image", "# A talk\n\n- Watch this\n\n::: figure\n![A talk](https://www.youtube.com/watch?v=abc123)\n:::\n", { from: rounded() });
    const picture = box(canvas, "figure").querySelector("img");
    if (picture === null) throw new Error("no still drawn");
    expect(picture.dataset.shape).toBe("");
    expect(getComputedStyle(picture).borderTopLeftRadius).toBe("24px");
    expect(fitted(canvas, picture.naturalWidth, picture.naturalHeight)).toEqual({ size: true, centred: true, inside: true });
  });

  it("rounds a picture that bleeds to the slide's edges, filling the slide", async () => {
    const theme = readTestTheme("[layout.full-image.box.figure]", "radius = 24");
    const { canvas } = await draw("full-image", "::: figure\n![A membrane](membrane.png)\n:::\n", { from: theme, pictureUrl: () => photo(1600, 900) });
    const picture = box(canvas, "figure").querySelector("img");
    expect(rectOn(canvas, picture)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(getComputedStyle(picture ?? document.body).borderTopLeftRadius).toBe("24px");
  });

  it("keeps the picture at its own shape on a stacked handout sheet, no taller than half the sheet", async () => {
    const theme = readTestTheme("[set.paper.layout.text-image.box.figure]", "radius = 8");
    for (const [width, height] of [
      [1600, 900],
      [600, 1200],
    ] as const) {
      const { canvas } = await draw("text-image", FIGURE, { set: "paper", from: theme, pictureUrl: () => photo(width, height) });
      await asBlock(canvas);
      const picture = rectOn(canvas, box(canvas, "figure").querySelector("img"));
      const room = rectOn(canvas, box(canvas, "figure"));
      const half = (PAPER.height - canvas.frame.safeArea.top - canvas.frame.safeArea.bottom) / 2;
      expect(picture.width / picture.height, `${width} by ${height}`).toBeCloseTo(width / height, 2);
      expect(picture.height).toBeLessThanOrEqual(half + 0.5);
      expect(picture.width).toBeLessThanOrEqual(room.width + 0.5);
      // As large as those two allow: the full width, or half the sheet's height.
      expect(Math.max(picture.width / room.width, picture.height / half)).toBeCloseTo(1, 2);
    }
  });

  it("draws a rounded picture", async () => {
    const { canvas } = await draw("text-image", FIGURE, { from: rounded(), pictureUrl: () => photo(600, 1200) });
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("figure-rounded");
  });
});

describe("inline code", () => {
  const MONO = '"Atkinson Hyperlegible Mono"';
  const SENTENCE = "# Naming files\n\nCall it `project_final_v3_really_final.c` and nobody will know which one is final.\n\n```\ncc project.c\n```\n";
  const inline = (canvas: DrawnCanvas, name = "body"): HTMLElement => {
    const code = box(canvas, name).querySelector<HTMLElement>(":not(pre) > code");
    if (code === null) throw new Error("no inline code drawn");
    return code;
  };

  it("draws code inside a sentence in the code role's font, at the size of the text around it", async () => {
    const { canvas, plan } = await draw("title-body", SENTENCE);
    expect(plan.problems).toEqual([]);
    const code = inline(canvas);
    const paragraph = code.closest<HTMLElement>("[data-item]");
    expect(getComputedStyle(code).fontFamily).toBe(MONO);
    expect(getComputedStyle(code).fontSize).toBe(getComputedStyle(paragraph ?? document.body).fontSize);
    expect(getComputedStyle(code).whiteSpace).toBe("normal");
    // No tint unless the theme asks for one.
    expect(getComputedStyle(code).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("leaves code blocks as they were: the code style, on its panel, lines kept", async () => {
    const { canvas } = await draw("title-body", SENTENCE);
    const block = box(canvas, "body").querySelector<HTMLElement>('[data-kind="code"]');
    const code = block?.querySelector("pre code");
    if (block === null || code === null || code === undefined) throw new Error("no code block drawn");
    expect(getComputedStyle(block)).toMatchObject({ fontFamily: MONO, fontSize: "28px", backgroundColor: rgb("#F6EEDC") });
    expect(getComputedStyle(code).whiteSpace).toBe("pre");
    expect(getComputedStyle(code).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("wraps a name too long for its box rather than letting it run past the edge", async () => {
    const long = `# Files\n\n::: c1\n### The final one\n\`${"project_final_v3_really_final_".repeat(3)}.c\` is the one.\n:::\n`;
    const { canvas } = await draw("cards", long);
    const card = box(canvas, "c1");
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
    const code = inline(canvas, "c1");
    expect(code.getClientRects().length).toBeGreaterThan(1);
  });

  it("draws inline code in a title in the code font too, kept whole as a title's words are", async () => {
    const { canvas } = await draw("title-body", "# Searching with `grep`\n\n- A point\n");
    const code = box(canvas, "title").querySelector<HTMLElement>("code");
    expect(getComputedStyle(code ?? document.body).fontFamily).toBe(MONO);
    expect(getComputedStyle(code ?? document.body).overflowWrap).toBe("normal");
  });

  it("puts a light wash of the code panel's colour behind inline code when the theme asks", async () => {
    // Written for the dark look only, as a look can change any style property.
    const { canvas } = await draw("title-body-dark", SENTENCE, { from: readTestTheme("[look.dark.role.code]", "inline-tint = 0.5") });
    const back = getComputedStyle(inline(canvas)).backgroundColor;
    expect(back).not.toBe("rgba(0, 0, 0, 0)");
    // The dark look's own code panel colour, half strength.
    expect(back).toMatch(/^color\(srgb|^rgba\(/);
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("inline-code-tint-dark");
  });

  it("fails loudly, as for any font, when the code font has not been loaded", async () => {
    const resolved = resolvePageType(theme, "presentation", "title-body", presentation).value;
    const layout = presentation["title-body"];
    if (resolved === undefined || layout === undefined) throw new Error("no title-body");
    const canvas = themedCanvas(document, layout, resolved);
    document.body.append(canvas.canvas);
    drawn.push(canvas.canvas);
    const styles = pageStylesOf(resolved, layout);
    const missing: PageStyles = { ...styles, flow: { ...styles.flow, body: { ...styles.flow.body, codeFont: "Not A Loaded Mono" } } };
    await expect(fitPage(canvas, readPage(SENTENCE), missing)).rejects.toThrow('Font "Not A Loaded Mono" has not been loaded into the page.');
  });

  it("draws inline code", async () => {
    const { canvas } = await draw("title-body", SENTENCE);
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("inline-code");
  });
});

describe("space before a heading", () => {
  const spaced = (amount: number): Theme => readTestTheme("[role.body.heading]", `space-before = ${amount}`);
  const TAKEAWAY = "# Osmosis\n\nWater follows the solutes, from where there are few to where there are many.\n\n#### The takeaway\n\nWater moves; solutes stay.\n";
  const headings = (element: HTMLElement): HTMLElement[] => [...element.querySelectorAll<HTMLElement>('[data-kind="heading"]')];

  /** Each screen's drawn text height against the height the split worked it out to be. */
  async function measuredAndDrawn(from: Theme, content: string): Promise<{ drawn: number; measured: number; margins: string[]; startsWithHeading: boolean }[]> {
    const { canvas, resolved, plan } = await draw("title-body", content, { from });
    const layout = presentation[resolved.layout];
    if (layout === undefined) throw new Error("no title-body layout");
    const styles = pageStylesOf(resolved, layout);
    const page = readPage(`---\ntype: title-body\n---\n${content}`);
    return plan.screens.map((_, index) => {
      drawScreen(canvas, page, styles, plan, index);
      const flow = box(canvas, "body").querySelector<HTMLElement>("[data-burfdeck='flow']");
      return {
        drawn: flow?.getBoundingClientRect().height ?? 0,
        measured: (plan.fullness[index] ?? 0) * plan.boxHeight,
        margins: headings(box(canvas, "body")).map((heading) => getComputedStyle(heading).marginTop),
        startsWithHeading: flow?.querySelector("[data-item]")?.getAttribute("data-kind") === "heading",
      };
    });
  }

  it("adds the theme's space above a heading that follows a paragraph, as a fraction of the text's size", async () => {
    const { canvas, plan } = await draw("title-body", TAKEAWAY, { from: spaced(0.8) });
    const [heading] = headings(box(canvas, "body"));
    const size = [35, 30, 25][plan.bodyStep] ?? 0;
    expect(parseFloat(getComputedStyle(heading ?? document.body).marginTop)).toBeCloseTo(size * 0.8, 1);
  });

  it("adds none to a heading at the top of its box, such as a card's", async () => {
    // The body role's heading, which each card's own heading table is laid over.
    const { canvas } = await draw("cards", CARDS, { from: spaced(1) });
    expect(getComputedStyle(headings(box(canvas, "c1"))[0] ?? document.body).marginTop).toBe("0px");
  });

  it("adds none without the field, as before", async () => {
    const { canvas } = await draw("title-body", TAKEAWAY);
    expect(getComputedStyle(headings(box(canvas, "body"))[0] ?? document.body).marginTop).toBe("0px");
  });

  it("is measured as it is drawn, on a page that fits", async () => {
    const screens = await measuredAndDrawn(spaced(1.5), TAKEAWAY);
    expect(screens).toHaveLength(1);
    expect(screens[0]?.drawn).toBeCloseTo(screens[0]?.measured ?? 0, 1);
  });

  it("is measured as it is drawn on every screen of a page that spills, and left off a heading that starts a screen", async () => {
    // Sections of a heading and one long paragraph, too many for one screen. A heading stays with
    // the text after it (it may not end a screen), so every screen starts with a heading, and every
    // later screen's first heading is drawn without its space.
    const section = (n: number): string => `#### Part ${n}\n\n${Array.from({ length: 4 }, () => `Part ${n} goes on for a while, so that it takes a few lines.`).join(" ")}`;
    const long = `# Many parts\n\n${[1, 2, 3, 4, 5, 6].map(section).join("\n\n")}\n`;
    const screens = await measuredAndDrawn(spaced(1.5), long);
    expect(screens.length).toBeGreaterThan(1);
    // To within a fraction of a pixel: Chromium places things on a grid of 1/64 of a pixel, and the
    // theme's gap between items (0.57 of the size) is not a whole number of those, so the sum of the
    // measured gaps drifts from the drawn ones by a few 64ths over a screen. A space left out of the
    // count, or drawn where it was not counted, would be 52 pixels.
    for (const [index, screen] of screens.entries()) {
      expect(Math.abs(screen.drawn - screen.measured), `screen ${index + 1}`).toBeLessThan(0.25);
    }
    // A later screen that starts with a heading draws it with no space above; every other heading
    // has its space. At least one later screen starts with one here.
    expect(screens.slice(1).some((screen) => screen.startsWithHeading)).toBe(true);
    for (const [index, screen] of screens.entries()) {
      const [first, ...rest] = screen.margins;
      if (screen.startsWithHeading) expect(first, `screen ${index + 1}`).toBe("0px");
      for (const margin of screen.startsWithHeading ? rest : screen.margins) expect(parseFloat(margin), `screen ${index + 1}`).toBeGreaterThan(0);
    }
  });

  it("draws a takeaway heading with space above it", async () => {
    const { canvas } = await draw("title-body", TAKEAWAY, { from: spaced(0.8) });
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("heading-space-before");
  });

  it("takes room, so a page that just fits without it steps down or spills with it", async () => {
    const parts = `# Parts\n\n${[1, 2, 3, 4].map((n) => `#### Part ${n}\n\nOne line of part ${n}.`).join("\n\n")}\n`;
    const plain = await draw("title-body", parts);
    const roomy = await draw("title-body", parts, { from: spaced(4) });
    const height = (plan: PagePlan): number => (plan.fullness[0] ?? 0) * plan.boxHeight;
    // Three headings follow other text, each with four times the text's size above it.
    if (roomy.plan.bodyStep === plain.plan.bodyStep && roomy.plan.screens.length === plain.plan.screens.length) {
      expect(height(roomy.plan) - height(plain.plan)).toBeCloseTo(3 * 4 * ([35, 30, 25][plain.plan.bodyStep] ?? 0), 0);
    } else {
      expect(roomy.plan.bodyStep > plain.plan.bodyStep || roomy.plan.screens.length > plain.plan.screens.length).toBe(true);
    }
  });
});

describe("pictures", () => {
  for (const [name, pageType, content, set] of [
    ["panels-bullets", "title-body", BULLETS, "presentation"],
    ["panels-bullets-dark", "title-body-dark", BULLETS, "presentation"],
    ["numbers", "title-body", NUMBERS, "presentation"],
    ["cards", "cards", CARDS, "presentation"],
    ["cards-dark", "cards-dark", CARDS, "presentation"],
    ["paper-panels-bullets", "title-body", BULLETS, "paper"],
    ["paper-numbers", "title-body", NUMBERS, "paper"],
    ["paper-cards", "cards", CARDS, "paper"],
  ] as const) {
    it(`draws ${name}`, async () => {
      const { canvas } = await draw(pageType, content, { set });
      await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot(name);
    });
  }
});
