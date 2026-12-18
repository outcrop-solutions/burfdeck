// Turns one page into the screens the audience sees, and draws any one of them (summary, section 4).
//
// The pieces already exist: fitTitle shrinks the title, fitFlow measures the body at every size,
// and splitItems cuts the body into screens while keeping together what must stay together. This
// file puts them in the right order, which matters because the title and the body share a slide.
// The title's row is as tall as its text, so the title's size decides how much room the body has.
//
// The order is:
//
//   1. Fit the title as it is, and measure the body in the room left under it.
//   2. If the body needs one screen, that is the page.
//   3. If it needs more, every screen after the first shows the title followed by "(continued)"
//      (or the deck's own word). That longer title may need a smaller size, or an extra line, so
//      the title is fitted again with the word added, and the body is measured again under it.
//      The size chosen for the longer title is used on every screen, the first included, so the
//      title does not change size as the lecturer moves through one page (summary, "The continued
//      title"). The body is split in the room left under the longer title: that is the least room
//      any screen has, so every screen fits.
//
// A rarer case falls out of step 3: with the title one size smaller, the body may now fit on one
// screen after all. It is then shown on one screen, with the title at that smaller size. Going
// back to the larger title would make the body not fit again, and showing "(continued)" on a page
// with nothing to continue would be wrong.
//
// A `---` break in the page always starts a new screen, so a page with one has later screens too,
// and they are titled "(continued)" in the same way.
//
// Before the body is measured, the title and the other boxes are settled together (settleBoxes).
// Each was fitted on its own, in a row as tall as its content; but such rows can add up to more
// than the slide has, and the grid then squeezes them all, cutting off text that was measured as
// fitting. A three-line title on the title page needed 902 pixels of rows and gaps in 864, and
// lost its third line while the report said it fitted. So every box whose text is now taller than
// the room it was given steps down, and those still cut off at their smallest size are reported.
//
// Nothing here is written back into the page: the screens exist only in the app (summary,
// section 5).
import type { Box, Item, Page } from "@burfdeck/format";
import { drawBox, fitBox, type BoxProblem, type BoxStyle } from "./boxes.js";
import { roomOf, sizeAt } from "./draw.js";
import { asSheet, fitBlock, leaveOutEmpty, takesWholeSheet, tracksOf, type BlockFit, type DrawnCanvas } from "./grid.js";
import { clearPlacement, contentHeights, followMoves, placeBoxes } from "./placement.js";
import { applyStep, drawItems, fitFlow, flowColumns, setRoom, type CodeWidths, type DrawOptions, type FitResult, type FlowStyles, type Piece } from "./fit.js";
import { splitItems } from "./keep.js";
import { groupHeight } from "./split.js";
import { drawTitle, fitTitle, type TitleFit, type TitleProblem, type TitleStyle } from "./title.js";

export interface PageStyles {
  title: TitleStyle;
  flow: FlowStyles;
  /**
   * The other boxes' styles, by the box's name in the layout: a kicker, a caption, a quote, a
   * callout. A box with none is drawn in the body's style.
   */
  boxes?: Record<string, BoxStyle>;
}

export interface PageOptions extends DrawOptions {
  /** The word added to the title on later screens. "(continued)" unless the deck gives another. */
  continued?: string;
  /**
   * When the page's layout names `continues-as`: that layout's canvas, drawn and on the page
   * like the first, and its styles (the same page type's look, resolved for that layout). The
   * page's later screens are measured and drawn in it.
   */
  continuation?: Continuation;
  /**
   * True when the page's layout set stacks its screens down each sheet at their own height
   * (set.toml's `stack`). The body is then fitted at its first size only, and spills rather than
   * shrinks, so type is one size through the whole handout; and the plan gives each screen's
   * height as a block (`PagePlan.heights`).
   */
  stack?: boolean;
  /**
   * With `stack`, on a set that stacks onto sheets (not one that scrolls): the most a screen's
   * block may be, the room inside a sheet's safe area less the header line drawn above each block.
   * A block taller than this has its picture drawn smaller, or is cut (grid.ts, fitBlock), and the
   * plan's problems say so.
   */
  blockRoom?: number;
}

/** The layout a spilled page's later screens use, ready to measure and draw in. */
export interface Continuation {
  canvas: DrawnCanvas;
  styles: PageStyles;
}

/**
 * Something in the body the author should know about: part of an item too big for a whole screen
 * even at the smallest size, shown on a screen of its own (`item-too-big`), or a picture too tall
 * for the box, drawn smaller to fit (`picture-scaled`), or a code block too wide for the box even at
 * the smallest code size, whose long lines are wrapped (`code-wrapped`), or a table too wide for the
 * box, whose cells' words are broken to fit (`table-wrapped`). Or the page's text has nowhere to be
 * drawn, because its layout has no box that flows (`text-not-drawn`), or it cannot be fitted,
 * because the box that flows sits in a row as tall as its content (`text-box-unsized`). On a
 * stacked handout sheet, a page whose picture was drawn smaller so the page fits on a sheet is
 * `picture-scaled` too, and one too tall for a sheet even so, cut at the sheet's room, is
 * `page-cut`.
 */
export interface ItemProblem {
  code: "item-too-big" | "picture-scaled" | "code-wrapped" | "table-wrapped" | "text-not-drawn" | "text-box-unsized" | "page-cut";
  message: string;
  /** The item's first line in the page. */
  line: number;
}

export type PageProblem = TitleProblem | ItemProblem | BoxProblem;

