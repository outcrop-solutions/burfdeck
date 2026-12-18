// Pages drawn in the burfdeck theme's paper set (issue 39), in Chromium, from the sample project's
// own files: the theme, its fonts and backgrounds, and the eight paper layouts. A paper page is an
// A4 sheet upright, 794 by 1123, with the page's speaker notes at its foot. Every page type is
// drawn; each layout is also compared with a reference picture, in the default look.
import { readLayout, readPage, readTheme, resolvePageType, type Layout, type ResolvedPageType, type Theme } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import codeToml from "../../../examples/layouts/paper/code.toml?raw";
import fullImageToml from "../../../examples/layouts/paper/full-image.toml?raw";
import quoteToml from "../../../examples/layouts/paper/quote.toml?raw";
import sectionToml from "../../../examples/layouts/paper/section.toml?raw";
import textImageToml from "../../../examples/layouts/paper/text-image.toml?raw";
import titleBodyToml from "../../../examples/layouts/paper/title-body.toml?raw";
import titleToml from "../../../examples/layouts/paper/title.toml?raw";
import twoColumnsToml from "../../../examples/layouts/paper/two-columns.toml?raw";
import pictureUrl from "../../../examples/mcp-lecture/images/deckhands-meeting-recording.svg?url";
import deckMarkSvg from "../../../examples/themes/burfdeck/backgrounds/deck-mark.svg?raw";
import noneSvg from "../../../examples/themes/burfdeck/backgrounds/none.svg?raw";
import titleCardsSvg from "../../../examples/themes/burfdeck/backgrounds/title-cards.svg?raw";
import themeToml from "../../../examples/themes/burfdeck/theme.toml?raw";
import { drawFooter, drawScreen, fitPage, footerLookOf, loadThemeFonts, pageStylesOf, themedCanvas, type DrawnCanvas, type PagePlan } from "./index.js";

const A4 = { width: 794, height: 1123 };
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
  // The tests' window is the slide's size, 1080 tall; an A4 sheet is 1123, and a picture of it
  // would be cut off at the footer. This file's window only is made tall enough for a whole sheet.
  await browserPage.viewport(1920, 1200);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

const NOTES = "::: notes\nAsk who has seen a cell under a microscope. Most students picture the membrane as a wall; this page is where that changes.\n:::\n";

/** Something to put on each layout, as the presentation tests have it, with speaker notes. */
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

