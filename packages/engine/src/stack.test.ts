// Screens drawn as blocks, for a layout set that stacks its screens down each sheet at their own
// height (issue 127, under the stacked handouts of issue 126). In Chromium, with the burfdeck
// theme's paper set from the sample project, told to stack: the sample's own set.toml does not
// stack yet (issue 129), so these tests pass `stack` themselves.
import { readLayout, readPage, readTheme, resolvePageType, type Layout, type ResolvedPageType, type Theme } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import phoneFullImageToml from "../../../examples/layouts/phone/full-image.toml?raw";
import fullImageToml from "../../../examples/layouts/paper/full-image.toml?raw";
import textImageToml from "../../../examples/layouts/paper/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/paper/title-body.toml?raw";
import titleToml from "../../../examples/layouts/paper/title.toml?raw";
import noneSvg from "../../../examples/themes/burfdeck/backgrounds/none.svg?raw";
import themeToml from "../../../examples/themes/burfdeck/theme.toml?raw";
import { asBlock, BLOCK_PICTURE_LEAST, BLOCK_PICTURE_SHARE, drawScreen, fitBlock, fitPage, loadThemeFonts, pageStylesOf, takesWholeSheet, themedCanvas, type DrawnCanvas, type PageOptions, type PagePlan } from "./index.js";

const A4 = { width: 794, height: 1123 };
const LAYOUT_FILES: Record<string, string> = { title: titleToml, "title-body": titleBodyToml, "text-image": textImageToml, "full-image": fullImageToml };

let theme: Theme;
const layouts: Record<string, Layout> = {};

beforeAll(async () => {
  const read = readTheme(themeToml, "theme.toml");
  if (read.value === undefined) throw new Error(`The theme did not read: ${read.problems.map((problem) => problem.message).join(" ")}`);
  theme = read.value;
  for (const [name, text] of Object.entries(LAYOUT_FILES)) {
    const layout = readLayout(text, `${name}.toml`, name).value;
    if (layout === undefined) throw new Error(`${name} did not read`);
    layouts[name] = layout;
  }
  await loadThemeFonts(document, theme.fonts, `${location.origin}/examples/themes/burfdeck/`);
  // An A4 sheet is 1123 tall, more than the tests' usual window.
  await browserPage.viewport(1920, 1200);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

const NOTES = "::: notes\nAsk who has seen a cell under a microscope.\n:::\n";
const SHORT = `# Why cells need membranes\n\n- Keeps the inside in\n- Controls what crosses, and how fast\n\n${NOTES}`;
/** A title-body page of `count` bullets. */
const bullets = (count: number): string =>
  `# Why cells need membranes\n\n${Array.from({ length: count }, (_, index) => `- Point ${index + 1}: the membrane keeps one chemistry inside and another outside`).join("\n")}\n`;

/** A picture 100 wide and 400 tall, drawn here, for a picture taller than half a sheet. */
function tallPicture(): string {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: 100, height: 400 });
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#2f5bff";
    context.fillRect(0, 0, 100, 400);
  }
  return canvas.toDataURL("image/png");
}

/** A page of `pageType` on paper, fitted, stacking or not; `layout` replaces its layout when given. */
async function fit(pageType: string, text: string, stack: boolean, options: { picture?: string; layout?: Layout; blockRoom?: number } = {}): Promise<{ canvas: DrawnCanvas; plan: PagePlan; resolved: ResolvedPageType; pageOptions: PageOptions; styles: ReturnType<typeof pageStylesOf>; page: ReturnType<typeof readPage> }> {
  const resolved = resolvePageType(theme, "paper", pageType, layouts).value;
  if (resolved === undefined) throw new Error(`${pageType} did not resolve on paper`);
  const layout = options.layout ?? layouts[resolved.layout];
  if (layout === undefined) throw new Error(`no ${resolved.layout} layout`);
  const page = readPage(`---\ntype: ${pageType}\n---\n${text}`);
  const background = resolved.background === "backgrounds/none.svg" ? noneSvg : undefined;
  const canvas = themedCanvas(document, layout, resolved, background, A4);
  document.body.style.margin = "0";
  document.body.append(canvas.canvas);
  drawn.push(canvas.canvas);
  const styles = pageStylesOf(resolved, layout);
  const picture = options.picture;
  const pageOptions: PageOptions = { ...(picture === undefined ? {} : { pictureUrl: () => picture }), ...(stack ? { stack: true } : {}), ...(options.blockRoom === undefined ? {} : { blockRoom: options.blockRoom }) };
  return { canvas, plan: await fitPage(canvas, page, styles, pageOptions), resolved, pageOptions, styles, page };
}

