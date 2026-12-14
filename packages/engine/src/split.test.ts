// The split rule with made-up heights: no font and no browser needed, so every expectation can be
// worked out by hand. (It still runs in the engine's Chromium project, like the rest of the engine.)
import { describe, expect, it } from "vitest";
import type { FitResult } from "./fit.js";
import { splitPage } from "./split.js";

/**
 * A measurement as fitFlow would give it: one height per item at each step, largest size first.
 * `heights` gives step 0; each later step scales them, as smaller text is shorter.
 */
function measured(options: { box: number; heights: number[]; scales?: number[]; gap?: number; parts?: number[][]; columns?: number }): FitResult {
  const scales = options.scales ?? [1, 0.8, 0.6];
  const gap = options.gap ?? 0;
  const parts = options.parts ?? [options.heights.map((_, index) => index)];
  const steps = scales.map((scale, step) => {
    const heights = options.heights.map((height) => height * scale);
    return {
      bodySize: [35, 30, 25][step] ?? 25,
      gap: gap * scale,
      heights,
      partHeights: parts.map((part) => part.reduce((sum, i) => sum + (heights[i] ?? 0), 0) + gap * scale * Math.max(part.length - 1, 0)),
      code: {},
    };
  });
  const fitting = steps.findIndex((step) => step.partHeights.every((height) => height <= options.box));
  // Every item is one piece here: splitting tables and code into rows and lines is keep.test.ts's.
  const pieces = options.heights.map((_, item) => ({ item, index: 0, of: 1 }));
  return { boxHeight: options.box, columns: options.columns ?? 1, pieces, parts, scaled: [], steps, step: fitting === -1 ? steps.length - 1 : fitting, fits: fitting !== -1 };
}

const equal = (count: number, height = 100): number[] => Array.from({ length: count }, () => height);
const sizes = (screens: number[][]): number[] => screens.map((screen) => screen.length);

describe("a page that fits", () => {
  it("is one screen, at the largest step that fits", () => {
    // 4 × 100 = 400 fits a 450 box at step 0.
    expect(splitPage(measured({ box: 450, heights: equal(4) }))).toEqual({ step: 0, screens: [[0, 1, 2, 3]], tooBig: [], repeated: [[]], columns: [[[0, 1, 2, 3]]], columnsRepeated: [[[]]] });
  });
});

describe("step 1: fewest screens", () => {
  it("uses two screens when one will not hold the page even at the smallest size", () => {
    // At the smallest step (× 0.6) 8 × 60 = 480 is over 450; two screens hold it.
    expect(splitPage(measured({ box: 450, heights: equal(8) })).screens).toHaveLength(2);
  });

  it("uses three when two will not", () => {
    // At × 0.6, 20 items are 1200; two screens of 10 would be 600 each, over 450; three fit.
    expect(splitPage(measured({ box: 450, heights: equal(20) })).screens).toHaveLength(3);
  });

  it("counts the gaps between items, not just the items", () => {
    // Gaps of 30: 4 × 100 + 3 × 30 = 490 is over 450 at step 0, but at step 1 (× 0.8) it is
    // 320 + 72 = 392, so the page shrinks rather than spilling. Gaps of 150: even at the smallest
    // step (× 0.6) it is 240 + 3 × 90 = 510, over 450, so it must spill.
    expect(splitPage(measured({ box: 450, heights: equal(4), gap: 30 })).screens).toHaveLength(1);
    expect(splitPage(measured({ box: 450, heights: equal(4), gap: 150 })).screens).toHaveLength(2);
  });
});

describe("step 2: even, by height", () => {
  it("makes eight equal bullets four and four, never seven and one", () => {
    expect(sizes(splitPage(measured({ box: 450, heights: equal(8) })).screens)).toEqual([4, 4]);
  });

  it("gives the extra one to the first screen when the count is odd", () => {
    expect(sizes(splitPage(measured({ box: 450, heights: equal(9) })).screens)).toEqual([5, 4]);
  });

  it("weighs items by height, so one long item takes the place of several short ones", () => {
    // One 300-tall item, then six of 100. At × 0.6, 180 + 6 × 60 = 540 needs two screens.
    // Even by height: [300] and [100 × 6] would be 300 and 600; [300, 100, 100] and
    // [100 × 4] are 500 and 400, the evenest, at step 0, where both fit a 520 box.
    const result = splitPage(measured({ box: 520, heights: [300, ...equal(6)] }));
    expect(result.screens).toEqual([[0, 1, 2], [3, 4, 5, 6]]);
    expect(result.step).toBe(0);
  });

  it("keeps the items in their order", () => {
    const { screens } = splitPage(measured({ box: 450, heights: equal(11) }));
    expect(screens.flat()).toEqual(Array.from({ length: 11 }, (_, i) => i));
  });
});