/** A page of `pageType` on paper with `text` (its layout's sample and notes unless given), fitted, screen `screen` drawn. */
async function drawOnPaper(pageType: string, text?: string, screen = 0): Promise<{ canvas: DrawnCanvas; resolved: ResolvedPageType; plan: PagePlan }> {
  const resolved = resolvePageType(theme, "paper", pageType, layouts).value;
  if (resolved === undefined) throw new Error(`${pageType} did not resolve on paper`);
  const layout = layouts[resolved.layout];
  if (layout === undefined) throw new Error(`no ${resolved.layout} layout`);
  const page = readPage(`---\ntype: ${pageType}\n---\n${text ?? `${CONTENT[resolved.layout] ?? ""}\n${NOTES}`}`);
  const background = resolved.background === undefined ? undefined : SVGS[resolved.background];
  const canvas = themedCanvas(document, layout, resolved, background, A4);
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

describe("every page type of the burfdeck theme, on paper", () => {
  it("draws on an A4 sheet with its notes at the foot, and nothing that does not fit", async () => {
    for (const pageType of Object.keys(theme.pageTypes).sort()) {
      const { canvas, plan } = await drawOnPaper(pageType);
      expect(plan.problems.map((problem) => problem.message), pageType).toEqual([]);
      expect([canvas.canvas.offsetWidth, canvas.canvas.offsetHeight], pageType).toEqual([794, 1123]);
      const notes = canvas.boxes.notes;
      expect(notes?.textContent, pageType).toContain("Ask who has seen a cell");
      // At the foot: nothing else is drawn below the notes.
      const bottom = notes?.getBoundingClientRect().bottom ?? 0;
      for (const [name, box] of Object.entries(canvas.boxes)) if (name !== "notes" && box.style.display !== "none") expect(box.getBoundingClientRect().bottom, `${pageType}: ${name}`).toBeLessThanOrEqual(bottom);
      drawn.splice(0).forEach((element) => element.remove());
    }
  });
});

describe("the paper set's own sizes", () => {
  it("draws body text at 12 points, 16 pixels on the sheet", async () => {
    const { canvas } = await drawOnPaper("title-body");
    const bullet = canvas.boxes.body?.querySelector("[data-kind='bullet']");
    expect(bullet === null || bullet === undefined ? "" : getComputedStyle(bullet).fontSize).toBe("16px");
  });

  it("leaves the title cards off the accent title page, and gives its text the paper's margin", async () => {
    const { canvas } = await drawOnPaper("title-accent");
    expect(canvas.canvas.querySelector("[data-burfdeck='background'] rect")).toBeNull();
    expect(canvas.grid.getBoundingClientRect().right).toBe(794 - 72);
  });

  it("keeps a full picture inside the margins, its caption under it", async () => {
    const { canvas } = await drawOnPaper("full-image");
    const figure = canvas.boxes.figure?.getBoundingClientRect();
    const caption = canvas.boxes.caption?.getBoundingClientRect();
    expect(figure?.left).toBe(72);
    expect(figure?.right).toBe(794 - 72);
    expect(caption?.top ?? 0).toBeGreaterThan(figure?.bottom ?? Infinity);
  });
});

describe("speaker notes on a page that spills", () => {
  const long = `# Why cells need membranes\n\n${Array.from({ length: 60 }, (_, index) => `- Point ${index + 1}: the membrane keeps one chemistry inside and lets another stay outside`).join("\n")}\n\n${NOTES}`;

  it("are printed on the first sheet only, and later sheets give their room to the text", async () => {
    const first = await drawOnPaper("title-body", long, 0);
    expect(first.plan.screens.length).toBeGreaterThan(1);
    expect(first.canvas.boxes.notes?.textContent).toContain("Ask who has seen a cell");
    const bodyOnFirst = first.canvas.boxes.body?.getBoundingClientRect().height ?? 0;
    drawn.splice(0).forEach((element) => element.remove());

    const second = await drawOnPaper("title-body", long, 1);
    expect(second.canvas.boxes.notes?.textContent).toBe("");
    expect(second.canvas.boxes.notes?.style.display).toBe("none");
    expect(second.canvas.boxes.body?.getBoundingClientRect().height ?? 0).toBeGreaterThan(bodyOnFirst);
  });
});

describe("the presenter's cues on a handout", () => {
  // `::: cues` are prompts for the presenter alone ("Ask: hands up if…"). A handout prints the
  // notes and nothing of the cues, and gives them no room (issue 211).
  const CUES = "::: cues\n**Ask:** hands up if you have seen a soap bubble up close.\n:::\n";
  const slide = CONTENT["title-body"] ?? "";

  it("prints the notes but not the cues, and the notes take the room they would without cues", async () => {
    const plain = await drawOnPaper("title-body", `${slide}\n${NOTES}`);
    const notesHeight = plain.canvas.boxes.notes?.getBoundingClientRect().height ?? 0;
    const bodyHeight = plain.canvas.boxes.body?.getBoundingClientRect().height ?? 0;
    drawn.splice(0).forEach((element) => element.remove());

    const { canvas } = await drawOnPaper("title-body", `${slide}\n${CUES}\n${NOTES}`);
    expect(canvas.boxes.notes?.textContent).toContain("Ask who has seen a cell");
    expect(canvas.canvas.textContent).not.toContain("soap bubble");
    expect(canvas.boxes.notes?.getBoundingClientRect().height).toBe(notesHeight);
    expect(canvas.boxes.body?.getBoundingClientRect().height).toBe(bodyHeight);
  });

  it("has no notes box on a page with only cues: the row closes up, as with no notes", async () => {
    const plain = await drawOnPaper("title-body", slide);
    const bodyHeight = plain.canvas.boxes.body?.getBoundingClientRect().height ?? 0;
    drawn.splice(0).forEach((element) => element.remove());

    const { canvas } = await drawOnPaper("title-body", `${slide}\n${CUES}`);
    expect(canvas.canvas.textContent).not.toContain("soap bubble");
    expect(canvas.boxes.notes?.style.display).toBe("none");
    expect(canvas.boxes.body?.getBoundingClientRect().height).toBe(bodyHeight);
  });
});

describe("the eight paper layouts, as drawn", () => {
  for (const layout of Object.keys(LAYOUT_FILES)) {
    it(`look as drawn: ${layout}`, async () => {
      const { canvas } = await drawOnPaper(layout);
      await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot(`paper-${layout}`);
    });
  }
  it("look as drawn: title-accent", async () => {
    const { canvas } = await drawOnPaper("title-accent");
    await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot("paper-title-accent");
  });
});
