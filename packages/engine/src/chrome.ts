// What a theme draws around every page's boxes: the background, and the footer with the screen
// number (summary, section 8; docs/file-formats.md, section 5).
//
// A background is an SVG from the theme's folder, drawn behind everything, painted with the look's
// palette: inside the SVG, `var(--colour-accent)` is the look's accent colour, and so on for every
// slot, so one file serves the default, dark and accent looks alike. For the palette to reach the
// SVG's insides it has to be part of the page, not a picture: a picture (an <img>) is drawn in a
// world of its own, where the page's colours never arrive. So the SVG is read as SVG, never as
// HTML, and anything in it that could run (scripts, event handlers, embedded HTML, links out) is
// removed before it is drawn: a theme is files from the author's repository, but it is still
// someone else's drawing.
//
// The footer sits in the band below the safe area: the deck file's words on the left, the screen
// number on the right, and, when the theme gives one, a thin rule across the top of the band. The
// number counts screens, not pages, because that is what the audience sees; it is worked out by
// whoever knows the whole deck and passed in. A layout with `footer = false` (a title page, a
// picture edge to edge) has neither.
import type { Insets } from "@burfdeck/format";
import type { DrawnCanvas } from "./grid.js";

/** How the footer looks, with its colours already turned from palette slots into colours. */
export interface FooterLook {
  font: string;
  weight?: number;
  /** One size, in pixels: the footer does not step down. */
  size: number;
  colour: string;
  /** A thin line across the top of the footer's band, in this colour. None without it. */
  rule?: string;
  /**
   * An SVG file's text, drawn before the words: the burfdeck theme's three-card mark. Cleaned as a
   * background is, and painted with the palette the same way. Drawn at `markSize` when given, or
   * else at the width and height written in the SVG file.
   */
  mark?: string;
  /**
   * The mark's height in canvas pixels, its width following the SVG's proportions. Without it
   * the mark keeps the SVG's own size, which is the same number of pixels in every layout set: a
   * mark 32 pixels tall beside a slide's 20-pixel footer is also 32 pixels beside an A4 page's
   * 10-pixel one, three times too big there. The theme's `[set.<set>.footer]` can give each set
   * its own.
   */
  markSize?: number;
  /**
   * Where the footer sits: the layout set's own safe area, from the theme (issue 144). Without it,
   * the canvas's own, which is the same for a page no look or layout narrows. It is not the page's
   * safe area because a look or layout narrows that to keep a page's text clear of a drawing, and
   * the footer then moved with it, jumping sideways as the slides were clicked through.
   */
  safeArea?: Insets;
}

/** A look's palette as CSS variables on the canvas: `--colour-accent` and so on, for its SVGs. */
export function paintPalette(canvas: DrawnCanvas, palette: Record<string, string>): void {
  for (const [slot, colour] of Object.entries(palette)) canvas.canvas.style.setProperty(`--colour-${slot}`, colour);
}

/** The SVG elements and attributes a background may not keep, because they could run or reach out. */
const UNSAFE_ELEMENTS = ["script", "foreignObject", "iframe", "object", "embed", "a"];

/**
 * An SVG file's text as an element of `document`, with everything that could run or reach out
 * removed (scripts, event handlers, embedded HTML, links out of the file). Undefined when the
 * text is not an SVG. It is read as SVG, never as HTML.
 */
function safeSvg(document: Document, svg: string): SVGSVGElement | undefined {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.nodeName !== "svg" || parsed.querySelector("parsererror") !== null) return undefined;
  for (const element of [...root.querySelectorAll(UNSAFE_ELEMENTS.join(","))]) element.remove();
  for (const element of [root, ...root.querySelectorAll("*")]) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const pointsOut = (name === "href" || name === "xlink:href") && !attribute.value.startsWith("#");
      if (name.startsWith("on") || pointsOut) element.removeAttribute(attribute.name);
    }
  }
  return document.importNode(root, true) as unknown as SVGSVGElement;
}

