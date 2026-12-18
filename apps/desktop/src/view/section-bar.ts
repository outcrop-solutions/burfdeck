// The sums behind the presenter view's section bar (issue 218): how far through the current
// section of the timing plan the slide on show is, in slides, where the section's demos are, and,
// when a demo with a length is still to come, how much time is left for the slides before it.
//
// The timing plan (timing.ts, issue 215) says which section the lecture is in and how long it
// has left, but "4 minutes left" cannot be turned into a pace without knowing how many slides
// remain. And slides are not equal: a live demo takes several minutes where most slides take one,
// so a lecturer running behind in a section that ends in a demo has to rush the slides before it
// to save the demo. This works out the numbers the bar needs so that nobody has to remember that.
//
// Slides here are numbered as the footer numbers them: screens counted across the whole deck, so
// a page that spills onto two screens is two slides. That is the number the presenter sees on the
// projector and under the slide in the presenter view, so the bar's "slide 47" is the same 47.
//
// A section runs from its page up to the page before the next section's, as in timing.ts. The
// marks are slides of a kind worth seeing coming; demos (a page with a `::: demo` box) are the
// only kind for now, but each mark carries its kind so another can be added without changing the
// bar. A demo's length comes from `minutes` in its demo.toml and is optional: a demo without it
// is still marked, but nothing is worked out from it.
//
// The plan's minutes for a section already include its demos (the plan is written that way: issue
// 218, "Out of scope"), so the time for the slides is the section's time left less the minutes of
// every demo with a length still to come in it. All of them, not only the next: holding back only
// the next demo's minutes made a section with two demos look as if it had the second one's time to
// spend on slides. The slides counted are those before the next timed demo, which is the stretch
// the presenter is pacing now; slides between later demos share the same time, and the line does
// not try to split it between them.
//
// Nothing here is ever shown in the room's window; only the presenter view calls it. It uses no
// browser or Node features, so its tests run in Node.

const MINUTE = 60_000;

/** A slide of a kind the section bar marks: a page that runs a live demo, by the demo's name. */
export interface MarkInput {
  /** The page, by name; the mark is on its first slide. */
  page: string;
  kind: "demo";
  /** The demo's folder name in the deck's demos/. */
  name: string;
}

/** What the section bar needs of the timing plan: its sections, and its marks. */
export interface BarPlan {
  sections: readonly { name: string; from: string; minutes: number }[];
  marks?: readonly MarkInput[];
}

/** A mark on the bar, placed. */
export interface Mark {
  kind: "demo";
  name: string;
  /** The page it is on, by its place in the deck. */
  page: number;
  /** The slide number of that page's first screen, as the footer numbers it. */
  slide: number;
}

/** One section of the plan, laid out in slides. */
export interface SectionSpan {
  /** Its place in the plan. */
  section: number;
  name: string;
  /** Its first and last slides, as the footer numbers them. */
  first: number;
  last: number;
  /** Its first page and the page after its last, by place in the deck. */
  fromPage: number;
  toPage: number;
  marks: Mark[];
}

/** The section bar for the slide on show: its section's span, and where the slide sits in it. */
export interface SectionBar extends SectionSpan {
  /** The slide on show, as the footer numbers it. */
  current: number;
  /** How far along the bar is filled, from 0 to 1: the slide on show's share of the section's slides, it included. */
  done: number;
}

/**
 * Slide numbers of each page's first screen, from each page's number of screens, with one more at
 * the end, the number after the last slide: [1, 2, 4, 5] for [1, 2, 1]. Counted exactly as the
 * footer and the presenter view's "Screen 47 of 60" count, so the numbers always agree.
 */
function firstSlides(screens: readonly number[]): number[] {
  const firsts: number[] = [];
  let next = 1;
  for (const count of screens) {
    firsts.push(next);
    next += count;
  }
  firsts.push(next);
  return firsts;
}

/**
 * Section `section` of the plan in slides. `pages` are the deck's pages by name and `screens`
 * their number of screens in the same order, as the presenter view knows them. Undefined when the section's page is no longer in the deck.
 */
export function sectionSpan(plan: BarPlan, pages: readonly string[], screens: readonly number[], section: number): SectionSpan | undefined {
  const own = plan.sections[section];
  const fromPage = own === undefined ? -1 : pages.indexOf(own.from);
  if (own === undefined || fromPage === -1) return undefined;
  // The next section whose page is still in the deck ends this one; the last section runs to the deck's end.
  let toPage = pages.length;
  for (const later of plan.sections.slice(section + 1)) {
    const at = pages.indexOf(later.from);
    if (at > fromPage) {
      toPage = at;
      break;
    }
  }
  const firsts = firstSlides(pages.map((_, index) => screens[index] ?? 0));
  const marks: Mark[] = [];
  for (const mark of plan.marks ?? []) {
    const page = pages.indexOf(mark.page);
    if (page >= fromPage && page < toPage) marks.push({ kind: mark.kind, name: mark.name, page, slide: firsts[page] ?? 0 });
  }
  marks.sort((a, b) => a.page - b.page);
  return { section, name: own.name, first: firsts[fromPage] ?? 1, last: (firsts[toPage] ?? 1) - 1, fromPage, toPage, marks };
}