export interface Screen {
  /**
   * For a body filled in columns (two-columns): the screen's columns, left to right, each with its
   * pieces and the pieces it shows again at its top. Undefined for a body in one column.
   */
  columns?: { pieces: Piece[]; repeated: Piece[] }[];
  /** The page's body items on this screen, whole or in part, by index into `page.body`, in order. */
  items: number[];
  /** What the screen shows, in order: whole items, or rows of a table, or lines of a code block. */
  pieces: Piece[];
  /**
   * The pieces shown again at the top because the screen starts part-way through something: a
   * sub-bullet's parent bullets, or a table's header row. They are in `pieces` too.
   */
  repeated: Piece[];
}

/** Everything needed to draw any screen of a page, without measuring anything again. */
export interface PagePlan {
  /** The title's step, the same on every screen. Undefined for a page without a title. */
  titleStep?: number;
  /** The body's step, the same on every screen. */
  bodyStep: number;
  /** At least one screen, even for a page with no body. */
  screens: Screen[];
  /** The height of the body box the screens were split for; no picture is drawn taller. */
  boxHeight: number;
  /**
   * Each table's column widths at the body's step, by item. A table split over screens is drawn
   * as one table per screen, and the browser would otherwise size each one's columns from its own
   * rows, so the columns would jump between screens and rows would wrap differently from how they
   * were measured.
   */
  columns: Record<number, number[]>;
  /**
   * The code blocks drawn at a smaller code size, or wrapped, to fit the box's width at the body's
   * step, by item. Carried here because a screen may show only some lines of a block, and drawing
   * those few lines must not choose a larger size than the whole block was measured at.
   */
  code: CodeWidths;
  /** What the author should be told, in the order it appears in the page. */
  problems: PageProblem[];
  /**
   * For a page whose later screens continue in another layout: that layout's body box height and
   * table column widths, which differ from the first screen's because its body box is another
   * size. Undefined when every screen uses the page's own layout.
   */
  later?: { boxHeight: number; columns: Record<number, number[]>; code: CodeWidths; boxSteps: Record<string, number>; boxHeights?: Record<string, number> };
  /**
   * For a body filled in columns (two-columns): how many, each one's width and the space between
   * them, so a screen's columns are drawn where they were measured.
   */
  lanes?: { count: number; width: number; gap: number };
  /** The step each of the page's other boxes (a caption, a callout) is drawn at, by name. */
  boxSteps: Record<string, number>;
  /**
   * On a layout set that stacks its screens: each screen's height drawn as a block, only as tall
   * as its content (asBlock), in canvas pixels; the whole canvas's height for a layout that takes a
   * whole sheet. Undefined on any other set.
   */
  heights?: number[];
  /**
   * How full the text box is on each screen, at the size chosen: the fullest column's height as a
   * fraction of the box's. Near 1 is a full screen; well under 1 on a spilled page's last screen
   * is normal. A page with nothing that flows has 0.
   */
  fullness: number[];
  /**
   * The boxes the layout draws only as tall as their content (`height = "content"`): each one's
   * whole height, padding included, in canvas pixels, by name. Undefined when the layout has none.
   */
  boxHeights?: Record<string, number>;
  /**
   * For each screen, how many canvas pixels higher than its place each box that follows another
   * (`follow`) is drawn, by name, so it sits under the last line of the box above. Per screen,
   * because the text box is fuller on some screens than others. Undefined when the layout's boxes
   * follow nothing; a box missing from a screen's record stays where the grid puts it.
   */
  moved?: Record<string, number>[];
}

const DEFAULT_CONTINUED = "(continued)";

/**
 * Works out a page's screens on `canvas`, a layout drawn by drawCanvas and already on the page, so
 * its boxes have their real sizes. Leaves the canvas drawn in whatever state the measuring left
 * it; call drawScreen to show a screen.
 */
export async function fitPage(canvas: DrawnCanvas, page: Page, given: PageStyles, options: PageOptions = {}): Promise<PagePlan> {
  const plan = await fitOnSheet(canvas, page, given, options);
  if (options.stack !== true) return plan;
  const first = await asBlocks(canvas, page, given, plan, options);
  // A page whose block is still too tall for the room on a sheet once its picture is as small as it
  // goes (or with no picture to shrink) would be cut. Most often it is a text page that filled its
  // whole sheet: fitted on the whole safe area, it is taller by the header line drawn above each
  // block, and its last line landed on the footer's rule. Fitted again in the room a block really
  // has, its text continues on the next sheet, as any page too long for a sheet does.
  //
  // Only such pages are fitted again. Fitting every page in the smaller room changed pages that
  // already fitted: a page of cards shares the sheet's height among its rows, so with less height
  // its notes stepped down a size, though as a block it fitted with room to spare.
  if (options.blockRoom === undefined || !first.cut) return first.plan;
  const again = await fitOnSheet(canvas, page, given, options, options.blockRoom);
  return (await asBlocks(canvas, page, given, again, options)).plan;
}

/**
 * Each screen of a fitted page drawn and measured as a block, for a set that stacks: the plan with
 * the blocks' heights and anything done to fit them added (`blockProblems`), and whether any block
 * had to be cut. A later screen of a page that continues in another layout is drawn in that
 * layout's canvas.
 */
async function asBlocks(canvas: DrawnCanvas, page: Page, given: PageStyles, plan: PagePlan, options: PageOptions): Promise<{ plan: PagePlan; cut: boolean }> {
  const heights: number[] = [];
  const problems: PageProblem[] = [];
  let cut = false;
  for (const index of plan.screens.keys()) {
    const target = index > 0 && plan.later !== undefined && options.continuation !== undefined ? options.continuation.canvas : canvas;
    drawScreen(target, page, given, plan, index, options);
    const block = await fitBlock(target, options.blockRoom);
    heights.push(block.height);
    cut ||= block.cut === true;
    problems.push(...blockProblems(page, block, index, plan.screens.length));
  }
  return { plan: { ...plan, heights, problems: [...plan.problems, ...problems].sort((a, b) => a.line - b.line) }, cut };
}