/**
 * An SVG's width over its height: from its `viewBox` when it has one, which is the drawing's own
 * shape, or else from its `width` and `height`. 1, a square, when it says neither.
 */
function aspectOf(svg: SVGSVGElement): number {
  const box = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const [, , boxWidth, boxHeight] = box;
  if (box.length === 4 && boxWidth !== undefined && boxHeight !== undefined && boxWidth > 0 && boxHeight > 0) return boxWidth / boxHeight;
  const width = parseFloat(svg.getAttribute("width") ?? "");
  const height = parseFloat(svg.getAttribute("height") ?? "");
  return width > 0 && height > 0 ? width / height : 1;
}

/**
 * Draws `svg` (an SVG file's text) behind everything on the canvas, at the canvas's size,
 * replacing any background drawn before. Returns false, and draws nothing, when the text is not an
 * SVG.
 */
export function drawBackground(canvas: DrawnCanvas, svg: string): boolean {
  const document = canvas.canvas.ownerDocument;
  canvas.canvas.querySelector(":scope > [data-burfdeck='background']")?.remove();
  const drawn = safeSvg(document, svg);
  if (drawn === undefined) return false;
  const layer = document.createElement("div");
  layer.dataset.burfdeck = "background";
  Object.assign(layer.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%" });
  drawn.setAttribute("width", "100%");
  drawn.setAttribute("height", "100%");
  if (!drawn.hasAttribute("preserveAspectRatio")) drawn.setAttribute("preserveAspectRatio", "xMidYMid slice");
  layer.append(drawn);
  canvas.canvas.prepend(layer);
  return true;
}

/**
 * Draws the footer below the safe area: `words` on the left, the screen `number` on the right.
 * Replaces any footer drawn before; draws nothing on a layout that switches the footer off.
 */
export function drawFooter(canvas: DrawnCanvas, look: FooterLook, words: string | undefined, number: number): void {
  const document = canvas.canvas.ownerDocument;
  canvas.canvas.querySelector(":scope > [data-burfdeck='footer']")?.remove();
  if (!canvas.layout.footer) return;
  const size = canvas.frame.canvas;
  const safeArea = look.safeArea ?? canvas.frame.safeArea;
  const footer = document.createElement("div");
  footer.dataset.burfdeck = "footer";
  // The band below the safe area, as wide as the safe area, its words in the middle of it.
  Object.assign(footer.style, {
    position: "absolute",
    left: `${safeArea.left}px`,
    width: `${size.width - safeArea.left - safeArea.right}px`,
    top: `${size.height - safeArea.bottom}px`,
    height: `${safeArea.bottom}px`,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    boxSizing: "border-box",
    fontFamily: `"${look.font}"`,
    fontWeight: String(look.weight ?? 400),
    fontSize: `${look.size}px`,
    lineHeight: "1.2",
    color: look.colour,
    ...(look.rule === undefined ? {} : { borderTop: `2px solid ${look.rule}` }),
  });
  const left = document.createElement("span");
  left.dataset.footer = "words";
  left.textContent = words ?? "";
  const mark = look.mark === undefined ? undefined : safeSvg(document, look.mark);
  if (mark !== undefined) {
    // Before the words, centred on them, with the gap the design leaves between them.
    mark.dataset.footer = "mark";
    Object.assign(mark.style, { display: "block", flex: "none", marginRight: "16px" });
    if (look.markSize !== undefined) {
      // Both width and height are set, the width worked out from the SVG's proportions, rather
      // than the height alone with the width left to the browser: an SVG's own width attribute
      // would otherwise still hold, and the mark would be squeezed or stretched to fit it.
      Object.assign(mark.style, { width: `${look.markSize * aspectOf(mark)}px`, height: `${look.markSize}px` });
    }
    left.style.display = "flex";
    left.style.alignItems = "center";
    left.prepend(mark);
  }
  const right = document.createElement("span");
  right.dataset.footer = "number";
  right.textContent = String(number);
  footer.append(left, right);
  canvas.canvas.append(footer);
}
