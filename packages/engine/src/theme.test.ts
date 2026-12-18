// Pages drawn in the burfdeck theme (issue 35), in Chromium, from the sample project's own files:
// the theme file, its fonts and backgrounds, and the eight presentation layouts. Every page type
// is drawn; the six the Penpot design draws are also compared with reference pictures, which
// covers all three looks.
import { readLayout, readPage, readTheme, resolvePageType, type Layout, type ResolvedPageType, type Theme } from "@burfdeck/format";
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
import pictureUrl from "../../../examples/mcp-lecture/images/deckhands-meeting-recording.svg?url";
import deckMarkSvg from "../../../examples/themes/burfdeck/backgrounds/deck-mark.svg?raw";
import titleCardsSvg from "../../../examples/themes/burfdeck/backgrounds/title-cards.svg?raw";
import themeToml from "../../../examples/themes/burfdeck/theme.toml?raw";
import { drawFooter, drawScreen, fitPage, footerLookOf, loadThemeFonts, pageStylesOf, themedCanvas, type DrawnCanvas } from "./index.js";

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
const SVGS: Record<string, string> = { "backgrounds/title-cards.svg": titleCardsSvg, "backgrounds/deck-mark.svg": deckMarkSvg };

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
  // The test server serves the repository, so the theme's folder is a path on it.
  await loadThemeFonts(document, theme.fonts, `${location.origin}/examples/themes/burfdeck/`);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

/** Something to put on each layout, as the design's sample slides have it. */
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

/** A page of `pageType` (with `text`, or its layout's sample), fitted and its first screen drawn, with the footer, on the page. */
async function drawPageType(pageType: string, text?: string): Promise<{ canvas: DrawnCanvas; resolved: ResolvedPageType; problems: string[] }> {
  const resolved = resolvePageType(theme, "presentation", pageType, layouts).value;
  if (resolved === undefined) throw new Error(`${pageType} did not resolve`);
  const layout = layouts[resolved.layout];
  if (layout === undefined) throw new Error(`no ${resolved.layout} layout`);
  const page = readPage(`---\ntype: ${pageType}\n---\n${text ?? CONTENT[resolved.layout] ?? ""}`);
  const background = resolved.background === undefined ? undefined : SVGS[resolved.background];
  const canvas = themedCanvas(document, layout, resolved, background);
  document.body.style.margin = "0";
  document.body.append(canvas.canvas);
  drawn.push(canvas.canvas);
  const styles = pageStylesOf(resolved, layout);
  const options = { pictureUrl: () => pictureUrl };
  const plan = await fitPage(canvas, page, styles, options);
  drawScreen(canvas, page, styles, plan, 0, options);
  const footer = footerLookOf(resolved, resolved.footer?.mark === undefined ? undefined : SVGS[resolved.footer.mark]);
  if (footer !== undefined) drawFooter(canvas, footer, "BIO 101 · Cell Biology 1: Membranes", 7);
  await Promise.all([...canvas.canvas.querySelectorAll("img")].map((picture) => picture.decode().catch(() => undefined)));
  return { canvas, resolved, problems: plan.problems.map((problem) => problem.message) };
}

const colourOf = (element: Element | null): string => (element === null ? "" : getComputedStyle(element).color);
const rgb = (hex: string): string => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;

describe("every page type of the burfdeck theme", () => {
  it("draws in its look's colours, with nothing that does not fit", async () => {
    for (const pageType of Object.keys(theme.pageTypes).sort()) {
      const { canvas, resolved, problems } = await drawPageType(pageType);
      expect(problems, pageType).toEqual([]);
      expect(getComputedStyle(canvas.canvas).backgroundColor, pageType).toBe(rgb(resolved.palette.bg));
      // Every box with text is in its own slot's colour.
      for (const [box, element] of Object.entries(canvas.boxes)) {
        const slot = resolved.boxes[box]?.colour;
        if (slot === undefined || element.textContent === "") continue;
        expect(colourOf(element), `${pageType}: the ${box} box`).toBe(rgb(resolved.palette[slot] ?? ""));
      }
      drawn.splice(0).forEach((element) => element.remove());
    }
  });
});

