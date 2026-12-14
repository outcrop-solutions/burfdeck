// The report's text, as check_deck gives it, from reports made by hand: one of each verdict.
import type { PageReport } from "@burfdeck/desktop/protocol";
import { describe, expect, it } from "vitest";
import { reportText } from "./report-text.js";

const page = (overrides: Partial<PageReport> & Pick<PageReport, "page" | "number">): PageReport => ({
  layoutSet: "presentation",
  screens: 1,
  breaks: 0,
  boxes: [
    { box: "title", size: 64, step: 0, steps: 3 },
    { box: "body", size: 35, step: 0, steps: 3 },
  ],
  fullness: [0.6],
  problems: [],
  verdict: "fits",
  summary: "Fits at the largest size.",
  ...overrides,
});

const DECK: PageReport[] = [
  page({ page: "opening", number: 1 }),
  page({
    page: "agenda",
    number: 2,
    boxes: [
      { box: "title", size: 64, step: 0, steps: 3 },
      { box: "body", size: 30, step: 1, steps: 3 },
    ],
    fullness: [0.97],
    verdict: "shrank",
    summary: "Fits, smaller: body at 30px.",
  }),
  page({
    page: "tool-calling",
    number: 3,
    screens: 2,
    boxes: [
      { box: "title", size: 64, step: 0, steps: 3 },
      { box: "body", size: 25, step: 2, steps: 3 },
    ],
    fullness: [0.95, 0.4],
    verdict: "spilled",
    summary: "Spilled onto a second screen, body at 25px. Fine if the page is meant to be long; cut it if not.",
  }),
  page({
    page: "everything",
    number: 4,
    screens: 3,
    fullness: [1, 1, 0.3],
    verdict: "too-long",
    summary: "Spilled onto 3 screens: probably a bad slide. Cut it, or split it into pages.",
    problems: [{ code: "box-not-in-layout", line: 7, message: 'The title-body layout has no "figure" box.' }],
  }),
  page({ page: "two-parts", number: 5, screens: 2, breaks: 1, fullness: [0.5, 0.5] }),
  page({ page: "quote", number: 6, boxes: [{ box: "quote", size: 56, step: 0, steps: 3 }], fullness: [0] }),
];

describe("the report's text", () => {
  const text = reportText("The lecture", "presentation", DECK);
  const lines = text.split("\n");

  it("starts with the totals", () => {
    expect(lines[0]).toBe(
      "The lecture, presentation layouts: 6 pages, 10 screens. 3 fit at the largest size, 1 shrank, 1 spilled onto a second screen, 1 spilled onto three or more (probably bad slides). 1 page has problems.",
    );
  });

  it("gives one line per page that fits, with its sizes and how full its text box is", () => {
    expect(lines).toContain("1. opening: fits. 1 screen. Title 64px, body 35px. Text box 60% full.");
  });

  it("says which size a box shrank to, and what the verdict means", () => {
    const at = lines.indexOf("2. agenda: shrank. 1 screen. Title 64px, body 30px (size 2 of 3). Text box 97% full.");
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe("   Fits, smaller: body at 30px.");
  });

  it("gives how full the text box is on each screen of a page that spilled", () => {
    expect(lines).toContain("3. tool-calling: spilled. 2 screens. Title 64px, body 25px (size 3 of 3). Text box 95%, 40% full.");
  });

  it("flags a page on three or more screens as probably a bad slide, with its problems by line", () => {
    const at = lines.findIndex((line) => line.startsWith("4. everything:"));
    expect(lines[at]).toBe("4. everything: TOO LONG, probably a bad slide. 3 screens. Title 64px, body 35px. Text box 100%, 100%, 30% full.");
    expect(lines[at + 1]).toBe("   Spilled onto 3 screens: probably a bad slide. Cut it, or split it into pages.");
    expect(lines[at + 2]).toBe('   Line 7: The title-body layout has no "figure" box.');
  });

  it("says when screens were made with ---, which is not spilling", () => {
    expect(lines).toContain("5. two-parts: fits. 2 screens (2 parts made with ---). Title 64px, body 35px. Text box 50%, 50% full.");
  });

  it("leaves out how full the text box is when the page has none", () => {
    expect(lines).toContain("6. quote: fits. 1 screen. Quote 56px.");
  });

  it("ends with the pages worth fixing and a picture: the ones that spilled or have problems", () => {
    expect(lines.at(-1)).toBe("Worth fixing, then a look with render_slide: 3. tool-calling (spilled); 4. everything (too long, 1 problem).");
  });

  it("says so when nothing is flagged", () => {
    const calm = reportText("Calm", "presentation", [DECK[0], DECK[1]].filter((report) => report !== undefined));
    expect(calm.split("\n")[0]).toContain("No page has problems.");
    expect(calm.split("\n").at(-1)).toBe("Nothing is flagged. Look at a picture (render_slide) only of pages you changed.");
  });

  it("on a set that stacks its pages, says how much of a sheet each screen takes instead of how full its text box is", () => {
    const stacked = page({ page: "opening", number: 1, layoutSet: "paper", fullness: [0.3], sheet: [0.38], summary: "Takes 38% of a sheet." });
    expect(reportText("The lecture", "paper", [stacked]).split("\n")).toContain("1. opening: fits. 1 screen. Title 64px, body 35px. Takes 38% of a sheet.");
  });

  it("says where boxes the layout moves up or shrinks are drawn", () => {
    const boxes: PageReport["boxes"] = [
      { box: "title", size: 64, step: 0, steps: 3 },
      { box: "body", size: 35, step: 0, steps: 3 },
      { box: "callout", size: 35, step: 0, steps: 3, follows: "body", moved: [412] },
      { box: "card-1", size: 35, step: 0, steps: 3, height: 220 },
    ];
    expect(reportText("The lecture", "presentation", [page({ page: "short", number: 1, boxes })]).split("\n")).toContain(
      "   Placed: callout drawn 412px higher, under body; card-1 220px tall, as its content.",
    );
    const spilled = page({ page: "long", number: 2, screens: 2, boxes: [{ box: "callout", size: 35, step: 0, steps: 3, follows: "body", moved: [40, 412] }] });
    expect(reportText("The lecture", "presentation", [spilled])).toContain("   Placed: callout drawn 40px, 412px (by screen) higher, under body.");
  });

  it("puts what is wrong with the project as a whole before the pages, and nothing when there is none", () => {
    const problem = "Not compatible: paper is missing full-image.";
    const text = reportText("The lecture", "presentation", DECK, [problem]).split("\n");
    expect(text.slice(2, 5)).toEqual(["The project:", `   ${problem}`, ""]);
    expect(reportText("The lecture", "presentation", DECK)).not.toContain("The project:");
  });
});
