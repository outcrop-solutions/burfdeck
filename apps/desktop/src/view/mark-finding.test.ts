import { describe, expect, it } from "vitest";
import { findMark, marginColumn, markColour, markScale, numberCallouts, outputRows, rowLength, rowText, stackCallouts, type Cell } from "./mark-finding.js";

/** A row as a terminal holds it: one cell a character, `cols` wide, empty cells after. */
const row = (text: string, cols = 60): Cell[] => {
  const cells: Cell[] = [...text].map((chars) => ({ chars, width: 1 }));
  while (cells.length < cols) cells.push({ chars: "", width: 1 });
  return cells;
};

describe("finding a mark's text", () => {
  const output = ["list_cards   List the cards in one column of the board", "  column (string, required)", "move_card    Move one card to another column", "list_cards again"].map((text) => rowText(row(text)));

  it("finds the first match, reading down, with its column and width", () => {
    expect(findMark(output, "list_cards")).toEqual({ row: 0, column: 0, width: 10 });
    expect(findMark(output, "column (string, required)")).toEqual({ row: 1, column: 2, width: 25 });
    expect(findMark(output, "another column")).toEqual({ row: 2, column: 30, width: 14 });
  });

  it("matches the text exactly as written", () => {
    expect(findMark(output, "List_Cards")).toBeUndefined();
    expect(findMark(output, "no_such_tool")).toBeUndefined();
    expect(findMark(output, "")).toBeUndefined();
  });

  it("never matches across two rows, so text the terminal wrapped is not found", () => {
    const wrapped = [rowText(row("a long line that ends with list_", 32)), rowText(row("cards on the next row", 32))];
    expect(findMark(wrapped, "list_cards")).toBeUndefined();
  });

  it("counts a wide character as the two columns it takes, so a mark after one lands on its text", () => {
    // 表 takes two cells: the second is empty with width 0, as xterm.js holds it.
    const cells: Cell[] = [{ chars: "表", width: 2 }, { chars: "", width: 0 }, ...row(" list_cards", 20)];
    const found = findMark([rowText(cells)], "list_cards");
    expect(found).toEqual({ row: 0, column: 3, width: 10 });
    expect(findMark([rowText(cells)], "表 l")).toEqual({ row: 0, column: 0, width: 4 });
  });

  it("looks only in the last command's output, leaving out the command's row and the prompt's", () => {
    // The command typed on row 4, its output on rows 5 to 9, the prompt on row 10.
    expect(outputRows(4, 10)).toEqual({ from: 5, to: 9 });
    // No command run yet: from the top.
    expect(outputRows(-1, 3)).toEqual({ from: 0, to: 2 });
    // A command still printing its first row: that row is looked in.
    expect(outputRows(4, 5)).toEqual({ from: 5, to: 5 });
    // Nothing printed yet.
    expect(outputRows(4, 4)).toBeUndefined();
  });

  it("puts the margin four columns beyond the longest row, spaces at the end left out", () => {
    const lengths = ["short", "a little longer row", "", "   "].map((text) => rowLength(rowText(row(text))));
    expect(lengths).toEqual([5, 19, 0, 0]);
    expect(marginColumn(lengths)).toBe(23);
  });
});

describe("numbering callouts", () => {
  it("numbers the marks with words that were found, 1, 2, 3, in the order they came in", () => {
    expect(
      numberCallouts([
        { callout: "The tool's name", found: true },
        { found: true },
        { callout: "Not there", found: false },
        { callout: "What it does", found: true },
        { callout: "What it needs", found: true },
      ]),
    ).toEqual([1, undefined, undefined, 2, 3]);
  });
});

describe("stacking callouts in the margin", () => {
  it("keeps each callout level with its mark's row when they are far apart", () => {
    // A callout one row tall, no gap: centred, so level with its row.
    expect(stackCallouts([2, 8, 14], 1, 0)).toEqual([0, 0, 0]);
  });

  it("moves a callout down below the one before when their marks are on the same or neighbouring rows", () => {
    // Callouts 1.3 rows tall with 0.3 rows between, for marks on rows 1, 1 and 2, as in the design.
    const offsets = stackCallouts([1, 1, 2], 1.3, 0.3);
    expect(offsets[0]).toBeCloseTo(-0.15);
    // Below the first: its top (0.85) plus its height and the gap, less its own row.
    expect(offsets[1]).toBeCloseTo(0.85 + 1.6 - 1);
    expect(offsets[2]).toBeCloseTo(0.85 + 3.2 - 2);
  });
});

describe("the mark's colour and size", () => {
  const colours = { colour: "#F5C451", colourOnLight: "#A86A00" };

  it("draws in whichever of the theme's two colours stands out more against the terminal", () => {
    expect(markColour(colours, "#141114")).toBe("#F5C451");
    // The burfdeck theme's cream terminal, where the bright amber all but vanishes.
    expect(markColour(colours, "#F6EEDC")).toBe("#A86A00");
    expect(markColour(colours, "#FFFFFF")).toBe("#A86A00");
  });

  it("scales the theme's pixels on a 1920 by 1080 screen with the terminal's font", () => {
    // The room's terminal on a 1920-wide screen, from a 1920-wide canvas: the code size itself.
    expect(markScale(28, 28, 1920)).toBe(1);
    // On a 1280-wide screen the font is two thirds the size, and so is the mark.
    expect(markScale(28 * (2 / 3), 28, 1920)).toBeCloseTo(2 / 3);
    // The presenter view draws at 14 pixels: half of a 28-pixel code size.
    expect(markScale(14, 28, 1920)).toBe(0.5);
    // A canvas half as wide: its code size is drawn twice as large on a 1920 screen.
    expect(markScale(28, 14, 960)).toBe(1);
  });
});
