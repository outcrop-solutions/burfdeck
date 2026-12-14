// The fit report's verdicts, one at a time, from fits made by hand.
import type { PageFit } from "@burfdeck/desktop/protocol";
import { readLayout, readPage } from "@burfdeck/format";
import { describe, expect, it } from "vitest";
import { reportPage } from "./report.js";

/** A fit of `screens` screens at these steps (title 64/56/48, body 35/30/25). */
function fit(screens: number, titleStep = 0, bodyStep = 0, extra: Partial<PageFit> = {}): PageFit {
  return {
    page: "test",
    screens: Array.from({ length: screens }, () => ({ items: [], pieces: [], repeated: [] })),
    titleSize: [64, 56, 48][titleStep] ?? 48,
    titleStep,
    bodySize: [35, 30, 25][bodyStep] ?? 25,
    bodyStep,
    problems: [],
    boxHeight: 700,
    columns: {},
    boxSteps: {},
    code: {},
    fullness: Array.from({ length: screens }, () => 0.8),
    sizes: { title: [64, 56, 48], body: [35, 30, 25], boxes: { callout: [35, 30, 25] } },
    layout: "title-body",
    ...extra,
  };
}
const page = readPage("# A page\n\n- A point\n");

describe("reportPage", () => {
  it("says a page fits when every box is at its largest size", () => {
    const report = reportPage("a-page", 3, "presentation", page, fit(1), []);
    expect(report).toMatchObject({
      page: "a-page",
      number: 3,
      screens: 1,
      verdict: "fits",
      summary: "Fits at the largest size.",
      boxes: [
        { box: "title", size: 64, step: 0, steps: 3 },
        { box: "body", size: 35, step: 0, steps: 3 },
      ],
    });
  });

  it("says which boxes shrank, and to what", () => {
    const report = reportPage("a-page", 1, "presentation", page, fit(1, 0, 2, { boxSteps: { callout: 1 } }), []);
    expect(report.verdict).toBe("shrank");
    expect(report.summary).toBe("Fits, smaller: body at 25px, callout at 30px.");
  });

  it("says where a box that follows another is drawn, and how tall a box only as tall as its content is", () => {
    const layout = readLayout(
      ['areas = """', "title", "body", "callout", "card", '"""', "[box.body]", "flows = true", "[box.callout]", 'role = "body"', 'follow = "body"', "[box.card]", 'role = "body"', 'height = "content"', ""].join("\n"),
      "t.toml",
      "t",
    ).value;
    const placed = fit(2, 0, 0, { boxSteps: { callout: 0, card: 0 }, moved: [{ callout: 40 }, { callout: 412 }], boxHeights: { card: 220 } });
    const report = reportPage("a-page", 1, "presentation", page, placed, [], layout);
    expect(report.boxes.find((box) => box.box === "callout")).toMatchObject({ follows: "body", moved: [40, 412] });
    expect(report.boxes.find((box) => box.box === "card")).toMatchObject({ height: 220 });
    // On a set that stacks its screens, nothing is moved or shrunk.
    const stacked = reportPage("a-page", 1, "paper", page, { ...placed, heights: [380, 200], sheetRoom: 760 }, [], layout);
    expect(stacked.boxes.find((box) => box.box === "callout")?.moved).toBeUndefined();
    expect(stacked.boxes.find((box) => box.box === "card")?.height).toBeUndefined();
  });

  it("calls a page that spilled onto a second screen spilled", () => {
    expect(reportPage("a-page", 1, "presentation", page, fit(2, 0, 1), []).verdict).toBe("spilled");
  });

  it("flags a page that spilled onto three screens as probably a bad slide", () => {
    const report = reportPage("a-page", 1, "presentation", page, fit(3, 0, 2), []);
    expect(report.verdict).toBe("too-long");
    expect(report.summary).toBe("Spilled onto 3 screens, body at 25px: probably a bad slide. Cut it, or split it into pages.");
  });

  it("does not count screens the author made with --- as spilling", () => {
    const broken = readPage("# A page\n\n- One\n\n---\n\n- Two\n\n---\n\n- Three\n");
    const report = reportPage("a-page", 1, "presentation", broken, fit(3), []);
    expect(report).toMatchObject({ screens: 3, breaks: 2, verdict: "fits" });
  });

  it("gives a stacked page's share of a sheet, and on a set that scrolls its height and share of a screen", () => {
    const stacked = fit(1, 0, 0, { heights: [380], sheetRoom: 760 });
    const sheet = reportPage("a-page", 1, "paper", page, stacked, []);
    expect(sheet).toMatchObject({ sheet: [0.5], summary: "Takes 50% of a sheet." });
    expect(sheet.scroll).toBeUndefined();
    const scrolled = reportPage("a-page", 1, "phone", page, stacked, [], undefined, true);
    expect(scrolled).toMatchObject({ sheet: [0.5], scroll: true, summary: "Is 380 pixels tall, 50% of a screen." });
    const long = reportPage("a-page", 1, "phone", page, fit(2, 0, 0, { heights: [760, 200], sheetRoom: 760 }), [], undefined, true);
    expect(long.summary).toBe("Taller than a whole screen, so it continues onto a second. Fine if the page is meant to be long; cut it if not.");
    // A set that does not stack has no heights, so the flag says nothing there.
    expect(reportPage("a-page", 1, "presentation", page, fit(1), [], undefined, true).scroll).toBeUndefined();
  });

  it("lists the page's mistakes and its fit problems together, by line", () => {
    const report = reportPage(
      "a-page",
      1,
      "presentation",
      page,
      fit(1, 2, 0, { problems: [{ code: "title-too-long", message: "Too long.", line: 1 }] }),
      [{ code: "second-title", message: "Second title.", line: 5 }],
    );
    expect(report.problems.map((problem) => problem.line)).toEqual([1, 5]);
  });
});
