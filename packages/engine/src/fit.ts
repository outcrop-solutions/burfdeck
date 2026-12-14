// Fits a page's body into its box: draws the body's items, measures them in Chromium at each of the
// theme's size steps, and finds the largest step at which the body fits (summary, section 4).
//
// Text is measured here, in the browser, and nowhere else. Whether a line wraps depends on the
// font, the letter shapes and the renderer, so an estimate made anywhere else would disagree with
// what is drawn, and a page would split in the wrong place (CLAUDE.md, the four rules).
//
// Every item is measured at every step, not only at the one chosen. When the body does not fit at
// the smallest step, the split (issue 12) needs those heights to find the fewest screens at the
// smallest size and then the largest size at which every screen fits.
//
// What is measured is pieces, not items: a piece is a whole item, or one row of a table, or one
// line of a code block. A table or code block too tall for any screen is split between its rows or
// lines (issue 79); everything else moves whole. Each row and line is measured where it is drawn
// in the whole item, so the pieces' heights add up to exactly the item's height.
//
// A picture is never split. It is drawn no taller than the box, scaled down if it has to be, so it
// is never cut off; such pictures are listed so the author can be told.
//
// A code block is never cut off at the side either (issue 151). Code keeps its lines as written, so
// a line wider than the box would run past its right edge, where the box hides it. A block that is
// too wide is drawn at a smaller code size, and if it is too wide even at the smallest, its long
// lines wrap; such blocks are listed too. A table too wide for its box (four columns on a phone)
// has the words in its cells broken where they must be, and is listed in the same way.
import type { Item } from "@burfdeck/format";
import { addBaseStyles, allowInk, fontsReady, inkOverhang, roomOf, sizeAt, toFragment, type TextStyle } from "./draw.js";
import { markVideo, picturesDecoded } from "./stills.js";

/**
 * One piece of the body that the split can move on its own: a whole item, or one row of a table
 * (row 0 is the header), or one line of a code block.
 */
export interface Piece {
  /** The item it belongs to, by index into the page's body items. */
  item: number;
  /** Which row or line of the item it is, from 0; always 0 for an item that is not split. */
  index: number;
  /** How many pieces the item has. */
  of: number;
}

export interface FlowStyles {
  body: TextStyle;
  /** Code blocks' style. Without it, code is drawn in the body's style. */
  code?: TextStyle;
  /** The space between items, as a fraction of the body's size at each step. */
  gap: number;
  /** How far each level of sub-bullet is indented, as a fraction of the body's size. */
  indent: number;
  /** Headings among the items, when the theme styles them; otherwise the text's font in bold. */
  heading?: HeadingLook;
  /** What follows each number of a numbered list: "." unless the theme says otherwise. */
  numberSuffix?: string;
}

/**
 * A heading inside a box (a card's `###`), as the theme styles it. Its size is a fraction of the
 * text's size at each step, so it shrinks when the box steps down. It is measured in the same
 * element it is drawn in, so its font is measured as it is drawn.
 */
export interface HeadingLook {
  font?: string;
  weight?: number;
  italic?: boolean;
  /** The heading's size as a fraction of the text's. */
  size?: number;
  tracking?: number;
  /**
   * Extra space above a heading that follows something else, as a fraction of the text's size, so
   * it shrinks with the text. Drawn as a margin only where the heading is not the first item in its
   * part, screen or column (draw.ts), and added by stackHeight in exactly those places.
   */
  spaceBefore?: number;
}

/** A heading's look as a text style of its own, so its font can be loaded before it is measured. */
export function headingTextStyle(text: TextStyle, heading: HeadingLook | undefined): TextStyle | undefined {
  if (heading === undefined) return undefined;
  const weight = heading.weight ?? 700;
  return {
    font: heading.font ?? text.font,
    weight,
    ...((heading.italic ?? text.italic) === undefined ? {} : { italic: heading.italic ?? text.italic }),
    sizes: text.sizes.map((size) => size * (heading.size ?? 1)),
    lineHeight: text.lineHeight,
    ...(text.codeFont === undefined ? {} : { codeFont: text.codeFont }),
  };
}

/**
 * How one code block too wide for its box at the page's step is drawn instead: at a later step
 * of the code sizes (`step`), and, when even the smallest code size is too wide, with its long
 * lines wrapped. Code blocks that fit at the page's step have none.
 *
 * A table too wide for its box has one too, always `wrapped` and at the page's own step: its size
 * does not change, but the words in its cells may break (fitTableWidth).
 */
