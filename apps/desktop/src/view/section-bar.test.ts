// The presenter view's section bar (issue 218), on a deck shaped like JP's lecture 1: a title, an
// opening section, then a part whose last page runs a live demo. Its slide numbers on the first,
// a middle and the last slide of a section; the demo's mark; and the pace before the demo, with
// and without a length, and when the time runs out.
import { describe, expect, it } from "vitest";
import { pace, paceText, sectionBar, sectionSpan, type BarPlan, type SectionBar } from "./section-bar.js";

const MINUTE = 60_000;
// Slides (screens): title 1, opening 2–3, part-5 4, toolbox 5–6, more 7, demo 8.
const pages = ["title", "opening", "part-5", "toolbox", "more", "demo"];
const screens = [1, 2, 1, 2, 1, 1];
const plan: BarPlan = {
  sections: [
    { name: "Opening", from: "opening", minutes: 5 },
    { name: "Part 5", from: "part-5", minutes: 15 },
  ],
  marks: [{ page: "demo", kind: "demo", name: "issue-to-pr" }],
};
const bar = (page: number, screen = 0): SectionBar | undefined => sectionBar(plan, pages, screens, page < 2 ? 0 : 1, page, screen);
const sixMinutes = (name: string): number | undefined => (name === "issue-to-pr" ? 6 : undefined);

describe("the section bar's numbers", () => {
  it("on the section's first slide: its first and last slides, and the bar a slide's share along", () => {
    expect(bar(2)).toMatchObject({ name: "Part 5", first: 4, last: 8, current: 4, done: 1 / 5 });
  });

  it("on a middle slide, counting a page's second screen as a slide of its own", () => {
    expect(bar(3, 1)).toMatchObject({ first: 4, last: 8, current: 6, done: 3 / 5 });
  });

  it("on the section's last slide, the bar full; and a section ending at the next section's page", () => {
    expect(bar(5)).toMatchObject({ current: 8, done: 1 });
    expect(bar(1, 1)).toMatchObject({ name: "Opening", first: 2, last: 3, current: 3, done: 1 });
  });

  it("is none for a page before the first section, and none for a section whose page has left the deck", () => {
    expect(sectionBar(plan, pages, screens, -1, 0, 0)).toBeUndefined();
    expect(sectionSpan({ sections: [{ name: "Gone", from: "gone", minutes: 3 }] }, pages, screens, 0)).toBeUndefined();
  });
});

describe("the marks", () => {
  it("marks a demo's page on its first slide, in the section it falls in only", () => {
    expect(bar(2)?.marks).toEqual([{ kind: "demo", name: "issue-to-pr", page: 5, slide: 8 }]);
    expect(bar(1)?.marks).toEqual([]);
  });

  it("has none without marks in the plan", () => {
    expect(sectionBar({ sections: plan.sections }, pages, screens, 1, 2, 0)?.marks).toEqual([]);
  });
});

describe("the pace before a demo", () => {
  it("is the section's time left less the demo's minutes, for the slides up to the demo's, the one on show counted", () => {
    const at = bar(3, 1);
    if (at === undefined) throw new Error("no bar");
    const each = pace(at, 3, 10 * MINUTE, sixMinutes);
    expect(each).toEqual({ name: "issue-to-pr", demos: 1, minutes: 6, slides: 2, spare: 4 * MINUTE });
    expect(each && paceText(each)).toEqual({ text: "4 min for 2 slides, then the demo, 6 min", warning: false });
  });

  it("is nothing for a demo with no length, which is still marked", () => {
    const at = bar(2);
    if (at === undefined) throw new Error("no bar");
    expect(at.marks).toHaveLength(1);
    expect(pace(at, 2, 10 * MINUTE, () => undefined)).toBeUndefined();
  });

  it("is a warning once the time for the slides has run out, and says by how much", () => {
    const at = bar(4);
    if (at === undefined) throw new Error("no bar");
    const exact = pace(at, 4, 6 * MINUTE, sixMinutes);
    expect(exact && paceText(exact)).toEqual({ text: "No time left: 1 slide, then the demo, 6 min", warning: true });
    const short = pace(at, 4, 4 * MINUTE, sixMinutes);
    expect(short && paceText(short)).toEqual({ text: "2 min short: 1 slide, then the demo, 6 min", warning: true });
    // The section already over: its time left is below 0, so the slides are shorter still.
    const over = pace(at, 4, -1 * MINUTE, sixMinutes);
    expect(over && paceText(over)).toEqual({ text: "7 min short: 1 slide, then the demo, 6 min", warning: true });
  });

  it("on the demo's own page, says the demo is now and what is spare or short", () => {
    const at = bar(5);
    if (at === undefined) throw new Error("no bar");
    const spare = pace(at, 5, 8 * MINUTE, sixMinutes);
    expect(spare && paceText(spare)).toEqual({ text: "The demo now, 6 min, with 2 min to spare", warning: false });
    const short = pace(at, 5, 5 * MINUTE, sixMinutes);
    expect(short && paceText(short)).toEqual({ text: "The demo now, 6 min: 1 min short", warning: true });
  });

  it("with two timed demos still to come, keeps back both demos' minutes and counts the slides before the first", () => {
    // Demos on toolbox (slide 5, 6 min) and on demo (slide 8, 8 min), and one with no length on more.
    const two: BarPlan = {
      ...plan,
      marks: [
        { page: "toolbox", kind: "demo", name: "first" },
        { page: "more", kind: "demo", name: "untimed" },
        { page: "demo", kind: "demo", name: "second" },
      ],
    };
    const lengths = (name: string): number | undefined => ({ first: 6, second: 8 })[name];
    const start = sectionBar(two, pages, screens, 1, 2, 0);
    if (start === undefined) throw new Error("no bar");
    const both = pace(start, 2, 20 * MINUTE, lengths);
    expect(both).toEqual({ name: "first", demos: 2, minutes: 14, slides: 1, spare: 6 * MINUTE });
    expect(both && paceText(both)).toEqual({ text: "6 min for 1 slide, then 2 demos, 14 min", warning: false });
    // On the first demo's page: both still to come.
    const onFirst = sectionBar(two, pages, screens, 1, 3, 0);
    if (onFirst === undefined) throw new Error("no bar");
    const now = pace(onFirst, 3, 16 * MINUTE, lengths);
    expect(now && paceText(now)).toEqual({ text: "2 demos from now, 14 min, with 2 min to spare", warning: false });
    const short = pace(onFirst, 3, 11 * MINUTE, lengths);
    expect(short && paceText(short)).toEqual({ text: "2 demos from now, 14 min: 3 min short", warning: true });
    // Past the first: only the second is kept back, counted from here.
    const after = sectionBar(two, pages, screens, 1, 4, 0);
    if (after === undefined) throw new Error("no bar");
    const last = pace(after, 4, 10 * MINUTE, lengths);
    expect(last).toEqual({ name: "second", demos: 1, minutes: 8, slides: 1, spare: 2 * MINUTE });
    expect(last && paceText(last)).toEqual({ text: "2 min for 1 slide, then the demo, 8 min", warning: false });
  });

  it("is nothing once the demo's page is behind the slide on show", () => {
    const at = sectionBar({ ...plan, marks: [{ page: "toolbox", kind: "demo", name: "issue-to-pr" }] }, pages, screens, 1, 4, 0);
    if (at === undefined) throw new Error("no bar");
    expect(pace(at, 4, 10 * MINUTE, sixMinutes)).toBeUndefined();
  });
});