/**
 * What the fit report says about a block that had to be made to fit a sheet (fitBlock): its picture
 * drawn smaller, said on the picture's line, or the block cut, said on the notes' line, since the
 * notes are what usually runs past the sheet. Without these the report said the page took 100% of
 * a sheet and nothing more, while its notes ran over the footer (issue 212).
 */
function blockProblems(page: Page, block: BlockFit, index: number, screens: number): PageProblem[] {
  const which = screens > 1 ? ` (its screen ${index + 1})` : "";
  const figure = page.boxes.figure;
  const problems: PageProblem[] = [];
  if (block.picture !== undefined) {
    problems.push({
      code: "picture-scaled",
      line: figure?.items[0]?.line ?? figure?.line ?? 1,
      message: `This page${which} is taller than a sheet with its picture at half the sheet's height, so the picture is drawn at ${Math.round(block.picture * 100)}% of it, to keep the page on one sheet.`,
    });
  }
  if (block.cut === true) {
    const notes = page.boxes.notes;
    problems.push({
      code: "page-cut",
      line: notes?.line ?? figure?.line ?? 1,
      message: `This page${which} is taller than a sheet${block.picture === undefined ? "" : " even with its picture at its smallest"}, so it is cut at the foot of the sheet and its last lines are not printed. Shorten its notes or its text.`,
    });
  }
  return problems;
}

/**
 * A page's text styles with only the body's first size, for a layout set that stacks its screens:
 * the body and code are then drawn at their first size, and a page too long for a whole sheet at
 * it spills instead of shrinking. The code keeps its other sizes for one thing only: a block too
 * wide for the box steps down through them before its lines wrap (fit.ts, fitCodeWidth). The page
 * is measured only at the body's sizes, so code never shrinks to make a page shorter. Only the
 * flowing text: the title and the other boxes still step down, as a long title must still fit its
 * line.
 */
function firstSizeOnly(styles: PageStyles): PageStyles {
  return { ...styles, flow: { ...styles.flow, body: { ...styles.flow.body, sizes: styles.flow.body.sizes.slice(0, 1) } } };
}

/**
 * Works out a page's screens on a whole sheet (fitPage, before any screen is drawn as a block), or,
 * with `height`, on a sheet whose safe area is only that tall, from its top.
 */