export interface CodeWidth {
  step: number;
  wrapped: boolean;
}

/** The code blocks that needed a `CodeWidth`, by the item's index in the page's body. */
export type CodeWidths = Record<number, CodeWidth>;

/** What one step measured. */
export interface StepMeasure {
  /** The body's size at this step, in canvas pixels. */
  bodySize: number;
  /** The space between items at this step. */
  gap: number;
  /** Each piece's height, in the same order as the pieces; 0 for a `---` break. */
  heights: number[];
  /**
   * The space above each piece when something comes before it on its screen: a heading's
   * `space-before`, 0 for anything else. Kept apart from `heights` because it depends on where the
   * piece lands, which only the split knows: a heading that starts a screen is drawn without it
   * (draw.ts). Left out, every piece has none.
   */
  before?: number[];
  /** Each part's height: its items and the gaps between them. Parts are divided by `---`. */
  partHeights: number[];
  /**
   * The code blocks drawn smaller or wrapped at this step to fit the box's width. Drawing a screen
   * takes them from here rather than measuring again, because a screen may show only some lines of
   * a block, and those few lines could fit at a larger size than the whole block was measured at.
   */
  code: CodeWidths;
  /**
   * The padding inside each code block's panel, by the item's index in the page's body, for the
   * blocks that have any (the code role's `padding`). The first line's height includes the top
   * padding and the last line's the bottom, so a whole block adds up right; a screen that shows
   * only some lines draws them on a panel of their own, padded at both ends, and `stackHeight`
   * adds the padding back for the ends that were cut.
   */
  insets?: Insets;
}

/** The padding above and below some items' content, by the item's index in the page's body. */
export type Insets = Record<number, { top: number; bottom: number }>;

export interface FitResult {
  /** The height of the box the body must fit in: of each column, when it has columns. */
  boxHeight: number;
  /**
   * How many columns the box is filled in, left to right, before the next screen: 2 for
   * two-columns' body, 1 otherwise. The heights are measured at one column's width.
   */
  columns: number;
  /** The pieces the body is measured and split in, in order. */
  pieces: Piece[];
  /** The pieces' indexes in each part. A `---` break ends a part and belongs to none. */
  parts: number[][];
  /** Items holding a picture too tall for the box, drawn smaller to fit it. */
  scaled: number[];
  /** One measurement per step, largest size first. */
  steps: StepMeasure[];
  /** The first step at which every part fits, or the last step if none does. */
  step: number;
  /** False when the body does not fit even at the smallest step, and so must spill. */
  fits: boolean;
}

export interface DrawOptions {
  /** Turns a picture's address in the page into one the browser can load. */
  pictureUrl?: (src: string) => string;
}

/**
 * Fits `items` into `box`, leaving the box drawn at the largest step that fits, or at the smallest
 * step when nothing fits. Fails if a font the styles name has not been loaded into the page.
 */
export async function fitFlow(box: HTMLElement, items: Item[], styles: FlowStyles, options: DrawOptions = {}): Promise<FitResult> {
  await fontsReady(box.ownerDocument, [styles.body, styles.code, headingTextStyle(styles.body, styles.heading)].filter((style) => style !== undefined));
  // The room inside the box's padding: a box on a panel fits its text inside the panel's edges.
  const boxHeight = roomOf(box).height;
  const lanes = flowColumns(box);
  const flow = drawItems(box, items, styles, options);
  // Text in a column wraps at the column's width, so it is measured there.
  if (lanes.count > 1) flow.style.width = `${lanes.width}px`;
  setRoom(flow, boxHeight);
  await picturesReady(flow);

  const stepCount = styles.body.sizes.length;
  const pieces = piecesOf(items);
  const parts = partsOf(items, pieces);
  const firstPiece = new Map<number, number>();
  pieces.forEach((piece, index) => {
    if (piece.index === 0) firstPiece.set(piece.item, index);
  });
  const steps: StepMeasure[] = [];
  for (let step = 0; step < stepCount; step++) {
    const code = applyStep(flow, styles, step);
    const gap = gapAt(styles, step);
    const heights = pieces.map(() => 0);
    const insets: Insets = {};
    for (const element of flow.querySelectorAll<HTMLElement>(":scope > [data-part] > [data-item]")) {
      const item = Number(element.dataset.item);
      const first = firstPiece.get(item);
      if (first !== undefined) measurePieces(element, pieces[first]?.of ?? 1).forEach((height, k) => (heights[first + k] = height));
      if (element.dataset.kind === "code") {
        const { padding } = roomOf(element);
        if (padding.top > 0 || padding.bottom > 0) insets[item] = padding;
      }
    }
    // A heading's space before it is the length applyStep set, not a measurement: it is a margin,
    // so it is not in the heading's measured height, and whether it is drawn depends on what comes
    // before the heading on its screen.
    const space = spaceBeforeAt(styles, step);
    const before = pieces.map((piece) => (items[piece.item]?.kind === "heading" ? space : 0));
    const partHeights = parts.map((part) => stackHeight(pieces, heights, gap, part, before, insets));
    steps.push({ bodySize: sizeAt(styles.body, step), gap, heights, before, partHeights, code, insets });
  }

  // The first step, largest size first, at which every part fits. A tiny allowance absorbs
  // Chromium placing things on a grid of 1/64 of a pixel.
  const fitting = steps.findIndex((measure) => measure.partHeights.every((height) => height <= boxHeight + 0.01));
  const step = fitting === -1 ? stepCount - 1 : fitting;
  applyStep(flow, styles, step);
  return { boxHeight, columns: lanes.count, pieces, parts, scaled: scaledPictures(flow, boxHeight), steps, step, fits: fitting !== -1 };
}

