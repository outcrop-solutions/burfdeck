// The keep-together rules (summary, section 4), one or more tests each. Pages are read by `format`
// from markdown, so the items have their real kinds, depths, parents and keep-with-next marks; the
// heights are made up, so every expectation can be worked out by hand.
import { readPage, type Item } from "@burfdeck/format";
import { describe, expect, it } from "vitest";
import { piecesOf, type FitResult } from "./fit.js";
import { keepTogether, splitItems } from "./keep.js";

/** A page's body items, read from markdown lines. */
const body = (...lines: string[]): Item[] => readPage(lines.join("\n") + "\n").body;

/**
 * A measurement of `items` as fitFlow would give it: every item `height` tall at step 0 (or as
 * `heights` says, by item), shrinking to × 0.8 and × 0.6 at the next two steps, with no gaps, in
 * one part unless `parts` says otherwise (by piece). A table or code block is measured in pieces,
 * one per row or line (fit.ts); its height is shared equally between them.
 */
function measured(items: Item[], box: number, options: { height?: number; heights?: Record<number, number>; parts?: number[][] } = {}): FitResult {
  const pieces = piecesOf(items);
  const base = pieces.map((piece) => (options.heights?.[piece.item] ?? options.height ?? 100) / piece.of);
  const parts = options.parts ?? [pieces.map((_, index) => index).filter((index) => items[pieces[index]?.item ?? -1]?.kind !== "break")];
  const steps = [1, 0.8, 0.6].map((scale, step) => {
    const heights = base.map((height, index) => (items[pieces[index]?.item ?? -1]?.kind === "break" ? 0 : height * scale));
    return { bodySize: [35, 30, 25][step] ?? 25, gap: 0, heights, partHeights: parts.map((part) => part.reduce((sum, i) => sum + (heights[i] ?? 0), 0)), code: {} };
  });
  return { boxHeight: box, columns: 1, pieces, parts, scaled: [], steps, step: 0, fits: false };
}

/** Which screen each item is on (the first, if it is repeated). */
const screenOf = (screens: number[][], item: number): number => screens.findIndex((screen) => screen.includes(item));

describe("rule 1: an item is never split", () => {
  it("puts every item whole on exactly one screen, in order", () => {
    // Twelve bullets, one of them three times as tall: each lands on one screen, never two.
    const items = body(...Array.from({ length: 12 }, (_, i) => `- Point ${i}`));
    const result = splitItems(items, measured(items, 450, { heights: { 5: 300 } }));
    expect(result.screens.flat()).toEqual(items.map((_, index) => index));
  });
});