async function fitOnSheet(canvas: DrawnCanvas, page: Page, given: PageStyles, options: PageOptions, height?: number): Promise<PagePlan> {
  const stacking = options.stack === true && !takesWholeSheet(canvas.layout);
  const styles = stacking ? firstSizeOnly(given) : given;
  if (stacking && options.continuation !== undefined) {
    options = { ...options, continuation: { ...options.continuation, styles: firstSizeOnly(options.continuation.styles) } };
  }
  asSheet(canvas);
  if (options.continuation !== undefined) asSheet(options.continuation.canvas);
  // A shorter sheet, for a stacked page fitted again in the room its block has (fitPage says why).
  if (height !== undefined) {
    for (const each of [canvas, options.continuation?.canvas]) if (each !== undefined) each.grid.style.height = `${height}px`;
  }
  // Measured with every box in its place in the grid, as the layout draws it, whatever screen the
  // canvas was last showing.
  clearPlacement(canvas);
  if (options.continuation !== undefined) clearPlacement(options.continuation.canvas);
  const { titleBox, flowBox } = boxesOf(canvas);
  leaveOutEmpty(canvas, filledBoxes(page));
  if (options.continuation !== undefined) leaveOutEmpty(options.continuation.canvas, filledBoxes(page));
  // The other boxes first: those in rows as tall as their content take room from the text, so
  // they must be their final size before the text is measured.
  const boxes = await fitOtherBoxes(canvas, page, styles, options);
  const laterBoxes = options.continuation === undefined ? undefined : await fitOtherBoxes(options.continuation.canvas, page, options.continuation.styles, options);
  const continued = ` ${options.continued ?? DEFAULT_CONTINUED}`;

  // Step 1: the title as it is, and the body under it.
  let title: TitleFit | undefined = page.title === undefined || titleBox === undefined ? undefined : await fitTitle(titleBox, page.title, styles.title);
  let titleStep = title?.step;
  const settled = settleBoxes(canvas, page, styles, boxes, titleStep, "", options);
  titleStep = settled.titleStep;
  if (title !== undefined && settled.titleProblem !== undefined) title = { ...title, problem: settled.titleProblem };
  if (flowBox === undefined) {
    // A layout with nothing that spills (a title page, a quote, a picture edge to edge): one
    // screen, its boxes each fitted on their own. Text written outside any `:::` box would go in
    // the box that flows, so on such a layout it is drawn nowhere; that is said, as a `:::` box the
    // layout lacks is, rather than left to vanish while the report says the page fits.
    const text = page.body.find((item) => item.kind !== "break");
    const nowhere: PageProblem[] =
      text === undefined
        ? []
        : [
            {
              code: "text-not-drawn",
              line: text.line,
              message: `This text is not drawn: the ${canvas.layout.name} layout has no box for a page's own text (one with \`flows = true\`). Move it into one of the layout's \`:::\` boxes, or give one of its boxes \`flows = true\`.`,
            },
          ];
    const problems: PageProblem[] = [...boxes.problems, ...(title?.problem === undefined ? [] : [title.problem]), ...nowhere].sort((a, b) => a.line - b.line);
    return {
      ...(titleStep === undefined ? {} : { titleStep }),
      bodyStep: 0,
      screens: [{ items: [], pieces: [], repeated: [] }],
      boxHeight: 0,
      columns: {},
      code: {},
      boxSteps: boxes.steps,
      fullness: [0],
      ...placementOf(canvas, [0], () => 0),
      problems,
    };
  }
  let fit = await fitFlow(flowBox, page.body, styles.flow, options);
  let split = splitItems(page.body, fit);
  let later: { fit: FitResult; flowBox: HTMLElement; styles: PageStyles } | undefined;

  const next = options.continuation === undefined ? undefined : boxesOf(options.continuation.canvas);
  if (split.screens.length > 1 && options.continuation !== undefined && next?.flowBox !== undefined) {
    // Step 3, when later screens continue in another layout (text-image's later screens in
    // title-body): they carry the longer title, in that layout's title box. The title takes one
    // step on every screen, the smaller of the steps the plain title needs on the first screen and
    // the longer one needs on the rest. Each screen's body is then measured under its own title,
    // in its own layout, and the split measures the first screen apart from the rest.
    const continuation = options.continuation;
    if (page.title !== undefined && title !== undefined && titleBox !== undefined && next.titleBox !== undefined) {
      const longer = await fitTitle(next.titleBox, page.title, continuation.styles.title, { suffix: continued });
      titleStep = Math.max(titleStep ?? title.step, longer.step);
      if (longer.problem !== undefined) title = longer;
      drawTitle(titleBox, page.title, styles.title, titleStep);
      drawTitle(next.titleBox, page.title, continuation.styles.title, titleStep, { suffix: continued });
    }
    // Each layout's boxes settled around its own title; the title takes the smaller size of the two.
    if (laterBoxes !== undefined) {
      const later = settleBoxes(options.continuation.canvas, page, continuation.styles, laterBoxes, titleStep, continued, options);
      const first = settleBoxes(canvas, page, styles, boxes, later.titleStep, "", options);
      if (page.title !== undefined && first.titleStep !== undefined && first.titleStep !== titleStep) {
        titleStep = first.titleStep;
        if (next.titleBox !== undefined) drawTitle(next.titleBox, page.title, continuation.styles.title, titleStep, { suffix: continued });
      }
      const cut = first.titleProblem ?? later.titleProblem;
      if (title !== undefined && cut !== undefined) title = { ...title, problem: cut };
    }
    fit = await fitFlow(flowBox, page.body, styles.flow, options);
    later = { fit: await fitFlow(next.flowBox, page.body, continuation.styles.flow, options), flowBox: next.flowBox, styles: continuation.styles };
    split = splitItems(page.body, fit, later.fit);
  } else if (page.title !== undefined && titleBox !== undefined && split.screens.length > 1) {
    // Step 3: more than one screen, so later screens carry the longer title. Fit it, and measure
    // the body again in the room the longer title leaves.
    title = await fitTitle(titleBox, page.title, styles.title, { suffix: continued });
    titleStep = title.step;
    const again = settleBoxes(canvas, page, styles, boxes, titleStep, continued, options);
    titleStep = again.titleStep;
    if (again.titleProblem !== undefined) title = { ...title, problem: again.titleProblem };
    fit = await fitFlow(flowBox, page.body, styles.flow, options);
    split = splitItems(page.body, fit);
  }

  const problems: PageProblem[] = [...boxes.problems];
  if (title?.problem !== undefined) problems.push(title.problem);
  for (const index of new Set(split.tooBig.map((piece) => fit.pieces[piece]?.item ?? -1))) {
    const item = page.body[index];
    if (item === undefined) continue;
    const kind = describe(item.kind);
    const whole = (fit.pieces.find((piece) => piece.item === index)?.of ?? 1) === 1;
    problems.push({
      code: "item-too-big",
      line: item.line,
      message: whole
        ? `This ${kind} is too tall for a whole screen even at the smallest size. It has a screen of its own, but does not fit on it.`
        : `One ${item.kind === "table" ? "row" : "line"} of this ${kind} is too tall for a whole screen even at the smallest size. It has a screen of its own, but does not fit on it.`,
    });
  }
  for (const index of fit.scaled) {
    const item = page.body[index];
    if (item === undefined) continue;
    problems.push({ code: "picture-scaled", line: item.line, message: "This picture is too tall for a screen at its full width, so it is drawn smaller to fit." });
  }
  // The code blocks wrapped at the step the screens use, on the first screen's layout or a later
  // one's, each reported once.
  const code = fit.steps[split.step]?.code ?? {};
  const laterCode = later?.fit.steps[split.step]?.code ?? {};
  const codeStyle = styles.flow.code ?? styles.flow.body;
  for (const index of new Set([code, laterCode].flatMap((widths) => Object.entries(widths).flatMap(([item, width]) => (width.wrapped ? [Number(item)] : []))))) {
    const item = page.body[index];
    if (item === undefined) continue;
    if (item.kind === "table") {
      problems.push({
        code: "table-wrapped",
        line: item.line,
        message: "This table is too wide for its box, so the words in its cells are broken where they must be to fit. Fewer or narrower columns would read better.",
      });
      continue;
    }
    const smallest = codeStyle.sizes.at(-1) ?? 0;
    problems.push({
      code: "code-wrapped",
      line: item.line,
      message: `A line of this code block is too wide for its box even at ${smallest}px, the smallest code size the theme allows, so its long lines are wrapped.`,
    });
  }
  const unsized = flowRowUnsized(canvas);
  const first = page.body.find((item) => item.kind !== "break");
  if (unsized !== undefined && first !== undefined) {
    // What the fitting said of the text in a box with no fixed room (too tall for a screen, most
    // likely) follows from that alone, and would send the author to the wrong place.
    problems.splice(0, problems.length, ...problems.filter((problem) => problem.code !== "item-too-big"));
    problems.push({
      code: "text-box-unsized",
      line: first.line,
      message: `The ${canvas.layout.name} layout's \`${unsized}\` box, where this text goes, sits in a row as tall as its content (\`rows\` gives it \`auto\`), so there is no fixed room to fit the text into: it is never made smaller or split, and how full the box is cannot be said. Give its row a share of the space, such as \`1fr\`.`,
    });
  }
  problems.sort((a, b) => a.line - b.line);

  const columns = columnsOf(flowBox, styles.flow, split.step);

  const fullness = split.columns.map((screen, index) => {
    // A later screen of a page that continues in another layout is measured in that layout.
    const measured = index > 0 && later !== undefined ? later.fit : fit;
    return Math.max(...screen.map((column) => groupHeight(measured, split.step, column) / measured.boxHeight), 0);
  });
  const { laterHeights, ...placement } = placementOf(
    canvas,
    fullness.length === 0 ? [0] : fullness,
    (index) => ((index > 0 && later !== undefined ? later.fit.boxHeight : fit.boxHeight) * (1 - (fullness[index] ?? 0))),
    later === undefined ? undefined : options.continuation?.canvas,
  );

  const piecesOn = (list: number[]): Piece[] => list.flatMap((piece) => fit.pieces[piece] ?? []);
  const screens: Screen[] =
    split.screens.length === 0
      ? [{ items: [], pieces: [], repeated: [] }]
      : split.screens.map((list, index) => {
          const pieces = piecesOn(list);
          const columns =
            fit.columns > 1
              ? { columns: (split.columns[index] ?? []).map((column, at) => ({ pieces: piecesOn(column), repeated: piecesOn(split.columnsRepeated[index]?.[at] ?? []) })) }
              : {};
          return { items: [...new Set(pieces.map((piece) => piece.item))], pieces, repeated: piecesOn(split.repeated[index] ?? []), ...columns };
        });
  return {
    ...(titleStep === undefined ? {} : { titleStep }),
    bodyStep: split.step,
    screens,
    boxHeight: fit.boxHeight,
    columns,
    code,
    ...(fit.columns > 1 ? { lanes: flowColumns(flowBox) } : {}),
    ...(later === undefined
      ? {}
      : {
          later: {
            boxHeight: later.fit.boxHeight,
            columns: columnsOf(later.flowBox, later.styles.flow, split.step),
            code: laterCode,
            boxSteps: laterBoxes?.steps ?? {},
            ...(laterHeights === undefined ? {} : { boxHeights: laterHeights }),
          },
        }),
    boxSteps: boxes.steps,
    fullness,
    ...placement,
    problems,
  };
}