/**
 * The section bar for screen `screen` (from 0) of the page at `page`: the section that page
 * belongs to, with the slide's number in it. Undefined for a page before the first section, such
 * as a title slide, which no section times. `section` is that page's section, from timing.ts's
 * `sectionOf`.
 */
export function sectionBar(plan: BarPlan, pages: readonly string[], screens: readonly number[], section: number, page: number, screen: number): SectionBar | undefined {
  const span = sectionSpan(plan, pages, screens, section);
  if (span === undefined || page < span.fromPage || page >= span.toPage) return undefined;
  const firsts = firstSlides(pages.map((_, index) => screens[index] ?? 0));
  const current = Math.min(span.last, (firsts[page] ?? span.first) + screen);
  const count = span.last - span.first + 1;
  return { ...span, current, done: count <= 0 ? 0 : (current - span.first + 1) / count };
}

/** The time left for the slides before the section's demos, worked out for the pace line. */
export interface Pace {
  /** The next demo with a length, by name. */
  name: string;
  /** How many demos with a length are still to come in the section, the next one included. */
  demos: number;
  /** Their lengths together, from their demo.toml files. */
  minutes: number;
  /** Slides from the one on show up to the next demo's, the one on show counted; 0 on the demo's own page. */
  slides: number;
  /** Milliseconds left for the slides: the section's time left less all those demos' minutes. At or below 0, they have none. */
  spare: number;
}

/**
 * The pace for the slide on show: the demos in its section on this page or later that have a
 * length (`minutesOf` gives it from their demo.toml), with `left` the section's time left from
 * timing.ts's `standing`. Undefined when no such demo is still to come.
 */
export function pace(bar: SectionBar, page: number, left: number, minutesOf: (name: string) => number | undefined): Pace | undefined {
  const timed = bar.marks.flatMap((mark) => {
    const minutes = mark.kind === "demo" && mark.page >= page ? minutesOf(mark.name) : undefined;
    return minutes === undefined ? [] : [{ mark, minutes }];
  });
  const next = timed[0];
  if (next === undefined) return undefined;
  const minutes = timed.reduce((sum, each) => sum + each.minutes, 0);
  return { name: next.mark.name, demos: timed.length, minutes, slides: Math.max(0, next.mark.slide - bar.current), spare: left - minutes * MINUTE };
}

/** Whole minutes, as the pace line says them: "4 min", or "under 1 min" for less than one. */
function minutesText(milliseconds: number): string {
  const whole = Math.floor(Math.abs(milliseconds) / MINUTE);
  return whole === 0 ? "under 1 min" : `${whole} min`;
}

/** A demo's length as the pace line and the plan's list say it: "6 min", "2.5 min". */
export function demoMinutes(minutes: number): string {
  return `${Number(minutes.toFixed(2))} min`;
}

/**
 * The pace in words, and whether it is a warning: the slides have no time left once the demos'
 * minutes are kept for them.
 *
 *   "4 min for 6 slides, then the demo, 6 min"
 *   "6 min for 4 slides, then 2 demos, 14 min"           two timed demos still to come
 *   "2 min short: 6 slides, then the demo, 6 min"        a warning
 *   "No time left: 6 slides, then the demo, 6 min"       a warning, short by under a minute
 *   "The demo now, 6 min, with 2 min to spare"           on the demo's page
 *   "2 demos from now, 14 min, with 2 min to spare"      on the first of two demos' page
 *   "The demo now, 6 min: 2 min short"                   a warning
 */
export function paceText(each: Pace): { text: string; warning: boolean } {
  const demos = each.demos === 1 ? `the demo, ${demoMinutes(each.minutes)}` : `${each.demos} demos, ${demoMinutes(each.minutes)}`;
  const warning = each.spare <= 0;
  const short = Math.floor(-each.spare / MINUTE) === 0 ? undefined : `${minutesText(each.spare)} short`;
  if (each.slides === 0) {
    const now = each.demos === 1 ? `The demo now, ${demoMinutes(each.minutes)}` : `${each.demos} demos from now, ${demoMinutes(each.minutes)}`;
    if (!warning) return { text: `${now}, with ${minutesText(each.spare)} to spare`, warning };
    return { text: `${now}: ${short ?? "no time to spare"}`, warning };
  }
  const slides = each.slides === 1 ? "1 slide" : `${each.slides} slides`;
  if (!warning) return { text: `${minutesText(each.spare)} for ${slides}, then ${demos}`, warning };
  return { text: `${short ?? "No time left"}: ${slides}, then ${demos}`, warning };
}
