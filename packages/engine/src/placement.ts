// Moves a layout's boxes up under the box above them, and shrinks a box to its content, for the
// two layout fields that ask for it: `follow` and `height = "content"` (docs/file-formats.md,
// section 4).
//
// The problem: a layout's grid sizes every box for the longest page that will use it. On a short
// page, the text box is a third full, and a callout in the row under it sat at the foot of the
// slide, under a band of empty box. Two cards side by side were two tall panels, each with a line
// at the top. Nothing was wrong with the fitting; the empty band was the grid doing what it was
// told.
//
// Why not change the grid: the rows decide how much room the text has, and so where a long page
// splits between screens. Sizing the text box's row to its content would leave nothing to fit
// the text into (the fitting warns about exactly that, `text-box-unsized`), and making each
// page's grid different would make the same page type look different from page to page in ways
// the theme did not ask for. So the grid, the fitting and the split stay exactly as they were,
// and the boxes are moved and shrunk only once the page is fitted, as they are drawn. The type
// sizes are the ones the whole grid gave, so nothing grows or shrinks from page to page.
//
// What was done: once a page is fitted, every box is drawn at its final size, so how much of its
// place each box leaves empty can be measured. A box that follows another is drawn higher by the
// room the box it follows leaves empty, plus however far that box was itself moved, so a chain
// (a callout under the text, a "Curious?" line under the callout) closes up together. The text
// box's empty room differs from screen to screen of a page that spills, so the moves are worked
// out per screen. A box only as tall as its content takes the height of its text and padding,
// and the boxes beside it (starting on the same row of the layout's drawing) that say the same
// take the tallest of them, so a row of cards stays level.
//
// Both are worked out when the page is fitted, and carried in the plan as plain numbers, so the
// window, the presenting windows and the exports draw them without measuring anything (summary,
// section 11: only the thing that fitted the page measures it).
import type { DrawnCanvas } from "./grid.js";

/** What placeBoxes draws: each shrunk box's height, and how far each following box is drawn higher. */
export interface Placement {
  /** By box name, the whole height (padding included) of each box drawn only as tall as its content. */
  heights?: Record<string, number>;
  /** By box name, how many canvas pixels higher than its place in the grid a box is drawn. */
  moved?: Record<string, number>;
}

/**
 * Puts every box of the canvas back in its place in the grid, at its full size: what placeBoxes
 * did is undone. Called before a page is fitted, so a canvas left showing one page's screen is
 * measured as the layout draws it, and by asBlock, whose rows are already only as tall as their
 * content, so a box moved up on the sheet would overlap the one above it in the block.
 */
export function clearPlacement(canvas: DrawnCanvas): void {
  for (const element of Object.values(canvas.boxes)) {
    Object.assign(element.style, { translate: "", alignSelf: "", height: element.dataset.bleed === undefined ? "" : element.style.height });
  }
}

/** Draws a screen's boxes moved and shrunk as worked out when the page was fitted. */
export function placeBoxes(canvas: DrawnCanvas, placement: Placement): void {
  clearPlacement(canvas);
  for (const [name, height] of Object.entries(placement.heights ?? {})) {
    const element = canvas.boxes[name];
    if (element === undefined) continue;
    // The height measured is the box's whole height. A box on a theme's panel is sized with its
    // padding included (theme.ts); any other box has none, so the two are the same.
    const style = getComputedStyle(element);
    const inside = style.boxSizing === "border-box" ? 0 : edges(style);
    Object.assign(element.style, { alignSelf: "start", height: `${Math.max(0, height - inside)}px` });
  }
  for (const [name, by] of Object.entries(placement.moved ?? {})) {
    const element = canvas.boxes[name];
    if (element !== undefined) element.style.translate = `0 ${-by}px`;
  }
}

/**
 * The height of each box the layout draws only as tall as its content (`height = "content"`), with
 * its padding, as drawn now; boxes in the same row of the layout's drawing take the tallest of
 * them. Never taller than the box's place: a box too full for its place is cut off there, as it
 * would be without the field.
 */
export function contentHeights(canvas: DrawnCanvas): Record<string, number> {
  const heights: Record<string, number> = {};
  const rows = new Map<number, string[]>();
  for (const box of Object.values(canvas.layout.boxes)) {
    const element = canvas.boxes[box.name];
    if (box.height !== "content" || element === undefined || element.style.display === "none") continue;
    heights[box.name] = Math.min(Math.ceil(usedHeight(element)), Math.floor(element.getBoundingClientRect().height));
    rows.set(box.area.top, [...(rows.get(box.area.top) ?? []), box.name]);
  }
  for (const names of rows.values()) {
    const tallest = Math.max(...names.map((name) => heights[name] ?? 0));
    for (const name of names) heights[name] = tallest;
  }
  return heights;
}

/**
 * How far each box that follows another is drawn higher, given how much of the text box is empty
 * on this screen (`flowEmpty`, in canvas pixels) and the heights contentHeights gave. `gone` names
 * boxes drawn on the sheet as measured but left out of this screen (speaker notes after a page's
 * first screen): they leave nothing empty to move into. Whole pixels, rounded down, so a box never
 * overlaps the last line of the one above it.
 */
export function followMoves(canvas: DrawnCanvas, flowEmpty: number, heights: Record<string, number>, gone: ReadonlySet<string> = new Set()): Record<string, number> {
  const { layout } = canvas;
  const empty = (name: string): number => {
    const box = layout.boxes[name];
    const element = canvas.boxes[name];
    if (box === undefined || element === undefined || gone.has(name) || element.style.display === "none") return 0;
    if (box.flows) return Math.max(0, flowEmpty);
    const place = element.getBoundingClientRect().height;
    // An optional box the page leaves empty, in a row that stays, is hidden but keeps its place
    // (grid.ts, leaveOutEmpty): all of it is empty.
    if (element.style.visibility === "hidden") return place;
    return Math.max(0, place - (heights[name] ?? usedHeight(element)));
  };
  const moved: Record<string, number> = {};
  // A box may only follow one above it (format's readLayout), so following the chain always ends.
  const moveOf = (name: string): number => {
    const followed = layout.boxes[name]?.follow;
    if (followed === undefined) return 0;
    return (moved[followed] ?? moveOf(followed)) + empty(followed);
  };
  for (const box of Object.values(layout.boxes)) {
    if (box.follow === undefined || gone.has(box.name) || canvas.boxes[box.name]?.style.display === "none") continue;
    const by = Math.floor(moveOf(box.name));
    if (by > 0) moved[box.name] = by;
  }
  return moved;
}

/** A box's padding and borders, top and bottom. */
function edges(style: CSSStyleDeclaration): number {
  return [style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth].reduce((sum, each) => sum + (parseFloat(each) || 0), 0);
}

/** The height a box's content takes, with the box's padding and borders: its text, or nothing. */
function usedHeight(element: HTMLElement): number {
  const drawn = element.querySelector<HTMLElement>("[data-burfdeck='flow']");
  return (drawn?.getBoundingClientRect().height ?? 0) + edges(getComputedStyle(element));
}