describe("rule 1: a table or code block too tall for a screen is split between rows or lines", () => {
  // A table of a header and nine rows, 1000 tall in all: 100 a row at step 0, 60 at the smallest,
  // so 600 at the smallest, over the 450 box. Pieces: 0 is the header, 1 to 9 the rows.
  const glossary = body("| Term | Meaning |", "|---|---|", ...Array.from({ length: 9 }, (_, i) => `| ${i} | Meaning ${i} |`));

  it("keeps a table whole when it fits a screen", () => {
    // The same table, 600 tall: 360 at the smallest step, so it fits and is never cut.
    const result = splitItems(glossary, measured(glossary, 450, { heights: { 0: 600 } }));
    expect(result.screens).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]]);
  });

  it("splits a table too tall for any screen between rows, showing the header again", () => {
    const result = splitItems(glossary, measured(glossary, 450, { heights: { 0: 1000 } }));
    expect(result.tooBig).toEqual([]);
    expect(result.screens).toHaveLength(2);
    expect(result.screens[0]?.[0]).toBe(0);
    expect(result.screens[1]?.[0]).toBe(0);
    expect(result.repeated).toEqual([[], [0]]);
    // Every row once.
    expect(result.screens.flat().filter((piece) => piece !== 0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("never leaves the header alone at the foot of a screen", () => {
    // A bullet (piece 0), then the table: header (piece 1) and nine rows (2 to 10). The header is
    // grouped with the first row, so no cut can fall between them.
    const items = body("- Before", "", "| Term | Meaning |", "|---|---|", ...Array.from({ length: 9 }, (_, i) => `| ${i} | Meaning ${i} |`));
    const fit = measured(items, 450, { heights: { 0: 300, 1: 1000 } });
    const groups = keepTogether(items, fit).grouping(fit.parts[0] ?? []);
    expect(groups.find((group) => group.includes(1))).toEqual([1, 2]);
    for (const screen of splitItems(items, fit).screens) expect(screen.at(-1)).not.toBe(1);
  });

  it("does not repeat a header row with nothing written in it", () => {
    // A glossary written with an empty header (`| | |`): repeating it would only add a blank strip.
    const plain = body("| | |", "|---|---|", ...Array.from({ length: 9 }, (_, i) => `| ${i} | Meaning ${i} |`));
    const result = splitItems(plain, measured(plain, 450, { heights: { 0: 1000 } }));
    expect(result.screens).toHaveLength(2);
    expect(result.repeated).toEqual([[], []]);
    expect(result.screens.flat()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("counts the repeated header, so no screen overflows", () => {
    // A tall header (half the table's height) over nine short rows.
    const fit = measured(glossary, 450, { heights: { 0: 1000 } });
    const tallHeader = { ...fit, steps: fit.steps.map((step) => ({ ...step, heights: step.heights.map((height, index) => (index === 0 ? height * 4 : height)) })) };
    const result = splitItems(glossary, tallHeader);
    const heights = tallHeader.steps[result.step]?.heights ?? [];
    for (const screen of result.screens) expect(screen.reduce((sum, piece) => sum + (heights[piece] ?? 0), 0)).toBeLessThanOrEqual(450);
  });

  it("splits a code block too tall for any screen between lines, repeating nothing", () => {
    // Twelve lines, 1200 tall: 720 at the smallest step.
    const code = body("```", ...Array.from({ length: 12 }, (_, i) => `line(${i});`), "```");
    const result = splitItems(code, measured(code, 450, { heights: { 0: 1200 } }));
    expect(result.tooBig).toEqual([]);
    expect(result.screens).toEqual([
      [0, 1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10, 11],
    ]);
    expect(result.repeated).toEqual([[], []]);
  });

  it("keeps a code block that fits whole", () => {
    const code = body("- Before", "", "```", ...Array.from({ length: 4 }, (_, i) => `line(${i});`), "```", "", "- After");
    const result = splitItems(code, measured(code, 450, { heights: { 1: 300 } }));
    const holding = result.screens.filter((screen) => screen.some((piece) => piece >= 1 && piece <= 4));
    expect(holding).toHaveLength(1);
  });
});

describe("rule 2: a sub-bullet stays with its parent", () => {
  // A, B, C, D, then E with two sub-bullets, then F, G: nine items of 100. Cut evenly as single
  // items it would be five and four, separating E (index 4) from its sub-bullets (5 and 6).
  const items = body("- A", "- B", "- C", "- D", "- E", "  - E one", "  - E two", "- F", "- G");

  it("moves a parent and its sub-bullets as one", () => {
    const { screens } = splitItems(items, measured(items, 450));
    expect(screenOf(screens, 5)).toBe(screenOf(screens, 4));
    expect(screenOf(screens, 6)).toBe(screenOf(screens, 4));
  });

  it("keeps a family together even when cutting inside it would be more even", () => {
    // A, B, then a short parent E (20) with six sub-bullets of 100, then C, D. The family is 620,
    // 372 at the smallest step, so it fits a 450 screen and must stay whole: three screens
    // ([A, B], the family, [C, D]) at the smallest step. Cutting inside it, with E repeated, would
    // have given two screens at a larger size, which the rule does not allow.
    const family = body("- A", "- B", "- E", ...Array.from({ length: 6 }, (_, i) => `  - E ${i + 1}`), "- C", "- D");
    const result = splitItems(family, measured(family, 450, { heights: { 2: 20 } }));
    expect(result.screens).toEqual([[0, 1], [2, 3, 4, 5, 6, 7, 8], [9, 10]]);
    expect(result.repeated.every((repeated) => repeated.length === 0)).toBe(true);
  });

  it("still spreads the page evenly around the group", () => {
    // Groups of 100, 100, 100, 100, 300, 100, 100: four and the rest (400 and 500) is the evenest
    // cut; at step 1 (× 0.8) those are 320 and 400, which fit the 450 box.
    const result = splitItems(items, measured(items, 450));
    expect(result.screens).toEqual([[0, 1, 2, 3], [4, 5, 6, 7, 8]]);
    expect(result.step).toBe(1);
  });
});

describe("rule 2: a parent with too many sub-bullets repeats on the next screen", () => {
  // One bullet with ten sub-bullets, all 100 tall: 1100 at step 0, 660 at the smallest, over the
  // 450 box, so the family must be opened.
  const items = body("- Tools from the semester", ...Array.from({ length: 10 }, (_, i) => `  - Tool ${i + 1}`));

  it("splits between sub-bullets and shows the parent again at the top of the next screen", () => {
    const result = splitItems(items, measured(items, 450));
    expect(result.screens).toHaveLength(2);
    expect(result.screens[1]?.[0]).toBe(0);
    expect(result.repeated).toEqual([[], [0]]);
  });

  it("counts the repeated parent's height, so no screen overflows", () => {
    // A tall parent (200) with eight sub-bullets of 100. Leaving the repeated parent out of the
    // sums would choose step 1, where the second screen (parent 160 + five sub-bullets 400 = 560)
    // overflows the 450 box. Counted, every screen fits at the step chosen.
    const tall = body("- A tall parent", ...Array.from({ length: 8 }, (_, i) => `  - Sub ${i + 1}`));
    const fit = measured(tall, 450, { heights: { 0: 200 } });
    const result = splitItems(tall, fit);
    const heights = fit.steps[result.step]?.heights ?? [];
    for (const screen of result.screens) {
      expect(screen.reduce((sum, item) => sum + (heights[item] ?? 0), 0)).toBeLessThanOrEqual(450);
    }
    expect(result.repeated[1]).toEqual([0]);
  });

  it("never leaves the parent alone at the foot of a screen", () => {
    const { screens } = splitItems(items, measured(items, 450));
    expect(screens[0]).toContain(1);
  });

  it("repeats every level above a deeper sub-bullet", () => {
    // A three-level list too tall for a screen: a screen starting at a third-level bullet shows
    // the first- and second-level bullets above it again.
    const deep = body("- Top", "  - Middle", ...Array.from({ length: 12 }, (_, i) => `    - Leaf ${i + 1}`));
    const result = splitItems(deep, measured(deep, 450));
    const second = result.screens[1];
    expect(second?.slice(0, 2)).toEqual([0, 1]);
    expect(result.repeated[1]).toEqual([0, 1]);
  });
});

describe("rule 3: a heading or a lead-in line never ends a screen", () => {
  it("moves a heading to the next screen with what follows it", () => {
    // Five bullets, a heading (index 5), five bullets: eleven of 100. Cut evenly as single items
    // it would be six and five, leaving the heading last on the first screen.
    const items = body("- 1", "- 2", "- 3", "- 4", "- 5", "", "## Second half", "", "- 6", "- 7", "- 8", "- 9", "- 10");
    const { screens } = splitItems(items, measured(items, 450));
    for (const screen of screens) expect(items[screen.at(-1) ?? -1]?.kind).not.toBe("heading");
    expect(screenOf(screens, 6)).toBe(screenOf(screens, 5));
  });

  it("keeps a line that leads into a list with the list", () => {
    const items = body("- 1", "- 2", "- 3", "- 4", "- 5", "", "Three more reasons:", "", "- 6", "- 7", "- 8", "- 9", "- 10");
    expect(items[5]).toMatchObject({ kind: "paragraph", keepWithNext: true });
    const { screens } = splitItems(items, measured(items, 450));
    expect(screenOf(screens, 6)).toBe(screenOf(screens, 5));
  });

  it("keeps a heading and a lead-in line together with the list after both", () => {
    const items = body("- 1", "- 2", "- 3", "- 4", "", "## Heading", "", "Lead-in:", "", "- 5", "- 6", "- 7", "- 8", "- 9");
    const { screens } = splitItems(items, measured(items, 450));
    expect(new Set([4, 5, 6].map((item) => screenOf(screens, item))).size).toBe(1);
  });

  it("gives way when keeping a heading with what follows would be too tall for any screen", () => {
    // A heading of 100, then a table of 700 (420 at the smallest step, in two rows: pieces 1 and
    // 2): together 480, over the 450 box. Joined, the table would have to be cut between its rows
    // for no reason; apart, both fit whole.
    const items = body("## Heading", "", "| a | b |", "|---|---|", "| 1 | 2 |");
    const result = splitItems(items, measured(items, 450, { heights: { 1: 700 } }));
    expect(result.tooBig).toEqual([]);
    expect(result.screens).toEqual([[0], [1, 2]]);
  });
});

describe("rule 4: --- is a fixed boundary", () => {
  it("still splits each part on its own", () => {
    const items = body("- 1", "- 2", "", "---", "", "- 3", "- 4");
    const result = splitItems(items, measured(items, 450, { parts: [[0, 1], [3, 4]] }));
    expect(result.screens).toEqual([[0, 1], [3, 4]]);
  });
});

describe("rule 5: an item too big for a screen is reported, never split", () => {
  it("still gives it a screen of its own", () => {
    const items = body("- 1", "", "```", "a very long block", "```", "", "- 2");
    const result = splitItems(items, measured(items, 450, { heights: { 1: 1000 } }));
    expect(result.tooBig).toEqual([1]);
    expect(result.screens).toEqual([[0], [1], [2]]);
  });
});