/**
 * How many columns a flowing box is filled in, each one's width, and the space between them,
 * which is the layout's gap between boxes. One column, the box's whole width, unless the layout
 * gives the box `columns`.
 */
export function flowColumns(box: HTMLElement): { count: number; width: number; gap: number } {
  const count = Math.max(Number(box.dataset.columns ?? "1"), 1);
  const gap = count > 1 ? parseFloat(getComputedStyle(box.parentElement ?? box).columnGap) || 0 : 0;
  return { count, width: (roomOf(box).width - gap * (count - 1)) / count, gap };
}

/** The pieces `items` are measured and split in: one per row of a table, one per line of code, one for anything else. */
export function piecesOf(items: Item[]): Piece[] {
  return items.flatMap((item, index) => {
    const node = item.content[0];
    let of = 1;
    if (item.kind === "table" && node?.type === "table") of = Math.max(node.children.length, 1);
    if (item.kind === "code" && node?.type === "code") of = Math.max(node.value.split("\n").length, 1);
    return Array.from({ length: of }, (_, k) => ({ item: index, index: k, of }));
  });
}

/**
 * The height of some pieces stacked on one screen, in order: their heights, plus the theme's gap
 * between pieces of different items. Rows of one table, or lines of one code block, sit together
 * with no gap, as they do when the item is drawn whole. A piece that is not first also brings the
 * space the theme puts above it (`before`: a heading's `space-before`); the first piece on a
 * screen is drawn without it, so it is not counted for it either.
 *
 * A code block with padding inside its panel (`insets`) has that padding counted in its first
 * line's height and its last line's. When a screen starts part-way through the block, or stops
 * part-way through it, the lines it shows are still drawn on a panel padded at both ends, so the
 * padding of each end that was cut is added here. Without it, the split would count a screen's
 * piece of a long block as up to twice the padding shorter than it is drawn, and the screen's
 * last line would be cut off.
 */
export function stackHeight(pieces: Piece[], heights: number[], gap: number, indexes: number[], before?: number[], insets: Insets = {}): number {
  let sum = 0;
  indexes.forEach((index, k) => {
    const piece = pieces[index];
    sum += heights[index] ?? 0;
    const previous = indexes[k - 1];
    const next = indexes[k + 1];
    const starts = previous === undefined || pieces[previous]?.item !== piece?.item;
    const ends = next === undefined || pieces[next]?.item !== piece?.item;
    if (previous !== undefined && starts) sum += gap + (before?.[index] ?? 0);
    const inset = piece === undefined ? undefined : insets[piece.item];
    if (piece !== undefined && inset !== undefined) {
      if (starts && piece.index > 0) sum += inset.top;
      if (ends && piece.index < piece.of - 1) sum += inset.bottom;
    }
  });
  return sum;
}

/**
 * Each piece's height within one drawn item. A table's rows and a code block's lines are
 * measured from the bottom of the one before (the first from the top of the item, the last to
 * the bottom of the item), so anything between them is counted once and the heights add up to
 * the item's. An item drawn with a different number of rows than it was read with counts as one
 * piece, so a mismatch can never lose height.
 */
