// Stacking a handout's screens down its sheets (issue 128): the rule that puts blocks on sheets,
// and a sheet drawn in Chromium from two pages of the burfdeck theme's paper set, told to stack.
// A page in a look with other paper, such as dark, sits on a rounded panel inside the margins
// rather than a band across the whole sheet (issue 142).
import { readLayout, readPage, readTheme, resolvePageType, type Layout, type Theme } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import quoteToml from "../../../examples/layouts/paper/quote.toml?raw";
import phoneTitleBodyToml from "../../../examples/layouts/phone/title-body.toml?raw";
import titleBodyToml from "../../../examples/layouts/paper/title-body.toml?raw";
import deckMark from "../../../examples/themes/burfdeck/backgrounds/deck-mark.svg?raw";
import themeToml from "../../../examples/themes/burfdeck/theme.toml?raw";
import {
  asBlock,
  blockLabelLookOf,
  blockPanelLookOf,
  drawBlock,
  drawScreen,
  drawSheet,
  fitPage,
  footerLookOf,
  headerLookOf,
  loadThemeFonts,
  onPanel,
  pageStylesOf,
  stackedHeight,
  stackSheets,
  themedCanvas,
  type SheetBlock,
} from "./index.js";

describe("stacking blocks on sheets", () => {
  const block = (height: number) => ({ height, whole: false });

  it("puts blocks down a sheet in order, and starts the next sheet when one does not fit", () => {
    // Room for 1000: 400 + 24 + 400 fits; another 400 does not.
    expect(stackSheets([block(400), block(400), block(400)], 1000, 24)).toEqual([[0, 1], [2]]);
  });

  it("counts the gap between blocks, but not before the first", () => {
    expect(stackSheets([block(500), block(476)], 1000, 24)).toEqual([[0, 1]]);
    expect(stackSheets([block(500), block(477)], 1000, 24)).toEqual([[0], [1]]);
    expect(stackSheets([block(1000)], 1000, 24)).toEqual([[0]]);
  });

  it("gives a whole-sheet screen a sheet of its own, closing the sheet before it", () => {
    // Short enough to share a sheet, were it not whole-sheet.
    expect(stackSheets([block(100), { height: 300, whole: true }, block(100), block(100)], 1000, 24)).toEqual([[0], [1], [2, 3]]);
  });

  it("keeps the deck's order rather than filling a gap with a later block", () => {
    // The third block would fit beside the first, but the second comes first.
    expect(stackSheets([block(600), block(600), block(100)], 1000, 24)).toEqual([[0], [1, 2]]);
  });

  it("puts a block taller than a sheet on a sheet of its own rather than losing it", () => {
    expect(stackSheets([block(100), block(1200), block(100)], 1000, 24)).toEqual([[0], [1], [2]]);
  });
});

