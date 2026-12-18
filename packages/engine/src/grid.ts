// Turns a layout into a page on screen: a canvas of fixed size, the theme's safe area inside it,
// and one element per box, placed by CSS grid exactly as the layout's `areas` drawing shows.
//
// The layout format is in docs/file-formats.md, section 4. The browser already implements grids,
// so the drawing becomes `grid-template-areas` almost word for word; there is no layout engine to
// write (summary, section 7).
//
// The canvas is always drawn at its layout set's own size (1920 by 1080 for presentation) and then
// scaled as a whole to the space it is shown in. Text is laid out before the scaling, so where a
// line breaks, and so where a page splits, never depends on the size of the window.
import { clearPlacement } from "./placement.js";
import type { Insets, Layout } from "@burfdeck/format";
import { picturesDecoded } from "./stills.js";

/** A layout's CSS grid settings. */
export interface GridPlan {
  /** `grid-template-areas`: one quoted row per row of the drawing. */
  areas: string;
  /** `grid-template-columns`. */
  columns: string;
  /** `grid-template-rows`. */
  rows: string;
}

/**
 * Works out a layout's grid. `columns` and `rows` are used as the layout writes them. Without
 * `columns`, every column is the same width. Without `rows`, every row is as tall as its content,
 * except the rows the flowing box sits in, which share what is left: the box that holds most of
 * the page's text gets the room (docs/file-formats.md, section 4).
 *
 * Tracks that share space are `minmax(0, 1fr)` rather than plain `1fr`. Plain `1fr` will not go
 * narrower or shorter than its content, so one long word or a too-full box would push every other
 * box out of place; the fitting code needs boxes to stay their drawn size and overflow instead,
 * so it can see they are too full.
 */
export function planGrid(layout: Layout): GridPlan {
  const areas = layout.areas.map((row) => `"${row.join(" ")}"`).join(" ");
  const width = layout.areas[0]?.length ?? 1;
  const columns = layout.columns ?? Array.from({ length: width }, () => "minmax(0, 1fr)").join(" ");
  const flowing = Object.values(layout.boxes).find((box) => box.flows)?.name;
  const rows =
    layout.rows ?? layout.areas.map((row) => (flowing !== undefined && row.includes(flowing) ? "minmax(0, 1fr)" : "auto")).join(" ");
  return { areas, columns, rows };
}

/** The space a layout is drawn in: its layout set's canvas, and the theme's safe area and gap. */
export interface Frame {
  canvas: { width: number; height: number };
  safeArea: Insets;
  /**
   * The layout set's space between boxes, in pixels. The grid uses it for any direction the two
   * below leave out; a handout sheet also spaces its stacked pages by it, which is why a layout's
   * own gap is kept apart from it rather than written over it: the sheet belongs to no one page's
   * layout, and its spacing must not change with whichever page happens to come first on it.
   */
  gap: number;
  /** The space between this layout's rows, when the theme or the layout gives its own. */
  rowGap?: number;
  /**
   * The space between this layout's columns, when the theme or the layout gives its own. A body
   * that flows in two columns (two-columns) puts this same space between its columns of text,
   * since flowColumns in fit.ts reads it from the drawn grid.
   */
  columnGap?: number;
}

/** A drawn layout: the canvas, the grid inside its safe area, and each box's element by name. */
export interface DrawnCanvas {
  canvas: HTMLElement;
  grid: HTMLElement;
  boxes: Record<string, HTMLElement>;
  /** The layout drawn, kept so the grid can be redrawn without the rows a page leaves empty. */
  layout: Layout;
  /** The canvas's size, safe area and gap, kept so the footer can sit below the safe area. */
  frame: Frame;
}

/**
 * Builds a layout's canvas, empty, for the fitting code to fill and measure. Each box is an element
 * placed by its name in the grid, marked with `data-box` and `data-role`, and the box that flows
 * with `data-flows`.
 *
 * Boxes keep their drawn size and hide what does not fit, so a too-full box shows as too full
 * instead of stretching the grid. Nothing is placed outside the safe area, which a theme's
 * background may use (summary, section 8), except a box that bleeds: a picture meant to fill the
 * whole slide. It is drawn beneath everything, over the whole canvas; its place in the drawing
 * stays empty, so the other boxes sit where they would anyway.
 *
 * A box drawn over another (a caption on a full-slide picture) is not in the grid at all. It sits
 * in its corner of the safe area, on top of everything, as tall and as wide as its content up to
 * the safe area's size. It is placed against the safe area rather than the box it is over
 * because that box usually bleeds, and text at the canvas's very edge would be cut off by a
 * projector.
 */
