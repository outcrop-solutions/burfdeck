// Fits a page's title into its box by stepping its size down, and reports a title that is still
// too long at the smallest size (summary, section 4: a title shrinks, it never spills).
//
// A title's row in every layout is as tall as its text, so a title can never run out of height:
// its box simply grows and the body below it gets less room. Height alone would therefore never
// say that a title is too long. The limit is lines instead: a title fits at a size if it takes no
// more lines than the theme's `max-lines` for the title (2 unless the theme says otherwise) and no
// word in it runs past the box's right edge. A word that does not fit the width would otherwise be
// drawn off the slide without a word to the author.
//
// The title is measured here, in Chromium, for the same reason the body is: only the thing that
// draws the text knows where its lines break (CLAUDE.md, the four rules).
import type { Title } from "@burfdeck/format";
import { addBaseStyles, allowInk, fontsReady, inkOverhang, sizeAt, toFragment, type TextStyle } from "./draw.js";

/** How a title looks, and how many lines it may take before it counts as too long. */
export interface TitleStyle extends TextStyle {
  /** The most lines the title may take at any size. 2 when the theme does not say. */
  maxLines?: number;
  /**
   * Pull each line's first letter back by its side bearing, so the title's letters start on the
   * box's edge (the theme's `optical-align`; alignOptically, below). Off unless the theme says.
   */
  opticalAlign?: boolean;
}

export interface TitleOptions {
  /**
   * Words drawn after the title, in the title's style, and counted when it is measured. A spilled
   * page's later screens are titled with " (continued)" (issue 15), and the longer title has to
   * fit as well as the short one.
   */
  suffix?: string;
}

/** A title that does not fit even at the smallest size, and where it is in the page. */
export interface TitleProblem {
  code: "title-too-long";
  message: string;
  /** The title's line in the page, so the author can be taken straight to it. */
  line: number;
}

export interface TitleFit {
  /** The step the title is left drawn at: the first that fits, or the smallest. */
  step: number;
  /** The title's size at that step, in canvas pixels. */
  size: number;
  /** How many lines the title takes at that step. */
  lines: number;
  /** False when the title is too long even at the smallest size. */
  fits: boolean;
  /** Set exactly when `fits` is false. */
  problem?: TitleProblem;
}

/** What a title may take when the theme gives no `max-lines`. */
const DEFAULT_MAX_LINES = 2;

/**
 * Draws `title` into `box`, replacing what was there, and tries the style's sizes largest first.
 * Leaves the title drawn at the first size where it fits, or at the smallest size with a problem
 * naming the title's line. Fails if the style's font has not been loaded into the page.
 */
export async function fitTitle(box: HTMLElement, title: Title, style: TitleStyle, options: TitleOptions = {}): Promise<TitleFit> {
  await fontsReady(box.ownerDocument, [style]);
  // Measured as the browser sets it, with no optical alignment: that only moves the drawn lines,
  // and is put on once the size is chosen (below), at that size's bearings.
  const element = drawTitle(box, title, { ...style, opticalAlign: false }, 0, options);

  const maxLines = style.maxLines ?? DEFAULT_MAX_LINES;
  const measure = (step: number): { size: number; lines: number; fits: boolean } => {
    const size = sizeAt(style, step);
    element.style.fontSize = `${size}px`;
    allowInk(box, inkOverhang(box.ownerDocument, style, size));
    // Every line is exactly one line-height tall, so the height says how many lines there are.
    // Rounded, because Chromium places things on a grid of 1/64 of a pixel.
    const lines = Math.round(element.getBoundingClientRect().height / (size * style.lineHeight));
    // A word too long for the width spills past the right edge; scrollWidth counts it, clientWidth
    // does not.
    const tooWide = element.scrollWidth > element.clientWidth;
    return { size, lines, fits: lines <= maxLines && !tooWide };
  };

  const stepCount = style.sizes.length;
  let fit: TitleFit | undefined;
  for (let step = 0; step < stepCount && fit === undefined; step++) {
    const result = measure(step);
    if (result.fits) fit = { step, ...result };
  }

  if (fit === undefined) {
    const step = stepCount - 1;
    const result = measure(step);
    const limit = `${maxLines} ${maxLines === 1 ? "line" : "lines"}`;
    const message =
      result.lines > maxLines
        ? `The title takes ${result.lines} lines even at ${result.size}px, the smallest size the theme allows; it may take ${limit}.`
        : `A word in the title is too wide for its box even at ${result.size}px, the smallest size the theme allows.`;
    fit = { step, ...result, problem: { code: "title-too-long", message, line: title.line } };
  }
  if (style.opticalAlign === true) alignOptically(element);
  return fit;
}