/**
 * What the layout's `follow` and `height = "content"` fields do on each screen of a fitted page
 * (placement.ts): measured now, with every box drawn at its final size, so drawing a screen
 * measures nothing. `flowEmpty` gives how much of the text box is empty on a screen. The later
 * screens of a page that continues in another layout are measured in that layout's canvas.
 */
function placementOf(
  canvas: DrawnCanvas,
  fullness: number[],
  flowEmpty: (index: number) => number,
  continuation?: DrawnCanvas,
): Pick<PagePlan, "boxHeights" | "moved"> & { laterHeights?: Record<string, number> } {
  const heights = contentHeights(canvas);
  const laterHeights = continuation === undefined ? undefined : contentHeights(continuation);
  const moved = fullness.map((_, index) =>
    index > 0 && continuation !== undefined && laterHeights !== undefined
      ? followMoves(continuation, flowEmpty(index), laterHeights, new Set(["notes"]))
      : followMoves(canvas, flowEmpty(index), heights, index > 0 ? new Set(["notes"]) : new Set()),
  );
  return {
    ...(Object.keys(heights).length === 0 ? {} : { boxHeights: heights }),
    ...(moved.every((screen) => Object.keys(screen).length === 0) ? {} : { moved }),
    ...(laterHeights === undefined || Object.keys(laterHeights).length === 0 ? {} : { laterHeights }),
  };
}

/** Each table's column widths at the step the screens use, measured on the whole drawn table. */
function columnsOf(flowBox: HTMLElement, styles: FlowStyles, step: number): Record<number, number[]> {
  const flow = flowBox.querySelector<HTMLElement>("[data-burfdeck='flow']");
  const columns: Record<number, number[]> = {};
  if (flow === null) return columns;
  applyStep(flow, styles, step);
  for (const element of flow.querySelectorAll<HTMLElement>("[data-kind='table']")) {
    const cells = element.querySelector("tr")?.children ?? [];
    columns[Number(element.dataset.item)] = [...cells].map((cell) => cell.getBoundingClientRect().width);
  }
  return columns;
}

/**
 * Draws screen `index` of a page into `canvas`, replacing what the boxes held: the title (with the
 * continued word after it on every screen but the first) and that screen's items, at the sizes
 * the plan chose. Measures nothing, so it is quick enough to run on every change of screen.
 */