export function drawCanvas(document: Document, layout: Layout, frame: Frame): DrawnCanvas {
  const { canvas: size, safeArea, gap } = frame;
  const canvas = document.createElement("div");
  canvas.dataset.burfdeck = "canvas";
  canvas.dataset.layout = layout.name;
  Object.assign(canvas.style, {
    position: "relative",
    width: `${size.width}px`,
    height: `${size.height}px`,
    overflow: "hidden",
    // The scaling in scaleCanvas works from the top-left corner, so the canvas stays put.
    transformOrigin: "0 0",
  });

  const plan = planGrid(layout);
  const grid = document.createElement("div");
  grid.dataset.burfdeck = "grid";
  Object.assign(grid.style, {
    position: "absolute",
    left: `${safeArea.left}px`,
    top: `${safeArea.top}px`,
    width: `${size.width - safeArea.left - safeArea.right}px`,
    height: `${size.height - safeArea.top - safeArea.bottom}px`,
    display: "grid",
    gridTemplateAreas: plan.areas,
    gridTemplateColumns: plan.columns,
    gridTemplateRows: plan.rows,
    // A themed page's frame carries the gaps already worked out from the set, the layout and the
    // theme (resolve.ts). A page drawn without a theme has only the layout's own to go on.
    rowGap: `${frame.rowGap ?? layout.gap?.row ?? gap}px`,
    columnGap: `${frame.columnGap ?? layout.gap?.column ?? gap}px`,
  });
  canvas.append(grid);

  // Boxes are added in reading order (top to bottom, then left to right), so a screen reader
  // and the order of the page's elements follow the slide as it is read.
  const boxes: Record<string, HTMLElement> = {};
  const inReadingOrder = Object.values(layout.boxes).sort((a, b) => a.area.top - b.area.top || a.area.left - b.area.left);
  const inner = { width: size.width - safeArea.left - safeArea.right, height: size.height - safeArea.top - safeArea.bottom };
  for (const box of inReadingOrder) {
    const element = document.createElement("div");
    element.dataset.box = box.name;
    element.dataset.role = box.role;
    // The one box whose content spills onto more screens, found by the code that splits a page.
    if (box.flows) element.dataset.flows = "";
    // A flowing box filled in columns (two-columns' body): the fitting measures one column's width.
    if (box.flows && box.columns > 1) element.dataset.columns = String(box.columns);
    // A box clips what does not fit, so a too-full box shows as too full rather than pushing the
    // others about. `clip` rather than `hidden`, because only `clip` honours the margin a box is
    // given for its letters to reach past its edge (draw.ts, inkOverhang).
    Object.assign(element.style, { minWidth: "0", minHeight: "0", overflow: "clip" });
    if (box.bleed) {
      element.dataset.bleed = "";
      Object.assign(element.style, { position: "absolute", left: "0", top: "0", width: `${size.width}px`, height: `${size.height}px` });
      grid.before(element);
    } else if (box.over !== undefined) {
      element.dataset.over = box.over.box;
      const [vertical, horizontal] = box.over.place.split("-") as ["top" | "bottom", "left" | "right"];
      Object.assign(element.style, {
        position: "absolute",
        [vertical]: `${vertical === "top" ? safeArea.top : safeArea.bottom}px`,
        [horizontal]: `${horizontal === "left" ? safeArea.left : safeArea.right}px`,
        maxWidth: `${inner.width}px`,
        maxHeight: `${inner.height}px`,
      });
      canvas.append(element);
    } else {
      element.style.gridArea = box.name;
      grid.append(element);
    }
    boxes[box.name] = element;
  }
  return { canvas, grid, boxes, layout, frame };
}

/**
 * Splits a CSS track list into its tracks: `"auto minmax(0, 1fr) auto"` is three, though the
 * middle one has a space in it.
 */
