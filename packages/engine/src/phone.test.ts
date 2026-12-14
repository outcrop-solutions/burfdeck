// Pages drawn in the burfdeck theme's phone set (issue 40), in Chromium, from the sample project's
// own files: the theme, its fonts and backgrounds, and the eight phone layouts. A phone screen is
// 390 by 844, held upright, with everything in one column. Every page type is drawn; each layout
// is also compared with a reference picture, in the default look.
import { readLayout, readPage, readTheme, resolvePageType, type Layout, type ResolvedPageType, type Theme } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import codeToml from "../../../examples/layouts/phone/code.toml?raw";
import fullImageToml from "../../../examples/layouts/phone/full-image.toml?raw";
import quoteToml from "../../../examples/layouts/phone/quote.toml?raw";
import sectionToml from "../../../examples/layouts/phone/section.toml?raw";
import textImageToml from "../../../examples/layouts/phone/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/phone/title-body.toml?raw";
import titleToml from "../../../examples/layouts/phone/title.toml?raw";
import twoColumnsToml from "../../../examples/layouts/phone/two-columns.toml?raw";
import pictureUrl from "../../../examples/mcp-lecture/images/deckhands-meeting-recording.svg?url";
import deckMarkSvg from "../../../examples/themes/burfdeck/backgrounds/deck-mark.svg?raw";
import noneSvg from "../../../examples/themes/burfdeck/backgrounds/none.svg?raw";
import titleCardsSvg from "../../../examples/themes/burfdeck/backgrounds/title-cards.svg?raw";
import themeToml from "../../../examples/themes/burfdeck/theme.toml?raw";
import { drawFooter, drawScreen, fitPage, footerLookOf, loadThemeFonts, pageStylesOf, themedCanvas, type DrawnCanvas, type PagePlan } from "./index.js";

const PHONE = { width: 390, height: 844 };
const LAYOUT_FILES: Record<string, string> = {
  title: titleToml,
  section: sectionToml,
  "title-body": titleBodyToml,
  "two-columns": twoColumnsToml,
  "text-image": textImageToml,
  "full-image": fullImageToml,
  quote: quoteToml,
  code: codeToml,
};
const SVGS: Record<string, string> = { "backgrounds/title-cards.svg": titleCardsSvg, "backgrounds/deck-mark.svg": deckMarkSvg, "backgrounds/none.svg": noneSvg };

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
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

/** Something to put on each layout, as the presentation tests have it. */
const CONTENT: Record<string, string> = {
  title: "::: kicker\nBio 101 · Week 3\n:::\n\n# Cell Biology 1: Membranes\n\n::: subtitle\nLecture 3 · 4 December 2026\n:::\n",
  section: "::: kicker\nPart 2\n:::\n\n# How things get across\n",
  "title-body":
    "# Why cells need membranes\n\n- Keeps the inside in: enzymes, DNA and ions stay where the cell needs them\n- Controls what crosses, and how fast\n  - Small, uncharged molecules slip through the lipids\n  - Ions and sugars need a protein channel or pump\n- Lets the cell keep a different chemistry from its surroundings\n",
  "two-columns": "# Passive and active transport\n\n- Diffusion: down the gradient, no energy\n- Osmosis: water follows the solutes\n- Pumps: against the gradient, using ATP\n- Co-transport: one solute pulls another along\n",
  "text-image": "# A meeting with agents\n\n- Two people and two agents on one call\n- The agents take notes and file tickets\n\n::: figure\n![A meeting](meeting.png)\n:::\n\n::: caption\nA DeckHands meeting, recorded\n:::\n",
  "full-image": "::: figure\n![A meeting](meeting.png)\n:::\n\n::: caption\nA DeckHands meeting, recorded\n:::\n",
  quote: "::: quote\nThe membrane is not a wall. It is a border crossing.\n:::\n\n::: caption\nFrom the lecture notes\n:::\n",
  code: "# Counting the integrations\n\n```\nconst apps = 5;\nconst tools = 20;\nconsole.log(apps * tools); // 100\n```\n",
};

/** A page of `pageType` on a phone with `text` (its layout's sample unless given), fitted, screen `screen` drawn. */
async function drawOnPhone(pageType: string, text?: string, screen = 0): Promise<{ canvas: DrawnCanvas; resolved: ResolvedPageType; plan: PagePlan }> {
  const resolved = resolvePageType(theme, "phone", pageType, layouts).value;
  if (resolved === undefined) throw new Error(`${pageType} did not resolve on a phone`);
  const layout = layouts[resolved.layout];
  if (layout === undefined) throw new Error(`no ${resolved.layout} layout`);
  const page = readPage(`---\ntype: ${pageType}\n---\n${text ?? CONTENT[resolved.layout] ?? ""}`);
  const background = resolved.background === undefined ? undefined : SVGS[resolved.background];
  const canvas = themedCanvas(document, layout, resolved, background, PHONE);
  document.body.style.margin = "0";
  document.body.append(canvas.canvas);
  drawn.push(canvas.canvas);
  const styles = pageStylesOf(resolved, layout);
  const options = { pictureUrl: () => pictureUrl };
  const plan = await fitPage(canvas, page, styles, options);
  drawScreen(canvas, page, styles, plan, screen, options);
  const footer = footerLookOf(resolved, resolved.footer?.mark === undefined ? undefined : SVGS[resolved.footer.mark]);
  if (footer !== undefined) drawFooter(canvas, footer, "BIO 101 · Cell Biology 1: Membranes", screen + 1);
  await Promise.all([...canvas.canvas.querySelectorAll("img")].map((picture) => picture.decode().catch(() => undefined)));
  return { canvas, resolved, plan };
}

