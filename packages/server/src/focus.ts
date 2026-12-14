// Which screen of a page a line of its file is on, so the window can show the screen the nvim
// cursor is in (issue 23).
//
// A page's screens are lists of pieces (a whole item, one row of a table, or one line of a code
// block), and `format` keeps the line every item and every table row starts on in the file. So a
// cursor line maps to a piece, and the piece to the first screen that shows it. A piece shown
// again at the top of a later screen (a parent bullet, a table's header row) is only ever repeated
// after the screen it is written on, so the first screen showing it is that one.
//
// Lines between items belong to the item above them: a blank line after the last bullet of a
// screen is still that screen, which is where the next bullet typed there would usually land. A
// `---` break starts the next screen, so its line and the lines after it belong to the item
// after it. Anything above the first item (front matter, the title) is the first screen.
import type { PageFit } from "@burfdeck/desktop/protocol";
import type { Item, Page } from "@burfdeck/format";

/** The piece of `item` that `line` falls in: a table row, a line of code, or 0 for the whole item. */
function pieceOf(item: Item, line: number): number {
  const node = item.content[0];
  if (node?.type === "table") {
    let row = 0;
    node.children.forEach((child, index) => {
      if ((child.position?.start.line ?? Infinity) <= line) row = index;
    });
    return row;
  }
  if (node?.type === "code") {
    // The opening fence is on the item's first line; the code's first line is the line after.
    const lines = node.value.split("\n").length;
    return Math.min(Math.max(line - item.line - 1, 0), lines - 1);
  }
  return 0;
}

/** The first screen (from 0) showing piece `index` of item `item`. */
function screenShowing(fit: PageFit, item: number, index: number): number | undefined {
  const at = fit.screens.findIndex((screen) => screen.pieces.some((piece) => piece.item === item && piece.index === index));
  return at === -1 ? undefined : at;
}

/** The screen (from 0) that `line` of the page's file is on, by the page's fit. */
export function screenOfLine(page: Page, fit: PageFit, line: number): number {
  const body = page.body;
  const inside = body.findIndex((item) => item.line <= line && line <= item.endLine);
  if (inside !== -1) {
    const item = body[inside];
    if (item?.kind === "break") return screenAfter(body, fit, inside);
    if (item !== undefined) return screenShowing(fit, inside, pieceOf(item, line)) ?? screenShowing(fit, inside, 0) ?? 0;
  }
  // Between items: the item above, unless that is a `---` break, which starts the next screen.
  let above = -1;
  body.forEach((item, index) => {
    if (item.endLine < line) above = index;
  });
  if (above === -1) return 0;
  const item = body[above];
  if (item?.kind === "break") return screenAfter(body, fit, above);
  const last = fit.screens.reduce((found, screen, at) => (screen.pieces.some((piece) => piece.item === above) ? at : found), -1);
  return last === -1 ? 0 : last;
}

/**
 * The first line of the page's file on screen `screen` (from 0), by the page's fit: the line nvim
 * is taken to when the window steps back into a page's last screen (issue 156). It is worked out
 * from screenOfLine above, line by line, rather than from the screen's first piece, so the two
 * always agree: going to this line puts nvim's cursor on exactly this screen, and the window,
 * which follows the cursor, stays on it. A screen's first piece can be a parent bullet or a
 * table's header row repeated from an earlier screen, whose line belongs to that earlier screen.
 * A screen no line belongs to gives the page's first line.
 */
export function firstLineOfScreen(page: Page, fit: PageFit, screen: number): number {
  const last = page.body.reduce((end, item) => Math.max(end, item.endLine), 1);
  for (let line = 1; line <= last; line++) if (screenOfLine(page, fit, line) === screen) return line;
  return 1;
}

/** The screen of the first item after the break at `index`. */
function screenAfter(body: Item[], fit: PageFit, index: number): number {
  for (let next = index + 1; next < body.length; next++) {
    const screen = screenShowing(fit, next, 0);
    if (screen !== undefined) return screen;
  }
  return Math.max(fit.screens.length - 1, 0);
}