describe("step 3: one size, the largest every screen allows", () => {
  it("uses one step on every screen", () => {
    // 9 × 100 in a 450 box: two screens of 5 and 4. At step 0, 500 is over; at step 1 (× 0.8),
    // 5 × 80 = 400 fits, so both screens use step 1, not one screen at each size.
    expect(splitPage(measured({ box: 450, heights: equal(9) })).step).toBe(1);
  });

  it("jumps back up to the largest size when the page spills", () => {
    // 11 items of 100 fit a 700 box only at the smallest step (11 × 60 = 660). The twelfth
    // makes it spill, the items rebalance to six and six, and 6 × 100 = 600 fits at step 0.
    expect(splitPage(measured({ box: 700, heights: equal(11) }))).toMatchObject({ step: 2, screens: [expect.any(Array)] });
    const spilled = splitPage(measured({ box: 700, heights: equal(12) }));
    expect(spilled.step).toBe(0);
    expect(sizes(spilled.screens)).toEqual([6, 6]);
  });
});

describe("--- breaks", () => {
  it("splits each part on its own and never balances across a break", () => {
    // Part one: 3 items. Part two: 9 items, which need two screens (5 and 4). The break is a
    // fixed boundary, so part one stays alone rather than taking some of part two.
    const heights = equal(12);
    const result = splitPage(measured({ box: 450, heights, parts: [[0, 1, 2], [3, 4, 5, 6, 7, 8, 9, 10, 11]] }));
    expect(result.screens).toEqual([[0, 1, 2], [3, 4, 5, 6, 7], [8, 9, 10, 11]]);
  });

  it("uses one size across all parts", () => {
    // Part one would fit at step 0 alone, but part two's screens need step 1, so both use it.
    const result = splitPage(measured({ box: 450, heights: equal(12), parts: [[0, 1, 2], [3, 4, 5, 6, 7, 8, 9, 10, 11]] }));
    expect(result.step).toBe(1);
  });
});

describe("an item too big for any screen", () => {
  it("gets a screen of its own and is reported, never split", () => {
    // Item 2 is 1000 tall: 600 even at the smallest step, over the 450 box.
    const result = splitPage(measured({ box: 450, heights: [100, 100, 1000, 100, 100] }));
    expect(result.tooBig).toEqual([2]);
    expect(result.screens).toEqual([[0, 1], [2], [3, 4]]);
  });

  it("does not hold the rest of the page to the smallest size", () => {
    expect(splitPage(measured({ box: 450, heights: [100, 100, 1000, 100, 100] })).step).toBe(0);
  });
});

describe("editing", () => {
  it("flows back onto fewer screens when items are deleted", () => {
    expect(splitPage(measured({ box: 450, heights: equal(9) })).screens).toHaveLength(2);
    expect(splitPage(measured({ box: 450, heights: equal(7) })).screens).toHaveLength(1);
  });
});