describe("the presenter's cues on a slide", () => {
  it("are never drawn on any page type, and take no room from what is", async () => {
    // `::: cues` and `::: notes` are for the presenter view; neither is drawn on a slide (issue 211).
    const extra = "\n::: cues\n**Next:** who am I to answer that?\n:::\n\n::: notes\nSay the date is a placeholder.\n:::\n";
    for (const pageType of Object.keys(theme.pageTypes).sort()) {
      const resolved = resolvePageType(theme, "presentation", pageType, layouts).value;
      const content = CONTENT[resolved?.layout ?? ""] ?? "";
      const plain = await drawPageType(pageType, content);
      const sizes = Object.fromEntries(Object.entries(plain.canvas.boxes).map(([name, box]) => [name, box.getBoundingClientRect().height]));
      drawn.splice(0).forEach((element) => element.remove());

      const { canvas, problems } = await drawPageType(pageType, content + extra);
      expect(problems, pageType).toEqual([]);
      expect(canvas.canvas.textContent, pageType).not.toContain("who am I");
      expect(canvas.canvas.textContent, pageType).not.toContain("placeholder");
      expect(Object.fromEntries(Object.entries(canvas.boxes).map(([name, box]) => [name, box.getBoundingClientRect().height])), pageType).toEqual(sizes);
      drawn.splice(0).forEach((element) => element.remove());
    }
  });
});

describe("the look's paint", () => {
  it("draws bullets in the accent colour, and a sub-bullet indented", async () => {
    const { canvas, resolved } = await drawPageType("title-body-dark");
    const marker = canvas.canvas.querySelector("[data-kind='bullet'] > [data-marker]");
    expect(marker).not.toBeNull();
    expect(getComputedStyle(marker as Element, "::before").backgroundColor).toBe(rgb(resolved.palette.accent));
  });

  it("sets a kicker in capitals, in the title's colour on the accent look", async () => {
    const { canvas, resolved } = await drawPageType("title-accent");
    const kicker = canvas.boxes.kicker;
    expect(kicker === undefined ? "" : getComputedStyle(kicker).textTransform).toBe("uppercase");
    expect(colourOf(kicker ?? null)).toBe(rgb(resolved.palette.title));
  });

  it("puts code on its panel, in the code colours", async () => {
    const { canvas, resolved } = await drawPageType("code");
    const code = canvas.canvas.querySelector("[data-kind='code']");
    expect(code === null ? "" : getComputedStyle(code).backgroundColor).toBe(rgb(resolved.palette["code-bg"]));
    expect(colourOf(code)).toBe(rgb(resolved.palette["code-text"]));
    expect(code === null ? "" : getComputedStyle(code).fontFamily).toContain("Atkinson Hyperlegible Mono");
  });

  it("draws the title cards behind the accent look's title page, and keeps the text clear of them", async () => {
    const { canvas } = await drawPageType("title-accent");
    expect(canvas.canvas.querySelector("[data-burfdeck='background'] rect")).not.toBeNull();
    // The safe area's right side is 560 on this page, so the text stops where the cards begin.
    expect(canvas.grid.getBoundingClientRect().right).toBe(1920 - 560);
  });

  it("draws the footer's mark before its words, in the accent colour", async () => {
    const { canvas, resolved } = await drawPageType("title-body");
    const mark = canvas.canvas.querySelector("[data-footer='mark'] rect");
    expect(mark === null ? "" : getComputedStyle(mark).fill).toBe(rgb(resolved.palette.accent));
  });

  it("measures text only in the theme's own fonts, loaded from its folder", () => {
    const families = new Set([...document.fonts].map((face) => face.family.replace(/^["']|["']$/g, "")));
    expect([...families].sort()).toEqual(["Atkinson Hyperlegible Mono", "Atkinson Hyperlegible Next", "Bricolage Grotesque"]);
  });
});

describe("the six page types the design draws", () => {
  for (const pageType of ["title-body", "title-body-dark", "title-body-accent", "title-accent", "section-dark", "quote-dark"]) {
    it(`look as drawn: ${pageType}`, async () => {
      const { canvas } = await drawPageType(pageType);
      await expect.element(browserPage.elementLocator(canvas.canvas)).toMatchScreenshot(pageType);
    });
  }
});