export function drawScreen(canvas: DrawnCanvas, page: Page, pageStyles: PageStyles, plan: PagePlan, index: number, options: PageOptions = {}): void {
  const { titleBox, flowBox } = boxesOf(canvas);
  const screen = plan.screens[index];
  if (screen === undefined) throw new Error(`The page has ${plan.screens.length} screens; there is no screen ${index + 1}.`);
  // A later screen of a page that continues in another layout is drawn in that layout's canvas
  // (the caller passes it), with that layout's styles and measurements.
  // Always drawn on the whole sheet; a layout set that stacks makes it a block afterwards.
  asSheet(canvas);
  const filled = filledBoxes(page);
  // Speaker notes go on the page's first screen only. Every other box is drawn on every screen,
  // which for notes would print the same paragraph on each sheet of a handout that spills. Left
  // out of later screens, their row goes too, and the text has that room spare: the screens were
  // split for the first screen's smaller box, so nothing moves.
  if (index > 0) filled.delete("notes");
  leaveOutEmpty(canvas, filled);
  const later = index > 0 ? plan.later : undefined;
  const styles = later !== undefined ? (options.continuation?.styles ?? pageStyles) : pageStyles;
  const boxHeight = later?.boxHeight ?? plan.boxHeight;
  const columns = later?.columns ?? plan.columns;
  const code = later?.code ?? plan.code;

  if (titleBox === undefined) {
    // A layout with no title box: the page's title is not drawn.
  } else if (page.title === undefined || plan.titleStep === undefined) {
    titleBox.replaceChildren();
  } else {
    const suffix = index === 0 ? {} : { suffix: ` ${options.continued ?? DEFAULT_CONTINUED}` };
    drawTitle(titleBox, page.title, styles.title, plan.titleStep, suffix);
  }

  // The screen's text: in its box, or, for a body filled in columns, in one column after another,
  // side by side, each its measured width apart by the layout's gap.
  if (flowBox !== undefined) {
    if (plan.lanes !== undefined && screen.columns !== undefined) {
      const row = flowBox.ownerDocument.createElement("div");
      row.dataset.burfdeck = "columns";
      Object.assign(row.style, { display: "flex", gap: `${plan.lanes.gap}px`, height: "100%", alignItems: "flex-start" });
      flowBox.replaceChildren(row);
      for (const column of screen.columns) {
        const lane = flowBox.ownerDocument.createElement("div");
        lane.dataset.column = "";
        Object.assign(lane.style, { width: `${plan.lanes.width}px`, flex: "none" });
        row.append(lane);
        drawPieces(lane, column.pieces, column.repeated);
      }
    } else {
      drawPieces(flowBox, screen.pieces, screen.repeated);
    }
  }

  /**
   * Draws pieces into `target`, gathered back into items: a run of pieces from one item is drawn as
   * that item cut down to those rows or lines. They go in a fresh list: drawItems numbers them from
   * 0 in the order given, and a screen never holds a `---` break, so they are drawn as one part.
   */
  function drawPieces(target: HTMLElement, pieces: Piece[], repeatedHere: Piece[]): void {
    const runs: { item: number; pieces: Piece[] }[] = [];
    for (const piece of pieces) {
      const run = runs.at(-1);
      if (run?.item === piece.item) run.pieces.push(piece);
      else runs.push({ item: piece.item, pieces: [piece] });
    }
    const items = runs.flatMap((run) => {
      const item = page.body[run.item];
      return item === undefined ? [] : [cutDown(item, run.pieces)];
    });
    const flow = drawItems(target, items, styles.flow, options);
    setRoom(flow, boxHeight);
    for (const [position, run] of runs.entries()) {
      const element = flow.querySelector<HTMLElement>(`[data-item="${position}"]`);
      if (element === null) continue;
      // The page's own index, so a screen's items can be traced back to the page.
      element.dataset.pageItem = String(run.item);
      const repeated = run.pieces.filter((piece) => repeatedHere.some((other) => other.item === piece.item && other.index === piece.index));
      if (repeated.length === run.pieces.length) element.dataset.repeated = "";
      else if (repeated.length > 0) element.querySelector<HTMLElement>("tr")?.setAttribute("data-repeated", "");
      if (page.body[run.item]?.kind === "table" && !run.pieces.some((piece) => piece.index === 0)) asOrdinaryRow(element);
      const widths = columns[run.item];
      if (widths !== undefined) fixColumns(element, widths);
    }
    applyStep(flow, styles.flow, plan.bodyStep, code);
  }
  // The other boxes, on every screen whose layout has them, at the steps worked out for them.
  const boxSteps = later?.boxSteps ?? plan.boxSteps;
  for (const [name, element] of Object.entries(canvas.boxes)) {
    if (element === titleBox || element === flowBox) continue;
    const content = page.boxes[name];
    if (content === undefined || content.items.length === 0 || !filled.has(name)) element.replaceChildren();
    else drawBox(element, content, boxStyleOf(styles, name), styles.flow, boxSteps[name] ?? 0, options);
  }
  // Boxes moved up under the box they follow, and shrunk to their content, as the fitting worked
  // out for this screen (placement.ts).
  const heights = later !== undefined ? later.boxHeights : plan.boxHeights;
  const moved = plan.moved?.[index];
  placeBoxes(canvas, { ...(heights === undefined ? {} : { heights }), ...(moved === undefined ? {} : { moved }) });
  canvas.canvas.setAttribute("data-screen", String(index + 1));
}

/** A box's style: the one the styles give it, or the body's. */
function boxStyleOf(styles: PageStyles, name: string): BoxStyle {
  return styles.boxes?.[name] ?? styles.flow.body;
}

/**
 * Fits every box of the canvas but the title and the box that flows, for the boxes the page
 * fills, and empties the rest. Returns each filled box's step and the problems of any that do not
 * fit even at their smallest size.
 */