/**
 * Draws `title` into `box` at one step, replacing what was there, without measuring it. Used for
 * the screens of a page once fitTitle has chosen the step, so every screen's title is the same
 * size. The caller must have waited for the font (fitTitle does).
 */
export function drawTitle(box: HTMLElement, title: Title, style: TitleStyle, step: number, options: TitleOptions = {}): HTMLElement {
  const document = box.ownerDocument;
  addBaseStyles(document);
  const element = document.createElement("div");
  element.dataset.burfdeck = "title";
  // Marked as a drawn item so the base styles clear the browser's own margins and fonts on any
  // emphasis or code inside it, exactly as they do for the body.
  element.dataset.burfdeckItem = "";
  element.append(toFragment(document, title.content));
  if (options.suffix !== undefined) element.append(document.createTextNode(options.suffix));
  Object.assign(element.style, {
    fontFamily: `"${style.font}"`,
    fontWeight: String(style.weight ?? 400),
    fontStyle: style.italic === true ? "italic" : "normal",
    fontSize: `${sizeAt(style, step)}px`,
    lineHeight: String(style.lineHeight),
    letterSpacing: `${style.tracking ?? 0}em`,
    // A long word must stay whole and stick out, so it can be seen and measured, rather than
    // being broken mid-word by the browser where the author never asked for a break.
    overflowWrap: "normal",
    wordBreak: "normal",
  });
  // Code in the title (`grep` in "Searching with `grep`") is drawn in the code role's font, and
  // fitTitle has waited for it along with the title's own (draw.ts).
  if (style.codeFont !== undefined) element.style.setProperty("--burfdeck-code-font", `"${style.codeFont}"`);
  box.replaceChildren(element);
  allowInk(box, inkOverhang(document, style, sizeAt(style, step)));
  if (style.opticalAlign === true) alignOptically(element);
  return element;
}

/** Where one line of a drawn title starts: its first letter, and how far down the line is. */
interface LineStart {
  /** The text node the letter is in, and where in it. */
  node: Text;
  offset: number;
  letter: string;
  /** The letter's place in the title's whole text, so two drawings of it can be compared. */
  at: number;
  /** The line's top, from the title's top, in the page's pixels (the canvas may be scaled). */
  top: number;
}

/** The first letter of every line of a drawn title, in order. */
function lineStarts(element: HTMLElement): LineStart[] {
  const starts: LineStart[] = [];
  const range = element.ownerDocument.createRange();
  const origin = element.getBoundingClientRect().top;
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let at = 0;
  let lastTop = -Infinity;
  for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
    const text = node.data;
    for (let offset = 0; offset < text.length; ) {
      const letter = String.fromCodePoint(text.codePointAt(offset) ?? 32);
      if (letter.trim() !== "") {
        range.setStart(node, offset);
        range.setEnd(node, offset + letter.length);
        const rect = range.getClientRects()[0];
        // A letter more than half a line below the last one starts a new line.
        if (rect !== undefined && rect.top - lastTop > rect.height / 2) {
          starts.push({ node, offset, letter, at: at + offset, top: Math.round(rect.top - origin) });
          lastTop = rect.top;
        }
      }
      offset += letter.length;
    }
    at += text.length;
  }
  return starts;
}

/** The canvas the side bearings are measured on: one per page, never drawn. */
const bearingCanvases = new WeakMap<Document, CanvasRenderingContext2D | null>();

/**
 * How far a letter's ink starts to the right of where the browser places the letter, in canvas
 * pixels: its left side bearing, in the font, weight and size it is drawn in. 0 when it cannot be
 * measured. The letter is measured on a canvas because nothing else in the browser says where a
 * letter's ink starts: a page's elements know only the space each letter takes, bearing included.
 *
 * The canvas draws with the page's own fonts, loaded from the theme, and applies a variable
 * font's optical size from the size just as the page does: measured in this Chromium, the canvas
 * and the page give the same width to a line of Literata and of Bricolage Grotesque at every size
 * from 24 to 140 pixels (title.test.ts checks it for Bricolage). Chromium gives the bearing in
 * whole pixels, and in this Chromium it is the first column of pixels the letter inks when drawn
 * at that size (checked letter by letter for both fonts at 120 and 140 pixels), never more, so a
 * letter is never pulled past the box's edge, where the box would cut it off.
 */
