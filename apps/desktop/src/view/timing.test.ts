// The presenter view's timing sums (issue 215), on a plan shaped like a lecture's: a title slide
// before any section, then Opening, Part 1 and Part 2. Which section a slide is in; the schedule
// starting on the first section's page, or at the plan's time of day; time left; ahead and
// behind; going back; and the plan's list, with planned starts and how long finished sections took.
import { describe, expect, it } from "vitest";
import { aheadText, arrive, barText, duration, furthest, lectureTiming, plannedStarts, planRows, REHEARSAL_WINDOW, rehearsing, sectionOf, standing, startTime, type Plan } from "./timing.js";

const pages = ["title", "agenda", "opening", "part-1", "part-1-more", "part-2", "close"];
const sections = [
  { name: "Opening", from: "agenda", minutes: 7 },
  { name: "Part 1", from: "part-1", minutes: 10 },
  { name: "Part 2", from: "part-2", minutes: 12 },
];
const plan: Plan = { sections };
const atSeven: Plan = { start: "19:00", sections };

const MINUTE = 60_000;
/** A moment on 17 December 2026, local time. */
const at = (hours: number, minutes: number, seconds = 0): number => new Date(2026, 11, 17, hours, minutes, seconds).getTime();

/** The moments each section was first reached, after showing these pages at these times, as the presenter view records them. */
const walk = (...shown: [page: number, time: number][]): (number | undefined)[] =>
  shown.reduce<(number | undefined)[]>((reached, [page, time]) => arrive(reached, sectionOf(plan, pages, page), time), []);

describe("which section a slide is in", () => {
  it("is the last section starting at or before its page", () => {
    expect([1, 2, 3, 4, 5, 6].map((page) => sectionOf(plan, pages, page))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it("is none for a page before the first section, such as the title slide", () => {
    expect(sectionOf(plan, pages, 0)).toBe(-1);
  });
});

describe("when the schedule starts", () => {
  it("has not started while only the title slide has been shown, however long it is up", () => {
    const reached = walk([0, at(18, 40)], [0, at(18, 59)]);
    expect(furthest(reached)).toBe(-1);
    expect(standing(plan, reached, at(19, 5))).toEqual({ started: false, ahead: 0 });
    expect(plannedStarts(plan, reached, at(19, 5))).toBeUndefined();
  });

  it("starts when the first section's page is first shown, without a start time", () => {
    const reached = walk([0, at(18, 40)], [1, at(19, 2)]);
    expect(plannedStarts(plan, reached, at(19, 4))).toEqual([at(19, 2), at(19, 9), at(19, 19), at(19, 31)]);
    expect(standing(plan, reached, at(19, 4))).toEqual({ started: true, section: 0, left: 5 * MINUTE, ahead: 0 });
  });

  it("starts at the plan's time of day when it gives one, and reaching the first section late is behind from that moment", () => {
    const reached = walk([0, at(18, 40)], [1, at(19, 3)]);
    expect(plannedStarts(atSeven, reached, at(19, 3))).toEqual([at(19, 0), at(19, 7), at(19, 17), at(19, 29)]);
    expect(standing(atSeven, reached, at(19, 3))).toEqual({ started: true, section: 0, left: 7 * MINUTE, ahead: -3 * MINUTE });
  });

  it("with a start time, before the first section, counts down to it and is behind once it has passed", () => {
    expect(standing(atSeven, [], at(18, 56))).toEqual({ started: false, startsAt: at(19, 0), ahead: 0 });
    expect(standing(atSeven, [], at(19, 2))).toEqual({ started: false, startsAt: at(19, 0), ahead: -2 * MINUTE });
  });

  it("takes the start time nearest to the first section, across midnight", () => {
    expect(startTime({ start: "00:15", sections }, at(23, 55))).toBe(new Date(2026, 11, 18, 0, 15).getTime());
    expect(startTime({ start: "23:50", sections }, new Date(2026, 11, 18, 0, 5).getTime())).toBe(at(23, 50));
  });

  it("does not restart when the title slide is shown again", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 7)], [0, at(19, 9)]);
    expect(standing(plan, reached, at(19, 9))).toEqual({ started: true, section: 1, left: 8 * MINUTE, ahead: 0 });
  });
});