describe("a sheet, drawn", () => {
  const A4 = { width: 794, height: 1123 };
  let theme: Theme;
  let layout: Layout;
  let layouts: Record<string, Layout>;
  beforeAll(async () => {
    const read = readTheme(themeToml, "theme.toml").value;
    const titleBody = readLayout(titleBodyToml, "title-body.toml", "title-body").value;
    const quote = readLayout(quoteToml, "quote.toml", "quote").value;
    if (read === undefined || titleBody === undefined || quote === undefined) throw new Error("The theme or layout did not read.");
    theme = read;
    layout = titleBody;
    layouts = { "title-body": titleBody, quote };
    await loadThemeFonts(document, theme.fonts, `${location.origin}/examples/themes/burfdeck/`);
    await browserPage.viewport(1920, 1200);
  });
  const drawn: HTMLElement[] = [];
  afterEach(() => {
    for (const element of drawn.splice(0)) element.remove();
  });

  /** A page on paper, of page type `type` (title-body unless named), fitted for a set that stacks, drawn as its block. */
  async function blockOf(text: string, label: string, type = "title-body"): Promise<SheetBlock> {
    const resolved = resolvePageType(theme, "paper", type, layouts).value;
    const layout = layouts[theme.pageTypes[type]?.layout ?? ""];
    if (resolved === undefined || layout === undefined) throw new Error(`${type} did not resolve on paper`);
    const canvas = themedCanvas(document, layout, resolved, undefined, A4);
    document.body.append(canvas.canvas);
    drawn.push(canvas.canvas);
    const page = readPage(text);
    const styles = pageStylesOf(resolved, layout);
    const plan = await fitPage(canvas, page, styles, { stack: true });
    drawScreen(canvas, page, styles, plan, 0, { stack: true });
    return { canvas, height: await asBlock(canvas), label };
  }

  it("stacks its blocks under their labels and rules, with the footer numbering the sheet", async () => {
    const first = await blockOf("# Why cells need membranes\n\n- Keeps the inside in\n- Controls what crosses, and how fast\n\n::: notes\nAsk who has seen a cell.\n:::\n", "Slide 4");
    const second = await blockOf("# Passive and active transport\n\n- Diffusion: down the gradient, no energy\n- Pumps: against the gradient, using ATP\n", "Slide 5");
    const resolved = resolvePageType(theme, "paper", "title-body", { "title-body": layout }).value;
    const footer = resolved === undefined ? undefined : footerLookOf(resolved, deckMark);
    if (footer === undefined || resolved === undefined) throw new Error("no footer look");
    const sheet = drawSheet(document, first.canvas.frame, [first, second], { header: blockLabelLookOf(resolved, footer), footer, background: resolved.palette.bg, palette: resolved.palette }, "BIO 101", 3);
    document.body.style.margin = "0";
    document.body.prepend(sheet);
    drawn.push(sheet);
    expect([sheet.offsetWidth, sheet.offsetHeight]).toEqual([A4.width, A4.height]);
    expect([...sheet.querySelectorAll("[data-burfdeck='block-label']")].map((label) => label.textContent)).toEqual(["Slide 4", "Slide 5"]);
    expect(sheet.querySelector("[data-footer='number']")?.textContent).toBe("3");
    // The second block starts below the first, with its header between them.
    const one = first.canvas.canvas.getBoundingClientRect();
    const two = second.canvas.canvas.getBoundingClientRect();
    expect(two.top).toBeGreaterThan(one.bottom);
    // The label in the theme's [set.paper.block-label]: capitals, spaced out, in the muted colour.
    const label = sheet.querySelector<HTMLElement>("[data-burfdeck='block-label']");
    if (label === null) throw new Error("no label");
    const style = getComputedStyle(label);
    expect(style.textTransform).toBe("uppercase");
    expect(style.fontWeight).toBe("700");
    expect(Number.parseFloat(style.letterSpacing)).toBeCloseTo(0.082 * 11, 1);
    expect(style.color).toBe("rgb(90, 83, 80)");
    // The footer's mark in the palette's accent, as on a whole sheet; without the sheet's palette
    // it came out black.
    const markPart = sheet.querySelector("[data-footer='mark'] rect");
    if (markPart === null) throw new Error("no mark");
    expect(getComputedStyle(markPart).fill).toBe("rgb(47, 91, 255)");
    await expect.element(browserPage.elementLocator(sheet)).toMatchScreenshot("sheet-two-blocks");
  });

  it("draws one block on a strip of its own, as the window shows the page on show", async () => {
    const block = await blockOf("# Why cells need membranes\n\n- Keeps the inside in\n- Controls what crosses, and how fast\n", "Slide 4, continued");
    const resolved = resolvePageType(theme, "paper", "title-body", { "title-body": layout }).value;
    const footer = resolved === undefined ? undefined : footerLookOf(resolved, undefined);
    if (footer === undefined || resolved === undefined) throw new Error("no footer look");
    const header = blockLabelLookOf(resolved, footer);
    const strip = drawBlock(document, block.canvas.frame, block, { header, background: resolved.palette.bg });
    document.body.style.margin = "0";
    document.body.prepend(strip);
    drawn.push(strip);
    // The sheet's width; the sheet's gap above and below, then the label's line, half a gap, and
    // the block: 24 + 14 + 12 + the block + 24.
    expect(strip.dataset.burfdeck).toBe("canvas");
    expect([strip.offsetWidth, strip.offsetHeight]).toEqual([A4.width, 24 + 14 + 12 + block.height + 24]);
    expect(strip.querySelector("[data-burfdeck='block-label']")?.textContent).toBe("Slide 4, continued");
    expect(block.canvas.canvas.parentElement).toBe(strip);
    expect(block.canvas.canvas.getBoundingClientRect().top - strip.getBoundingClientRect().top).toBe(24 + 14 + 12);
    await expect.element(browserPage.elementLocator(strip)).toMatchScreenshot("block-strip");
  });

  /** The sheet's own look, as the app gives it (sheetLookOf): the default look's title-body on paper. */
  function sheetLook() {
    const resolved = resolvePageType(theme, "paper", "title-body", layouts).value;
    const footer = resolved === undefined ? undefined : footerLookOf(resolved, deckMark);
    if (footer === undefined || resolved === undefined) throw new Error("no footer look");
    return { header: blockLabelLookOf(resolved, footer), footer, background: resolved.palette.bg, panel: blockPanelLookOf(resolved), palette: resolved.palette };
  }

  it("puts a dark page and a dark quote on rounded panels inside the margins, between ordinary pages left as they were", async () => {
    const one = await blockOf("# Why cells need membranes\n\n- Keeps the inside in\n- Controls what crosses\n", "Slide 4");
    const dark = await blockOf("# What crosses on its own\n\n- Oxygen and carbon dioxide\n- Water, slowly\n", "Slide 5", "title-body-dark");
    const two = await blockOf("# Passive and active transport\n\n- Diffusion: down the gradient\n- Pumps: against it, using ATP\n", "Slide 6");
    const quote = await blockOf("::: quote\nThe membrane is not a wall. It is a border crossing.\n:::\n\n::: caption\nFrom the lecture notes\n:::\n", "Slide 7", "quote-dark");
    const look = sheetLook();
    const frame = one.canvas.frame;
    const sheet = drawSheet(document, frame, [one, dark, two, quote], look, "BIO 101", 2);
    document.body.style.margin = "0";
    document.body.prepend(sheet);
    drawn.push(sheet);
    const origin = sheet.getBoundingClientRect();
    // Only the two dark pages are on panels.
    expect([one, dark, two, quote].map((block) => block.canvas.canvas.parentElement?.dataset.burfdeck)).toEqual(["sheet", "block-panel", "sheet", "block-panel"]);
    for (const block of [dark, quote]) {
      const panel = block.canvas.canvas.parentElement;
      if (panel === null) throw new Error("no panel");
      const box = panel.getBoundingClientRect();
      // 24 pixels past the safe area's 72 on each side, 16 above and below the content, corners of 12.
      expect([box.left - origin.left, box.width, box.height]).toEqual([72 - 24, A4.width - 2 * 72 + 2 * 24, block.height + 2 * 16]);
      expect(getComputedStyle(panel).borderRadius).toBe("12px");
      expect(getComputedStyle(panel).backgroundColor).toBe("rgb(20, 17, 20)");
      // The content is where it would be on the sheet across, and 16 below the panel's top.
      const canvas = block.canvas.canvas.getBoundingClientRect();
      expect([canvas.left - origin.left, canvas.top - box.top]).toEqual([0, 16]);
    }
    // Drawing and counting agree: the last block ends where stacking counted, so a sheet whose
    // blocks fit by the count never runs into its footer.
    const counted = [one, dark, two, quote].reduce((sum, block) => sum + stackedHeight(block, look), 0) + 3 * frame.gap;
    const last = quote.canvas.canvas.parentElement?.getBoundingClientRect();
    expect(last === undefined ? undefined : last.bottom - origin.top).toBe(frame.safeArea.top + counted);
    expect(frame.safeArea.top + counted).toBeLessThanOrEqual(A4.height - frame.safeArea.bottom);
    await expect.element(browserPage.elementLocator(sheet)).toMatchScreenshot("sheet-dark-panels");
  });

  it("draws a dark page on its panel in the paper view, the strip taller by the panel's room", async () => {
    const block = await blockOf("# What crosses on its own\n\n- Oxygen and carbon dioxide\n- Water, slowly\n", "Slide 5", "title-body-dark");
    const look = sheetLook();
    const strip = drawBlock(document, block.canvas.frame, block, look);
    document.body.style.margin = "0";
    document.body.prepend(strip);
    drawn.push(strip);
    // The sheet's gap, the label's line, half a gap, the panel (16 + the block + 16), the gap.
    expect([strip.offsetWidth, strip.offsetHeight]).toEqual([A4.width, 24 + 14 + 12 + 16 + block.height + 16 + 24]);
    expect(block.canvas.canvas.parentElement?.dataset.burfdeck).toBe("block-panel");
    await expect.element(browserPage.elementLocator(strip)).toMatchScreenshot("block-strip-dark");
  });

  it("counts the panel's room only for a page on a panel, at the size the theme gives", async () => {
    const plain = await blockOf("# One\n\n- A line\n", "Slide 1");
    const dark = await blockOf("# Two\n\n- A line\n", "Slide 2", "title-body-dark");
    const look = sheetLook();
    const above = 14 + 12;
    expect(stackedHeight(plain, look)).toBe(above + plain.height);
    expect(stackedHeight(dark, look)).toBe(above + 2 * 16 + dark.height);
    expect(stackedHeight(dark, { ...look, panel: { reach: 0, padding: 10, radius: 0 } })).toBe(above + 2 * 10 + dark.height);
    // The same paper colour, written another way, is still the sheet's own.
    expect(onPanel(plain.canvas, look.background.toLowerCase())).toBe(false);
    expect(onPanel(plain.canvas, getComputedStyle(plain.canvas.canvas).backgroundColor)).toBe(false);
    expect(onPanel(dark.canvas, look.background)).toBe(true);
  });

  it("takes the panel's sizes from the set's block-panel, and the mock-up's without one", () => {
    const resolved = resolvePageType(theme, "paper", "title-body", layouts).value;
    if (resolved === undefined) throw new Error("title-body did not resolve on paper");
    expect(blockPanelLookOf(resolved)).toEqual({ reach: 24, padding: 16, radius: 12 });
    expect(blockPanelLookOf({ ...resolved, blockPanel: { padding: 8 } })).toEqual({ reach: 24, padding: 8, radius: 12 });
  });

  it("keeps a phone's panel on the screen: the sample theme's phone panel reaches less far than the phone's margin", () => {
    // The usual reach, 24, is wider than the phone's margin of 20, and the panel ran off the screen.
    const phoneLayout = readLayout(phoneTitleBodyToml, "title-body.toml", "title-body").value;
    if (phoneLayout === undefined) throw new Error("title-body did not read");
    const phone = resolvePageType(theme, "phone", "title-body-dark", { "title-body": phoneLayout }).value;
    if (phone === undefined) throw new Error("title-body-dark did not resolve on the phone");
    const panel = blockPanelLookOf(phone);
    expect(panel).toEqual({ reach: 8, padding: 12, radius: 10 });
    expect(panel.reach).toBeLessThan(Math.min(phone.setSafeArea.left, phone.setSafeArea.right));
  });

  it("draws the rule as thick as the theme says", async () => {
    const block = await blockOf("# One\n\n- A line\n", "Slide 1");
    const resolved = resolvePageType(theme, "paper", "title-body", { "title-body": layout }).value;
    const footer = resolved === undefined ? undefined : footerLookOf(resolved, undefined);
    if (footer === undefined || resolved === undefined || resolved.blockLabel === undefined) throw new Error("no footer or block label");
    const thick = { ...resolved, blockLabel: { ...resolved.blockLabel, ruleWidth: 3 } };
    const sheet = drawSheet(document, block.canvas.frame, [block], { header: blockLabelLookOf(thick, footer), footer, background: resolved.palette.bg }, undefined, 1);
    document.body.prepend(sheet);
    drawn.push(sheet);
    expect(sheet.querySelector<HTMLElement>("[data-burfdeck='block-rule']")?.getBoundingClientRect().height).toBe(3);
  });
});

