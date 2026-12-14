// Which screen a line of a page is on, with pages read by `format` and screens made up by hand,
// so every expectation can be checked by reading the page.
import type { PageFit, Piece } from "@burfdeck/desktop/protocol";
import { readPage } from "@burfdeck/format";
import { describe, expect, it } from "vitest";
import { firstLineOfScreen, screenOfLine } from "./focus.js";

/** A fit with these screens; each piece is [item, index, of], and repeated pieces are marked. */
function fit(...screens: { pieces: [number, number, number][]; repeated?: [number, number, number][] }[]): PageFit {
  const piece = ([item, index, of]: [number, number, number]): Piece => ({ item, index, of });
  return {
    page: "test",
    screens: screens.map((screen) => {
      const pieces = screen.pieces.map(piece);
      return { items: [...new Set(pieces.map((each) => each.item))], pieces, repeated: (screen.repeated ?? []).map(piece) };
    }),
    bodySize: 35,
    problems: [],
    bodyStep: 0,
    boxHeight: 700,
    columns: {},
    boxSteps: {},
    code: {},
    fullness: screens.map(() => 1),
    layout: "title-body",
    sizes: { title: [64, 56, 48], body: [35, 30, 25], boxes: {} },
  };
}
const page = (...lines: string[]) => readPage(lines.join("\n") + "\n");

describe("screenOfLine", () => {
  // Line 1 the title, then four bullets on lines 3 to 6; two on each screen.
  const bullets = page("# Title", "", "- A", "- B", "- C", "- D");
  const twoByTwo = fit({ pieces: [[0, 0, 1], [1, 0, 1]] }, { pieces: [[2, 0, 1], [3, 0, 1]] });

  it("finds the screen an item is on", () => {
    expect([3, 4, 5, 6].map((line) => screenOfLine(bullets, twoByTwo, line))).toEqual([0, 0, 1, 1]);
  });

  it("puts the title and anything above the first item on the first screen", () => {
    expect(screenOfLine(bullets, twoByTwo, 1)).toBe(0);
    expect(screenOfLine(bullets, twoByTwo, 2)).toBe(0);
  });

  it("puts a line between items with the item above it", () => {
    // Paragraphs on lines 3, 5 and 7; the first two on screen 1, the third on screen 2.
    const paragraphs = page("# Title", "", "One", "", "Two", "", "Three");
    const cut = fit({ pieces: [[0, 0, 1], [1, 0, 1]] }, { pieces: [[2, 0, 1]] });
    expect(screenOfLine(paragraphs, cut, 6)).toBe(0);
    expect(screenOfLine(paragraphs, cut, 7)).toBe(1);
    // Past the last item: still the last item's screen.
    expect(screenOfLine(paragraphs, cut, 20)).toBe(1);
  });

  it("starts the next screen at a --- break", () => {
    // A on line 3, the break on line 5, B on line 7.
    const broken = page("# Title", "", "- A", "", "---", "", "- B");
    const cut = fit({ pieces: [[0, 0, 1]] }, { pieces: [[2, 0, 1]] });
    expect([4, 5, 6, 7].map((line) => screenOfLine(broken, cut, line))).toEqual([0, 1, 1, 1]);
  });

  it("finds the row of a table split over screens, with its header written on the first", () => {
    // Header on line 3, the separator on line 4, rows 1 to 4 on lines 5 to 8; rows 3 and 4 are on
    // screen 2 under the header again.
    const table = page("# Title", "", "| a | b |", "|---|---|", "| 1 | 1 |", "| 2 | 2 |", "| 3 | 3 |", "| 4 | 4 |");
    const cut = fit(
      { pieces: [[0, 0, 5], [0, 1, 5], [0, 2, 5]] },
      { pieces: [[0, 0, 5], [0, 3, 5], [0, 4, 5]], repeated: [[0, 0, 5]] },
    );
    expect([3, 5, 6, 7, 8].map((line) => screenOfLine(table, cut, line))).toEqual([0, 0, 0, 1, 1]);
  });

  it("finds the line of a code block split over screens", () => {
    // The fence on line 3, code on lines 4 to 7, the closing fence on line 8.
    const code = page("# Title", "", "```", "one();", "two();", "three();", "four();", "```");
    const cut = fit({ pieces: [[0, 0, 4], [0, 1, 4]] }, { pieces: [[0, 2, 4], [0, 3, 4]] });
    expect([3, 4, 5, 6, 7, 8].map((line) => screenOfLine(code, cut, line))).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it("puts a parent bullet on the screen it is written on, not the one it is repeated on", () => {
    // Parent on line 3, sub-bullets on lines 4 and 5; screen 2 repeats the parent.
    const family = page("# Title", "", "- Parent", "  - a", "  - b");
    const cut = fit({ pieces: [[0, 0, 1], [1, 0, 1]] }, { pieces: [[0, 0, 1], [2, 0, 1]], repeated: [[0, 0, 1]] });
    expect([3, 4, 5].map((line) => screenOfLine(family, cut, line))).toEqual([0, 0, 1]);
  });
});

describe("firstLineOfScreen", () => {
  it("gives the first line of a screen, where the window stepping back into a page's last screen sends nvim", () => {
    const bullets = page("# Title", "", "- A", "- B", "- C", "- D");
    const twoByTwo = fit({ pieces: [[0, 0, 1], [1, 0, 1]] }, { pieces: [[2, 0, 1], [3, 0, 1]] });
    expect([0, 1].map((screen) => firstLineOfScreen(bullets, twoByTwo, screen))).toEqual([1, 5]);
  });

  it("skips a parent bullet or a table header repeated at the screen's top, whose line is an earlier screen's", () => {
    const family = page("# Title", "", "- Parent", "  - a", "  - b");
    const cut = fit({ pieces: [[0, 0, 1], [1, 0, 1]] }, { pieces: [[0, 0, 1], [2, 0, 1]], repeated: [[0, 0, 1]] });
    expect(firstLineOfScreen(family, cut, 1)).toBe(5);
    const table = page("# Title", "", "| a | b |", "|---|---|", "| 1 | 1 |", "| 2 | 2 |", "| 3 | 3 |", "| 4 | 4 |");
    const rows = fit({ pieces: [[0, 0, 5], [0, 1, 5], [0, 2, 5]] }, { pieces: [[0, 0, 5], [0, 3, 5], [0, 4, 5]], repeated: [[0, 0, 5]] });
    expect(firstLineOfScreen(table, rows, 1)).toBe(7);
  });

  it("finds the line a code block carries on from", () => {
    const code = page("# Title", "", "```", "one();", "two();", "three();", "four();", "```");
    const cut = fit({ pieces: [[0, 0, 4], [0, 1, 4]] }, { pieces: [[0, 2, 4], [0, 3, 4]] });
    expect(firstLineOfScreen(code, cut, 1)).toBe(6);
  });

  it("gives the first line for a screen no line is on", () => {
    const bullets = page("# Title", "", "- A");
    expect(firstLineOfScreen(bullets, fit({ pieces: [[0, 0, 1]] }), 3)).toBe(1);
  });
});
