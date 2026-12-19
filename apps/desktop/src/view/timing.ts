// The sums behind the presenter view's timing (issue 215): which section of the lecture's plan
// the presenter is in, how long that section has left, whether the lecture is ahead or behind, and,
// for the plan's list, when each section should start and how long each finished one took.
//
// The plan comes from `[timing]` in deck.toml (docs/file-formats.md, section 6): sections in
// order, each starting at a page and given some minutes. A section's planned start is the plan's
// start plus the minutes of every section before it.
//
// The plan starts at its time of day ("19:00") when it gives one; otherwise when the first
// section's page is first shown. Not when presenting begins: a lecturer puts the title slide up
// while setting up the room and people come in, sometimes for a quarter of an hour, and a schedule
// counting from then would say "15 min behind" before a word was said. Pages before the first
// section are in no section and are never timed.
//
// Everything is worked out from the moment each section was first reached (`arrive`), which the
// presenter view records as it moves. The section the presenter is in is the furthest reached,
// not the one the slide on show belongs to: going back a few slides to answer a question, or to
// the title slide, neither restarts a section nor moves the lecture back in its plan.
//
// - Time left is the section's own minutes less the time since it was reached. Below 0, it has
//   run over.
// - Ahead or behind is how early or late the section was reached against its planned start, less
//   any time it has run over. Reaching Part 2 three minutes late is "3 min behind" from that
//   moment; running a minute over Part 2 makes it 4. A section reached late but finished quickly
//   catches up, and the next section's arrival shows it. With a start time, reaching the first
//   section at 19:03 for 19:00 is 3 minutes behind; without one, the first section is on time by
//   definition, since it is what starts the plan.
//
// This was chosen over reading everything off the clock alone (on time anywhere within a
// section's planned span), which could not show that a section began late until it had run past
// its planned end, by which time the lecturer has lost the chance to catch up within it.
//
// Nothing here is ever shown in the room's window; only the presenter view calls it. It uses no
// browser or Node features, so its tests run in Node.

/** A section of the plan as the server sends it, its name already settled. */
export interface PlanSection {
  /** Its name in deck.toml, or else the title of the page it starts at. */
  name: string;
  /** The page it starts at, by name. */
  from: string;
  minutes: number;
}

