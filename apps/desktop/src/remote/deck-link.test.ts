// The demo on show, as the phone is sent it: a mark step that has run says whether it found what it
// marks, so the phone can say "not found" beside it as the presenter view does.
import { describe, expect, it } from "vitest";
import { demoOnShow } from "./deck-link.js";

describe("the demo on show, for the phone", () => {
  it("passes on whether each mark step that has run found what it marks, and nothing for the others", () => {
    const shown = demoOnShow({
      name: "board",
      title: "A board",
      step: 2,
      total: 3,
      before: 0,
      after: 0,
      browsing: true,
      steps: [
        { number: 1, kind: "open", text: "https://example.com", open: "https://example.com", ran: true },
        { number: 2, kind: "mark-page", text: "h1", markPage: "h1", ran: true, found: true },
        { number: 3, kind: "mark", text: "missing", mark: "missing", ran: true, found: false },
      ],
    });
    expect(shown.steps.map((step) => step.found)).toEqual([undefined, true, false]);
    expect(shown.steps[0]).not.toHaveProperty("found");
    expect(shown.line).toBe(3);
  });
});
