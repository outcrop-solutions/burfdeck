// Splits a page that does not fit on one screen into the screens the audience sees.
//
// The rule is the design's, in three steps, in this order (summary, section 4):
//
//   1. Fewest screens: the smallest number of screens that holds the page at the smallest size.
//   2. Even: spread the content over that many screens as evenly as possible by height, keeping
//      its order, so eight similar bullets become four and four, never seven and one.
//   3. One size: the largest size at which every screen fits, used on all of them, so the text
//      does not change size as the lecturer moves through one page.
//
// This is a plain function over heights the engine has already measured in Chromium (fitFlow, in
// fit.ts). It draws nothing, measures nothing and writes nothing: the screens exist only as its
// result, never in the page file (summary, section 5), so typing and deleting reflow freely.
import { stackHeight, type FitResult } from "./fit.js";

export interface SplitResult {
  /** The one step every screen of the page uses, largest size first (0 is the largest). */
  step: number;
  /**
   * The screens, in order: each a list of the pieces on it, by index into `fit.pieces`. A piece is
   * a whole item, or one row of a table or one line of a code block (fit.ts).
   */
  screens: number[][];
  /**
   * Pieces taller than the box even at the smallest step. Since a too-tall table or code block is
   * split between rows or lines, and a picture is drawn no taller than the box, this is left with
   * only what cannot be split further, such as one table row taller than a screen. Each is given
   * a screen of its own and listed here to be reported.
   */
  tooBig: number[];
  /**
   * For each screen, the pieces shown again at its top because the screen starts part-way through
   * something: the parent bullets of a sub-bullet, or the header row of a table. They also appeared
   * on an earlier screen. They are included in that screen's list too, first; this says which they
   * are, so they can be drawn.
   */
  repeated: number[][];
  /**
   * For each screen, its columns, left to right: each a list of pieces as `screens` lists them,
   * with its own repeated pieces first. A screen of a box in one column has one; a two-columns
   * screen has two, or one when its text ends in the left column.
   */
  columns: number[][][];
  /** For each screen, each column's repeated pieces, as `repeated` gives them for the screen. */
  columnsRepeated: number[][][];
}

/**
 * Turns one part of a page (the pieces between two `---` breaks) into the groups that must stay
 * together on one screen. By default each piece is its own group; the keep-together rules
 * (issue 14) pass larger groups, such as a sub-bullet with its parent, without the split
 * needing to change.
 */
export type Grouping = (part: number[]) => number[][];

/**
 * The pieces to show again at the top of a screen that starts with `piece`: for a sub-bullet, the
 * bullets above it, outermost first, because the reader needs the parent to make sense of it; for
 * a table row, the table's header row. None by default.
 */
export type Repeat = (piece: number) => number[];

export interface SplitOptions {
  grouping?: Grouping;
  repeat?: Repeat;
  /**
   * The page measured in the layout its later screens continue in (`continues-as`), when that
   * differs from the first screen's: text-image's narrow text column on the first screen, and
   * title-body's full width after it. Without it, every screen is measured alike.
   */
  later?: FitResult;
}

const oneEach: Grouping = (part) => part.map((item) => [item]);
const nothing: Repeat = () => [];

/**
 * What every height calculation needs: the measurements, and which pieces a screen repeats. The
 * first screen of the page is measured in `fit`; later screens in `later` when the page continues
 * in another layout. Every height is compared in the first screen's terms (see `heightOn`).
 */
interface Context {
  fit: FitResult;
  later?: FitResult;
  repeat: Repeat;
}

/**
 * The height of some pieces on a screen, in the first screen's terms. A later screen in another
 * layout has a box of another height, so its pieces' height is scaled by how much taller or
 * shorter its box is: a later screen exactly full counts as exactly full, and the fewest screens,
 * the evenness and the one size are all worked out as before. Without a later layout nothing is
 * scaled, so a page in one layout splits exactly as it always did.
 */
function heightOn(context: Context, onFirst: boolean, step: number, pieces: number[]): number {
  if (onFirst || context.later === undefined) return groupHeight(context.fit, step, pieces);
  return (groupHeight(context.later, step, pieces) * context.fit.boxHeight) / context.later.boxHeight;
}

/** Room for Chromium placing things on a grid of 1/64 of a pixel, and for rounding in sums. */
const TOLERANCE = 0.01;