describe("every page type of the burfdeck theme, on a phone", () => {
  it("draws on the phone's screen, with nothing that does not fit", async () => {
    for (const pageType of Object.keys(theme.pageTypes).sort()) {
      const { canvas, plan } = await drawOnPhone(pageType);
      expect(plan.problems.map((problem) => problem.message), pageType).toEqual([]);
      expect([canvas.canvas.offsetWidth, canvas.canvas.offsetHeight], pageType).toEqual([390, 844]);
      drawn.splice(0).forEach((element) => element.remove());
    }
  });
});

describe("the phone set's own sizes and its one column", () => {
  it("draws body text at 17 pixels", async () => {
    const { canvas } = await drawOnPhone("title-body");
    const bullet = canvas.boxes.body?.querySelector("[data-kind='bullet']");
    expect(bullet === null || bullet === undefined ? "" : getComputedStyle(bullet).fontSize).toBe("17px");
  });

  it("fills two-columns in one column", async () => {
    const { plan } = await drawOnPhone("two-columns");
    expect(plan.lanes).toBeUndefined();
  });

  it("stacks text-image: the picture, its caption right under it, then the text", async () => {
    const { canvas } = await drawOnPhone("text-image");
    const figure = canvas.boxes.figure?.getBoundingClientRect();
    const caption = canvas.boxes.caption?.getBoundingClientRect();
    const body = canvas.boxes.body?.getBoundingClientRect();
    expect([figure?.left, figure?.right]).toEqual([20, 370]);
    expect(caption?.top ?? 0).toBeGreaterThan(figure?.bottom ?? Infinity);
    expect(body?.top ?? 0).toBeGreaterThan(caption?.bottom ?? Infinity);
    // The picture fills the column's width, so it sits against the top and bottom of its box with
    // little to spare, close above its caption.
    const picture = canvas.boxes.figure?.querySelector("img")?.getBoundingClientRect();
    expect(picture?.width).toBe(350);
  });

  it("runs a full picture to the screen's edges", async () => {
    const { canvas } = await drawOnPhone("full-image");
    const figure = canvas.boxes.figure?.getBoundingClientRect();
    expect([figure?.left, figure?.top, figure?.right, figure?.bottom]).toEqual([0, 0, 390, 844]);
  });

  it("leaves the title cards off the accent title page, and gives its text the phone's margin", async () => {
    const { canvas } = await drawOnPhone("title-accent");
    expect(canvas.canvas.querySelector("[data-burfdeck='background'] rect")).toBeNull();
    expect(canvas.grid.getBoundingClientRect().right).toBe(390 - 20);
  });
});

describe("the eight phone layouts, as drawn", () => {
  for (const layout of Object.keys(LAYOUT_FILES)) {
    it(`look as drawn: ${layout}`, async () => {
      const { canvas } = await drawOnPhone(layout);
      await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot(`phone-${layout}`);
    });
  }
  it("look as drawn: title-accent", async () => {
    const { canvas } = await drawOnPhone("title-accent");
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("phone-title-accent");
  });
});

describe("a code block too wide for a phone (issue 151)", () => {
  // The lecture's first JSON example: its long lines are too wide for the phone's 350-pixel column
  // even at 12 pixels, the smallest code size, so they wrap, each continuation two characters in.
  const conversation = [
    "# Conversation 1: “What can you do?”",
    "",
    "```json",
    '{ "name": "move_card",',
    '  "description": "Move a card to another column by hand. ... Never In progress,',
    '                  In review, Ready to Merge or Done.",',
    '  "inputSchema": {',
    '    "properties": {',
    '      "number": { "type": "integer", "description": "The issue number." } } } }',
    "```",
    "",
    "**Three parts:** a name, a description, and the inputs it needs.",
    "",
  ].join("\n");

  it("wraps its long lines rather than cutting them off, and says so", async () => {
    const { canvas, plan } = await drawOnPhone("code", conversation);
    expect(plan.problems.map((problem) => problem.code)).toEqual(["code-wrapped"]);
    const code = canvas.boxes.code?.querySelector<HTMLElement>("[data-kind='code']");
    expect(code === null || code === undefined ? "" : getComputedStyle(code).fontSize).toBe("12px");
    expect(code?.scrollWidth).toBeLessThanOrEqual(code?.clientWidth ?? 0);
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("phone-code-wrapped");
  });
});