describe("a page on a layout set that stacks", () => {
  it("gives each screen's height as a block, far shorter than the sheet for a short page", async () => {
    const { plan } = await fit("title-body", SHORT, true);
    expect(plan.heights).toHaveLength(1);
    const height = plan.heights?.[0] ?? 0;
    expect(height).toBeGreaterThan(100);
    expect(height).toBeLessThan(A4.height / 3);
  });

  it("gives no heights on a set that does not stack, and fits as before", async () => {
    const stacked = await fit("title-body", SHORT, true);
    drawn.splice(0).forEach((element) => element.remove());
    const sheet = await fit("title-body", SHORT, false);
    expect(sheet.plan.heights).toBeUndefined();
    expect({ ...stacked.plan, heights: undefined }).toEqual({ ...sheet.plan, heights: undefined });
  });

  it("is only as tall as its content: the notes sit under the text, not at the foot of the sheet", async () => {
    const { canvas, page, styles, plan, pageOptions } = await fit("title-body", SHORT, true);
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    const height = await asBlock(canvas);
    expect(height).toBe(plan.heights?.[0]);
    expect(canvas.canvas.offsetHeight).toBe(height);
    const body = canvas.boxes.body?.getBoundingClientRect();
    const notes = canvas.boxes.notes?.getBoundingClientRect();
    // The layout's gap between the two, and nothing more.
    expect((notes?.top ?? 0) - (body?.bottom ?? 0)).toBeLessThan(40);
    expect(notes?.bottom ?? 0).toBeLessThanOrEqual(height + 0.5);
  });

  it("is drawn on the whole sheet again when a screen is drawn after it was a block", async () => {
    const { canvas, page, styles, plan, pageOptions } = await fit("title-body", SHORT, true);
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    await asBlock(canvas);
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    expect(canvas.canvas.offsetHeight).toBe(A4.height);
    expect(canvas.canvas.dataset.block).toBeUndefined();
  });

  it("keeps the body at its first size, and spills a page that would have shrunk to fit a sheet", async () => {
    // The fewest bullets that, on a sheet of its own, fit only by shrinking.
    let count = 10;
    let sheet: PagePlan | undefined;
    for (; count < 80; count++) {
      sheet = (await fit("title-body", bullets(count), false)).plan;
      drawn.splice(0).forEach((element) => element.remove());
      if (sheet.bodyStep > 0) break;
    }
    expect(sheet?.bodyStep).toBeGreaterThan(0);
    expect(sheet?.screens).toHaveLength(1);
    const { plan } = await fit("title-body", bullets(count), true);
    expect(plan.bodyStep).toBe(0);
    expect(plan.screens).toHaveLength(2);
    expect(plan.heights).toHaveLength(2);
    for (const height of plan.heights ?? []) expect(height).toBeLessThanOrEqual(A4.height);
  });

  it("still draws a code block too wide for the sheet at a smaller code size, before wrapping it (issue 151)", async () => {
    // Stacking keeps the body at its first size, so a page spills rather than shrinks. Width is
    // another matter: a block a little too wide steps down through the code sizes, as it does
    // anywhere else, rather than wrapping at the first size.
    const short = await fit("title-body", "# Code\n\n```\nrun();\n```\n", true);
    const element = short.canvas.boxes.body?.querySelector<HTMLElement>("[data-kind='code']");
    const code = short.styles.flow.code;
    if (element === null || element === undefined || code === undefined) throw new Error("no code");
    // Measured on the drawn block itself, with a line of "x"s in place of its one line.
    const line = element.querySelector<HTMLElement>("[data-line]");
    if (line === null) throw new Error("no line of code");
    const tooWideAt = (count: number, size: number): boolean => {
      line.textContent = "x".repeat(count);
      element.style.fontSize = `${size}px`;
      return element.scrollWidth > element.clientWidth + 0.5;
    };
    // The fewest "x"s too wide at the first code size, and the first smaller size they fit at.
    // That is not always the next one: Chromium on Linux draws each character a whole number of
    // pixels wide, so the paper's mono font is 8 pixels a character at both 13 and 12.
    const [first = 0] = code.sizes;
    let count = 1;
    while (!tooWideAt(count, first)) count++;
    const fitsAt = code.sizes.findIndex((size) => !tooWideAt(count, size));
    expect(fitsAt).toBeGreaterThan(0);
    drawn.splice(0).forEach((each) => each.remove());

    const wide = await fit("title-body", `# Code\n\n\`\`\`\n${"x".repeat(count)}\n\`\`\`\n`, true);
    expect(wide.plan.code).toEqual({ 0: { step: fitsAt, wrapped: false } });
    expect(wide.plan.problems).toEqual([]);
  });

  it("draws a picture in its own box at its own shape, no taller than half the sheet", async () => {
    const text = "# A tall picture\n\n- One point beside it\n\n::: figure\n![Tall](tall.png)\n:::\n\n::: caption\nA tall picture\n:::\n";
    const { canvas, page, styles, plan, pageOptions } = await fit("text-image", text, true, { picture: tallPicture() });
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    const height = await asBlock(canvas);
    // The layout shares its rows out one to three. Left as they were, a grid of no set height keeps
    // that proportion, and this block came out 2035 pixels, taller than the sheet; sized to their
    // content it is about 600.
    expect(height).toBeLessThan(A4.height * 0.6);
    const picture = canvas.boxes.figure?.querySelector("img")?.getBoundingClientRect();
    const inner = A4.height - (canvas.frame.safeArea.top + canvas.frame.safeArea.bottom);
    expect(picture?.height ?? 0).toBeCloseTo(inner * BLOCK_PICTURE_SHARE, 0);
    // The caption sits under the picture, not far below it.
    const caption = canvas.boxes.caption?.getBoundingClientRect();
    expect((caption?.top ?? 0) - (picture?.bottom ?? 0)).toBeLessThan(40);
  });

  // Issue 212: a portrait book cover with 19 lines of notes was a block taller than a sheet, and its
  // last lines of notes were printed over the sheet's footer.
  /** A page with the tall picture and `lines` lines of notes. */
  const tallWithNotes = (lines: number): string =>
    `# A tall picture\n\n- One point beside it\n\n::: figure\n![Tall](tall.png)\n:::\n\n::: notes\n${Array.from({ length: lines }, (_, index) => `- Note ${index + 1}: what to say about the picture, at some length`).join("\n")}\n:::\n`;
  /** The room in a sheet's safe area, less about what a header line above a block takes. */
  const roomFor = (canvas: DrawnCanvas): number => A4.height - canvas.frame.safeArea.top - canvas.frame.safeArea.bottom - 40;

  it("draws the picture smaller when the page with its notes would be taller than the room on a sheet, and says so", async () => {
    const probe = await fit("text-image", tallWithNotes(19), true, { picture: tallPicture() });
    const room = roomFor(probe.canvas);
    // Without a room to keep to, the block runs past it: this is the page that overran the footer.
    expect(probe.plan.heights?.[0] ?? 0).toBeGreaterThan(room);
    drawn.splice(0).forEach((element) => element.remove());

    const { canvas, plan, page, styles, pageOptions } = await fit("text-image", tallWithNotes(19), true, { picture: tallPicture(), blockRoom: room });
    expect(plan.heights?.[0] ?? Infinity).toBeLessThanOrEqual(room);
    expect(plan.problems.map((problem) => problem.code)).toEqual(["picture-scaled"]);
    expect(plan.problems[0]?.message).toMatch(/drawn at \d+% of it, to keep the page on one sheet/);
    // Drawn again as the handout draws it, the block is that height, with every line of notes in it.
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    const block = await fitBlock(canvas, room);
    expect(block.height).toBe(plan.heights?.[0]);
    expect(block.cut).toBeUndefined();
    const inner = A4.height - (canvas.frame.safeArea.top + canvas.frame.safeArea.bottom);
    const picture = canvas.boxes.figure?.querySelector("img")?.getBoundingClientRect().height ?? 0;
    expect(picture).toBeLessThan(inner * BLOCK_PICTURE_SHARE - 1);
    expect(picture).toBeGreaterThanOrEqual(inner * BLOCK_PICTURE_LEAST - 1);
    expect(canvas.boxes.notes?.getBoundingClientRect().bottom ?? Infinity).toBeLessThanOrEqual(block.height + 0.5);
  });

  it("cuts a page too tall for a sheet even with its picture at its smallest, and says so, rather than drawing past the room", async () => {
    const probe = await fit("text-image", tallWithNotes(40), true, { picture: tallPicture() });
    const room = roomFor(probe.canvas);
    drawn.splice(0).forEach((element) => element.remove());
    const { plan } = await fit("text-image", tallWithNotes(40), true, { picture: tallPicture(), blockRoom: room });
    expect(plan.heights?.[0]).toBe(Math.floor(room));
    expect(plan.problems.map((problem) => problem.code)).toContain("page-cut");
  });

  it("continues a text page that fills its whole sheet on another, rather than cutting it, when the header line leaves it too little room", async () => {
    // The fewest bullets that fit on a whole sheet as one screen, but make a block taller than the
    // room a block has under its header line. Before, such a page's last line was printed on the
    // footer's rule.
    let found: { count: number; room: number } | undefined;
    for (let count = 10; count < 60 && found === undefined; count++) {
      const { canvas, plan } = await fit("title-body", bullets(count), true);
      const room = roomFor(canvas);
      if (plan.screens.length === 1 && (plan.heights?.[0] ?? 0) > room) found = { count, room };
      drawn.splice(0).forEach((element) => element.remove());
    }
    if (found === undefined) throw new Error("no page fills a whole sheet but not the room under its header line");
    const { plan } = await fit("title-body", bullets(found.count), true, { blockRoom: found.room });
    expect(plan.screens).toHaveLength(2);
    for (const height of plan.heights ?? []) expect(height).toBeLessThanOrEqual(found.room);
    expect(plan.problems).toEqual([]);
  });

  it("trims blank space past the room at a block's foot without calling the page cut", async () => {
    // A layout that ends in an empty row, as paper's cards do: as a block, the gap before that row
    // is blank paper under the notes.
    const layout = readLayout(['areas = """', "title", "body", "notes", ".", '"""', 'rows = "auto 1fr auto 1fr"', "[box.body]", "flows = true", ""].join("\n"), "t.toml", "title-body").value;
    if (layout === undefined) throw new Error("the layout did not read");
    const { canvas, plan, page, styles, pageOptions } = await fit("title-body", SHORT, true, { layout });
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    const height = await asBlock(canvas);
    const notes = canvas.boxes.notes?.getBoundingClientRect().bottom ?? 0;
    const content = Math.ceil(notes - canvas.canvas.getBoundingClientRect().top);
    expect(height).toBeGreaterThan(content + 1);
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    const block = await fitBlock(canvas, content + 1);
    expect(block).toEqual({ height: content + 1 });
  });

  it("leaves a block that fits the room as it was", async () => {
    const text = "# A tall picture\n\n- One point beside it\n\n::: figure\n![Tall](tall.png)\n:::\n\n::: caption\nA tall picture\n:::\n";
    const free = await fit("text-image", text, true, { picture: tallPicture() });
    const room = roomFor(free.canvas);
    drawn.splice(0).forEach((element) => element.remove());
    const kept = await fit("text-image", text, true, { picture: tallPicture(), blockRoom: room });
    expect(kept.plan.heights).toEqual(free.plan.heights);
    expect(kept.plan.problems).toEqual([]);
  });

  it("gives a layout that takes a whole sheet the whole sheet's height", async () => {
    const title = layouts.title;
    if (title === undefined) throw new Error("no title layout");
    const { plan } = await fit("title", "# Cell Biology 1: Membranes\n", true, { layout: { ...title, wholeSheet: true } });
    expect(plan.heights).toEqual([A4.height]);
  });

  it("draws a block as a short page on paper", async () => {
    const { canvas, page, styles, plan, pageOptions } = await fit("title-body", SHORT, true);
    drawScreen(canvas, page, styles, plan, 0, pageOptions);
    await asBlock(canvas);
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("block-title-body");
  });
});

describe("which layouts take a whole sheet when stacking", () => {
  it("those that say so, and those with a box placed against the sheet's edges", () => {
    const phoneFullImage = readLayout(phoneFullImageToml, "full-image.toml", "full-image").value;
    const titleBody = layouts["title-body"];
    if (phoneFullImage === undefined || titleBody === undefined) throw new Error("a layout did not read");
    // The phone's full picture bleeds to the edges, with its caption over it.
    expect(takesWholeSheet(phoneFullImage)).toBe(true);
    expect(takesWholeSheet(titleBody)).toBe(false);
    expect(takesWholeSheet({ ...titleBody, wholeSheet: true })).toBe(true);
  });
});
