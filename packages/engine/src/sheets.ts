// Stacks a handout's screens down its sheets (issue 128, under the stacked handouts of issue 126).
//
// On a layout set that stacks (set.toml's `stack`), every screen has already been fitted on a whole
// sheet and then measured as a block, only as tall as its content (asBlock, in grid.ts). What is
// left is to put the blocks on sheets, in the deck's order, and draw each sheet.
//
// The rule is the simplest that keeps a handout readable: blocks go down a sheet in order, and one
// that does not fit in the room left starts the next sheet. A block is never cut between sheets,
// so a page is always read in one piece; it can be no taller than a sheet, since the fit already
// spilled anything longer onto another screen. A screen whose layout takes a whole sheet (a title
// page, a section page) has a sheet of its own. Blocks are not reordered to fill gaps: the
// handout follows the talk.
//
// Every block has a header line above it: its slide label ("Slide 12") and a thin rule across the
// rest of the line, so a reader can find the slide the speaker is on, and can see where one page
// ends and the next begins. The footer is drawn once per sheet and numbers sheets.
//
// A block whose page is in a look with other paper, such as a dark page, sits on a rounded panel
// inside the margins (issue 142). Drawn as it is, the block's canvas is the sheet's full width, so
// a dark page became a band from one edge of the paper to the other. Most printers cannot print
// to the edge, so the band was cut off there, and its title touched the band's top, since a block
// has no safe area above it. The panel reaches a little past the margins on each side and leaves
// room above and below the content. The block's canvas is not narrowed to fit it: the canvas is
// put inside the panel where it would sit on the sheet, so every line breaks exactly where it was
// measured, and the panel clips what lies outside its rounded edge.
//
// This is arithmetic on heights Chromium measured, and drawing at those heights; nothing here
// measures text, and nothing is written into a page (CLAUDE.md, the four rules).
import { drawFooter, type FooterLook } from "./chrome.js";
import type { DrawnCanvas, Frame } from "./grid.js";

/** A screen to stack: its height as a block, or that it takes a whole sheet. */
export interface StackItem {
  height: number;
  whole: boolean;
}

/**
 * The sheets the screens go on, in order: each sheet a list of the screens' indexes. `room` is the
 * height inside a sheet's safe area; `gap` is the space between two blocks. Each height should
 * already include whatever is drawn above the block (its header line).
 */
export function stackSheets(items: StackItem[], room: number, gap: number): number[][] {
  const sheets: number[][] = [];
  let current: number[] = [];
  let used = 0;
  const close = (): void => {
    if (current.length > 0) sheets.push(current);
    current = [];
    used = 0;
  };
  for (const [index, item] of items.entries()) {
    if (item.whole) {
      close();
      sheets.push([index]);
      continue;
    }
    const needed = current.length === 0 ? item.height : used + gap + item.height;
    // A tiny allowance absorbs rounding: heights are whole pixels, rounded up.
    if (current.length > 0 && needed > room + 0.5) close();
    used = current.length === 0 ? item.height : used + gap + item.height;
    current.push(index);
  }
  close();
  return sheets;
}

/** One block on a sheet: the drawn screen, turned into a block, its height, and its label. */
export interface SheetBlock {
  canvas: DrawnCanvas;
  height: number;
  label: string;
}

/**
 * How a block's header line is drawn: its label's type and colour, and the rule's colour and
 * thickness. A theme gives these in `[set.<set>.block-label]` (`blockLabelLookOf` in theme.ts);
 * a theme that does not gets the footer's type and colours (`headerLookOf`).
 */
export interface HeaderLook {
  font: string;
  weight?: number;
  size: number;
  /** Letter spacing as a fraction of the size. */
  tracking?: number;
  case?: "upper" | "none";
  colour: string;
  rule: string;
  /** The rule's thickness in pixels; 1 when not given. */
  ruleWidth?: number;
}

/**
 * The panel a block in another paper colour sits on: how far it reaches past the sheet's safe area
 * on each side, the room above and below the content, and how round its corners are, in pixels.
 * A theme gives these in `[set.<set>.block-panel]` (`blockPanelLookOf` in theme.ts).
 */
export interface PanelLook {
  reach: number;
  padding: number;
  radius: number;
}

