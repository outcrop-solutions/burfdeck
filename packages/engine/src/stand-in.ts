// A stand-in for the burfdeck theme, used until the theme exists as files (issue 35): the
// presentation canvas and safe area, and a style for every box of the eight layouts, as
// docs/file-formats.md's theme example writes them, in the two fonts bundled in fonts/ beside
// their licences. A page is drawn in the layout its type names (issue 99), or in title-body.
//
// It lives in one place so that everything that draws a deck before then draws it the same way:
// the deck preview (deck-preview.ts), the Electron window and the measurer (apps/desktop). When
// the theme is read from files, this file goes, and those read the theme instead.
//
// Fonts are loaded from the files bundled here, never from the computer (CLAUDE.md, the four
// rules): a font missing from the page makes fitting fail rather than measure in some other font.
import { readLayout, type Layout } from "@burfdeck/format";
import atkinsonUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import bricolageUrl from "./fonts/BricolageGrotesque.ttf?url";
import type { FooterLook } from "./chrome.js";
import { drawCanvas, type DrawnCanvas, type Frame } from "./grid.js";
import type { PageStyles } from "./screens.js";

/** The burfdeck theme's title and body on the presentation set (docs/file-formats.md, section 5). */
export const STAND_IN_STYLES: PageStyles = {
  title: { font: "Bricolage Grotesque", weight: 800, sizes: [64, 56, 48], lineHeight: 1.1, tracking: -0.01, maxLines: 2 },
  flow: {
    body: { font: "Atkinson Hyperlegible Next", sizes: [35, 30, 25], lineHeight: 1.35 },
    code: { font: "Atkinson Hyperlegible Next", sizes: [28, 25, 22], lineHeight: 1.45 },
    gap: 0.57,
    // 48 pixels at 35: the bullet indent from the Penpot slide anatomy.
    indent: 48 / 35,
  },
  // Every other box of the eight layouts, as the guide's theme example styles their roles: the
  // title layout's kicker and subtitle, a caption, a pull quote, title-body's callout (the body's
  // font, bold) and "Curious?" line (the caption's size).
  boxes: {
    kicker: { font: "Atkinson Hyperlegible Next", weight: 700, sizes: [24], lineHeight: 1.3, tracking: 0.08 },
    subtitle: { font: "Atkinson Hyperlegible Next", sizes: [32, 28, 24], lineHeight: 1.3 },
    caption: { font: "Atkinson Hyperlegible Next", sizes: [24, 22, 20], lineHeight: 1.35, maxLines: 2 },
    quote: { font: "Bricolage Grotesque", weight: 500, sizes: [56, 48, 40], lineHeight: 1.2 },
    callout: { font: "Atkinson Hyperlegible Next", weight: 700, sizes: [35, 30, 25], lineHeight: 1.35, maxLines: 2 },
    curious: { font: "Atkinson Hyperlegible Next", sizes: [24, 22, 20], lineHeight: 1.35, maxLines: 2 },
  },
};

/**
 * The stand-in styles for one layout: the title layout's title is big and the section layout's
 * bigger than usual, as the guide's theme example overrides them; every other layout uses the
 * styles above.
 */
export function standInStyles(layout: string): PageStyles {
  const bigger: Record<string, { sizes: number[]; lineHeight?: number }> = {
    title: { sizes: [120, 104, 88], lineHeight: 1.0 },
    section: { sizes: [96, 84, 72] },
  };
  const title = bigger[layout];
  return title === undefined ? STAND_IN_STYLES : { ...STAND_IN_STYLES, title: { ...STAND_IN_STYLES.title, ...title } };
}

/** The presentation canvas, its safe area and the gap between boxes. */
export const STAND_IN_FRAME: Frame = {
  canvas: { width: 1920, height: 1080 },
  safeArea: { top: 96, right: 120, bottom: 120, left: 120 },
  gap: 64,
};

/** The default look's paper and ink. */
export const STAND_IN_COLOURS = { background: "#FFFDF8", text: "#141114" };

/** The footer as docs/file-formats.md's theme example writes it: muted words, with a rule above. */
export const STAND_IN_FOOTER: FooterLook = { font: "Atkinson Hyperlegible Next", weight: 500, size: 20, colour: "#5A5350", rule: "#DFD5BF" };

// examples/layouts/presentation/title-body.toml, with its callout and "Curious?" line.
const TITLE_BODY = 'areas = """\ntitle\nbody\ncallout\ncurious\n"""\n[box.body]\nflows = true\n[box.callout]\nrole = "body"\n[box.curious]\nrole = "caption"\n';

/** Loads the two bundled fonts into the page. Call once, before fitting anything. */
export async function loadStandInFonts(document: Document): Promise<void> {
  for (const [family, url] of [
    ["Atkinson Hyperlegible Next", atkinsonUrl],
    ["Bricolage Grotesque", bricolageUrl],
  ] as const) {
    const face = new FontFace(family, `url(${url})`, { weight: "200 800" });
    await face.load();
    document.fonts.add(face);
  }
}

/**
 * An empty canvas of `layout` (title-body when none is given) in the default look, not yet on the
 * page.
 */
export function standInCanvas(document: Document, layout?: Layout): DrawnCanvas {
  const drawn = layout ?? readLayout(TITLE_BODY, "title-body.toml", "title-body").value;
  if (drawn === undefined) throw new Error("The stand-in title-body layout did not read.");
  const canvas = drawCanvas(document, drawn, STAND_IN_FRAME);
  Object.assign(canvas.canvas.style, { background: STAND_IN_COLOURS.background, color: STAND_IN_COLOURS.text });
  return canvas;
}