describe("rehearsing far from the plan's start time", () => {
  // The plan starts at 19:00. Reaching the first section 29 minutes either side of it is the
  // lecture, a little early or late; 31 minutes either side is a rehearsal, timed as a plan with no
  // start time is. In each case Part 1 is reached 9 minutes after the first section, 2 minutes
  // late against the 7 minutes Opening is given.
  const cases = [
    { name: "29 minutes before", first: at(18, 31), used: true },
    { name: "29 minutes after", first: at(19, 29), used: true },
    { name: "31 minutes before", first: at(18, 29), used: false },
    { name: "31 minutes after", first: at(19, 31), used: false },
  ];

  it("is a window of 30 minutes", () => {
    expect(REHEARSAL_WINDOW).toBe(30 * MINUTE);
  });

  for (const { name, first, used } of cases) {
    const reached = walk([0, first - 5 * MINUTE], [1, first], [3, first + 9 * MINUTE]);
    const now = first + 10 * MINUTE;

    it(`${used ? "uses" : "ignores"} the start time when the first section is reached ${name}`, () => {
      // Against 19:00, Part 1 was planned for 19:07; against the first section, 7 minutes after it.
      const plannedPart1 = used ? at(19, 7) : first + 7 * MINUTE;
      expect(standing(atSeven, reached, now)).toEqual({ started: true, section: 1, left: 9 * MINUTE, ahead: plannedPart1 - (first + 9 * MINUTE) });
      expect(rehearsing(atSeven, reached)).toBe(!used);
    });

    it(`gives the plan's list its planned times the same way, ${name}`, () => {
      const origin = used ? at(19, 0) : first;
      expect(planRows(atSeven, reached, now).map((row) => row.plannedStart)).toEqual([origin, origin + 7 * MINUTE, origin + 17 * MINUTE]);
      expect(plannedStarts(atSeven, reached, now)?.at(-1)).toBe(origin + 29 * MINUTE);
    });

    // On the title slide at that moment, the first section not yet reached: nothing is decided, so
    // the start time is given whenever it is still to come today, or only just past.
    const announced = first < at(19, 0) || used;
    it(`before the first section, ${announced ? "counts to the start time" : "waits for the first section's page"} ${name}, and never says rehearsing`, () => {
      const waiting = standing(atSeven, [], first);
      if (announced) expect(waiting).toEqual({ started: false, startsAt: at(19, 0), ahead: Math.min(0, at(19, 0) - first) });
      else expect(waiting).toEqual({ started: false, ahead: 0 });
      expect(rehearsing(atSeven, [])).toBe(false);
      expect(planRows(atSeven, [], first).map((row) => row.plannedStart)).toEqual(announced ? [at(19, 0), at(19, 7), at(19, 17)] : [undefined, undefined, undefined]);
    });
  }

  it("is judged by when the first section was reached, not by the clock afterwards", () => {
    // Reached at 18:45, within the window; by 19:40 the clock is far from 19:00, but the lecture is
    // still the lecture.
    const reached = walk([1, at(18, 45)], [3, at(18, 52)], [5, at(19, 2)]);
    expect(rehearsing(atSeven, reached)).toBe(false);
    expect(plannedStarts(atSeven, reached, at(19, 40))?.[0]).toBe(at(19, 0));
  });

  it("says in the top bar when it will start, and whether it is rehearsing, 29 and 31 minutes either side", () => {
    // On the title slide, the first section at slide 2 not yet reached.
    const waiting = (now: number) => barText(atSeven, [], now, 2);
    expect(waiting(at(18, 31))).toEqual({ sectionValue: "19:00", sectionLabel: "Starts at", scheduleValue: "in 29:00", scheduleLabel: "Schedule" });
    expect(waiting(at(19, 29))).toEqual({ sectionValue: "19:00", sectionLabel: "Starts at", scheduleValue: "29 min behind", scheduleLabel: "Schedule" });
    expect(waiting(at(18, 29))).toEqual({ sectionValue: "19:00", sectionLabel: "Starts at", scheduleValue: "in 31:00", scheduleLabel: "Schedule" });
    expect(waiting(at(19, 31))).toEqual({ sectionValue: "slide 2", sectionLabel: "Starts at", scheduleValue: "not started", scheduleLabel: "Schedule" });
  });

  it("gives the start time on a title slide put up early, the whole time, and decides only at the first section's page", () => {
    // The title up at 18:15 for 19:00: "Starts at 19:00" throughout, never "rehearsing", where it
    // once said "Starts at slide 2 · rehearsing" until 18:30.
    for (const now of [at(14, 0), at(18, 15), at(18, 29), at(18, 31), at(18, 59)]) {
      expect(barText(atSeven, [], now, 2)).toMatchObject({ sectionValue: "19:00", sectionLabel: "Starts at", scheduleLabel: "Schedule" });
    }
    // Reached at 18:20, more than 30 minutes early: a rehearsal, decided then, as before.
    expect(barText(atSeven, walk([1, at(18, 20)]), at(18, 21), 2).scheduleLabel).toBe("Schedule · rehearsing");
    // Reached at 18:40: the lecture, timed from 19:00.
    expect(barText(atSeven, walk([1, at(18, 40)]), at(18, 41), 2)).toMatchObject({ scheduleValue: "20 min ahead", scheduleLabel: "Schedule" });
    // A start time earlier today, long past: the first section's slide.
    expect(barText(atSeven, [], at(21, 0), 2)).toMatchObject({ sectionValue: "slide 2", scheduleValue: "not started", scheduleLabel: "Schedule" });
  });

  it("says in the top bar how the lecture stands once started, 29 and 31 minutes either side", () => {
    // Part 1 reached 9 minutes after the first section, a minute later still on it.
    const bar = (first: number) => barText(atSeven, walk([1, first], [3, first + 9 * MINUTE]), first + 10 * MINUTE, 2);
    expect(bar(at(18, 31))).toEqual({ sectionValue: "09:00", sectionLabel: "Part 1 · left", scheduleValue: "27 min ahead", scheduleLabel: "Schedule" });
    expect(bar(at(19, 29))).toEqual({ sectionValue: "09:00", sectionLabel: "Part 1 · left", scheduleValue: "31 min behind", scheduleLabel: "Schedule" });
    expect(bar(at(18, 29))).toEqual({ sectionValue: "09:00", sectionLabel: "Part 1 · left", scheduleValue: "2 min behind", scheduleLabel: "Schedule · rehearsing" });
    expect(bar(at(19, 31))).toEqual({ sectionValue: "09:00", sectionLabel: "Part 1 · left", scheduleValue: "2 min behind", scheduleLabel: "Schedule · rehearsing" });
  });

  it("says the start time in the top bar without rehearsing, for a plan without one", () => {
    expect(barText(plan, [], at(14, 0), 2)).toEqual({ sectionValue: "slide 2", sectionLabel: "Starts at", scheduleValue: "not started", scheduleLabel: "Schedule" });
  });

  it("is never said for a plan without a start time", () => {
    expect(rehearsing(plan, [])).toBe(false);
    expect(rehearsing(plan, walk([1, at(14, 0)]))).toBe(false);
  });

  it("a rehearsal at 14:00 of a 19:00 lecture keeps pace with the first section, not five hours ahead", () => {
    const reached = walk([0, at(13, 58)], [1, at(14, 0)], [3, at(14, 7)]);
    expect(standing(atSeven, reached, at(14, 8))).toEqual({ started: true, section: 1, left: 9 * MINUTE, ahead: 0 });
  });
});