describe("groups that must stay together", () => {
  it("never puts a screen break inside a group", () => {
    // Eight items, with 3 and 4 held together: the even cut after 4 would separate them, so the
    // split moves the cut rather than break the group.
    const result = splitPage(measured({ box: 450, heights: equal(8) }), { grouping: () => [[0], [1], [2], [3, 4], [5], [6], [7]] });
    for (const screen of result.screens) expect(screen.includes(3)).toBe(screen.includes(4));
    expect(result.screens.flat()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("a page whose later screens continue in another layout", () => {
  // The first screen's box is 450 tall (text-image's text column, beside the picture); later
  // screens' boxes are 900 (title-body, the whole width and nothing beside it). Twelve items of
  // 100 at the largest size.
  const first = measured({ box: 450, heights: equal(12) });
  const later = measured({ box: 900, heights: equal(12) });

  it("fills the first screen by its own box and the rest by theirs", () => {
    // At the largest size the first screen holds 4 and a later one 9: two screens at the largest
    // size, the first with 4 and the second with 8, each as full as the other in its own box.
    // Measured as if every screen were the first, two screens need the smallest size.
    const result = splitPage(first, { later });
    expect(result.step).toBe(0);
    expect(sizes(result.screens)).toEqual([4, 8]);
    expect(splitPage(first)).toMatchObject({ step: 2, screens: [expect.any(Array), expect.any(Array)] });
  });

  it("spreads the screens evenly by how full each box is, not by count", () => {
    // Ten items at the largest size: the first screen holds at most 4, a later one 9. Three and
    // seven fill the boxes most evenly (3 of 4.5 and 7 of 9); five and five would not even fit.
    const ten = splitPage(measured({ box: 450, heights: equal(10) }), { later: measured({ box: 900, heights: equal(10) }) });
    expect(ten.step).toBe(0);
    expect(sizes(ten.screens)).toEqual([3, 7]);
  });

  it("measures every screen after a --- break in the later layout", () => {
    // A break after item 2: the first part is the first screen; the second part, 10 items, fits one
    // later screen (900) though it would need three first-layout screens.
    const parts = [[0, 1], [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]];
    const result = splitPage(measured({ box: 450, heights: equal(12), parts }), { later: measured({ box: 900, heights: equal(12), parts }) });
    expect(sizes(result.screens)).toEqual([2, 10]);
  });

  it("judges an item too tall by the screen it lands on", () => {
    // An 800-tall item (480 at the smallest size) is too tall for the first box (450), but fits a
    // later one (900): reported only when it is the first thing on the page.
    const tall = splitPage(measured({ box: 450, heights: [800, 100, 100] }), { later: measured({ box: 900, heights: [800, 100, 100] }) });
    expect(tall.tooBig).toEqual([0]);
    const second = splitPage(measured({ box: 450, heights: [100, 800, 100] }), { later: measured({ box: 900, heights: [100, 800, 100] }) });
    expect(second.tooBig).toEqual([]);
  });
});

describe("a box filled in two columns", () => {
  // Each column is a 450-tall box; items are 100 at the largest size, 80, then 60.
  const columnsOf = (result: ReturnType<typeof splitPage>): number[][] => result.columns.map((screen) => screen.map((column) => column.length));

  it("fills the left column, then the right, on one screen", () => {
    // Eight items: four a column at the largest size.
    const result = splitPage(measured({ box: 450, heights: equal(8), columns: 2 }));
    expect(result.step).toBe(0);
    expect(columnsOf(result)).toEqual([[4, 4]]);
    expect(result.screens).toEqual([[0, 1, 2, 3, 4, 5, 6, 7]]);
  });

  it("balances the two columns rather than filling the left one first", () => {
    // Six items fit one column at the smallest size, but three and three keep the largest.
    expect(columnsOf(splitPage(measured({ box: 450, heights: equal(6), columns: 2 })))).toEqual([[3, 3]]);
  });

  it("fills both columns of the last screen, which keeps a larger size", () => {
    // Twenty items need three columns at the smallest size (seven a column), so two screens.
    // Spread over all four columns of those two screens, five a column fit one size down; spread
    // over three, they would need the smallest.
    const result = splitPage(measured({ box: 450, heights: equal(20), columns: 2 }));
    expect(columnsOf(result)).toEqual([
      [5, 5],
      [5, 5],
    ]);
    expect(result.step).toBe(1);
  });

  it("leaves the right column empty when there is only one item", () => {
    expect(columnsOf(splitPage(measured({ box: 450, heights: equal(1), columns: 2 })))).toEqual([[1]]);
  });

  it("starts a new screen, not a new column, at a --- break", () => {
    const parts = [[0, 1], [2, 3]];
    expect(columnsOf(splitPage(measured({ box: 450, heights: equal(4), parts, columns: 2 })))).toEqual([[1, 1], [1, 1]]);
  });

  it("repeats a parent at the top of a column that starts inside its list", () => {
    // Item 0 is a parent of everything after it; a column starting with any of them shows it again.
    const result = splitPage(measured({ box: 450, heights: equal(8), columns: 2 }), { repeat: (piece) => (piece > 0 ? [0] : []) });
    expect(result.columns[0]?.[1]?.[0]).toBe(0);
    expect(result.repeated[0]).toEqual([0]);
  });
});