function bearingOf(letter: string, style: CSSStyleDeclaration, document: Document): number {
  if (!bearingCanvases.has(document)) bearingCanvases.set(document, document.createElement("canvas").getContext("2d"));
  const context = bearingCanvases.get(document);
  if (context === undefined || context === null || style.fontSize === "") return 0;
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  context.font = font;
  // A font the canvas cannot read is ignored without a word, leaving the last one set; measuring
  // in that would pull the title back by some other font's bearing.
  if (!context.font.includes(style.fontSize)) return 0;
  const transform = style.textTransform;
  const drawn = transform === "uppercase" || transform === "capitalize" ? letter.toUpperCase() : transform === "lowercase" ? letter.toLowerCase() : letter;
  return -context.measureText(drawn).actualBoundingBoxLeft;
}

/**
 * Optical alignment, as print layout software does it: each line of the title moves left by its
 * first letter's side bearing, the blank the font leaves before the letter's ink, so the letters
 * themselves line up with the box's edge. At 140 pixels Literata's B starts 7 pixels in from where
 * the browser puts it, so a big title looked indented next to a small kicker above it, whose own
 * bearing is 1 or 2 pixels.
 *
 * Why it is done this way. The obvious ways move where the title's lines break, and a title must
 * break where it was measured, on every screen and in every export. A negative margin or indent on
 * the first letter gives its line more room, so a word from the next line can move up. So the
 * lines are left exactly as the browser broke them, and each line's text is then shifted on its
 * own with relative positioning, which moves what is drawn but never what is laid out. Each line
 * by its own letter, because one shift for the whole title would push a line that starts with a
 * letter of little bearing (a W, an A) past the box's edge, where the box cuts it off.
 *
 * Only a bearing to the right is taken back. A letter whose ink already reaches left of its place
 * (W and A in Literata, by a pixel) stays where it is: moving it right would push the line's other
 * end towards the box's right edge, where it was measured to fit.
 *
 * The line breaks are checked afterwards, and if anything has moved (it should never), the title
 * is put back as it was, unaligned: an unaligned title is a small loss, a title that breaks
 * differently from how it was measured is a page that no longer fits.
 */
function alignOptically(element: HTMLElement): void {
  if (element.isConnected) {
    alignInPlace(element);
    return;
  }
  // The presenting windows and the filmstrip draw a screen before putting it on the page, and a
  // title off the page has no lines to find: every letter measures nothing. Left unaligned there,
  // the room would see titles 7 pixels to the right of the export's. So the drawing is put on the
  // page for a moment, out of sight, and taken off again. The canvas has its own fixed size, and
  // the title sets its own font, so its lines break there exactly as where it is shown.
  let root: HTMLElement = element;
  while (root.parentElement !== null) root = root.parentElement;
  const document = element.ownerDocument;
  if (root.parentNode !== null || document.body === null) return;
  const holder = document.createElement("div");
  Object.assign(holder.style, { position: "fixed", left: "0", top: "0", visibility: "hidden", pointerEvents: "none" });
  document.body.append(holder);
  holder.append(root);
  try {
    alignInPlace(element);
  } finally {
    root.remove();
    holder.remove();
  }
}

function alignInPlace(element: HTMLElement): void {
  const document = element.ownerDocument;
  const before = lineStarts(element);
  const pulls = before.map((start) => {
    const parent = start.node.parentElement ?? element;
    return Math.max(0, bearingOf(start.letter, getComputedStyle(parent), document));
  });
  if (pulls.every((pull) => pull === 0)) return;
  const original = [...element.childNodes].map((node) => node.cloneNode(true));

  // Split the text so each line's letters are text nodes of their own, from the last line up, so
  // the places found above still point at the right text.
  const firsts: Text[] = [];
  for (let line = before.length - 1; line >= 0; line--) {
    const start = before[line];
    if (start === undefined) continue;
    firsts[line] = start.offset === 0 ? start.node : start.node.splitText(start.offset);
  }
  // Every text node from one line's first letter up to the next line's belongs to that line,
  // spaces at the end of a line included.
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) nodes.push(node);
  let line = -1;
  for (const node of nodes) {
    while (line + 1 < firsts.length && firsts[line + 1] === node) line++;
    const pull = pulls[line] ?? 0;
    if (line < 0 || pull === 0) continue;
    const span = document.createElement("span");
    span.dataset.opticalAlign = "";
    Object.assign(span.style, { position: "relative", left: `${-pull}px` });
    node.replaceWith(span);
    span.append(node);
  }

  const after = lineStarts(element);
  const same = after.length === before.length && after.every((start, index) => start.at === before[index]?.at && start.top === before[index]?.top);
  if (!same) element.replaceChildren(...original);
}