export function splitPage(fit: FitResult, options: SplitOptions = {}): SplitResult {
  const grouping = options.grouping ?? oneEach;
  const context: Context = { fit, ...(options.later === undefined ? {} : { later: options.later }), repeat: options.repeat ?? nothing };
  const smallest = fit.steps.length - 1;
  const box = fit.boxHeight;
  const tooBig: number[] = [];

  // Each part is split on its own: a `---` break is a fixed boundary, and content is never moved
  // across it. Within a part, a group too tall for any screen gets a screen of its own, and the
  // runs of groups between such groups are what get spread.
  // A run knows whether its first screen is the page's first screen, which is measured apart.
  type Run = { groups: number[][]; screens: number; first: boolean };
  const sequence: (Run | { alone: number[] })[] = [];
  for (const part of fit.parts) {
    let run: number[][] = [];
    const endRun = (): void => {
      if (run.length > 0) sequence.push({ groups: run, screens: 0, first: sequence.length === 0 });
      run = [];
    };
    for (const group of grouping(part)) {
      // Too tall for the screen it would land on: the page's first screen if nothing comes before it.
      const onFirst = sequence.length === 0 && run.length === 0;
      if (heightOn(context, onFirst, smallest, group) > box + TOLERANCE) {
        endRun();
        sequence.push({ alone: group });
        tooBig.push(...group);
      } else {
        run.push(group);
      }
    }
    endRun();
  }
  const runs = sequence.filter((entry): entry is Run => "groups" in entry);

  // Step 1: the fewest screens each run needs at the smallest size. A screen can never hold less
  // than one group, so the count stops at the number of groups: past that, a screen is too tall
  // only because of the parent repeated at its top, and more screens would not help.
  //
  // In a box filled in columns, what is counted here is columns, each the height of the box, as if
  // each were a screen of its own. A run then takes whole screens: its count of columns is rounded
  // up to fill the last screen's columns too (two-columns: 3 becomes 4), since the text then
  // spreads over all of them and can keep a larger size, still on the fewest screens.
  const lanes = Math.max(fit.columns, 1);
  for (const run of runs) {
    run.screens = 1;
    while (run.screens < run.groups.length && tallestScreen(context, smallest, run, run.screens) > box + TOLERANCE) run.screens++;
    run.screens = Math.min(Math.ceil(run.screens / lanes) * lanes, run.groups.length);
  }

  // Step 3 before step 2 is applied: the largest step at which every run, spread evenly over its
  // screens, fits. Larger sizes come first, so the first step that works is the one to use. The
  // smallest step always works, by step 1.
  let step = smallest;
  for (let candidate = 0; candidate < smallest; candidate++) {
    if (runs.every((run) => tallestScreen(context, candidate, run, run.screens) <= box + TOLERANCE)) {
      step = candidate;
      break;
    }
  }

  // Step 2, at the step chosen: spread each run evenly, measured with that step's heights, so
  // "even" holds at the size the audience actually sees. Each cut is a column; in a box of one
  // column, a screen.
  const columns: number[][][] = [];
  const repeats: number[][][] = [];
  // Each column that starts part-way through a bullet's sub-bullets shows the bullets above again.
  const column = (cut: number[]): { pieces: number[]; repeated: number[] } => {
    const repeated = cut[0] === undefined ? [] : context.repeat(cut[0]);
    return { pieces: [...repeated, ...cut], repeated };
  };
  for (const entry of sequence) {
    const cuts = "alone" in entry ? [entry.alone] : spread(context, step, entry, entry.screens);
    // A run's columns, taken `lanes` at a time, are its screens; a `---` always starts a screen.
    for (let start = 0; start < cuts.length; start += lanes) {
      const drawn = cuts.slice(start, start + lanes).map(column);
      columns.push(drawn.map((each) => each.pieces));
      repeats.push(drawn.map((each) => each.repeated));
    }
  }
  return {
    step,
    screens: columns.map((screen) => screen.flat()),
    tooBig,
    repeated: repeats.map((screen) => screen.flat()),
    columns,
    columnsRepeated: repeats,
  };
}

/** The height of some pieces on one screen: their heights and the gaps between items. */
export function groupHeight(fit: FitResult, step: number, pieces: number[]): number {
  const measure = fit.steps[step];
  if (measure === undefined) return 0;
  return stackHeight(fit.pieces, measure.heights, measure.gap, pieces, measure.before, measure.insets);
}