/** The panel when a theme says nothing: the sizes of the mock-up the inset panel was chosen from. */
export const PANEL_DEFAULTS: PanelLook = { reach: 24, padding: 16, radius: 12 };

/**
 * Whether a block sits on a panel on a sheet whose paper is `background`: when its canvas has a
 * paper colour of its own and it is not the sheet's. Both are read back through the browser's own
 * style, so the same colour written two ways (`#1A1A1A` and `rgb(26, 26, 26)`) counts as the
 * same; comparing the theme's strings would put a page in the default look on a panel because of
 * how a colour was spelled. A canvas with no colour of its own (no theme) never does.
 */
export function onPanel(canvas: DrawnCanvas, background: string): boolean {
  const own = canvas.canvas.style.backgroundColor;
  if (own === "" || own === "transparent") return false;
  const probe = canvas.canvas.ownerDocument.createElement("div");
  probe.style.backgroundColor = background;
  return probe.style.backgroundColor !== own;
}

/**
 * The height a block takes on a sheet, from the top of its header line to its bottom: the label's
 * line, the space under it, the block, and the panel's room above and below when it sits on one.
 * Stacking and drawing must agree on this number. Counted in one place, a sheet whose blocks fit
 * by the count never runs into its footer when drawn; a dark page drawn taller than stacking
 * counted would push the last block on the sheet over the footer.
 */
export function stackedHeight(block: { canvas: DrawnCanvas; height: number }, look: { header: HeaderLook; background: string; panel?: PanelLook }, frame: Frame = block.canvas.frame): number {
  const panel = onPanel(block.canvas, look.background) ? 2 * (look.panel ?? PANEL_DEFAULTS).padding : 0;
  return headerHeight(look.header) + headerGap(frame) + panel + block.height;
}

/** The header line's height above a block: the label's line. */
export function headerHeight(look: HeaderLook): number {
  return Math.ceil(look.size * 1.2);
}

/** The space between a block's header line and the block. */
export function headerGap(frame: Frame): number {
  return Math.round(frame.gap / 2);
}

/** The header look drawn from a footer's, for a theme that does not give one. */
export function headerLookOf(footer: FooterLook): HeaderLook {
  return { font: footer.font, ...(footer.weight === undefined ? {} : { weight: footer.weight }), size: footer.size, colour: footer.colour, rule: footer.rule ?? footer.colour };
}

/** What a block is drawn with on a sheet: its header line, the sheet's paper, and the panel. */
interface BlockLook {
  header: HeaderLook;
  background: string;
  panel?: PanelLook;
}

/**
 * Puts `block` on `target` with its header line above it, the header's top at `top`, and returns
 * where the block ends. The header is its label and a thin rule across the rest of the line. A
 * block in another paper colour goes on a panel (`onPanel`), and ends lower by the panel's room
 * above and below; `stackedHeight` counts the same.
 */