async function fitOtherBoxes(canvas: DrawnCanvas, page: Page, styles: PageStyles, options: DrawOptions): Promise<OtherBoxes> {
  const { titleBox, flowBox } = boxesOf(canvas);
  const steps: Record<string, number> = {};
  const problems: BoxProblem[] = [];
  for (const [name, element] of Object.entries(canvas.boxes)) {
    if (element === titleBox || element === flowBox) continue;
    const content = page.boxes[name];
    if (content === undefined || content.items.length === 0) {
      element.replaceChildren();
      continue;
    }
    const fit = await fitBox(element, content, boxStyleOf(styles, name), styles.flow, options);
    steps[name] = fit.step;
    if (fit.problem !== undefined) problems.push(fit.problem);
  }
  // Boxes in a group (`together` in the layout) take the step of the one that needs the smallest
  // size, so four cards in a row are one size. Only the boxes the page fills count: an empty card
  // needs no size at all.
  for (const members of groupsOf(canvas, steps)) {
    const step = Math.max(...members.map((name) => steps[name] ?? 0));
    for (const name of members) {
      const element = canvas.boxes[name];
      const content = page.boxes[name];
      if (steps[name] === step || element === undefined || content === undefined) continue;
      steps[name] = step;
      drawBox(element, content, boxStyleOf(styles, name), styles.flow, step, options);
    }
  }
  return { steps, problems };
}

/** The other boxes as fitted: each filled box's step, and what could not be fitted. */
interface OtherBoxes {
  steps: Record<string, number>;
  problems: BoxProblem[];
}

/** The groups of boxes that step down together (`together`), each as the names of the filled boxes in it. */
function groupsOf(canvas: DrawnCanvas, steps: Record<string, number>): string[][] {
  const groups = new Map<string, string[]>();
  for (const name of Object.keys(steps)) {
    const group = canvas.layout.boxes[name]?.together;
    if (group !== undefined) groups.set(group, [...(groups.get(group) ?? []), name]);
  }
  return [...groups.values()];
}

/**
 * Steps down the title and the other boxes until none is cut off by the room the grid gives it,
 * and says which still are at their smallest size. Returns the title's step and its problem, if
 * it is one of them; the other boxes' steps and problems are changed in `boxes`.
 *
 * Each box was fitted on its own, while the boxes after it were still empty. A box in a row as
 * tall as its content measures as fitting; but when such rows add up to more than the safe area
 * has, the grid squeezes every one of them, and a box shows less than it holds. So once every box
 * is drawn, any box whose text is taller than the room it actually has steps down, with its
 * group, and the test is made again; shrinking one box gives the others back their room. It
 * stops when nothing is cut off, or nothing cut off can step down any further.
 *
 * Heights only: a box too narrow for a word was already stepped down for it when it was fitted,
 * and the grid never takes width from a box. A figure is not text: its picture is drawn to the
 * room it has, whatever that is.
 */
function settleBoxes(
  canvas: DrawnCanvas,
  page: Page,
  styles: PageStyles,
  boxes: OtherBoxes,
  titleStep: number | undefined,
  suffix: string,
  options: DrawOptions,
): { titleStep?: number; titleProblem?: TitleProblem } {
  const { titleBox } = boxesOf(canvas);
  let title = titleStep;
  const filled = Object.keys(boxes.steps).filter((name) => canvas.boxes[name]?.dataset.role !== "figure");
  const lastStep = (name: string): number => boxStyleOf(styles, name).sizes.length - 1;
  const titleCut = (): Cut | undefined => (titleBox === undefined || title === undefined ? undefined : cutOff(titleBox, "[data-burfdeck='title']"));
  // Every step taken brings the end nearer: at worst, every box down to its smallest size.
  const most = styles.title.sizes.length + filled.reduce((sum, name) => sum + lastStep(name) + 1, 0);
  for (let round = 0; round < most; round++) {
    let moved = false;
    const cut = filled.filter((name) => cutOff(canvas.boxes[name], "[data-burfdeck='flow']") !== undefined);
    const stepping = new Set(cut.flatMap((name) => groupsOf(canvas, boxes.steps).find((group) => group.includes(name)) ?? [name]));
    for (const name of stepping) {
      const step = boxes.steps[name] ?? 0;
      const element = canvas.boxes[name];
      const content: Box | undefined = page.boxes[name];
      if (step >= lastStep(name) || element === undefined || content === undefined) continue;
      boxes.steps[name] = step + 1;
      drawBox(element, content, boxStyleOf(styles, name), styles.flow, step + 1, options);
      moved = true;
    }
    if (titleCut() !== undefined && title !== undefined && page.title !== undefined && titleBox !== undefined && title < styles.title.sizes.length - 1) {
      title += 1;
      drawTitle(titleBox, page.title, styles.title, title, suffix === "" ? {} : { suffix });
      moved = true;
    }
    if (!moved) break;
  }

  // What is still cut off, said where the page writes it.
  for (const name of filled) {
    const cut = cutOff(canvas.boxes[name], "[data-burfdeck='flow']");
    const content = page.boxes[name];
    if (cut === undefined || content === undefined) continue;
    const size = sizeAt(boxStyleOf(styles, name), boxes.steps[name] ?? 0);
    // A box too long even for the room it had on its own was reported when it was fitted, and that
    // says why better: it is not the boxes around it that are to blame.
    if (boxes.problems.some((problem) => problem.line === content.line)) continue;
    boxes.problems.push({
      code: "box-too-long",
      line: content.line,
      message: `The \`${name}\` box is cut off even at ${size}px, the smallest size the theme allows: the boxes around it leave it ${cut.room}px of the ${cut.needs}px it needs.`,
    });
  }
  const cut = titleCut();
  const titleProblem: TitleProblem | undefined =
    cut === undefined || page.title === undefined || title === undefined
      ? undefined
      : {
          code: "title-too-long",
          line: page.title.line,
          message: `The title is cut off even at ${sizeAt(styles.title, title)}px, the smallest size the theme allows: the boxes around it leave it ${cut.room}px of the ${cut.needs}px it needs.`,
        };
  return { ...(title === undefined ? {} : { titleStep: title }), ...(titleProblem === undefined ? {} : { titleProblem }) };
}