describe("the time left in a section", () => {
  it("is the section's minutes less the time since it was reached", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 9)]);
    expect(standing(plan, reached, at(19, 14))).toMatchObject({ section: 1, left: 5 * MINUTE });
  });

  it("goes below 0 once the section runs over", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 7)]);
    expect(standing(plan, reached, at(19, 19, 30))).toMatchObject({ left: -2.5 * MINUTE });
  });
});

describe("ahead or behind", () => {
  it("is behind by how late the section was reached", () => {
    // Part 1 is planned for 19:07; reached at 19:10.
    const reached = walk([1, at(19, 0)], [3, at(19, 10)]);
    expect(standing(plan, reached, at(19, 11))).toMatchObject({ ahead: -3 * MINUTE });
  });

  it("is ahead by how early the section was reached", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 4)]);
    expect(standing(plan, reached, at(19, 6))).toMatchObject({ ahead: 3 * MINUTE, left: 8 * MINUTE });
  });

  it("grows by the time the section runs over its own minutes", () => {
    // Part 1 reached 3 minutes late at 19:10, and still on it at 19:21: a minute over its 10.
    const reached = walk([1, at(19, 0)], [3, at(19, 10)]);
    expect(standing(plan, reached, at(19, 21))).toMatchObject({ left: -1 * MINUTE, ahead: -4 * MINUTE });
  });

  it("uses up being ahead as the section runs over", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 4)]);
    expect(standing(plan, reached, at(19, 16))).toMatchObject({ ahead: 1 * MINUTE });
  });

  it("is measured from the plan's start time when it has one", () => {
    // Without a start time the first section is on time by definition; at 19:00 it was 2 minutes late.
    const reached = walk([0, at(18, 50)], [1, at(19, 2)], [3, at(19, 9)]);
    expect(standing(plan, reached, at(19, 10))).toMatchObject({ ahead: 0 });
    expect(standing(atSeven, reached, at(19, 10))).toMatchObject({ ahead: -2 * MINUTE });
  });

  it("stays where the lecture got to when going back a few slides for a question", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 7)], [5, at(19, 17)], [2, at(19, 20)]);
    expect(standing(plan, reached, at(19, 20))).toMatchObject({ section: 2, left: 9 * MINUTE, ahead: 0 });
  });

  it("is said in whole minutes, and on time within a minute either way", () => {
    expect(aheadText(0)).toBe("on time");
    expect(aheadText(-59_000)).toBe("on time");
    expect(aheadText(59_000)).toBe("on time");
    expect(aheadText(-3 * MINUTE - 20_000)).toBe("3 min behind");
    expect(aheadText(2 * MINUTE)).toBe("2 min ahead");
  });

  it("shows time as minutes and seconds, with hours past an hour", () => {
    expect(duration(4 * MINUTE + 12_000)).toBe("04:12");
    expect(duration(-90_000)).toBe("01:30");
    expect(duration(64 * MINUTE + 12_000)).toBe("1:04:12");
  });
});