function measurePieces(element: HTMLElement, count: number): number[] {
  const whole = element.getBoundingClientRect();
  const rows = [...element.querySelectorAll<HTMLElement>(element.dataset.kind === "code" ? "[data-line]" : "tr")];
  if (count === 1 || rows.length !== count) return [whole.height, ...Array.from({ length: count - 1 }, () => 0)];
  let top = whole.top;
  return rows.map((row, k) => {
    const bottom = k === count - 1 ? whole.bottom : row.getBoundingClientRect().bottom;
    const height = bottom - top;
    top = bottom;
    return height;
  });
}

/**
 * Tells drawn pictures how tall the box is, so a picture taller than the box is drawn smaller
 * rather than cut off at the box's foot.
 */
export function setRoom(flow: HTMLElement, height: number): void {
  flow.style.setProperty("--burfdeck-room", `${height}px`);
}

/** The items holding a picture that, at the width it is drawn, would be taller than the box. */
function scaledPictures(flow: HTMLElement, boxHeight: number): number[] {
  const scaled = new Set<number>();
  for (const picture of flow.querySelectorAll("img")) {
    const item = picture.closest<HTMLElement>("[data-item]");
    const room = picture.parentElement?.clientWidth ?? 0;
    if (item === null || picture.naturalWidth === 0) continue;
    const fullHeight = (Math.min(picture.naturalWidth, room) * picture.naturalHeight) / picture.naturalWidth;
    if (fullHeight > boxHeight + 0.5) scaled.add(Number(item.dataset.item));
  }
  return [...scaled];
}

/**
 * Draws `items` into `box`, replacing what was there: one element per item, marked `data-item`
 * with the item's index, `data-kind`, and `data-source-line` (its line in the page file), grouped
 * into parts at each `---` break. Sizes are set by `applyStep`; until then the items have no size.
 * Markdown becomes DOM through hast, never through an HTML string, so nothing in a page is ever
 * read as HTML.
 */
export function drawItems(box: HTMLElement, items: Item[], styles: FlowStyles, options: DrawOptions = {}): HTMLElement {
  const document = box.ownerDocument;
  addBaseStyles(document);
  const flow = document.createElement("div");
  flow.dataset.burfdeck = "flow";
  box.replaceChildren(flow);

  for (const part of itemParts(items)) {
    const partElement = document.createElement("div");
    partElement.dataset.part = "";
    Object.assign(partElement.style, { display: "flex", flexDirection: "column" });
    flow.append(partElement);
    for (const index of part) {
      const item = items[index];
      if (item === undefined) continue;
      const element = document.createElement("div");
      element.dataset.item = String(index);
      element.dataset.kind = item.kind;
      element.dataset.burfdeckItem = "";
      // Its line in the page file: a page that builds while presenting shows its bullets in the
      // order they are written, which across boxes is not the order the layout draws them in.
      element.dataset.sourceLine = String(item.line);
      if (item.kind === "bullet") {
        element.dataset.depth = String(item.depth);
        const marker = document.createElement("span");
        marker.dataset.marker = "";
        // A number sits in a span of its own, so the theme can draw a shape behind it; a bullet's
        // marker stays empty, and the shape is drawn by the base styles.
        if (item.number !== undefined) {
          const numeral = document.createElement("span");
          numeral.dataset.numeral = "";
          numeral.textContent = `${item.number}${styles.numberSuffix ?? "."}`;
          marker.append(numeral);
        }
        element.append(marker);
      }
      element.append(toFragment(document, item.content));
      if (item.kind === "code") splitLines(element);
      for (const picture of element.querySelectorAll("img")) {
        const written = picture.getAttribute("src") ?? "";
        const url = options.pictureUrl?.(written) ?? new URL(written, document.baseURI).href;
        // A video is drawn as a still of its first frame (stills.ts); a picture as itself.
        if (!markVideo(picture, url) && options.pictureUrl !== undefined) picture.src = url;
      }
      partElement.append(element);
    }
  }
  return flow;
}

/**
 * Sizes every drawn item for `step`: body items in the body style, code in the code style. A code
 * block too wide for the box at `step` is drawn smaller, or wrapped (`fitCodeWidth`), as `code`
 * says; without `code`, that is measured here. Gives the code blocks drawn smaller or wrapped, by
 * the item's index in the page's body.
 */
