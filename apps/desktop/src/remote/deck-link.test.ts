// The demo on show and the slide on show, as the phone is sent them. A mark step that has run says
// whether it found what it marks, so the phone can say "not found" beside it as the presenter view
// does; and the slide always says how many videos its screen has, so the phone can dim Video.
import { describe, expect, it } from "vitest";
import { demoOnShow, slideOf } from "./deck-link.js";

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

describe("the slide on show, for the phone", () => {
  const shown = { type: "shown", id: 1, page: "long", number: 3, title: "A long list", screen: 1, screens: 2, slide: 4, slides: 5, presenting: true } as const;

  it("passes on how many videos the screen on show has, which the server knows while presenting", () => {
    expect(slideOf({ ...shown, videos: 1 })).toMatchObject({ page: "long", screen: 2, screens: 2, videos: 1 });
  });

  it("always says a number, 0 when the server gives none, so a phone can tell it from an older burfdeck", () => {
    expect(slideOf({ ...shown, presenting: false }).videos).toBe(0);
  });
});