describe("the label above a block, from the theme", () => {
  it("is the footer's look when the set gives no block label", () => {
    const read = readTheme(themeToml, "theme.toml").value;
    const layout = readLayout(titleBodyToml, "title-body.toml", "title-body").value;
    if (read === undefined || layout === undefined) throw new Error("The theme or layout did not read.");
    // Presentation never stacks, so it has no [set.presentation.block-label].
    const resolved = resolvePageType(read, "presentation", "title-body", { "title-body": layout }).value;
    const footer = resolved === undefined ? undefined : footerLookOf(resolved, undefined);
    if (footer === undefined || resolved === undefined) throw new Error("no footer look");
    expect(resolved.blockLabel).toBeUndefined();
    expect(blockLabelLookOf(resolved, footer)).toEqual(headerLookOf(footer));
  });

  it("takes its colours from the page type it is given, so a sheet's own look decides them", () => {
    const read = readTheme(themeToml, "theme.toml").value;
    const layout = readLayout(titleBodyToml, "title-body.toml", "title-body").value;
    if (read === undefined || layout === undefined) throw new Error("The theme or layout did not read.");
    const resolved = resolvePageType(read, "paper", "title-body", { "title-body": layout }).value;
    const footer = resolved === undefined ? undefined : footerLookOf(resolved, undefined);
    if (footer === undefined || resolved === undefined) throw new Error("no footer look");
    const look = blockLabelLookOf(resolved, footer);
    expect([look.colour, look.rule, look.ruleWidth, look.case, look.size]).toEqual([resolved.palette.muted, resolved.palette.rule, 1, "upper", 11]);
  });
});