/** How much room a box has, and how much its text needs, when that is more. */
interface Cut {
  room: number;
  needs: number;
}

/**
 * Whether the text drawn in `box` (the element `content` finds) is taller than the room inside the
 * box's padding, and by how much, in whole pixels. Compared exactly, with half a pixel's allowance
 * for Chromium placing things on a grid of 1/64 of a pixel, as fitBox compares.
 */
function cutOff(box: HTMLElement | undefined, content: string): Cut | undefined {
  const drawn = box?.querySelector<HTMLElement>(content);
  if (box === undefined || drawn === null || drawn === undefined) return undefined;
  const room = roomOf(box).height;
  const needs = drawn.getBoundingClientRect().height;
  return needs > room + 0.5 ? { room: Math.floor(room), needs: Math.ceil(needs) } : undefined;
}

/**
 * The box that flows, when the layout's `rows` puts it only in rows as tall as their content. Its
 * room is then whatever its text takes, so there is nothing to fit the text into.
 */
function flowRowUnsized(canvas: DrawnCanvas): string | undefined {
  const { layout } = canvas;
  const flowing = Object.values(layout.boxes).find((box) => box.flows);
  if (flowing === undefined || layout.rows === undefined) return undefined;
  const tracks = tracksOf(layout.rows);
  const rows = layout.areas.flatMap((row, index) => (row.includes(flowing.name) ? [tracks[index] ?? "auto"] : []));
  const sizedByContent = (track: string): boolean => /^(auto|min-content|max-content|fit-content\(.*\))$/.test(track);
  return rows.length > 0 && rows.every(sizedByContent) ? flowing.name : undefined;
}

/** The boxes a page writes something in: its `::: name` boxes with anything inside. */
function filledBoxes(page: Page): Set<string> {
  return new Set(Object.values(page.boxes).filter((box) => box.items.length > 0).map((box) => box.name));
}

/**
 * The canvas's title box and the box that flows, when the layout has them. A quote or a picture
 * edge to edge has no title box; a title page, a section break, a quote and a full picture have
 * nothing that flows, and are always one screen.
 */
function boxesOf(canvas: DrawnCanvas): { titleBox?: HTMLElement; flowBox?: HTMLElement } {
  const boxes = Object.values(canvas.boxes);
  const titleBox = boxes.find((box) => box.dataset.role === "title" && box.dataset.flows === undefined);
  const flowBox = boxes.find((box) => box.dataset.flows !== undefined);
  return { ...(titleBox === undefined ? {} : { titleBox }), ...(flowBox === undefined ? {} : { flowBox }) };
}

/**
 * The item with only the given rows or lines, for drawing part of a table or a code block on one
 * screen. An item shown whole is returned as it is.
 */
function cutDown(item: Item, pieces: Piece[]): Item {
  const node = item.content[0];
  if (pieces.length === (pieces[0]?.of ?? 1) || node === undefined) return item;
  const keep = new Set(pieces.map((piece) => piece.index));
  if (node.type === "table") return { ...item, content: [{ ...node, children: node.children.filter((_, index) => keep.has(index)) }] };
  if (node.type === "code") return { ...item, content: [{ ...node, value: node.value.split("\n").filter((_, index) => keep.has(index)).join("\n") }] };
  return item;
}

/**
 * Turns the first row of a cut-down table back into an ordinary row. Markdown always draws a
 * table's first row as its header, so a later screen of a table whose header is not repeated
 * (one with an empty header, `| | |`) would otherwise show its first ordinary row in bold, as if it
 * were the header. It was measured as an ordinary row in the whole table, so it is drawn as one.
 */
function asOrdinaryRow(element: HTMLElement): void {
  const table = element.querySelector("table");
  const head = table?.querySelector("thead");
  if (table === null || table === undefined || head === null || head === undefined) return;
  const document = element.ownerDocument;
  const body = table.querySelector("tbody") ?? table.appendChild(document.createElement("tbody"));
  for (const row of [...head.rows].reverse()) {
    for (const cell of [...row.cells]) {
      if (cell.tagName !== "TH") continue;
      const ordinary = document.createElement("td");
      for (const attribute of cell.attributes) ordinary.setAttribute(attribute.name, attribute.value);
      ordinary.append(...cell.childNodes);
      cell.replaceWith(ordinary);
    }
    body.prepend(row);
  }
  head.remove();
}

/** Draws a table with fixed column widths, measured on the whole table (see `PagePlan.columns`). */
function fixColumns(element: HTMLElement, widths: number[]): void {
  const table = element.querySelector("table");
  if (table === null) return;
  const document = element.ownerDocument;
  const group = document.createElement("colgroup");
  for (const width of widths) {
    const column = document.createElement("col");
    column.style.width = `${width}px`;
    group.append(column);
  }
  table.prepend(group);
  Object.assign(table.style, { tableLayout: "fixed", width: `${widths.reduce((sum, width) => sum + width, 0)}px` });
}

/** The item's kind as an author would say it. */
function describe(kind: Page["body"][number]["kind"]): string {
  const words: Partial<Record<typeof kind, string>> = { code: "code block", quote: "quotation" };
  return words[kind] ?? kind;
}
