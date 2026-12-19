// The sums behind a demo's marks on its terminal (terminal-marks.ts draws them): where a mark's
// text is, which callouts get which numbers, where callouts in the margin go so they never cover
// each other, and which of the theme's two mark colours to draw in. Kept apart from the drawing,
// with no xterm.js and no page, so they can be tested on their own.
//
// Nothing here measures text. A terminal draws every character in cells of one width, so where a
// piece of text is comes down to counting cells, which the terminal's own buffer gives; the pixels
// are left to the window, which draws the mark in the terminal's own cells.

/** One cell of a terminal row, as xterm.js's buffer gives it: its characters, and how many columns it takes. */
export interface Cell {
  /** Empty for a cell with nothing written in it. */
  chars: string;
  /** 1, or 2 for a wide character (most Chinese, Japanese and Korean, many emoji); 0 for the cell a wide one spills into. */
  width: number;
}

/** A terminal row's text, with the column each character of it starts at. */
export interface RowText {
  text: string;
  /** For each UTF-16 unit of `text`, the column its character starts at. */
  columns: number[];
  /** For each UTF-16 unit of `text`, the column just after its character. */
  ends: number[];
}

/**
 * A row's text from its cells. A wide character takes two columns but is one character of text, so
 * a match's place in the text is not its column; this keeps both, so a mark after a wide character
 * still lands on its text. An empty cell is read as a space, as the room sees it.
 */
export function rowText(cells: readonly Cell[]): RowText {
  let text = "";
  const columns: number[] = [];
  const ends: number[] = [];
  cells.forEach((cell, column) => {
    // The second half of a wide character, already counted with its first.
    if (cell.width === 0) return;
    const chars = cell.chars === "" ? " " : cell.chars;
    text += chars;
    for (let unit = 0; unit < chars.length; unit++) {
      columns.push(column);
      ends.push(column + Math.max(1, cell.width));
    }
  });
  return { text, columns, ends };
}

/** Where a mark's text is: its row (as given), the column it starts at, and how many columns it takes. */
export interface Found {
  row: number;
  column: number;
  width: number;
}

/**
 * The first match of `text` in `rows`, read top to bottom, each row on its own: a mark never spans
 * two rows, so text the terminal wrapped onto a second row is not found, and the presenter view
 * says so (docs/file-formats.md, section 9). Matched exactly as written, case and spaces included,
 * as the command printed it. Undefined when it is not there, or `text` is empty.
 */
export function findMark(rows: readonly RowText[], text: string): Found | undefined {
  if (text === "") return undefined;
  for (const [row, line] of rows.entries()) {
    const at = line.text.indexOf(text);
    if (at === -1) continue;
    const column = line.columns[at] ?? 0;
    const end = line.ends[at + text.length - 1] ?? column + text.length;
    return { row, column, width: end - column };
  }
  return undefined;
}

/**
 * Which rows a mark looks in: those after the row the last command was run on (`command`, or from
 * the top when no command has run, -1) up to the row before the cursor's, where the shell's prompt
 * now waits. The prompt row is left out, since it is not output, unless the command printed
 * nothing on a row of its own yet (the cursor still on the first row after it). Undefined when
 * there is nothing to look in.
 */
export function outputRows(command: number, cursor: number): { from: number; to: number } | undefined {
  const from = command + 1;
  const to = cursor - 1 >= from ? cursor - 1 : cursor;
  return to >= from ? { from, to } : undefined;
}

/**
 * The number each mark's callout shows, in the order the marks came in: 1, 2, 3 for the marks
 * that have words and were found; undefined for the rest. A mark not found, or with no words, takes
 * no number, so the room never sees a gap in the count.
 */
export function numberCallouts(marks: readonly { callout?: string | undefined; found: boolean }[]): (number | undefined)[] {
  let next = 1;
  return marks.map((mark) => (mark.found && mark.callout !== undefined ? next++ : undefined));
}

/**
 * How far below its own row each callout in the margin is drawn, in rows, so none covers another.
 * Each is drawn level with its mark's row when it can be; when marks sit on the same or
 * neighbouring rows, a callout is moved down to just below the one before it. `rows` is each
 * callout's mark row in the order they are numbered; `height` and `gap` are a callout's height and
 * the space between two, in rows. The first callout's top is centred on its row.
 */
export function stackCallouts(rows: readonly number[], height: number, gap: number): number[] {
  const offsets: number[] = [];
  let below = -Infinity;
  for (const row of rows) {
    // Centred on the row: a callout taller than a row reaches a little above it.
    const top = Math.max(row + (1 - height) / 2, below);
    offsets.push(top - row);
    below = top + height + gap;
  }
  return offsets;
}

/**
 * The column the margin's callouts start at: four columns to the right of the longest of the
 * output's rows (their lengths, without the spaces at their ends), so they sit in the empty space
 * beside what was printed. A callout too wide to fit there is moved left by the window, which
 * knows how wide it is drawn, to end at the terminal's right edge.
 */
export function marginColumn(lengths: readonly number[]): number {
  return Math.max(0, ...lengths) + 4;
}

/** How long a row's text is, in columns, without the spaces at its end. */
export function rowLength(row: RowText): number {
  const last = row.text.trimEnd().length - 1;
  return last < 0 ? 0 : (row.ends[last] ?? last + 1);
}

/** How bright a `#RRGGBB` colour looks, from 0 (black) to 1 (white): WCAG's relative luminance. */
function luminance(hex: string): number {
  const value = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1];
  if (value === undefined) return 0;
  const channel = (start: number): number => {
    const c = parseInt(value.slice(start, start + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/**
 * How far apart two colours are to the eye, from 1 (the same) to 21 (black on white): WCAG's
 * contrast ratio. The same sum packages/design uses to check the theme's colours; written again
 * here because that package runs in Node and this runs in the presenting window.
 */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The mark colour to draw in over a terminal of `background`: the theme's colour for dark
 * backgrounds or its colour for light ones, whichever stands out more. The theme cannot know which
 * a terminal will have (the burfdeck theme's own is cream, on which its bright amber all but
 * vanishes), so the choice is made where the mark is drawn.
 */
export function markColour(colours: { colour: string; colourOnLight: string }, background: string): string {
  return contrast(colours.colour, background) >= contrast(colours.colourOnLight, background) ? colours.colour : colours.colourOnLight;
}

/**
 * How many pixels of this terminal one pixel of the theme's `[marks]` sizes is. Those sizes are
 * pixels on a 1920 by 1080 screen, scaled as a slide is; the terminal's characters are the code
 * size on the layout set's canvas (`canvasWidth` wide), scaled the same way. So a size grows with
 * the terminal's font, which keeps a mark's line the same thickness beside its text in the room's
 * window and in the presenter view, where the room's terminal is drawn smaller.
 */
export function markScale(fontSize: number, codeSize: number, canvasWidth: number): number {
  const atFullScreen = codeSize * (1920 / canvasWidth);
  return atFullScreen > 0 ? fontSize / atFullScreen : 1;
}