function placeBlock(target: HTMLElement, frame: Frame, block: SheetBlock, blockLook: BlockLook, top: number): number {
  const look = blockLook.header;
  const document = target.ownerDocument;
  const { canvas: size, safeArea } = frame;
  const header = document.createElement("div");
  header.dataset.burfdeck = "block-header";
  Object.assign(header.style, {
    position: "absolute",
    left: `${safeArea.left}px`,
    top: `${top}px`,
    width: `${size.width - safeArea.left - safeArea.right}px`,
    height: `${headerHeight(look)}px`,
    display: "flex",
    alignItems: "center",
    gap: "12px",
    fontFamily: `"${look.font}"`,
    fontWeight: String(look.weight ?? 400),
    fontSize: `${look.size}px`,
    letterSpacing: `${look.tracking ?? 0}em`,
    textTransform: look.case === "upper" ? "uppercase" : "none",
    lineHeight: "1.2",
    color: look.colour,
    whiteSpace: "nowrap",
  });
  const label = document.createElement("span");
  label.dataset.burfdeck = "block-label";
  label.textContent = block.label;
  const rule = document.createElement("span");
  rule.dataset.burfdeck = "block-rule";
  Object.assign(rule.style, { flex: "1", height: `${look.ruleWidth ?? 1}px`, background: look.rule });
  header.append(label, rule);
  target.append(header);
  const blockTop = top + headerHeight(look) + headerGap(frame);
  if (!onPanel(block.canvas, blockLook.background)) {
    Object.assign(block.canvas.canvas.style, { position: "absolute", left: "0", top: `${blockTop}px` });
    target.append(block.canvas.canvas);
    return blockTop + block.height;
  }
  const { reach, padding, radius } = blockLook.panel ?? PANEL_DEFAULTS;
  const left = safeArea.left - reach;
  const panel = document.createElement("div");
  panel.dataset.burfdeck = "block-panel";
  Object.assign(panel.style, {
    position: "absolute",
    left: `${left}px`,
    top: `${blockTop}px`,
    width: `${size.width - safeArea.left - safeArea.right + 2 * reach}px`,
    height: `${block.height + 2 * padding}px`,
    borderRadius: `${radius}px`,
    overflow: "hidden",
    // The block's own paper, so the room above and below its content is the same colour.
    background: block.canvas.canvas.style.backgroundColor,
  });
  // Where the canvas would sit on the sheet, shifted only by the panel's own place on it.
  Object.assign(block.canvas.canvas.style, { position: "absolute", left: `${-left}px`, top: `${padding}px` });
  panel.append(block.canvas.canvas);
  target.append(panel);
  return blockTop + block.height + 2 * padding;
}

/**
 * One block on a strip of its own, as the app shows the page on show on a set that stacks: its
 * header line and the block, with the sheet's gap above and below, at the sheet's width, so the
 * author sees the page as it will sit on the handout. The strip is marked as a canvas, with its
 * size in its style, so it is scaled and framed like any canvas.
 */
export function drawBlock(document: Document, frame: Frame, block: SheetBlock, look: BlockLook): HTMLElement {
  const strip = document.createElement("div");
  strip.dataset.burfdeck = "canvas";
  strip.dataset.strip = "";
  const height = frame.gap + stackedHeight(block, look, frame) + frame.gap;
  Object.assign(strip.style, {
    position: "relative",
    width: `${frame.canvas.width}px`,
    height: `${height}px`,
    overflow: "hidden",
    background: look.background,
    transformOrigin: "0 0",
  });
  placeBlock(strip, frame, block, look, frame.gap);
  return strip;
}

/**
 * Draws one sheet: the canvas's size, its background `background` and palette, the blocks stacked down it from
 * the top of the safe area, each under its header line and `frame.gap` apart, and the footer with
 * the sheet's `number` and the deck's `words`. The blocks' canvases are moved onto the sheet.
 * Returns the sheet's element.
 */
export function drawSheet(
  document: Document,
  frame: Frame,
  blocks: SheetBlock[],
  look: BlockLook & { footer: FooterLook; palette?: Record<string, string> },
  words: string | undefined,
  number: number,
): HTMLElement {
  const { canvas: size, safeArea, gap } = frame;
  const sheet = document.createElement("div");
  sheet.dataset.burfdeck = "sheet";
  Object.assign(sheet.style, {
    position: "relative",
    width: `${size.width}px`,
    height: `${size.height}px`,
    overflow: "hidden",
    background: look.background,
    transformOrigin: "0 0",
  });
  // The sheet's palette, as a screen's canvas has it: the footer's mark is painted in the
  // palette's accent through these colours, and without them it came out black on every stacked
  // sheet while the whole sheets around them had it in the accent.
  for (const [slot, colour] of Object.entries(look.palette ?? {})) sheet.style.setProperty(`--colour-${slot}`, colour);
  let top = safeArea.top;
  for (const [index, block] of blocks.entries()) {
    if (index > 0) top += gap;
    top = placeBlock(sheet, frame, block, look, top);
  }
  // The footer, as a screen's is drawn: drawFooter needs a drawn canvas, so the sheet stands in for
  // one, with a layout that shows the footer.
  const first = blocks[0]?.canvas;
  if (first !== undefined) {
    const standIn: DrawnCanvas = { canvas: sheet, grid: sheet, boxes: {}, layout: { ...first.layout, footer: true }, frame };
    drawFooter(standIn, look.footer, words, number);
  }
  return sheet;
}