export function applyStep(flow: HTMLElement, styles: FlowStyles, step: number, code?: CodeWidths): CodeWidths {
  const widths: CodeWidths = {};
  const bodySize = sizeAt(styles.body, step);
  const gap = gapAt(styles, step);
  // The box's letters may reach past its edge by as much as its fonts' do (draw.ts, inkOverhang).
  const document = flow.ownerDocument;
  const heading = headingTextStyle(styles.body, styles.heading);
  const inks = [styles.body, styles.code, heading].filter((style) => style !== undefined).map((style) => inkOverhang(document, style, sizeAt(style, step)));
  allowInk(flow.closest<HTMLElement>("[data-box]"), Math.max(0, ...inks));
  for (const part of flow.querySelectorAll<HTMLElement>(":scope > [data-part]")) part.style.gap = `${gap}px`;
  for (const element of flow.querySelectorAll<HTMLElement>("[data-item]")) {
    const style = element.dataset.kind === "code" ? (styles.code ?? styles.body) : styles.body;
    const size = sizeAt(style, step);
    // A heading is the text's font in bold, unless the theme styles headings (issue 138).
    const heading = element.dataset.kind === "heading" ? styles.heading : undefined;
    // Code inside a sentence is drawn in the code role's font (draw.ts); a code block's own text
    // already is, as its whole item is in the code style.
    if (style.codeFont !== undefined) element.style.setProperty("--burfdeck-code-font", `"${style.codeFont}"`);
    // The space above a heading, drawn only when the heading is not first in its part (draw.ts).
    if (element.dataset.kind === "heading") element.style.setProperty("--burfdeck-space-before", `${spaceBeforeAt(styles, step)}px`);
    Object.assign(element.style, {
      fontFamily: `"${heading?.font ?? style.font}"`,
      fontWeight: String(element.dataset.kind === "heading" ? (heading?.weight ?? 700) : (style.weight ?? 400)),
      fontStyle: (heading?.italic ?? style.italic) === true ? "italic" : "normal",
      fontSize: `${size * (heading?.size ?? 1)}px`,
      lineHeight: String(style.lineHeight),
      letterSpacing: `${heading?.tracking ?? style.tracking ?? 0}em`,
    });
    if (element.dataset.kind === "code") {
      // A screen's items are numbered from 0; `pageItem` is the item's index in the page's body.
      const item = Number(element.dataset.pageItem ?? element.dataset.item);
      const width = code === undefined ? fitCodeWidth(element, style, step) : drawCodeWidth(element, style, code[item]);
      if (width !== undefined) widths[item] = width;
    }
    if (element.dataset.kind === "table") {
      const item = Number(element.dataset.pageItem ?? element.dataset.item);
      const width = code === undefined ? fitTableWidth(element, step) : drawTableWidth(element, code[item]);
      if (width !== undefined) widths[item] = width;
    }
    // The bullet's marker centres itself on the first line, which is this tall.
    element.style.setProperty("--line", String(style.lineHeight));
    if (element.dataset.kind === "bullet") {
      // Each level of bullet is indented by the theme's indent, measured at the body's size.
      const depth = Number(element.dataset.depth ?? "1");
      element.style.paddingLeft = `${styles.indent * bodySize * depth}px`;
      const marker = element.querySelector<HTMLElement>(":scope > [data-marker]");
      if (marker !== null) {
        const column = styles.indent * bodySize;
        Object.assign(marker.style, { left: `${column * (depth - 1)}px`, width: `${column}px` });
        // A shape behind a number: as tall as the first line at most, and narrower than the
        // bullet column, leaving a fifth of it between the shape and the text, so numbered text
        // starts where bulleted text does and the shape never touches it.
        marker.style.setProperty("--burfdeck-mark", `${Math.min(column * 0.8, size * style.lineHeight * 0.9)}px`);
      }
    }
  }
  return widths;
}

/**
 * Makes a code block, already sized for `step`, fit the box's width, and says how. Code is drawn
 * with its lines as written, so a line wider than the box runs past its right edge, where the box
 * hides the rest: on a phone, most lines of a JSON example simply stopped mid-word, with nothing
 * said (issue 151). So the block steps down through the code sizes until its widest line fits; the
 * rest of the page keeps its size, because one long line of code should not shrink every bullet.
 * When it is still too wide at the smallest code size, its long lines wrap instead, and the
 * caller reports it. Gives undefined for a block that fits at `step`.
 */
function fitCodeWidth(element: HTMLElement, style: TextStyle, step: number): CodeWidth | undefined {
  delete element.dataset.wrapped;
  const last = Math.max(style.sizes.length - 1, step);
  for (let at = step; at <= last; at++) {
    if (at > step) element.style.fontSize = `${sizeAt(style, at)}px`;
    if (!tooWide(element)) return at === step ? undefined : { step: at, wrapped: false };
  }
  element.dataset.wrapped = "";
  return { step: last, wrapped: true };
}