export function tracksOf(list: string): string[] {
  const tracks: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of list.trim()) {
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (/\s/.test(character) && depth === 0) {
      if (current !== "") tracks.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  if (current !== "") tracks.push(current);
  return tracks;
}

/**
 * Leaves out the rows a page has nothing for: rows holding only boxes that are optional, do not
 * flow, are not the title, and that the page leaves empty. A grid puts its gap between every row,
 * empty or not, so without this a title-body page with no callout and no "Curious?" line would
 * lose two gaps of its text's room to rows showing nothing, and spill sooner than it should.
 * Rows of only `.` are the layout's own spacing and stay; so does any row with something in it.
 *
 * An optional box the page leaves empty in a row that stays (a callout beside a picture, in a row
 * `callout figure`) is hidden too, but keeps its place: a theme may draw a box on a panel, and an
 * empty panel showed as a bare coloured bar on every page that wrote no callout. It is hidden with
 * `visibility: hidden` rather than taken out of the grid with `display: none`, so the row, the
 * columns and every other box stay exactly as big as they were. Taken out, an empty box's panel
 * padding would no longer hold its row open, the boxes beside it could grow, and pages that fit
 * today would split somewhere else without their author changing a word; it would also make the
 * picture beside a callout change size from page to page of the same page type. So only the paint
 * goes. A box drawn over another (a caption on a full-slide picture) is hidden the same way.
 *
 * `filled` is the names of the boxes the page fills. The boxes left out are hidden, and the grid's
 * rows and areas are redrawn without them; called again with other boxes filled, it starts again
 * from the layout.
 */
export function leaveOutEmpty(drawn: DrawnCanvas, filled: Set<string>): void {
  const { layout } = drawn;
  // Empty, and allowed to be: not required, not the text that flows, and not the title, whose
  // words come from the page's heading rather than from a box the page fills.
  const emptyOptional = (name: string): boolean => {
    const box = layout.boxes[name];
    return box !== undefined && !box.required && !box.flows && box.role !== "title" && !filled.has(name);
  };
  const plan = planGrid(layout);
  const rows = tracksOf(plan.rows);
  const kept = layout.areas.map((row, index) => ({ row, track: rows[index] ?? "auto" })).filter(({ row }) => !row.every((cell) => cell !== "." && emptyOptional(cell)));
  const leftOut = new Set(layout.areas.flat().filter((cell) => cell !== "." && !kept.some(({ row }) => row.includes(cell))));
  Object.assign(drawn.grid.style, {
    gridTemplateAreas: kept.map(({ row }) => `"${row.join(" ")}"`).join(" "),
    gridTemplateRows: kept.map(({ track }) => track).join(" "),
  });
  for (const [name, element] of Object.entries(drawn.boxes)) {
    element.style.display = leftOut.has(name) ? "none" : "";
    element.style.visibility = !leftOut.has(name) && emptyOptional(name) ? "hidden" : "";
  }
}

/**
 * How tall a picture in a box of its own (text-image's figure) may be in a block, as a share of
 * the sheet's height inside its safe area. On a whole sheet the picture fills its box; a block has
 * no fixed box to fill, so the picture is drawn at the box's width at its own shape, and a tall
 * picture would otherwise take a whole sheet by itself. Half a sheet keeps a portrait photo
 * readable while leaving room for the text beside it. Change this one number to change that.
 */
export const BLOCK_PICTURE_SHARE = 0.5;

/**
 * Whether a layout's screens take a whole sheet even in a layout set that stacks its screens: a
 * layout that says so (`whole-sheet`, a title or section page), and any layout with a box that
 * bleeds to the sheet's edge or sits over another box. Those two are placed against the sheet's
 * edges, which a block does not have where the sheet does, so drawn as a block they would land in
 * the wrong place.
 */
export function takesWholeSheet(layout: Layout): boolean {
  return layout.wholeSheet || Object.values(layout.boxes).some((box) => box.bleed || box.over !== undefined);
}

/**
 * The least a picture in a box of its own is shrunk to in a block, as a share of the sheet's height
 * inside its safe area, when the block would otherwise be taller than the room on a sheet (see
 * `fitBlock`). A quarter of a sheet keeps a book cover or a photo recognisable; below that, the
 * page is better cut and reported, so the author shortens its notes.
 */
export const BLOCK_PICTURE_LEAST = 0.25;

/** A screen turned into its block: its height, and what was done to make it fit a sheet. */
export interface BlockFit {
  /** The block's height in canvas pixels. */
  height: number;
  /**
   * When the block's picture had to be drawn smaller than `BLOCK_PICTURE_SHARE` for the block to
   * fit the room it was given: the share of the sheet's height it was held to instead.
   */
  picture?: number;
  /**
   * True when the block was still taller than the room with its picture at `BLOCK_PICTURE_LEAST`,
   * or with no picture to shrink, and was cut at the room: whatever was below is not drawn.
   */
  cut?: boolean;
}

/**
 * Turns a drawn screen into its block, for a layout set that stacks its screens down each sheet
 * (issue 126), and returns the block's height in canvas pixels, measured by Chromium. `room`, when
 * given, is the most the block may be: the sheet's room less the header line drawn above it
 * (`fitBlock` says what happens to a block taller than that).
 */
export async function asBlock(drawn: DrawnCanvas, room?: number): Promise<number> {
  return (await fitBlock(drawn, room)).height;
}

/**
 * Turns a drawn screen into its block (asBlock), and says what was done to fit it in `room`.
 *
 * The screen was fitted, and drawn, on the whole sheet, so it splits where it would on a sheet of
 * its own. Here the grid's rows that shared out the sheet are made only as tall as their content
 * (a row the layout gives a fixed height in pixels keeps it). Left as they were, a grid with no set
 * height still keeps the proportions between such rows: paper's text-image shares its rows one to
 * three, and a page with a tall picture came out 2035 pixels high, taller than the sheet. The top
 * and bottom of the safe area are left out, and the canvas is cut to the grid's height. The width
 * does not change, so no line breaks differently from how it was measured. The canvas keeps its
 * height in its style, as every canvas does, so scaling it and framing it work as for a sheet.
 *
 * A picture in a box of its own is held to half the sheet (`BLOCK_PICTURE_SHARE`). On the whole
 * sheet, though, the grid had squeezed it into what the notes left over, and as a block it grows
 * back to that half whatever is under it. A portrait book cover with 19 lines of notes then made a
 * block taller than a sheet, and since a block is never split between sheets, its last lines were
 * drawn over the sheet's footer (issue 212). So when `room` is given and the block is taller, its
 * picture is drawn smaller, by as much as the block is too tall, down to `BLOCK_PICTURE_LEAST`.
 * Only the picture shrinks: the text keeps the size it has everywhere else in the handout, and is
 * not split, because the notes are one box and the page is read in one piece. A block still too
 * tall then is cut at `room`, and said to be (`cut`), so nothing is ever drawn past the room on a
 * sheet; the fit report tells the author to shorten the page.
 *
 * Without `room` (a set that scrolls, where a block may be any height) the block is never shrunk
 * or cut.
 *
 * A screen whose layout takes a whole sheet is left as it is, and its height is the sheet's.
 * drawScreen puts the canvas back to its whole sheet before it draws, so a canvas can be drawn and
 * turned into a block as often as needed.
 */
export async function fitBlock(drawn: DrawnCanvas, room?: number): Promise<BlockFit> {
  const { canvas, grid, frame } = drawn;
  if (takesWholeSheet(drawn.layout)) return { height: frame.canvas.height };
  const inner = frame.canvas.height - frame.safeArea.top - frame.safeArea.bottom;
  // In a block every row is only as tall as its content already, so there is no empty room for a
  // box to move up into (`follow`) or shrink out of (`height = "content"`); moved, it would overlap
  // the box above.
  clearPlacement(drawn);
  grid.style.gridTemplateRows = tracksOf(grid.style.gridTemplateRows)
    .map((track) => (/^\d+(\.\d+)?px$/.test(track) ? track : "auto"))
    .join(" ");
  // A picture in a box of its own was told to fill the box; here its box is as tall as it is. Once
  // its shape is known it is drawn at its own size, so it is narrowed to keep within this height
  // rather than shrunk inside a box of the full width (draw.ts, `--burfdeck-block-picture`).
  const pictures = [...grid.querySelectorAll<HTMLImageElement>("[data-role='figure'] img")];
  const holdPictures = (most: number): void => {
    for (const picture of pictures) {
      picture.style.maxHeight = `${most}px`;
      picture.style.setProperty("--burfdeck-block-picture", `${most}px`);
    }
  };
  holdPictures(inner * BLOCK_PICTURE_SHARE);
  // A picture's height is unknown until it is decoded, and a block measured before then would be
  // too short. They were decoded when the page was fitted, so this is quick.
  await picturesDecoded(grid);
  Object.assign(grid.style, { top: "0px", height: "auto" });
  canvas.dataset.block = "";
  delete canvas.dataset.cut;
  // The grid's own height, which a scaled canvas (in the window) does not change.
  const measure = (): number => Math.ceil(parseFloat(getComputedStyle(grid).height));
  let height = measure();
  const result: BlockFit = { height };
  // Whether the block is too tall goes by where its content ends, not by the grid's height. A
  // layout that ends in an empty row (paper's cards, which keep short cards from stretching) still
  // has the gap before that row in a block, so the grid runs on past the notes by that blank gap.
  // Counted, it made three pages of a lecture "too tall" by 5 to 24 pixels of empty paper.
  if (room === undefined || height <= room) {
    canvas.style.height = `${height}px`;
    return result;
  }
  if (pictures.length > 0) {
    // Taken off the tallest picture's drawn height, not off the cap: a wide picture is held by its
    // box's width and is already shorter than the cap. A few rounds, since a picture beside text
    // (text-image) may give back less height than it loses.
    const least = inner * BLOCK_PICTURE_LEAST;
    for (let round = 0; round < 4 && contentBottom(grid) > room; round++) {
      const tallest = Math.max(...pictures.map((picture) => picture.offsetHeight));
      if (tallest <= least + 0.5) break;
      const most = Math.max(least, tallest - (contentBottom(grid) - room));
      holdPictures(most);
      result.picture = Math.round((most / inner) * 100) / 100;
    }
    height = measure();
  }
  if (height > room) {
    // The canvas hides what lies outside it, so cutting its height cuts the block. Past content
    // that fits, only blank space is cut, and nothing is said.
    if (contentBottom(grid) > room + 0.5) {
      canvas.dataset.cut = "";
      result.cut = true;
    }
    height = Math.floor(room);
  }
  canvas.style.height = `${height}px`;
  return { ...result, height };
}

/**
 * How far down the grid its lowest box ends, in canvas pixels: the foot of the content drawn, with
 * no empty rows or gaps after it. Boxes left out (`display: none`) or hidden (an optional box the
 * page leaves empty) are not counted. Read from the layout's own offsets, which a scaled canvas
 * does not change.
 */
function contentBottom(grid: HTMLElement): number {
  let bottom = 0;
  for (const child of grid.children) {
    if (!(child instanceof HTMLElement) || child.style.display === "none" || child.style.visibility === "hidden") continue;
    bottom = Math.max(bottom, child.offsetTop + child.offsetHeight);
  }
  return bottom;
}

/** Puts a canvas turned into a block back to its whole sheet. Does nothing to one that is not. */
export function asSheet(drawn: DrawnCanvas): void {
  const { canvas, grid, frame } = drawn;
  if (canvas.dataset.block === undefined) return;
  delete canvas.dataset.block;
  delete canvas.dataset.cut;
  canvas.style.height = `${frame.canvas.height}px`;
  Object.assign(grid.style, { top: `${frame.safeArea.top}px`, height: `${frame.canvas.height - frame.safeArea.top - frame.safeArea.bottom}px` });
}

/**
 * Scales a canvas as a whole to fit `available` (the window, or a panel in the app), keeping its
 * proportions, and returns the scale. Only the picture is scaled: the layout inside it, and so
 * every line break, stays as it was at the canvas's own size.
 */
export function scaleCanvas(canvas: HTMLElement, available: { width: number; height: number }): number {
  const width = parseFloat(canvas.style.width);
  const height = parseFloat(canvas.style.height);
  const scale = Math.min(available.width / width, available.height / height);
  canvas.style.transform = `scale(${scale})`;
  return scale;
}