export interface Plan {
  /**
   * The time of day the lecture starts, "HH:MM". Without it, or when the lecture is far from it
   * (REHEARSAL_WINDOW), the plan starts when its first section's page is first shown.
   */
  start?: string;
  sections: PlanSection[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * How far behind the lecture can be before the presenter view says so in its warning colour. A
 * lecture is rarely to the second, and a bar that turned red ten seconds after each planned
 * change would be red half the time and soon ignored.
 */
export const ALLOWANCE = MINUTE;

/**
 * When the plan's time of day falls nearest to `near` (when its first section was reached, or the
 * clock while it has not been), in milliseconds, so a lecture at 00:15 reached from 23:55 starts
 * 20 minutes later, not 23 hours before. Undefined when the plan gives no time of day.
 */
export function startTime(plan: Plan, near: number): number | undefined {
  const match = plan.start === undefined ? undefined : /^(\d{1,2}):(\d{2})$/.exec(plan.start);
  if (match === null || match === undefined) return undefined;
  const day = new Date(near);
  day.setHours(Number(match[1]), Number(match[2]), 0, 0);
  let start = day.getTime();
  if (start - near > 12 * HOUR) start -= 24 * HOUR;
  if (near - start > 12 * HOUR) start += 24 * HOUR;
  return start;
}

/**
 * How far from the plan's start time the first section can be reached for the start time to
 * count. Further away, before or after, the lecturer is taken to be rehearsing and the schedule
 * runs from when the first section was reached, as for a plan with no start time.
 *
 * Without this, a deck whose plan says `start = "19:00"` rehearsed at 14:00 said "Starts at 19:00"
 * on its title slide and then "hours ahead" from the first section on, so the timing could not be
 * rehearsed without deleting the start time from deck.toml and remembering to put it back before
 * the lecture. A rehearse switch was considered and turned down: it is one more thing to forget,
 * on the night of all nights. The time of day already tells the two apart: on the night, the
 * lecturer starts within minutes of the start time; a rehearsal is hours away.
 *
 * Why 30 minutes: a lecture that starts 10 or 20 minutes late, waiting for the room, should still
 * show as behind, since that lateness is real and has to be caught up; one more than half an hour
 * out is far more likely a rehearsal than a lecture that late. Exactly 30 minutes still counts.
 * Changing this changes when "3 min behind" on the night turns into an unexpected "on time", so the
 * presenter view says "rehearsing" whenever the start time is not being used.
 */
export const REHEARSAL_WINDOW = 30 * MINUTE;

/**
 * The plan's start time, in milliseconds, if it is to be used: the plan gives one and `near` (when
 * the first section was reached, or the clock while it has not been) is within REHEARSAL_WINDOW of
 * it. Undefined when the plan gives none, or when rehearsing far from it.
 */
export function usedStart(plan: Plan, near: number): number | undefined {
  const start = startTime(plan, near);
  return start !== undefined && Math.abs(near - start) <= REHEARSAL_WINDOW ? start : undefined;
}

/**
 * The start time the presenter view gives before the first section's page has been shown, when
 * nothing is decided yet: the plan's time of day if it is still to come later today, or if the clock
 * is within REHEARSAL_WINDOW of it (a few minutes past, waiting for the room; or across midnight).
 * Undefined otherwise, and the bar says "Starts at slide 2" instead.
 *
 * Whether the start time is used is still decided only when the first section's page is first
 * shown (usedStart, with `reached`). Deciding it from the clock on the title slide, as at first,
 * made a lecturer who put the title up at 18:15 for 19:00 see "Starts at slide 2 · rehearsing"
 * until 18:30 and then "Starts at 19:00": the bar changed its mind about a lecture that had not
 * begun. Before the first section the start time is a promise about later today, so it is shown.
 */
export function announcedStart(plan: Plan, now: number): number | undefined {
  const match = plan.start === undefined ? undefined : /^(\d{1,2}):(\d{2})$/.exec(plan.start);
  if (match === null || match === undefined) return undefined;
  const today = new Date(now);
  today.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return today.getTime() > now ? today.getTime() : usedStart(plan, now);
}

/**
 * Whether the plan's start time is being set aside because the lecture is far from it: it gives
 * one, but the first section was reached more than REHEARSAL_WINDOW from it. The presenter view
 * says "rehearsing" then. Never before the first section's page has been shown: until then nothing
 * is decided (announcedStart).
 */
export function rehearsing(plan: Plan, reached: readonly (number | undefined)[]): boolean {
  const near = reached[0];
  return near !== undefined && startTime(plan, near) !== undefined && usedStart(plan, near) === undefined;
}

/**
 * When each section should start, in milliseconds, with one more at the end: when the last should
 * finish. Each is the plan's start plus the minutes of every section before it. The plan's start
 * is its time of day when that is used (usedStart), otherwise when the first section was reached.
 * Undefined while the plan has not started and has no start time in use, when nothing is known yet.
 */
export function plannedStarts(plan: Plan, reached: readonly (number | undefined)[], now: number): number[] | undefined {
  const first = reached[0];
  // Before the first section, the start time the top bar gives, so the plan's list agrees with it.
  const origin = first === undefined ? announcedStart(plan, now) : (usedStart(plan, first) ?? first);
  if (origin === undefined) return undefined;
  const starts = [origin];
  for (const section of plan.sections) starts.push((starts.at(-1) ?? 0) + section.minutes * MINUTE);
  return starts;
}

/**
 * Which section the page at `page` (its place in the deck, from 0) belongs to: the last that
 * starts at or before it. -1 for a page before the first section's, such as a title page, which
 * no section times. A section whose page has left the deck since the plan was read is passed over.
 */
export function sectionOf(plan: Plan, pages: readonly string[], page: number): number {
  let found = -1;
  plan.sections.forEach((section, index) => {
    const at = pages.indexOf(section.from);
    if (at !== -1 && at <= page) found = index;
  });
  return found;
}

/** The furthest section reached, by its place in the plan; -1 before the first is reached. */
export function furthest(reached: readonly (number | undefined)[]): number {
  for (let index = reached.length - 1; index >= 0; index--) if (reached[index] !== undefined) return index;
  return -1;
}

/**
 * The moment each section was first reached, by its place in the plan, with a slide of the
 * section at `section` shown at `now` (-1, a page before the first section, changes nothing).
 * Sections before it not yet reached are taken as reached now too, so a section skipped (G to a
 * later page) took no time and its time is counted in the one before. A section reached already
 * keeps its first moment: going back to it does not start it again.
 */
export function arrive(reached: readonly (number | undefined)[], section: number, now: number): (number | undefined)[] {
  const next = [...reached];
  for (let index = 0; index <= section; index++) next[index] ??= now;
  return next;
}

/** Where the lecture stands against its plan, for the top bar. */
export type Standing =
  /**
   * The first section has not been reached: the plan has not started. `startsAt` is its time of
   * day, if it gives one and it is still to come today or near enough to be used (announcedStart);
   * `ahead` is below 0 once that time has passed (late in starting).
   */
  | { started: false; startsAt?: number; ahead: number }
  | {
      started: true;
      /** The section the lecture is in, the furthest reached, by its place in the plan. */
      section: number;
      /** Milliseconds left of the section's own minutes since it was reached; below 0 once over. */
      left: number;
      /** Milliseconds ahead of the plan (above 0) or behind it (below 0); 0 is exactly on time. */
      ahead: number;
    };

/** Where the lecture stands at `now`, from when each section was first reached. */
export function standing(plan: Plan, reached: readonly (number | undefined)[], now: number): Standing {
  const section = furthest(reached);
  if (section === -1) {
    const startsAt = announcedStart(plan, now);
    if (startsAt === undefined) return { started: false, ahead: 0 };
    return { started: false, startsAt, ahead: Math.min(0, startsAt - now) };
  }
  const starts = plannedStarts(plan, reached, now) ?? [];
  const arrived = reached[section] ?? now;
  const left = (plan.sections[section]?.minutes ?? 0) * MINUTE - (now - arrived);
  const early = (starts[section] ?? arrived) - arrived;
  return { started: true, section, left, ahead: early - Math.max(0, -left) };
}

/**
 * Where the lecture stands, for the phone remote (docs/remote.md, `timing`): the section reached
 * furthest, its seconds left now, and how late it was reached against the plan, in seconds.
 *
 * The phone is sent this only when a section is reached, not every second, and keeps the clock
 * itself: seconds left later is `left` less the time since, and the lecture's lateness then is
 * `late` plus however far the section has run over, the same sum `standing` does for `ahead`. So
 * `late` here is the lateness at arrival alone, without the running over that `ahead` folds in.
 */
export function lectureTiming(plan: Plan, reached: readonly (number | undefined)[], now: number): { sections: number; section: string | null; index?: number; left?: number; late?: number } {
  const where = standing(plan, reached, now);
  const sections = plan.sections.length;
  if (!where.started) return { sections, section: null };
  const early = where.ahead + Math.max(0, -where.left);
  return {
    sections,
    section: plan.sections[where.section]?.name ?? null,
    index: where.section + 1,
    left: Math.round(where.left / 1000),
    // `+ 0` turns the -0 an on-time arrival rounds to into 0, which JSON writes the same but tests tell apart.
    late: Math.round(-early / 1000) + 0,
  };
}

/** The words of the top bar's two timing timers: the section's, and the schedule's. */
export interface BarText {
  sectionValue: string;
  sectionLabel: string;
  scheduleValue: string;
  scheduleLabel: string;
}

/**
 * What the top bar says at `now`. `firstSlide` is the slide number the first section starts at,
 * counted as the presenter view counts screens, for "Starts at slide 2".
 *
 * Before the first section it says when the plan will start: at the start time only when that
 * is still to come today, or only just past (announcedStart), otherwise at the first section's slide.
 * Whether the start time is then used is decided when the first section's page is first shown.
 *
 * While rehearsing (`rehearsing`) the schedule's label says so. It is the one quiet sign that the
 * start time in deck.toml is being set aside, so that a lecturer who begins more than half an hour
 * off on the night is not misled by an "on time" that ignores the lateness.
 */
export function barText(plan: Plan, reached: readonly (number | undefined)[], now: number, firstSlide: number): BarText {
  const where = standing(plan, reached, now);
  const scheduleLabel = rehearsing(plan, reached) ? "Schedule · rehearsing" : "Schedule";
  if (!where.started) {
    return {
      sectionValue: where.startsAt === undefined ? `slide ${firstSlide}` : clockTime(where.startsAt),
      sectionLabel: "Starts at",
      scheduleValue: where.startsAt === undefined ? "not started" : where.ahead < 0 ? aheadText(where.ahead) : `in ${duration(where.startsAt - now)}`,
      scheduleLabel,
    };
  }
  const name = plan.sections[where.section]?.name ?? "";
  const over = where.left < 0;
  return {
    sectionValue: over ? `+${duration(where.left)}` : duration(where.left),
    sectionLabel: `${name} · ${over ? "over" : "left"}`,
    scheduleValue: aheadText(where.ahead),
    scheduleLabel,
  };
}

/** One row of the plan's list in the presenter view. */
export interface PlanRow {
  name: string;
  minutes: number;
  /** Minutes from the plan's start to this section's planned start: 0, 7, 17. */
  after: number;
  /** When it should start, in milliseconds; unknown until the plan starts, unless it gives a time of day. */
  plannedStart?: number;
  /** "done": a later section has been reached. "now": the lecture is in it. "to-come": neither. */
  state: "done" | "now" | "to-come";
  /** How long it took, in milliseconds, once done; how long it has had so far, while "now". */
  took?: number;
}

/**
 * The plan's list: each section with its minutes and planned start, the finished ones with how
 * long they took (from first reaching it to first reaching a later one), the one the lecture is in
 * marked with its time so far.
 */
export function planRows(plan: Plan, reached: readonly (number | undefined)[], now: number): PlanRow[] {
  const starts = plannedStarts(plan, reached, now);
  const current = furthest(reached);
  let after = 0;
  return plan.sections.map((each, index) => {
    const row: PlanRow = { name: each.name, minutes: each.minutes, after, state: "to-come" };
    after += each.minutes;
    const plannedStart = starts?.[index];
    if (plannedStart !== undefined) row.plannedStart = plannedStart;
    const arrived = reached[index];
    if (arrived === undefined) return row;
    if (index === current) {
      row.state = "now";
      row.took = Math.max(0, now - arrived);
    } else {
      // The first later section reached; the next, unless it was skipped.
      const left = reached.slice(index + 1).find((at): at is number => at !== undefined) ?? now;
      row.state = "done";
      row.took = Math.max(0, left - arrived);
    }
    return row;
  });
}

/** A length of time as the top bar shows it: 04:12, or 1:04:12 past an hour. */
export function duration(milliseconds: number): string {
  const seconds = Math.floor(Math.abs(milliseconds) / 1000);
  const two = (value: number): string => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return hours > 0 ? `${hours}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}` : `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

/** Ahead or behind in words: "on time" within a minute either way, otherwise whole minutes. */
export function aheadText(ahead: number): string {
  const minutes = Math.floor(Math.abs(ahead) / MINUTE);
  if (minutes === 0) return "on time";
  return `${minutes} min ${ahead > 0 ? "ahead" : "behind"}`;
}

/** A time of day as the presenter view's Clock shows it, 24-hour: "19:07". */
export function clockTime(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