/**
 * Makes a table, already sized for `step`, fit the box's width, and says how. A browser narrows a
 * table only as far as its longest word in each column allows; past that, the table runs out of
 * its box, and the box cut the last column off without a word (a four-column table on a phone).
 * So a table still too wide is marked `data-wrapped`, which lets its cells break words wherever
 * they must (draw.ts), and the caller reports it. Breaking is allowed only then: allowed on every
 * table, it would change how the browser shares out the columns of tables that fit already, and
 * break words that never needed breaking.
 */
function fitTableWidth(element: HTMLElement, step: number): CodeWidth | undefined {
  delete element.dataset.wrapped;
  if (!tooWide(element)) return undefined;
  element.dataset.wrapped = "";
  return { step, wrapped: true };
}

/** Draws a table as fitting measured it (`fitTableWidth`), without measuring again. */
function drawTableWidth(element: HTMLElement, width: CodeWidth | undefined): CodeWidth | undefined {
  delete element.dataset.wrapped;
  if (width?.wrapped !== true) return undefined;
  element.dataset.wrapped = "";
  return width;
}

/** Draws a code block as fitting measured it (`fitCodeWidth`), without measuring again. */
function drawCodeWidth(element: HTMLElement, style: TextStyle, width: CodeWidth | undefined): CodeWidth | undefined {
  delete element.dataset.wrapped;
  if (width === undefined) return undefined;
  element.style.fontSize = `${sizeAt(style, width.step)}px`;
  if (width.wrapped) element.dataset.wrapped = "";
  return width;
}

/**
 * Whether anything in `element` reaches past its right edge. Chromium counts content that runs
 * past an element in its scroll width even when nothing scrolls; the half pixel absorbs its
 * placing things on a grid of 1/64 of a pixel.
 */
function tooWide(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth + 0.5;
}

function gapAt(styles: FlowStyles, step: number): number {
  return styles.gap * sizeAt(styles.body, step);
}

/** The space above a heading that is not first on its screen, at `step`: 0 unless the theme gives one. */
function spaceBeforeAt(styles: FlowStyles, step: number): number {
  return (styles.heading?.spaceBefore ?? 0) * sizeAt(styles.body, step);
}

/** The items' indexes, divided into parts at each `---` break, for drawing. */
function itemParts(items: Item[]): number[][] {
  const parts: number[][] = [[]];
  items.forEach((item, index) => {
    if (item.kind === "break") parts.push([]);
    else parts.at(-1)?.push(index);
  });
  return parts.filter((part) => part.length > 0);
}

/** The pieces' indexes, divided into parts at each `---` break, for the split. */
function partsOf(items: Item[], pieces: Piece[]): number[][] {
  const parts: number[][] = [[]];
  pieces.forEach((piece, index) => {
    if (items[piece.item]?.kind === "break") parts.push([]);
    else parts.at(-1)?.push(index);
  });
  return parts.filter((part) => part.length > 0);
}

/**
 * Draws a code block's lines as one element each, so each line can be measured where it is
 * drawn and a code block too tall for a screen can be split between lines. The text is unchanged.
 */
function splitLines(element: HTMLElement): void {
  const code = element.querySelector("code") ?? element.querySelector("pre");
  if (code === null) return;
  // The markdown-to-DOM step ends a code block's text with a newline; it is not a line of its own.
  const lines = (code.textContent ?? "").replace(/\n$/, "").split("\n");
  code.replaceChildren(
    ...lines.map((text) => {
      const line = element.ownerDocument.createElement("span");
      line.dataset.line = "";
      line.textContent = text;
      // How far the line is indented, in characters, a tab as the browser's 8: if the line has to
      // wrap, its continuation starts two characters further in than this (draw.ts). Measured from
      // the block's left edge instead, an indented line's continuation would sit left of the line
      // itself and read as a new line.
      const lead = /^[ \t]*/.exec(text)?.[0] ?? "";
      if (lead !== "") line.style.setProperty("--burfdeck-lead", `${[...lead].reduce((sum, character) => sum + (character === "\t" ? 8 : 1), 0)}ch`);
      return line;
    }),
  );
}

/** Waits for every picture to be decoded, since a picture's height is unknown until then. */
async function picturesReady(flow: HTMLElement): Promise<void> {
  await picturesDecoded(flow);
}