/**
 * The height of a screen holding groups `from` to `to` (not included) of a run, counting any
 * parent bullets repeated at its top. Counting them here, in the one place every calculation goes
 * through, means the fewest screens, the size and the even spread all allow for the repeat, so a
 * screen with a repeated parent never overflows.
 */
function screenHeight(context: Context, step: number, groups: number[][], from: number, to: number, onFirst: boolean): number {
  const pieces = groups.slice(from, to).flat();
  const first = pieces[0];
  return heightOn(context, onFirst, step, first === undefined ? pieces : [...context.repeat(first), ...pieces]);
}

/** A run's groups, and whether its first screen is the page's first. */
interface RunShape {
  groups: number[][];
  first: boolean;
}

/**
 * The height of the tallest screen when `groups` are spread over `count` screens as evenly as
 * possible: the smallest that height can be, over every way of cutting the groups into `count`
 * screens in order.
 *
 * Worked out exactly, by trying every place the last cut can go for every prefix of the groups
 * (a dynamic programme). A greedy fill (pack each screen until full) would give the seven-and-one
 * split the design rules out. Pages have tens of groups, so the exact answer is cheap enough to
 * recompute on every keystroke.
 */
function tallestScreen(context: Context, step: number, run: RunShape, count: number): number {
  const { groups } = run;
  const n = groups.length;
  if (count >= n) return Math.max(...groups.map((_, index) => screenHeight(context, step, groups, index, index + 1, run.first && index === 0)));
  // best[k][j]: the shortest possible tallest screen when the first j groups fill k screens. Only
  // the run's first screen can be the page's first.
  let best = Array.from({ length: n + 1 }, (_, j) => screenHeight(context, step, groups, 0, j, run.first));
  for (let k = 2; k <= count; k++) {
    const next = Array.from({ length: n + 1 }, () => Infinity);
    for (let j = k; j <= n; j++) {
      for (let i = k - 1; i < j; i++) {
        next[j] = Math.min(next[j] ?? Infinity, Math.max(best[i] ?? Infinity, screenHeight(context, step, groups, i, j, false)));
      }
    }
    best = next;
  }
  return best[n] ?? Infinity;
}

/**
 * Cuts `groups` into `count` screens, in order, as evenly as possible. First the tallest screen
 * is kept as short as it can be; then, of the cuts that achieve that, the one whose screens are
 * closest to each other in height is chosen (the smallest sum of squared heights). Without the
 * second step, eight equal bullets in two screens could come out as four and four or as five and
 * three, both with the same tallest screen. When two cuts are equally even, the earlier screens
 * take the extra: nine equal bullets become five and four.
 */
function spread(context: Context, step: number, run: RunShape, count: number): number[][] {
  const { groups } = run;
  const n = groups.length;
  if (count <= 1) return [groups.flat()];
  const limit = tallestScreen(context, step, run, count) + 1e-6;
  // cost[k][j]: the smallest sum of squared heights for the first j groups in k screens, each
  // no taller than the limit; cut[k][j]: where the last of those screens starts.
  const cost: number[][] = [Array.from({ length: n + 1 }, (_, j) => (j === 0 ? 0 : Infinity))];
  const cut: number[][] = [[]];
  for (let k = 1; k <= count; k++) {
    const row = Array.from({ length: n + 1 }, () => Infinity);
    const from = Array.from({ length: n + 1 }, () => 0);
    for (let j = k; j <= n; j++) {
      // Later starting points first, and only a strictly smaller cost replaces one already found,
      // so on a tie the last screen starts as late as possible and earlier screens hold more.
      for (let i = j - 1; i >= k - 1; i--) {
        const height = screenHeight(context, step, groups, i, j, run.first && k === 1);
        const previous = cost[k - 1]?.[i] ?? Infinity;
        if (height > limit || previous === Infinity) continue;
        const total = previous + height * height;
        if (total < (row[j] ?? Infinity) - 1e-6) {
          row[j] = total;
          from[j] = i;
        }
      }
    }
    cost.push(row);
    cut.push(from);
  }
  const screens: number[][] = [];
  let end = n;
  for (let k = count; k >= 1; k--) {
    const start = cut[k]?.[end] ?? 0;
    screens.unshift(groups.slice(start, end).flat());
    end = start;
  }
  return screens;
}