describe("the plan's list", () => {
  it("times each finished section from first reaching it to first reaching a later one", () => {
    // Back to Opening for a question at 19:12, and on again: neither section is timed afresh.
    const reached = walk([0, at(18, 45)], [1, at(19, 0)], [3, at(19, 8, 30)], [2, at(19, 12)], [3, at(19, 13)], [5, at(19, 20)]);
    expect(planRows(plan, reached, at(19, 25)).map((row) => [row.state, row.took])).toEqual([
      ["done", 8.5 * MINUTE],
      ["done", 11.5 * MINUTE],
      ["now", 5 * MINUTE],
    ]);
  });

  it("gives each section its planned start, from the plan's start time, before the lecture starts", () => {
    expect(planRows(atSeven, [], at(18, 58)).map((row) => [row.name, row.minutes, row.after, row.plannedStart, row.state])).toEqual([
      ["Opening", 7, 0, at(19, 0), "to-come"],
      ["Part 1", 10, 7, at(19, 7), "to-come"],
      ["Part 2", 12, 17, at(19, 17), "to-come"],
    ]);
  });

  it("knows only the minutes from the start until the first section is reached, without a start time", () => {
    const rows = planRows(plan, [], at(18, 58));
    expect(rows.map((row) => [row.after, row.plannedStart])).toEqual([
      [0, undefined],
      [7, undefined],
      [17, undefined],
    ]);
    expect(planRows(plan, walk([1, at(19, 2)]), at(19, 3)).map((row) => row.plannedStart)).toEqual([at(19, 2), at(19, 9), at(19, 19)]);
  });

  it("counts a skipped section as taking no time", () => {
    const reached = walk([1, at(19, 0)], [5, at(19, 9)]);
    expect(planRows(plan, reached, at(19, 9)).map((row) => [row.state, row.took])).toEqual([
      ["done", 9 * MINUTE],
      ["done", 0],
      ["now", 0],
    ]);
  });
});

describe("the timing as the phone remote is sent it", () => {
  it("names no section before the first is reached", () => {
    expect(lectureTiming(plan, [], at(18, 50))).toEqual({ sections: 3, section: null });
  });

  it("gives the section reached furthest, its seconds left, and how late it was reached, without its running over", () => {
    // Opening reached at 19:00, Part 1 at 19:10: three minutes after its planned 19:07.
    const reached = walk([1, at(19, 0)], [3, at(19, 10)]);
    expect(lectureTiming(plan, reached, at(19, 12))).toEqual({ sections: 3, section: "Part 1", index: 2, left: 480, late: 180 });
    // Run two minutes over: the time left goes below 0, and the lateness at arrival stays as it was,
    // the phone adding the running over itself, as the presenter view does.
    expect(lectureTiming(plan, reached, at(19, 22))).toEqual({ sections: 3, section: "Part 1", index: 2, left: -120, late: 180 });
  });

  it("is early below 0", () => {
    const reached = walk([1, at(19, 0)], [3, at(19, 5)]);
    expect(lectureTiming(plan, reached, at(19, 5))).toMatchObject({ late: -120, left: 600 });
  });
});
