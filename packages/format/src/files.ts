// Reads burfdeck's four TOML files: a layout set's `set.toml`, a layout, a theme and a deck file.
// Every field, its meaning and its default are in docs/file-formats.md; this follows that guide,
// and its examples are read by these functions in the tests, so the two cannot drift apart.
//
// Each reader takes a file's text and its path, never the disk: `format` also runs in Chromium,
// where there is no disk, so the server reads the files and hands their text over. Each returns
// `{ value, problems }`. The value is there even when there are problems, built from whatever is
// right, so one typo in a theme does not blank every slide; it is missing only when the file is not
// TOML at all. Each problem names the file and the line.
//
// Only checks within one file are here. Those that need two files at once (a layout missing from
// one of a theme's sets, a page naming a page type) belong to the code that loads a whole project.
//
// This runs in Node and in Chromium, so it must not use Node.
import { parse as parseToml, TomlError } from "smol-toml";
import { Checker, describe, isTable, type FileProblem, type Path, type Table } from "./toml-check.js";

export type { FileProblem } from "./toml-check.js";

/** What a reader gives back: the value as far as it could be read, and everything wrong with it. */
export interface Read<T> {
  value?: T;
  problems: FileProblem[];
}

/** The kinds of content a box can hold. A theme styles each one (summary, section 6). */
export const ROLES = ["title", "body", "caption", "figure", "quote", "code"] as const;
/** The corners of the safe area a box drawn over another can sit in. */
export const PLACES = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type Place = (typeof PLACES)[number];
export type Role = (typeof ROLES)[number];

/**
 * The palette's colour slots every theme must give. Styles name a slot rather than a colour, so a
 * look can recolour every page.
 */
export const SLOTS = ["bg", "title", "body", "muted", "accent", "code-bg", "code-text", "rule"] as const;
/** One of the 8 slots every theme gives. */
export type CoreSlot = (typeof SLOTS)[number];
/**
 * A colour slot's name: one of the 8 every theme gives, or one the theme adds in its own
 * `[colours]` (issue 138). A design that needs two brand colours on the same page, such as a
 * butter bowl drawn on an emerald page, needs both as slots; otherwise the colours would be
 * written into the SVGs, and every sibling theme would need its own copy of every drawing. Which
 * names a theme has is only known once its `[colours]` is read, so a name is checked against the
 * theme there (`slotOf`), not by the type.
 */
export type Slot = string;
/** Every slot's colour, as `#RRGGBB`: the 8 every theme gives, and any it adds. */
export type Palette = Record<CoreSlot, string> & Record<string, string>;

/** Names of sets, layouts, looks, page types and pages: lower case, words joined by hyphens. */
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Parses TOML, or reports where it stops being TOML. */
function parse(text: string, check: Checker, file = check.file): Table | undefined {
  try {
    return parseToml(text);
  } catch (error) {
    if (error instanceof TomlError) {
      check.problems.push({ file, line: error.line, message: `Not valid TOML: ${error.message.split("\n")[0]}` });
    } else {
      check.problems.push({ file, line: 1, message: "Not valid TOML." });
    }
    return undefined;
  }
}

function name(check: Checker, value: string | undefined, path: Path, what: string): string | undefined {
  if (value === undefined) return undefined;
  if (NAME.test(value)) return value;
  check.problem(path, `${what} "${value}" must be lower case, with words joined by hyphens, such as "title-body".`);
  return undefined;
}

// ───────────────────────────── layout sets ─────────────────────────────

export interface LayoutSet {
  /** The canvas every size in this set is measured on, in pixels. */
  canvas: { width: number; height: number };
  /** The paper size a PDF of this set uses. Without it, a PDF page is the canvas's size. */
  print?: "A4" | "letter";
  /**
   * True when the set's screens are stacked down each sheet at their own height, instead of each
   * taking a whole canvas: a handout of short pages is then a few full sheets, not many mostly
   * empty ones (issue 126). A page is still fitted on a whole sheet, so it splits in the same
   * places; its body keeps its first size and spills rather than shrinking, so type is one size
   * through the whole handout.
   *
   * `stack = "scroll"` in the file stacks the same way but without sheets: each page's block is a
   * page of its own, only as tall as the block, so a phone's PDF viewer scrolls through the deck
   * as one column (issue 136). It is read as `stack` and `scroll` both true, so everything that
   * treats a stacking set specially (the block view, text keeping its first size) does the same
   * for it, and only printing needs to know there are no sheets.
   */
  stack?: boolean;
  /** True for `stack = "scroll"`: every block printed on a page of its own height, with no sheets. */
  scroll?: boolean;
}

export function readLayoutSet(text: string, file: string): Read<LayoutSet> {
  const check = new Checker(file, text);
  const top = parse(text, check);
  if (top === undefined) return { problems: check.problems };
  check.onlyKnown(top, ["canvas", "print", "stack"], []);
  const canvas = check.table(top, "canvas", [], true);
  const width = canvas ? check.number(canvas, "width", ["canvas"], { required: true, min: 1 }) : undefined;
  const height = canvas ? check.number(canvas, "height", ["canvas"], { required: true, min: 1 }) : undefined;
  if (canvas) check.onlyKnown(canvas, ["width", "height"], ["canvas"]);
  const print = check.oneOf(top, "print", [], ["A4", "letter"] as const);
  // `stack` is true, false, or "scroll"; a word other than "scroll" gets the message for all three.
  const written = top.stack;
  const scroll = written === "scroll";
  const stack = scroll ? true : typeof written === "string" ? undefined : check.boolean(top, "stack", []);
  if (typeof written === "string" && !scroll) check.problem(["stack"], '`stack` must be true, false or "scroll".');
  // Pages of their own heights cannot go on paper of one size: printing them on A4 would put each
  // short block on a sheet of its own, the very waste stacking exists to avoid.
  if (scroll && print !== undefined) check.problem(["stack"], `\`stack = "scroll"\` gives each page its own height, so the set cannot also be printed on ${print} paper (\`print\`). Leave \`print\` out, or stack onto sheets with \`stack = true\`.`);
  if (width === undefined || height === undefined) return { problems: check.problems };
  return { value: { canvas: { width, height }, ...(print && { print }), ...(stack === true && { stack }), ...(scroll && { scroll }) }, problems: check.problems };
}

// ───────────────────────────── layouts ─────────────────────────────

export interface LayoutBox {
  name: string;
  role: Role;
  /** True for the one box whose content spills onto more screens. */
  flows: boolean;
  /** For the box that flows: how many columns it fills before spilling. */
  columns: number;
  /** For the box that flows: the layout used for a spilled page's later screens. */
  continuesAs?: string;
  /** True when an empty box should be reported to the author. */
  required: boolean;
  /**
   * True when the box runs to the canvas's edges, past the safe area: a picture filling the whole
   * slide. Its place in the `areas` drawing still counts for the other boxes.
   */
  bleed: boolean;
  /**
   * For a box drawn on top of another rather than in the drawing (a caption on a full-slide
   * picture): the box it is over, and the corner of the safe area it sits in.
   */
  over?: { box: string; place: Place };
  /**
   * The group of boxes this one steps down with (`together = "cards"`): every box of a group the
   * page fills is drawn at the step of the one that needs the smallest size. Four cards in a row
   * fitted each on its own came out at 30, 35, 30 and 30 pixels, the card with least to say
   * staying largest, which reads as a mistake.
   */
  together?: string;
  /**
   * The box above this one that it follows (`follow = "body"`): it is drawn one gap below that
   * box's last line, wherever that falls on each screen, and never lower than its own place. The
   * space it moves up by is left below it. Without this, a short page's callout sat at the foot of
   * the layout, under a third of a slide of empty box, because the box above is sized for the
   * longest page, not this one.
   */
  follow?: string;
  /**
   * `"content"`: the box, its panel included, is only as tall as what is in it, and the boxes side
   * by side with it (starting on the same row) that say the same are all as tall as the tallest.
   * Without it, a box fills its whole place in the grid, and two cards with a line each were two
   * tall panels, empty below the line. The text is still fitted to the whole place, so its size is
   * what it would be either way.
   */
  height?: "content";
  /**
   * Where the box sits in the `areas` drawing: its first and last row and column, from 0. A box
   * drawn over another takes that box's area.
   */
  area: { top: number; left: number; bottom: number; right: number };
}

export interface Layout {
  name: string;
  /** The `areas` drawing: one array of box names per row; "." is an empty cell. */
  areas: string[][];
  /** CSS grid track sizes, when the layout gives them. */
  columns?: string;
  rows?: string;
  /**
   * The space between this layout's rows and between its columns, in pixels of its set's canvas,
   * when the layout gives its own. Without it, the theme's gap for the set. A layout file sits in
   * one set's folder, so its pixels are always that set's.
   */
  gap?: Gaps;
  /** False hides the footer and the screen number on this layout. */
  footer: boolean;
  /**
   * True when, in a layout set that stacks its screens (`stack` in set.toml), this layout's
   * screens still take a whole sheet each: a title page, a section page. Has no effect in a set
   * that does not stack, where every screen takes a whole canvas anyway. A layout file does not
   * know which set it is in, so that cannot be refused here.
   */
  wholeSheet: boolean;
  boxes: Record<string, LayoutBox>;
}

const BOX_FIELDS = ["role", "flows", "columns", "continues-as", "required", "bleed", "over", "place", "together", "follow", "height"] as const;

/** Reads a layout file. `layoutName` is its file name without `.toml`. */
export function readLayout(text: string, file: string, layoutName: string): Read<Layout> {
  const check = new Checker(file, text);
  const top = parse(text, check);
  if (top === undefined) return { problems: check.problems };
  check.onlyKnown(top, ["areas", "columns", "rows", "gap", "row-gap", "column-gap", "footer", "whole-sheet", "box"], []);

  const drawing = check.string(top, "areas", [], true);
  const areas = drawing === undefined ? undefined : readAreas(drawing, check);
  const layout: Layout = {
    name: layoutName,
    areas: areas ?? [],
    footer: check.boolean(top, "footer", []) ?? true,
    wholeSheet: check.boolean(top, "whole-sheet", []) ?? false,
    boxes: {},
  };
  const columns = check.string(top, "columns", []);
  const rows = check.string(top, "rows", []);
  if (columns !== undefined) layout.columns = columns;
  if (rows !== undefined) layout.rows = rows;
  const gap = readGaps(check, top, []);
  if (gap !== undefined) layout.gap = gap;

  const boxTables = check.table(top, "box", []) ?? {};
  const inDrawing = new Set((areas ?? []).flat().filter((cell) => cell !== "."));
  // Boxes drawn over another box, such as a caption on a full-slide picture, are not in the
  // drawing: they sit on top of it, in a corner.
  const drawnOver = Object.keys(boxTables).filter((boxName) => isTable(boxTables[boxName]) && boxTables[boxName].over !== undefined);
  for (const boxName of Object.keys(boxTables)) {
    // `notes` may have a table without being drawn: speaker notes exist on every layout.
    if (!inDrawing.has(boxName) && boxName !== "notes" && !drawnOver.includes(boxName)) {
      check.problem(["box", boxName], `[box.${boxName}] is not in the \`areas\` drawing.`);
    }
  }

  let flowing: string | undefined;
  for (const boxName of [...inDrawing, ...drawnOver.filter((boxName) => !inDrawing.has(boxName))]) {
    const path = ["box", boxName];
    // A page's `::: cues` are prompts for the presenter alone ("Ask the room…", "Next: …"), shown
    // in the presenter view and nowhere else. If a layout could have a box named `cues`, a theme
    // would print them on a handout or the projector, which is the one place their author wrote
    // them not to go. So the name is refused here, and the box is left out of the layout.
    if (boxName === "cues") {
      check.problem(path, "A layout cannot have a `cues` box: a page's cues are for the presenter alone, and are shown only in the presenter view. Give the box another name.");
      continue;
    }
    const table = isTable(boxTables[boxName]) ? boxTables[boxName] : {};
    if (boxTables[boxName] !== undefined && !isTable(boxTables[boxName])) check.problem(path, `[box.${boxName}] must be a table.`);
    check.onlyKnown(table, BOX_FIELDS, path);

    // A box's role is its name when the name is a role; `notes` is a caption unless it says.
    const fallback: Role | undefined = (ROLES as readonly string[]).includes(boxName) ? (boxName as Role) : boxName === "notes" ? "caption" : undefined;
    const role = check.oneOf(table, "role", path, ROLES) ?? fallback;
    if (role === undefined && table.role === undefined) {
      check.problem(path, `Box \`${boxName}\` is not a role, so it needs one: \`role = "caption"\`, for example. The roles are ${ROLES.join(", ")}.`);
    }
    const flows = check.boolean(table, "flows", path) ?? false;
    if (flows) {
      if (flowing !== undefined) {
        // Two boxes that both spill would run out at different points (summary, section 7).
        check.problem([...path, "flows"], `Only one box may flow, and \`${flowing}\` already does.`);
      } else {
        flowing = boxName;
      }
    }
    const boxColumns = check.number(table, "columns", path, { min: 1, whole: true });
    const continuesAs = name(check, check.string(table, "continues-as", path), [...path, "continues-as"], "`continues-as`");
    if (!flows && (table.columns !== undefined || table["continues-as"] !== undefined)) {
      check.problem(path, `\`columns\` and \`continues-as\` belong only on the box that flows, and \`${boxName}\` does not flow.`);
    }
    const bleed = check.boolean(table, "bleed", path) ?? false;
    const over = readOver(check, table, path, boxName, inDrawing, flows);
    const together = name(check, check.string(table, "together", path), [...path, "together"], "`together`");
    // The title and the box that flows are sized by rules of their own (a title by its lines, the
    // flowing text by the room left), which a group's shared step would fight.
    if (together !== undefined && (flows || role === "title")) {
      check.problem([...path, "together"], `\`together\` is for the other boxes of a layout, such as cards; \`${boxName}\` is the ${flows ? "box that flows" : "title"}, which is sized by its own rule.`);
    }
    const follow = name(check, check.string(table, "follow", path), [...path, "follow"], "`follow`");
    const height = check.oneOf(table, "height", path, ["content"] as const);
    // The box that flows fills its place whatever it holds: the room it has is what decides where
    // its text is split between screens, so it can neither move up nor shrink to its text.
    if (flows && (follow !== undefined || height !== undefined)) {
      check.problem(path, `\`follow\` and \`height\` are for the other boxes of a layout; \`${boxName}\` is the box that flows, which fills its place so its text can be split between screens.`);
    }
    if (over !== undefined && (follow !== undefined || height !== undefined)) {
      check.problem(path, `\`follow\` and \`height\` are for boxes in the \`areas\` drawing; \`${boxName}\` is drawn over \`${over.box}\`, in a corner of it.`);
    }
    const area = areaOf(areas ?? [], over?.box ?? boxName);
    if (role === undefined || area === undefined) continue;
    layout.boxes[boxName] = {
      name: boxName,
      role,
      flows,
      columns: boxColumns ?? 1,
      required: check.boolean(table, "required", path) ?? false,
      bleed,
      area,
      ...(continuesAs !== undefined && { continuesAs }),
      ...(over !== undefined && { over }),
      ...(together !== undefined && !flows && role !== "title" && { together }),
      ...(follow !== undefined && !flows && over === undefined && { follow }),
      ...(height !== undefined && !flows && over === undefined && { height }),
    };
  }
  // A box follows one above it, in the same columns: it moves up into that box's unused room, so a
  // box beside it or below it would be overlapped instead.
  for (const box of Object.values(layout.boxes)) {
    if (box.follow === undefined) continue;
    const path = ["box", box.name, "follow"];
    const above = layout.boxes[box.follow];
    const problem =
      box.follow === box.name
        ? `\`${box.name}\` cannot follow itself: name the box above it.`
        : above === undefined
          ? `\`follow\` names \`${box.follow}\`, which is not a box of this layout.`
          : above.over !== undefined
            ? `\`${box.follow}\` is drawn over another box, so nothing can follow it: name a box in the \`areas\` drawing.`
            : above.area.bottom >= box.area.top || above.area.right < box.area.left || above.area.left > box.area.right
              ? `\`${box.name}\` must be below \`${box.follow}\` in the \`areas\` drawing, in some of the same columns, to follow it.`
              : undefined;
    if (problem === undefined) continue;
    check.problem(path, problem);
    delete box.follow;
  }
  return { value: layout, problems: check.problems };
}

/**
 * Reads the `areas` drawing into rows of names, checking it the way CSS grid would: every row the
 * same width, and every box a rectangle. CSS grid would otherwise silently drop a misdrawn layout,
 * leaving the author with no boxes and no reason why.
 */
function readAreas(drawing: string, check: Checker): string[][] | undefined {
  const rows = drawing
    .split("\n")
    .map((row) => row.trim())
    .filter((row) => row !== "")
    .map((row) => row.split(/\s+/));
  if (rows.length === 0) {
    check.problem(["areas"], "`areas` is empty: draw at least one box.");
    return undefined;
  }
  const width = rows[0]?.length ?? 0;
  if (rows.some((row) => row.length !== width)) {
    check.problem(["areas"], "Every row of `areas` must have the same number of cells.");
    return undefined;
  }
  for (const cell of new Set(rows.flat())) {
    if (cell !== "." && !NAME.test(cell)) {
      check.problem(["areas"], `Box name "${cell}" in \`areas\` must be lower case, with words joined by hyphens.`);
      return undefined;
    }
  }
  for (const cell of new Set(rows.flat())) {
    if (cell === ".") continue;
    const area = areaOf(rows, cell);
    if (area === undefined) continue;
    for (let r = area.top; r <= area.bottom; r++) {
      for (let c = area.left; c <= area.right; c++) {
        if (rows[r]?.[c] !== cell) {
          check.problem(["areas"], `Box \`${cell}\` in \`areas\` is not a rectangle: every cell from its top-left to its bottom-right must be \`${cell}\`.`);
          return undefined;
        }
      }
    }
  }
  return rows;
}

/**
 * A box's `over` and `place`: the box it is drawn on top of, and the corner of the safe area it
 * sits in (bottom-left unless it says). Such a box is not in the drawing, must be over a box that
 * is, and may not flow: the box that spills needs a place in the grid to fill.
 */
function readOver(check: Checker, table: Table, path: Path, boxName: string, inDrawing: Set<string>, flows: boolean): LayoutBox["over"] {
  const target = check.string(table, "over", path);
  const place = check.oneOf(table, "place", path, PLACES);
  if (target === undefined) {
    if (table.place !== undefined) check.problem([...path, "place"], `\`place\` goes with \`over\`: it says which corner a box drawn over another sits in.`);
    return undefined;
  }
  if (inDrawing.has(boxName)) {
    check.problem([...path, "over"], `\`${boxName}\` is in the \`areas\` drawing, so it cannot also be drawn over \`${target}\`. Take it out of the drawing.`);
    return undefined;
  }
  if (!inDrawing.has(target)) {
    check.problem([...path, "over"], `\`over = "${target}"\` names a box that is not in the \`areas\` drawing.`);
    return undefined;
  }
  if (flows) check.problem([...path, "flows"], `A box drawn over another cannot flow: the box that spills needs a place of its own in the drawing.`);
  return { box: target, place: place ?? "bottom-left" };
}

/**
 * The space between a grid's rows and between its columns: `gap` for both, and `row-gap` or
 * `column-gap` for one of them, which wins over `gap` in the same table. Only what the table gives
 * comes back, so a table laid over this one later (resolve.ts) changes only what it says: a theme
 * that writes `row-gap` for a layout keeps the layout's own space between its columns. Undefined
 * when the table gives none of the three.
 */
function readGaps(check: Checker, table: Table, path: Path): Gaps | undefined {
  const both = check.number(table, "gap", path, { min: 0 });
  const row = check.number(table, "row-gap", path, { min: 0 }) ?? both;
  const column = check.number(table, "column-gap", path, { min: 0 }) ?? both;
  if (row === undefined && column === undefined) return undefined;
  return { ...(row !== undefined && { row }), ...(column !== undefined && { column }) };
}

function areaOf(rows: string[][], cell: string): LayoutBox["area"] | undefined {
  let area: LayoutBox["area"] | undefined;
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value !== cell) return;
      area = area
        ? { top: Math.min(area.top, r), left: Math.min(area.left, c), bottom: Math.max(area.bottom, r), right: Math.max(area.right, c) }
        : { top: r, left: c, bottom: r, right: c };
    }),
  );
  return area;
}

// ───────────────────────────── themes ─────────────────────────────

export interface Style {
  font?: string;
  weight?: number;
  italic?: boolean;
  /** Size steps in pixels, largest first. One entry is a fixed size. */
  sizes?: number[];
  /**
   * For a box whose role shrinks (a title, say): the most lines its text may take before it counts
   * as not fitting. Such boxes grow with their text, so lines, not height, are what they are held to.
   */
  maxLines?: number;
  /**
   * For the title: pull the first letter of each line back by its side bearing, the blank a
   * font leaves before a letter, so the letters themselves start on the box's edge (`optical-align`).
   * Off unless the theme turns it on, because it moves where titles are drawn.
   */
  opticalAlign?: boolean;
  lineHeight?: number;
  tracking?: number;
  case?: "upper" | "none";
  colour?: Slot;
  /**
   * The panel the box is drawn on. For code, the panel code blocks sit on. For any other box, the
   * whole box is drawn on a panel of this colour, its text inset by `padding`.
   */
  background?: Slot;
  /**
   * How far a panel's text sits inside its edge, in pixels of the set's canvas, as `safe-area`
   * is. In pixels, not a fraction of the text's size: as a fraction it would shrink each time the
   * text stepped down, the panel's edges would move from one size to the next, and fitting would
   * have to chase them. The text is fitted inside the padding.
   */
  padding?: number;
  /**
   * A panel's corner radius, in pixels of the set's canvas. On a figure box with no panel it rounds
   * the picture itself, as drawn after it is fitted to the box, not the box around it: a picture is
   * drawn whole and centred, so it is usually narrower or shorter than its box, and rounding the
   * box would leave a square-cornered picture inside a rounded frame nobody can see. On a figure
   * box with a panel it rounds the panel, as on any box, and the picture keeps its corners.
   */
  radius?: number;
  /**
   * On the code role only: how strongly the code panel's colour (the role's `background`) shows
   * behind code written inside a sentence, from 0 (not at all, the default) to 1 (the panel's own
   * colour). Inline code is always drawn in the code role's font; this only adds the tint.
   */
  inlineTint?: number;
  /** The bullets: one table for every level, or a list, one table per level, the last for deeper ones. */
  bullet?: BulletStyle | BulletStyle[];
  /** How a numbered list's numbers are drawn. */
  number?: NumberStyle;
  /** Headings inside the box (a card's `###`), when they should not be the box's font in bold. */
  heading?: HeadingStyle;
  /** Tables inside the box: their lines and header row. */
  table?: TableStyle;
}

export const BULLET_SHAPES = ["square", "round", "dash", "chevron"] as const;

export interface BulletStyle {
  shape?: (typeof BULLET_SHAPES)[number];
  colour?: Slot;
}

/**
 * A numbered list's marker: the number, its suffix, and a filled shape behind it. The marker sits
 * beside the text and is never measured, so nothing here can move where a page splits.
 */
export interface NumberStyle {
  shape?: "none" | "circle" | "square";
  /** The shape's colour. */
  background?: Slot;
  /** The numeral's colour and weight. */
  colour?: Slot;
  weight?: number;
  /** The numeral's size, as a fraction of the text's. */
  size?: number;
  /** What follows the number: "." unless the theme says otherwise. */
  suffix?: string;
}

/**
 * A heading inside a box. Its size is a fraction of the box's text size at each step, so it
 * shrinks with the box when the box steps down.
 */
export interface HeadingStyle {
  font?: string;
  weight?: number;
  italic?: boolean;
  size?: number;
  tracking?: number;
  case?: "upper" | "none";
  colour?: Slot;
  /**
   * Extra space above a heading that follows something else in its box, as a fraction of the box's
   * text size, on top of the usual gap between items. Not added when the heading is the first thing
   * in its box, on its screen or in its column, where space above it would only push it down from
   * the top edge.
   */
  spaceBefore?: number;
}

/**
 * How a table inside a box is drawn. Without it a table has no lines at all, which reads well for
 * two short columns but loses the reader in a comparison of three or more. The lines are drawn
 * inside the table, and the cells are padded on every side when there are lines or a header
 * panel, so the text never touches a line. All of it is in place before the table is measured,
 * so a table with lines fits, steps down and splits like any other.
 */
export interface TableStyle {
  /**
   * Which lines to draw: "none" (the default), "rows" (a line under the header row and under
   * every row) or "grid" (every cell boxed).
   */
  lines?: "none" | "rows" | "grid";
  /** The lines' colour: the palette's `rule` unless the theme says otherwise. */
  rule?: Slot;
  /** The lines' thickness in pixels of the set's canvas: 1 unless the theme says otherwise. */
  ruleWidth?: number;
  /** The header row's panel and its words' colour. Without them, the header is the body's colour in bold. */
  headerBackground?: Slot;
  headerColour?: Slot;
}

export interface FontFile {
  family: string;
  /** The font file, relative to the theme's folder. */
  file: string;
  weight: number;
  italic: boolean;
}

export interface FooterStyle {
  font?: string;
  weight?: number;
  size?: number;
  colour?: Slot;
  rule?: Slot;
  /** An SVG drawn before the footer's words, relative to the theme's folder. */
  mark?: string;
  /**
   * The space, in pixels of the set's canvas, kept clear between the boxes and the footer's rule
   * on a page that shows the footer. It comes out of the boxes' room, never the footer's: the rule
   * stays where the set's safe area puts it (resolveLayoutInLook says how).
   */
  gap?: number;
  /**
   * How tall the mark is drawn, in pixels on the layout set's canvas, its width following the
   * SVG's own proportions (`mark-size`). Without it, the mark is drawn at the width and height
   * its SVG file gives, the same number of pixels in every set.
   */
  markSize?: number;
}

/**
 * The line above each block on a sheet that stacks its screens (`stack` in set.toml): the block's
 * label ("Slide 12") in this type and colour, then a rule across the rest of the line. Only a
 * set's section may give it, since only a set stacks. Without it, the label takes the footer's
 * type and colour and the rule the footer's rule colour, 1 pixel thick.
 */
export interface BlockLabelStyle {
  font?: string;
  weight?: number;
  size?: number;
  /** Letter spacing as a fraction of the size, as a role's `tracking`. */
  tracking?: number;
  case?: "upper" | "none";
  colour?: Slot;
  rule?: Slot;
  /** The rule's thickness in pixels. */
  ruleWidth?: number;
}

/**
 * The rounded panel a block sits on when its page's look has a different paper colour from the
 * sheet's, on a sheet that stacks its screens (issue 142). Drawn edge to edge instead, a dark page
 * became a band the printer cut off at the paper's edge, with its title touching the band's top.
 * All in pixels; each one left out takes the engine's default (24, 16 and 12, `PANEL_DEFAULTS` in
 * sheets.ts). Only a set's section may give it, as with the block label.
 */
export interface BlockPanelStyle {
  /** How far the panel reaches past the safe area, on the left and on the right. */
  reach?: number;
  /** The room between the panel's top and bottom edges and the page's content. */
  padding?: number;
  /** How round the panel's corners are. */
  radius?: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The space between a grid's rows, and between its columns, in pixels; either may be left out. */
export interface Gaps {
  row?: number;
  column?: number;
}

/** The theme's, or a look's, override for one layout. */
export interface LayoutOverride {
  background?: string;
  safeArea?: Partial<Insets>;
  /** The space between this layout's rows and columns, over the layout's own and the set's. */
  gap?: Gaps;
  boxes: Record<string, Style>;
}

export interface Look {
  colours: Partial<Record<Slot, string>>;
  background?: string;
  /**
   * The safe area for every layout in this look, side by side over the theme's (issue 138). A
   * look that draws on the right of the slide needs every layout's text to stop short of it, and
   * without this a theme would repeat one safe-area table per layout.
   */
  safeArea?: Partial<Insets>;
  roles: Partial<Record<Role, Style>>;
  layouts: Record<string, LayoutOverride>;
}

/** Everything a theme says about one layout set only. */
export interface SetSection {
  safeArea?: Insets;
  gap?: number;
  roles: Partial<Record<Role, Style>>;
  layouts: Record<string, LayoutOverride>;
  looks: Record<string, Partial<Look>>;
  footer?: FooterStyle;
  blockLabel?: BlockLabelStyle;
  blockPanel?: BlockPanelStyle;
}

export interface PageType {
  layout: string;
  look?: string;
}

export interface Theme {
  name: string;
  sets: string[];
  layouts: string[];
  defaultPageType: string;
  continued: string;
  fonts: FontFile[];
  colours: Palette;
  footer?: FooterStyle;
  roles: Partial<Record<Role, Style>>;
  layoutOverrides: Record<string, LayoutOverride>;
  looks: Record<string, Look>;
  perSet: Record<string, SetSection>;
  pageTypes: Record<string, PageType>;
  /** How live demos' terminals look, from `[demo]`. */
  demo?: DemoStyle;
  /** How a building page's bullets come in while presenting, from `[build]`. */
  build?: BuildStyle;
  /** How one screen gives way to the next while presenting, from `[transition]`. */
  transition?: Transitions;
  /**
   * How the pointer and a demo's marks look while presenting, from `[marks]`, every field filled
   * in from the defaults. Undefined without `[marks]`: `marksFor` then gives the defaults.
   */
  marks?: Marks;
}

/** The ways one screen can give way to the next while presenting. */
export const TRANSITION_EFFECTS = ["none", "fade", "push", "wipe", "clock", "iris"] as const;

/**
 * How a screen arrives while presenting: at once (`none`), fading in over the one before, pushing
 * it out sideways (`push`), from the right going forward and from the left going back, or
 * uncovered over the still screen before as a film's wipes do: behind a straight edge sweeping
 * left to right (`wipe`), a clock hand sweeping round from twelve (`clock`), or a circle opening
 * from the middle (`iris`). Going back plays each in reverse.
 */
export interface TransitionStyle {
  effect: (typeof TRANSITION_EFFECTS)[number];
  /** How long it takes, in seconds. */
  seconds: number;
}

/**
 * The theme's transitions: one for the deck, and any a layout has of its own, so section pages can
 * arrive differently. A page never names one, as it never names a colour.
 */
export interface Transitions extends TransitionStyle {
  layouts: Record<string, TransitionStyle>;
}

/**
 * The transition a screen drawn in `layout` arrives with: the layout's own when the theme gives
 * it one, else the deck's; undefined for a theme with none, which goes straight to the screen.
 */
export function transitionFor(theme: Theme | undefined, layout: string | undefined): TransitionStyle | undefined {
  const transitions = theme?.transition;
  if (transitions === undefined) return undefined;
  return (layout === undefined ? undefined : transitions.layouts[layout]) ?? transitions;
}

/**
 * The five colours the pointer can take. The phone remote shows them as swatches and sends the one
 * chosen by name (docs/remote.md, `pointer-style`), so the names are fixed and the theme says only
 * what colour each one is.
 */
export const POINTER_COLOURS = ["red", "cobalt", "amber", "green", "white"] as const;
export type PointerColour = (typeof POINTER_COLOURS)[number];

/** How a demo's mark is drawn: an outline round the text, a line under it, or a wash over it. */
export const MARK_STYLES = ["box", "underline", "highlighter"] as const;

/** How a mark comes in: at once, fading in, or drawn on, as a pen would draw it. */
export const MARK_EFFECTS = ["appear", "fade", "draw"] as const;

/**
 * Where a mark's callout goes: in the empty margin, beside a number badge on its mark, so several
 * callouts cover nothing (`margin`), or in a bubble under the newest mark, pointing at it (`under`).
 */
export const CALLOUT_PLACEMENTS = ["margin", "under"] as const;

/**
 * Everything drawn over what the room sees while presenting, rather than in a page: the pointer
 * from the phone remote, and the highlights a demo's `mark` steps bring in. A page or a step never
 * sets any of it; a step only says what to mark (summary, section 11, "The phone remote").
 *
 * Sizes are pixels on a 1920 by 1080 screen, scaled with the screen as a slide is, so one theme
 * looks the same on a projector and on a laptop.
 */
export interface Marks {
  pointer: {
    /** The colour the pointer starts in, by name; the presenter may pick another on the phone. */
    colour: PointerColour;
    /** What each of the five names is, as `#RRGGBB`. */
    colours: Record<PointerColour, string>;
    /** The size it starts at, from 0 (`sizeMin`) to 1 (`sizeMax`), as the phone's slider sends it. */
    size: number;
    /** The dot's smallest and largest width, in pixels on a 1920 by 1080 screen. */
    sizeMin: number;
    sizeMax: number;
    /** How long the trail behind the dot lasts, in milliseconds, from 0 (none) to 2000. */
    trail: number;
  };
  mark: {
    style: (typeof MARK_STYLES)[number];
    /**
     * The mark's colour on a dark background, and on a light one. Marks are drawn over terminals
     * and web pages whose background the theme cannot know: the sample's terminal is cream, most
     * web pages are white, and some are dark. One bright amber that stands out on a dark terminal
     * all but vanishes on cream (1.4:1), so each surface draws a mark in whichever of the two
     * stands out more against what is under it.
     */
    colour: string;
    colourOnLight: string;
    /** The line's thickness for `box` and `underline`, in pixels on a 1920 by 1080 screen. */
    thickness: number;
    effect: (typeof MARK_EFFECTS)[number];
    /** How long coming in takes, in seconds; nothing for `appear`. */
    seconds: number;
  };
  callout: {
    placement: (typeof CALLOUT_PLACEMENTS)[number];
    /** The callout's words, and the panel behind them (and behind a mark's number badge). */
    colour: string;
    background: string;
  };
}

/**
 * The look of marks in a theme without `[marks]`, and of each field `[marks]` leaves out: the
 * burfdeck design's values. The mark colours are its amber on dark and a darker amber that keeps
 * 3:1 or more on white, cream and the dark terminal alike.
 */
export const MARKS_DEFAULTS: Marks = {
  pointer: {
    colour: "red",
    colours: { red: "#E0383E", cobalt: "#2F5BFF", amber: "#D99A00", green: "#1F9D63", white: "#FFFDF8" },
    size: 0.5,
    sizeMin: 16,
    sizeMax: 64,
    trail: 300,
  },
  mark: { style: "box", colour: "#F5C451", colourOnLight: "#A86A00", thickness: 4, effect: "draw", seconds: 0.3 },
  callout: { placement: "margin", colour: "#1A171A", background: "#F5C451" },
};

/** How marks look in `theme`: its `[marks]`, or the defaults for a theme without one, or no theme. */
export function marksFor(theme: Theme | undefined): Marks {
  return theme?.marks ?? MARKS_DEFAULTS;
}

/** The ways a bullet can come in, on a page that builds. */
export const BUILD_EFFECTS = ["appear", "fade", "rise", "fly"] as const;

/**
 * How the bullets of a page with `build: true` come in while presenting: at once (`appear`),
 * fading in, rising a little as they fade in, or flying in from the left of the slide. The page
 * only asks for a build; how it looks is the theme's, as everything else about a page is.
 */
export interface BuildStyle {
  effect: (typeof BUILD_EFFECTS)[number];
  /** How long each bullet takes to come in, in seconds. */
  seconds: number;
}

/** How live demos' terminals look: the theme's code style, in one look, at a size of their own. */
export interface DemoStyle {
  /**
   * The look whose code style the terminal takes, on every slide; without it, the default look.
   * Not the look of the slide the demo is opened from: one demo runs through many slides, and its
   * terminal changed colour from slide to slide.
   */
  look?: string;
  /**
   * The terminal's text size on the layout set's canvas, scaled with the screen as a slide is;
   * without it, the code style's largest size. A terminal fills the screen, where code on a slide
   * sits in a box beside other text, so the code size (28 on a 1080-high canvas in the
   * personal-brand theme, about 14 point) is too small for a room to read.
   */
  size?: number;
}

const COLOUR = /^#[0-9A-Fa-f]{6}$/;
const STYLE_FIELDS = ["font", "weight", "italic", "sizes", "max-lines", "optical-align", "line-height", "tracking", "case", "colour", "background", "padding", "radius", "inline-tint", "bullet", "number", "heading", "table"] as const;
const TABLE_FIELDS = ["lines", "rule", "rule-width", "header-background", "header-colour"] as const;
const HEADING_FIELDS = ["font", "weight", "italic", "size", "tracking", "case", "colour", "space-before"] as const;
const NUMBER_FIELDS = ["shape", "background", "colour", "weight", "size", "suffix"] as const;
const FOOTER_FIELDS = ["font", "weight", "size", "colour", "rule", "mark", "gap", "mark-size"] as const;
const BLOCK_LABEL_FIELDS = ["font", "weight", "size", "tracking", "case", "colour", "rule", "rule-width"] as const;
const BLOCK_PANEL_FIELDS = ["reach", "padding", "radius"] as const;

/**
 * A theme being read: the checker, plus every font and colour slot its styles name, gathered so
 * they can be checked against `[[fonts]]` and the palette once the whole file is read.
 */
interface ThemeRead {
  check: Checker;
  fontUses: { family: string; weight?: number; path: Path }[];
  /** The theme's colour slots: the 8 every theme gives and any its `[colours]` adds. */
  slots: string[];
}

/** One theme's file, by the name of its folder in `themes/`, as the theme reader is given it. */
export interface ThemeSource {
  name: string;
  text: string;
  /** The file's path, for problems in it. */
  file: string;
}

/**
 * The theme a theme file builds on: its `extends`, or undefined when it names none or the file is
 * not TOML. Whoever reads the files from disk follows this from folder to folder to gather the
 * parents `readTheme` needs; the reader itself never touches the disk.
 */
export function themeExtends(text: string): string | undefined {
  try {
    const value = parseToml(text).extends;
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Lays `over` on `under`: tables merged key by key, all the way down; a list or a single value
 * written in `over` replaces the one in `under`, whole. So a sibling theme that writes one colour
 * changes that colour and keeps the rest, while one that writes `[[fonts]]` gives its own list.
 */
function mergeTables(under: Table, over: Table): Table {
  const merged: Table = { ...under };
  for (const [key, value] of Object.entries(over)) {
    const below = merged[key];
    merged[key] = isTable(below) && isTable(value) ? mergeTables(below, value) : value;
  }
  return merged;
}

/**
 * Reads a theme file. `family` is for a theme that builds on another (issue 139): `name` is the
 * theme's own folder name, and `parents` the files of the theme it `extends`, that theme's
 * parent, and so on, nearest first, as found in the project's `themes/` folder. The files are laid
 * over one another, the furthest first and this one last, and the result is read and checked as
 * one theme. A sibling in new colours is then a few lines: everything it leaves out is its
 * parent's.
 *
 * A theme that builds on itself, on a theme that comes back round to it, or on a theme the project
 * does not have, is reported on the `extends` line that does it, and nothing is read from it.
 */
export function readTheme(text: string, file: string, family?: { name: string; parents: ThemeSource[] }): Read<Theme> {
  const parents = family?.parents ?? [];
  const check = new Checker(file, text, parents);
  const own = parse(text, check);
  if (own === undefined) return { problems: check.problems };
  const tables: Table[] = [own];
  for (const parent of parents) {
    const table = parse(parent.text, check, parent.file);
    if (table === undefined) return { problems: check.problems };
    tables.push(table);
  }
  if (!followsChain(check, family?.name, tables, parents)) return { problems: check.problems };
  // The furthest parent first, each nearer theme over it, this file last; `extends` is only how the
  // files were found, not part of the theme.
  const top = tables.reduceRight<Table>((under, over) => mergeTables(under, over), {});
  delete top.extends;
  const read: ThemeRead = { check, fontUses: [], slots: [...SLOTS] };
  check.onlyKnown(
    top,
    ["name", "sets", "layouts", "default-page-type", "continued", "fonts", "colours", "footer", "role", "layout", "look", "set", "page-types", "demo", "build", "transition", "marks"],
    [],
  );

  const sets = (check.strings(top, "sets", [], true) ?? []).filter((set) => name(check, set, ["sets"], "Set"));
  const layouts = (check.strings(top, "layouts", [], true) ?? []).filter((layout) => name(check, layout, ["layouts"], "Layout"));

  // [colours]: the default look's palette, every one of the 8 slots required. Any other name
  // adds a slot of the theme's own, which every look then has, since it is set here.
  const palette = {} as Palette;
  const coloursTable = check.table(top, "colours", [], true);
  if (coloursTable) {
    for (const slot of SLOTS) {
      const colour = colourOf(check, coloursTable, slot, ["colours"], true);
      if (colour !== undefined) palette[slot] = colour;
    }
    for (const extra of Object.keys(coloursTable).filter((key) => !(SLOTS as readonly string[]).includes(key))) {
      if (name(check, extra, ["colours", extra], "Colour slot") === undefined) continue;
      const colour = colourOf(check, coloursTable, extra, ["colours"], true);
      if (colour === undefined) continue;
      palette[extra] = colour;
      read.slots.push(extra);
    }
  }

  // [[fonts]]
  const fonts: FontFile[] = [];
  const fontList = top.fonts;
  if (fontList === undefined) {
    check.problem([], "The theme needs at least one [[fonts]] entry: fonts are never taken from the computer.");
  } else if (!Array.isArray(fontList)) {
    check.problem(["fonts"], "`fonts` must be written as [[fonts]] entries.");
  } else {
    fontList.forEach((entry, index) => {
      const path = ["fonts", index];
      if (!isTable(entry)) return check.problem(path, "Each [[fonts]] entry must be a table.");
      check.onlyKnown(entry, ["family", "file", "weight", "italic"], path);
      const family = check.string(entry, "family", path, true);
      const fontFile = inThemeFolder(check, check.string(entry, "file", path, true), [...path, "file"], [".ttf", ".otf", ".woff", ".woff2"]);
      const weight = check.number(entry, "weight", path, { min: 100, max: 900, whole: true }) ?? 400;
      const italic = check.boolean(entry, "italic", path) ?? false;
      if (family !== undefined && fontFile !== undefined) fonts.push({ family, file: fontFile, weight, italic });
    });
  }

  const roles = readRoles(read, check.table(top, "role", []), ["role"]);
  const layoutOverrides = readLayoutOverrides(read, check.table(top, "layout", []), ["layout"], layouts);
  const footerTable = check.table(top, "footer", []);
  const footer = footerTable ? readFooter(read, footerTable, ["footer"]) : undefined;

  // [look.<look>]
  const looks: Record<string, Look> = {};
  const lookTables = check.table(top, "look", []) ?? {};
  for (const [lookName, lookTable] of Object.entries(lookTables)) {
    const path = ["look", lookName];
    if (!name(check, lookName, path, "Look")) continue;
    if (!isTable(lookTable)) {
      check.problem(path, `[look.${lookName}] must be a table.`);
      continue;
    }
    looks[lookName] = readLook(read, lookTable, path, layouts);
  }

  // [set.<set>]
  const perSet: Record<string, SetSection> = {};
  const setTables = check.table(top, "set", []) ?? {};
  for (const [setName, setTable] of Object.entries(setTables)) {
    const path = ["set", setName];
    if (!sets.includes(setName)) {
      check.problem(path, `[set.${setName}] is for a layout set the theme does not list in \`sets\`.`);
      continue;
    }
    if (!isTable(setTable)) {
      check.problem(path, `[set.${setName}] must be a table.`);
      continue;
    }
    check.onlyKnown(setTable, ["safe-area", "gap", "role", "layout", "look", "footer", "block-label", "block-panel"], path);
    const section: SetSection = {
      roles: readRoles(read, check.table(setTable, "role", path), [...path, "role"]),
      layouts: readLayoutOverrides(read, check.table(setTable, "layout", path), [...path, "layout"], layouts),
      looks: {},
    };
    const safeArea = readInsets(check, setTable, "safe-area", path, true);
    if (safeArea !== undefined) section.safeArea = safeArea as Insets;
    const gap = check.number(setTable, "gap", path, { min: 0 });
    if (gap !== undefined) section.gap = gap;
    const setFooter = check.table(setTable, "footer", path);
    if (setFooter) section.footer = readFooter(read, setFooter, [...path, "footer"]);
    const blockLabel = check.table(setTable, "block-label", path);
    if (blockLabel) section.blockLabel = readBlockLabel(read, blockLabel, [...path, "block-label"]);
    const blockPanel = check.table(setTable, "block-panel", path);
    if (blockPanel) section.blockPanel = readBlockPanel(check, blockPanel, [...path, "block-panel"]);
    for (const [lookName, lookTable] of Object.entries(check.table(setTable, "look", path) ?? {})) {
      const lookPath = [...path, "look", lookName];
      if (looks[lookName] === undefined) check.problem(lookPath, `[set.${setName}.look.${lookName}] is for a look the theme does not define.`);
      else if (isTable(lookTable)) section.looks[lookName] = readLook(read, lookTable, lookPath, layouts);
    }
    perSet[setName] = section;
  }
  // Every set the theme supports needs a safe area: it is the room the layouts place boxes in.
  for (const set of sets) {
    if (perSet[set]?.safeArea === undefined) check.problem(["set", set], `The theme gives no safe area for the "${set}" set: add \`safe-area\` under [set.${set}].`);
  }

  // [page-types]
  const pageTypes: Record<string, PageType> = {};
  const typeTables = check.table(top, "page-types", [], true) ?? {};
  for (const [typeName, typeTable] of Object.entries(typeTables)) {
    const path = ["page-types", typeName];
    if (!name(check, typeName, path, "Page type")) continue;
    if (!isTable(typeTable)) {
      check.problem(path, `Page type \`${typeName}\` must be written as { layout = "…", look = "…" }.`);
      continue;
    }
    check.onlyKnown(typeTable, ["layout", "look"], path);
    const layout = check.string(typeTable, "layout", path, true);
    const look = check.string(typeTable, "look", path);
    if (layout !== undefined && !layouts.includes(layout)) {
      check.problem(path, `Page type \`${typeName}\` is built on layout "${layout}", which is not in the theme's \`layouts\`.`);
      continue;
    }
    if (look !== undefined && looks[look] === undefined) {
      check.problem(path, `Page type \`${typeName}\` uses look "${look}", which the theme does not define.`);
      continue;
    }
    if (layout !== undefined) pageTypes[typeName] = { layout, ...(look !== undefined && { look }) };
  }
  // [demo]: how demos' terminals look.
  let demo: DemoStyle | undefined;
  const demoTable = check.table(top, "demo", []);
  if (demoTable) {
    demo = {};
    check.onlyKnown(demoTable, ["look", "size"], ["demo"]);
    const look = check.string(demoTable, "look", ["demo"]);
    if (look !== undefined && looks[look] === undefined) check.problem(["demo", "look"], `Demos are drawn in look "${look}", which the theme does not define.`);
    else if (look !== undefined) demo.look = look;
    const size = check.number(demoTable, "size", ["demo"], { min: 8 });
    if (size !== undefined) demo.size = size;
  }

  // [build]: how a building page's bullets come in. A fade of a third of a second unless told.
  let build: BuildStyle | undefined;
  const buildTable = check.table(top, "build", []);
  if (buildTable) {
    check.onlyKnown(buildTable, ["effect", "seconds"], ["build"]);
    build = {
      effect: check.oneOf(buildTable, "effect", ["build"], BUILD_EFFECTS) ?? "fade",
      // Up to 10 seconds, for a slow, deliberate entrance; more is taken for a typo (35 for 0.35),
      // which would leave the lecturer waiting on their own slide.
      seconds: check.number(buildTable, "seconds", ["build"], { min: 0, max: 10 }) ?? 0.35,
    };
  }

  // [transition]: how screens give way to each other, half a second unless told, and
  // [transition.layout.<layout>] for a layout's own, each field defaulting to the deck's.
  let transition: Transitions | undefined;
  const transitionTable = check.table(top, "transition", []);
  if (transitionTable) {
    const readTransition = (table: Table, path: Path, under: TransitionStyle): TransitionStyle => ({
      effect: check.oneOf(table, "effect", path, TRANSITION_EFFECTS) ?? under.effect,
      // Up to 10 seconds; more is taken for a typo, as for builds.
      seconds: check.number(table, "seconds", path, { min: 0, max: 10 }) ?? under.seconds,
    });
    check.onlyKnown(transitionTable, ["effect", "seconds", "layout"], ["transition"]);
    transition = { ...readTransition(transitionTable, ["transition"], { effect: "fade", seconds: 0.5 }), layouts: {} };
    for (const [layoutName, layoutTable] of Object.entries(check.table(transitionTable, "layout", ["transition"]) ?? {})) {
      const path = ["transition", "layout", layoutName];
      if (!layouts.includes(layoutName)) {
        check.problem(path, `[transition.layout.${layoutName}] is for layout "${layoutName}", which is not in the theme's \`layouts\`.`);
        continue;
      }
      if (!isTable(layoutTable)) {
        check.problem(path, `[transition.layout.${layoutName}] must be a table, with \`effect\` and \`seconds\`.`);
        continue;
      }
      check.onlyKnown(layoutTable, ["effect", "seconds"], path);
      transition.layouts[layoutName] = readTransition(layoutTable, path, transition);
    }
  }

  const marksTable = check.table(top, "marks", []);
  const marks = marksTable ? readMarks(check, marksTable) : undefined;

  const defaultPageType = check.string(top, "default-page-type", [], true);
  if (defaultPageType !== undefined && pageTypes[defaultPageType] === undefined && typeTables[defaultPageType] === undefined) {
    check.problem(["default-page-type"], `\`default-page-type\` is "${defaultPageType}", which is not one of the theme's page types.`);
  }

  // Now the whole file is read: every font a style names must be in [[fonts]].
  for (const use of read.fontUses) {
    const files = fonts.filter((font) => font.family === use.family);
    if (files.length === 0) {
      check.problem(use.path, `Font "${use.family}" is not in the theme's [[fonts]]. Fonts are never taken from the computer.`);
    } else if (use.weight !== undefined && !files.some((font) => font.weight === use.weight)) {
      check.problem(use.path, `No [[fonts]] file gives "${use.family}" at weight ${use.weight}.`);
    }
  }

  const themeName = check.string(top, "name", [], true);
  if (themeName === undefined || defaultPageType === undefined) return { problems: check.problems };
  const theme: Theme = {
    name: themeName,
    sets,
    layouts,
    defaultPageType,
    continued: check.string(top, "continued", []) ?? "(continued)",
    fonts,
    colours: palette,
    roles,
    layoutOverrides,
    looks,
    perSet,
    pageTypes,
  };
  if (footer !== undefined) theme.footer = footer;
  if (demo !== undefined) theme.demo = demo;
  if (build !== undefined) theme.build = build;
  if (transition !== undefined) theme.transition = transition;
  if (marks !== undefined) theme.marks = marks;
  return { value: theme, problems: check.problems };
}

const MARKS_FIELDS = [
  "pointer-colour",
  "pointer-colours",
  "pointer-size",
  "pointer-size-min",
  "pointer-size-max",
  "pointer-trail",
  "style",
  "colour",
  "colour-on-light",
  "thickness",
  "effect",
  "seconds",
  "callout-placement",
  "callout-colour",
  "callout-background",
] as const;

/**
 * `[marks]`: how the pointer and a demo's marks look. Each field left out, and each written wrongly
 * (reported, as any theme mistake is), takes its default, so a slip in one never stops the pointer
 * or a mark from being drawn in the middle of a lecture.
 */
function readMarks(check: Checker, table: Table): Marks {
  const path = ["marks"];
  const defaults = MARKS_DEFAULTS;
  check.onlyKnown(table, MARKS_FIELDS, path);
  const colours = { ...defaults.pointer.colours };
  const coloursTable = check.table(table, "pointer-colours", path);
  if (coloursTable) {
    // The names are the phone's: a sixth could never be chosen, so it is reported, not added.
    check.onlyKnown(coloursTable, POINTER_COLOURS, [...path, "pointer-colours"]);
    for (const name of POINTER_COLOURS) colours[name] = colourOf(check, coloursTable, name, [...path, "pointer-colours"], false) ?? colours[name];
  }
  // Pixels on a 1920 by 1080 screen. A dot under 4 pixels is lost from the back of a room, and one
  // over 200 covers what it points at.
  let sizeMin = check.number(table, "pointer-size-min", path, { min: 4, max: 200 }) ?? defaults.pointer.sizeMin;
  let sizeMax = check.number(table, "pointer-size-max", path, { min: 4, max: 200 }) ?? defaults.pointer.sizeMax;
  if (sizeMin >= sizeMax) {
    check.problem([...path, table["pointer-size-min"] !== undefined ? "pointer-size-min" : "pointer-size-max"], `\`pointer-size-min\` (${sizeMin}) must be smaller than \`pointer-size-max\` (${sizeMax}).`);
    sizeMin = defaults.pointer.sizeMin;
    sizeMax = defaults.pointer.sizeMax;
  }
  return {
    pointer: {
      colour: check.oneOf(table, "pointer-colour", path, POINTER_COLOURS) ?? defaults.pointer.colour,
      colours,
      size: check.number(table, "pointer-size", path, { min: 0, max: 1 }) ?? defaults.pointer.size,
      sizeMin,
      sizeMax,
      trail: check.number(table, "pointer-trail", path, { min: 0, max: 2000 }) ?? defaults.pointer.trail,
    },
    mark: {
      style: check.oneOf(table, "style", path, MARK_STYLES) ?? defaults.mark.style,
      colour: colourOf(check, table, "colour", path, false) ?? defaults.mark.colour,
      colourOnLight: colourOf(check, table, "colour-on-light", path, false) ?? defaults.mark.colourOnLight,
      // Up to 20 pixels; more would cover the text the mark is for.
      thickness: check.number(table, "thickness", path, { min: 1, max: 20 }) ?? defaults.mark.thickness,
      effect: check.oneOf(table, "effect", path, MARK_EFFECTS) ?? defaults.mark.effect,
      // Up to 10 seconds, as for builds; more is taken for a typo.
      seconds: check.number(table, "seconds", path, { min: 0, max: 10 }) ?? defaults.mark.seconds,
    },
    callout: {
      placement: check.oneOf(table, "callout-placement", path, CALLOUT_PLACEMENTS) ?? defaults.callout.placement,
      colour: colourOf(check, table, "callout-colour", path, false) ?? defaults.callout.colour,
      background: colourOf(check, table, "callout-background", path, false) ?? defaults.callout.background,
    },
  };
}

/**
 * Checks that each file's `extends` names the next file given, and that the chain ends: no theme
 * builds on itself, on a theme that comes back round to it, or on one the project does not have.
 * Each is reported on the `extends` line of the file that does it. `tables` are this theme's file
 * and then its parents', in the same order as `parents`.
 */
function followsChain(check: Checker, ownName: string | undefined, tables: Table[], parents: ThemeSource[]): boolean {
  const names = [ownName, ...parents.map((parent) => parent.name)];
  const files = [check.file, ...parents.map((parent) => parent.file)];
  for (const [index, table] of tables.entries()) {
    const named = table.extends;
    if (named === undefined) return index === tables.length - 1 || problemAt(check, files[index] ?? check.file, `This theme builds on nothing, so "${parents[index]?.name ?? ""}" is not its parent.`);
    const where = files[index] ?? check.file;
    if (typeof named !== "string" || !NAME.test(named)) return problemAt(check, where, '`extends` must name another theme in the project\'s themes folder, such as "burfdeck".');
    const before = names.slice(0, index + 1).indexOf(named);
    if (before === index) return problemAt(check, where, `A theme cannot build on itself: \`extends = "${named}"\` names this theme.`);
    if (before >= 0) {
      const loop = [...names.slice(before, index + 1), named].join(" builds on ");
      return problemAt(check, where, `These themes build on each other in a circle, so none has a start: ${loop}.`);
    }
    if (index === tables.length - 1) return problemAt(check, where, `This theme builds on "${named}", but the project has no theme "${named}": add themes/${named}/theme.toml, or name another theme.`);
    if (parents[index]?.name !== named) return problemAt(check, where, `This theme builds on "${named}", but was given "${parents[index]?.name ?? ""}" as its parent.`);
  }
  return true;
}

/** Reports `message` at the `extends` line of `file`, one of the checker's files, and gives false. */
function problemAt(check: Checker, file: string, message: string): false {
  check.problems.push({ file, line: check.lineIn(file, ["extends"]), message });
  return false;
}

function readStyle(read: ThemeRead, table: Table, path: Path): Style {
  const { check } = read;
  check.onlyKnown(table, STYLE_FIELDS, path);
  const style: Style = {};
  const font = check.string(table, "font", path);
  const weight = check.number(table, "weight", path, { min: 100, max: 900, whole: true });
  if (font !== undefined) {
    style.font = font;
    // A weight given beside its font can be checked against the font's files now. A weight on its
    // own applies to a font set at an earlier step, so it is checked when styles are combined.
    read.fontUses.push({ family: font, ...(weight !== undefined && { weight }), path: [...path, "font"] });
  }
  if (weight !== undefined) style.weight = weight;
  const italic = check.boolean(table, "italic", path);
  if (italic !== undefined) style.italic = italic;

  const sizes = table.sizes;
  if (sizes !== undefined) {
    const where = describe([...path, "sizes"]);
    if (!Array.isArray(sizes) || sizes.length === 0 || !sizes.every((size) => typeof size === "number" && size > 0)) {
      check.problem([...path, "sizes"], `${where} must be a list of sizes in pixels, largest first, such as [35, 30, 25].`);
    } else if (!(sizes as number[]).every((size, i, all) => i === 0 || size < (all[i - 1] ?? Infinity))) {
      // A box tries the sizes in order and stops at the first that fits, so they must shrink.
      check.problem([...path, "sizes"], `${where} must go from largest to smallest, such as [35, 30, 25].`);
    } else {
      style.sizes = sizes as number[];
    }
  }
  const maxLines = check.number(table, "max-lines", path, { min: 1, whole: true });
  if (maxLines !== undefined) style.maxLines = maxLines;
  const opticalAlign = check.boolean(table, "optical-align", path);
  if (opticalAlign !== undefined) style.opticalAlign = opticalAlign;
  const lineHeight = check.number(table, "line-height", path, { min: 0.5, max: 4 });
  if (lineHeight !== undefined) style.lineHeight = lineHeight;
  const tracking = check.number(table, "tracking", path, { min: -0.5, max: 1 });
  if (tracking !== undefined) style.tracking = tracking;
  const textCase = check.oneOf(table, "case", path, ["upper", "none"] as const);
  if (textCase !== undefined) style.case = textCase;
  const colour = slotOf(read, table, "colour", path);
  if (colour !== undefined) style.colour = colour;
  const background = slotOf(read, table, "background", path);
  if (background !== undefined) style.background = background;
  const padding = check.number(table, "padding", path, { min: 0 });
  if (padding !== undefined) style.padding = padding;
  const radius = check.number(table, "radius", path, { min: 0 });
  if (radius !== undefined) style.radius = radius;
  const inlineTint = check.number(table, "inline-tint", path, { min: 0, max: 1 });
  if (inlineTint !== undefined) style.inlineTint = inlineTint;

  // One table means every level; a list gives one table per level, the last for any deeper.
  const bullets = table.bullet;
  if (Array.isArray(bullets)) {
    if (bullets.length === 0) check.problem([...path, "bullet"], `${describe([...path, "bullet"])} needs at least one level, such as [{ shape = "chevron" }].`);
    const levels = bullets.flatMap((level, index) => {
      if (isTable(level)) return [readBullet(read, level, [...path, "bullet", index])];
      check.problem([...path, "bullet", index], `Each level of ${describe([...path, "bullet"])} must be a table, such as { shape = "dash", colour = "muted" }.`);
      return [];
    });
    if (levels.length > 0) style.bullet = levels;
  } else {
    const bulletTable = check.table(table, "bullet", path);
    if (bulletTable) style.bullet = readBullet(read, bulletTable, [...path, "bullet"]);
  }

  const numberTable = check.table(table, "number", path);
  if (numberTable) style.number = readNumber(read, numberTable, [...path, "number"]);
  const headingTable = check.table(table, "heading", path);
  if (headingTable) style.heading = readHeading(read, headingTable, [...path, "heading"]);
  const tableTable = check.table(table, "table", path);
  if (tableTable) style.table = readTable(read, tableTable, [...path, "table"]);
  return style;
}

function readTable(read: ThemeRead, table: Table, path: Path): TableStyle {
  const { check } = read;
  check.onlyKnown(table, TABLE_FIELDS, path);
  const style: TableStyle = {};
  const lines = check.oneOf(table, "lines", path, ["none", "rows", "grid"] as const);
  if (lines !== undefined) style.lines = lines;
  const rule = slotOf(read, table, "rule", path);
  if (rule !== undefined) style.rule = rule;
  const ruleWidth = check.number(table, "rule-width", path, { min: 0, max: 20 });
  if (ruleWidth !== undefined) style.ruleWidth = ruleWidth;
  const headerBackground = slotOf(read, table, "header-background", path);
  if (headerBackground !== undefined) style.headerBackground = headerBackground;
  const headerColour = slotOf(read, table, "header-colour", path);
  if (headerColour !== undefined) style.headerColour = headerColour;
  return style;
}

function readBullet(read: ThemeRead, table: Table, path: Path): BulletStyle {
  const { check } = read;
  check.onlyKnown(table, ["shape", "colour"], path);
  const bullet: BulletStyle = {};
  const shape = check.oneOf(table, "shape", path, BULLET_SHAPES);
  if (shape !== undefined) bullet.shape = shape;
  const colour = slotOf(read, table, "colour", path);
  if (colour !== undefined) bullet.colour = colour;
  return bullet;
}

function readNumber(read: ThemeRead, table: Table, path: Path): NumberStyle {
  const { check } = read;
  check.onlyKnown(table, NUMBER_FIELDS, path);
  const number: NumberStyle = {};
  const shape = check.oneOf(table, "shape", path, ["none", "circle", "square"] as const);
  if (shape !== undefined) number.shape = shape;
  const background = slotOf(read, table, "background", path);
  if (background !== undefined) number.background = background;
  const colour = slotOf(read, table, "colour", path);
  if (colour !== undefined) number.colour = colour;
  const weight = check.number(table, "weight", path, { min: 100, max: 900, whole: true });
  if (weight !== undefined) number.weight = weight;
  const size = check.number(table, "size", path, { min: 0.3, max: 2 });
  if (size !== undefined) number.size = size;
  const suffix = check.string(table, "suffix", path);
  if (suffix !== undefined) number.suffix = suffix;
  return number;
}

function readHeading(read: ThemeRead, table: Table, path: Path): HeadingStyle {
  const { check } = read;
  check.onlyKnown(table, HEADING_FIELDS, path);
  const heading: HeadingStyle = {};
  const font = check.string(table, "font", path);
  const weight = check.number(table, "weight", path, { min: 100, max: 900, whole: true });
  if (font !== undefined) {
    heading.font = font;
    read.fontUses.push({ family: font, ...(weight !== undefined && { weight }), path: [...path, "font"] });
  }
  if (weight !== undefined) heading.weight = weight;
  const italic = check.boolean(table, "italic", path);
  if (italic !== undefined) heading.italic = italic;
  const size = check.number(table, "size", path, { min: 0.3, max: 3 });
  if (size !== undefined) heading.size = size;
  const tracking = check.number(table, "tracking", path, { min: -0.5, max: 1 });
  if (tracking !== undefined) heading.tracking = tracking;
  const textCase = check.oneOf(table, "case", path, ["upper", "none"] as const);
  if (textCase !== undefined) heading.case = textCase;
  const colour = slotOf(read, table, "colour", path);
  if (colour !== undefined) heading.colour = colour;
  const spaceBefore = check.number(table, "space-before", path, { min: 0, max: 4 });
  if (spaceBefore !== undefined) heading.spaceBefore = spaceBefore;
  return heading;
}

function readRoles(read: ThemeRead, table: Table | undefined, path: Path): Partial<Record<Role, Style>> {
  const roles: Partial<Record<Role, Style>> = {};
  for (const [roleName, styleTable] of Object.entries(table ?? {})) {
    const rolePath = [...path, roleName];
    if (!(ROLES as readonly string[]).includes(roleName)) {
      read.check.problem(rolePath, `[${rolePath.join(".")}] is not a role. The roles are ${ROLES.join(", ")}.`);
      continue;
    }
    if (!isTable(styleTable)) {
      read.check.problem(rolePath, `[${rolePath.join(".")}] must be a table of style properties.`);
      continue;
    }
    roles[roleName as Role] = readStyle(read, styleTable, rolePath);
    if (roleName !== "code") inlineTintOnlyOnCode(read, styleTable, rolePath);
  }
  return roles;
}

/**
 * Says so when `inline-tint` is written anywhere but on the code role. Inline code can sit in any
 * box, and its tint is the code panel's colour, so it is read from the code role alone; written on
 * a box or another role it would do nothing, and the author would wonder why.
 */
function inlineTintOnlyOnCode(read: ThemeRead, table: Table, path: Path): void {
  if (table["inline-tint"] === undefined) return;
  read.check.problem([...path, "inline-tint"], `${describe([...path, "inline-tint"])} does nothing here: inline code's tint is read from the code role only, as \`inline-tint\` in [role.code].`);
}

function readLayoutOverrides(read: ThemeRead, table: Table | undefined, path: Path, layouts: string[]): Record<string, LayoutOverride> {
  const { check } = read;
  const overrides: Record<string, LayoutOverride> = {};
  for (const [layoutName, overrideTable] of Object.entries(table ?? {})) {
    const layoutPath = [...path, layoutName];
    if (!layouts.includes(layoutName)) {
      check.problem(layoutPath, `[${layoutPath.join(".")}] is for layout "${layoutName}", which is not in the theme's \`layouts\`.`);
      continue;
    }
    if (!isTable(overrideTable)) {
      check.problem(layoutPath, `[${layoutPath.join(".")}] must be a table.`);
      continue;
    }
    check.onlyKnown(overrideTable, ["background", "safe-area", "gap", "row-gap", "column-gap", "box"], layoutPath);
    const override: LayoutOverride = { boxes: {} };
    const background = inThemeFolder(check, check.string(overrideTable, "background", layoutPath), [...layoutPath, "background"], [".svg"]);
    if (background !== undefined) override.background = background;
    const safeArea = readInsets(check, overrideTable, "safe-area", layoutPath, false);
    if (safeArea !== undefined) override.safeArea = safeArea;
    const gap = readGaps(check, overrideTable, layoutPath);
    if (gap !== undefined) override.gap = gap;
    for (const [boxName, styleTable] of Object.entries(check.table(overrideTable, "box", layoutPath) ?? {})) {
      const boxPath = [...layoutPath, "box", boxName];
      if (isTable(styleTable)) {
        override.boxes[boxName] = readStyle(read, styleTable, boxPath);
        inlineTintOnlyOnCode(read, styleTable, boxPath);
      } else check.problem(boxPath, `[${boxPath.join(".")}] must be a table of style properties.`);
    }
    overrides[layoutName] = override;
  }
  return overrides;
}

function readLook(read: ThemeRead, table: Table, path: Path, layouts: string[]): Look {
  const { check } = read;
  check.onlyKnown(table, ["colours", "background", "safe-area", "role", "layout"], path);
  const look: Look = { colours: {}, roles: readRoles(read, check.table(table, "role", path), [...path, "role"]), layouts: readLayoutOverrides(read, check.table(table, "layout", path), [...path, "layout"], layouts) };
  const colours = check.table(table, "colours", path);
  if (colours) {
    for (const slot of Object.keys(colours)) {
      // A look may recolour any slot but not add one: a slot only this look had would leave every
      // other look's pages with no colour for whatever names it.
      if (!read.slots.includes(slot)) {
        check.problem([...path, "colours", slot], `${describe([...path, "colours", slot])} is not one of the theme's colour slots. A new slot is added in the theme's own [colours], so every look has a colour for it; a look can then change it.`);
        continue;
      }
      const colour = colourOf(check, colours, slot, [...path, "colours"], false);
      if (colour !== undefined) look.colours[slot] = colour;
    }
  }
  const safeArea = readInsets(check, table, "safe-area", path, false);
  if (safeArea !== undefined) look.safeArea = safeArea;
  const background = inThemeFolder(check, check.string(table, "background", path), [...path, "background"], [".svg"]);
  if (background !== undefined) look.background = background;
  return look;
}

function readFooter(read: ThemeRead, table: Table, path: Path): FooterStyle {
  const { check } = read;
  check.onlyKnown(table, FOOTER_FIELDS, path);
  const footer: FooterStyle = {};
  const font = check.string(table, "font", path);
  const weight = check.number(table, "weight", path, { min: 100, max: 900, whole: true });
  if (font !== undefined) {
    footer.font = font;
    read.fontUses.push({ family: font, ...(weight !== undefined && { weight }), path: [...path, "font"] });
  }
  if (weight !== undefined) footer.weight = weight;
  const size = check.number(table, "size", path, { min: 1 });
  if (size !== undefined) footer.size = size;
  const colour = slotOf(read, table, "colour", path);
  if (colour !== undefined) footer.colour = colour;
  const rule = slotOf(read, table, "rule", path);
  if (rule !== undefined) footer.rule = rule;
  const mark = inThemeFolder(check, check.string(table, "mark", path), [...path, "mark"], [".svg"]);
  if (mark !== undefined) footer.mark = mark;
  const gap = check.number(table, "gap", path, { min: 0 });
  if (gap !== undefined) footer.gap = gap;
  const markSize = check.number(table, "mark-size", path, { min: 1 });
  if (markSize !== undefined) footer.markSize = markSize;
  return footer;
}

function readBlockLabel(read: ThemeRead, table: Table, path: Path): BlockLabelStyle {
  const { check } = read;
  check.onlyKnown(table, BLOCK_LABEL_FIELDS, path);
  const label: BlockLabelStyle = {};
  const font = check.string(table, "font", path);
  const weight = check.number(table, "weight", path, { min: 100, max: 900, whole: true });
  if (font !== undefined) {
    label.font = font;
    read.fontUses.push({ family: font, ...(weight !== undefined && { weight }), path: [...path, "font"] });
  }
  if (weight !== undefined) label.weight = weight;
  const size = check.number(table, "size", path, { min: 1 });
  if (size !== undefined) label.size = size;
  const tracking = check.number(table, "tracking", path, { min: -0.5, max: 1 });
  if (tracking !== undefined) label.tracking = tracking;
  const textCase = check.oneOf(table, "case", path, ["upper", "none"] as const);
  if (textCase !== undefined) label.case = textCase;
  const colour = slotOf(read, table, "colour", path);
  if (colour !== undefined) label.colour = colour;
  const rule = slotOf(read, table, "rule", path);
  if (rule !== undefined) label.rule = rule;
  const ruleWidth = check.number(table, "rule-width", path, { min: 0 });
  if (ruleWidth !== undefined) label.ruleWidth = ruleWidth;
  return label;
}

function readBlockPanel(check: Checker, table: Table, path: Path): BlockPanelStyle {
  check.onlyKnown(table, BLOCK_PANEL_FIELDS, path);
  const panel: BlockPanelStyle = {};
  for (const field of BLOCK_PANEL_FIELDS) {
    const value = check.number(table, field, path, { min: 0 });
    if (value !== undefined) panel[field] = value;
  }
  return panel;
}

function readInsets(check: Checker, table: Table, key: string, path: Path, complete: boolean): Partial<Insets> | undefined {
  const insets = check.table(table, key, path);
  if (insets === undefined) return undefined;
  const insetsPath = [...path, key];
  check.onlyKnown(insets, ["top", "right", "bottom", "left"], insetsPath);
  const result: Partial<Insets> = {};
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const value = check.number(insets, side, insetsPath, { min: 0, required: complete });
    if (value !== undefined) result[side] = value;
  }
  return result;
}

function slotOf(read: ThemeRead, table: Table, key: string, path: Path): Slot | undefined {
  const { check, slots } = read;
  const value = check.string(table, key, path);
  if (value === undefined) return undefined;
  if (slots.includes(value)) return value;
  check.problem([...path, key], `${describe([...path, key])} names colour "${value}", which is not a palette slot. The slots are ${slots.join(", ")}.`);
  return undefined;
}

function colourOf(check: Checker, table: Table, slot: string, path: Path, required: boolean): string | undefined {
  const value = check.string(table, slot, path, required);
  if (value === undefined) return undefined;
  if (COLOUR.test(value)) return value.toUpperCase();
  check.problem([...path, slot], `${describe([...path, slot])} must be a colour written #RRGGBB, such as "#2F5BFF".`);
  return undefined;
}

/**
 * A file the theme uses, as a path inside the theme's folder, or undefined with a problem when it
 * would reach outside. Presenting must never need anything outside the project, so an absolute
 * path, a web address, or a `..` that climbs out of the folder is reported and never followed.
 */
function inThemeFolder(check: Checker, value: string | undefined, path: Path, extensions: readonly string[]): string | undefined {
  if (value === undefined) return undefined;
  const where = describe(path);
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || value.startsWith("\\")) {
    check.problem(path, `${where} must be a file inside the theme's folder, not "${value}".`);
    return undefined;
  }
  const parts: string[] = [];
  for (const part of value.split(/[/\\]/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) {
        check.problem(path, `${where} climbs out of the theme's folder: "${value}".`);
        return undefined;
      }
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  const normalised = parts.join("/");
  if (!extensions.some((extension) => normalised.toLowerCase().endsWith(extension))) {
    check.problem(path, `${where} must be a ${extensions.join(" or ")} file, not "${value}".`);
    return undefined;
  }
  return normalised;
}

// ───────────────────────────── decks ─────────────────────────────

export interface Deck {
  title: string;
  theme: string;
  /** The pages, in order, by name. */
  pages: string[];
  footer?: string;
  continued?: string;
  /**
   * The deck's videos on the web (a YouTube link, a video file's web address) may play while
   * presenting, which needs the network in the room. Without it they are warnings, and drawn as a
   * placeholder (CLAUDE.md, rule 4).
   */
  streamVideos?: boolean;
  /**
   * The lecture's timing plan (`[timing]`), for the presenter view's top bar: which section the
   * slide on show is in, its time left, and whether the lecture is ahead or behind. Left out when
   * the deck has none, and when the plan has a mistake (`timingProblems` says which), so a plan
   * that would give wrong sums is never shown as though it were right.
   */
  timing?: Timing;
  /**
   * The timing plan's mistakes, also among the reader's problems. Kept apart as well so the
   * presenter view can say why it shows no timing, rather than leaving the presenter to wonder.
   */
  timingProblems?: FileProblem[];
}

/**
 * A lecture's timing plan: its sections in order, each from a page of the deck up to the next
 * section's page, and how many minutes each is given. A section's planned start is the sum of the
 * minutes of those before it, so changing one section's minutes moves every later one with it,
 * and the same plan serves a lecture whatever time it starts.
 */
export interface Timing {
  /**
   * The time of day the lecture starts, "HH:MM" on a 24-hour clock, such as "19:00". Without it,
   * the plan starts when presenting begins, as the presenter view's Elapsed does.
   */
  start?: string;
  sections: TimingSection[];
}

export interface TimingSection {
  /** Its name as written; without one, the presenter view shows its first page's title. */
  name?: string;
  /** The page it starts at, by name, as in `pages`. */
  from: string;
  /** How long it is given, in minutes; more than 0, and halves and quarters are fine. */
  minutes: number;
}

/** "HH:MM" on a 24-hour clock: "9:05" and "19:00", not "7pm" or "25:00". */
const TIME_OF_DAY = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/**
 * Reads `[timing]` and its `[[timing.section]]`s. The plan is checked against the deck's own
 * `pages`, which are in the same file: a section must start at a page the deck has, after the page
 * the section before it starts at. Two sections out of order would give one of them a negative
 * share of the deck, and every sum after it would be wrong, so either mistake leaves the plan out
 * rather than showing it half right; presenting goes on without it.
 */
function readTiming(check: Checker, top: Table, pages: string[]): Timing | undefined {
  const table = check.table(top, "timing", []);
  if (table === undefined) return undefined;
  const before = check.problems.length;
  check.onlyKnown(table, ["start", "section"], ["timing"]);
  const timing: Timing = { sections: [] };
  const start = check.string(table, "start", ["timing"]);
  if (start !== undefined) {
    if (TIME_OF_DAY.test(start.trim())) timing.start = start.trim();
    else check.problem(["timing", "start"], `\`start\` in [timing] must be a time of day on a 24-hour clock, such as "19:00" or "9:30", not "${start}".`);
  }
  const listed = table.section;
  if (listed === undefined || (Array.isArray(listed) && listed.length === 0)) {
    check.problem(["timing"], "[timing] has no sections: give each a `[[timing.section]]` with the page it starts at (`from`) and its `minutes`.");
  } else if (!Array.isArray(listed) || !listed.every(isTable)) {
    check.problem(["timing", "section"], "Each section of the plan is a `[[timing.section]]` table, with `from` and `minutes`.");
  } else {
    let previous: { page: string; at: number } | undefined;
    listed.forEach((section, index) => {
      const path = ["timing", "section", index];
      check.onlyKnown(section, ["name", "from", "minutes"], path);
      const name = check.string(section, "name", path);
      const from = check.string(section, "from", path, true);
      const minutes = check.number(section, "minutes", path, { required: true });
      const called = name === undefined ? `Section ${index + 1}` : `Section "${name}"`;
      if (minutes !== undefined && minutes <= 0) check.problem([...path, "minutes"], `${called} must be given more than 0 minutes.`);
      if (from === undefined) return;
      const at = pages.indexOf(from);
      if (at === -1) {
        check.problem([...path, "from"], `${called} starts at page "${from}", which is not in \`pages\`.`);
        return;
      }
      if (previous !== undefined && at <= previous.at) {
        check.problem(
          [...path, "from"],
          at === previous.at
            ? `${called} starts at page "${from}", as the section before it does. Each section starts at a later page than the one before.`
            : `${called} starts at page "${from}", which comes before "${previous.page}", where the section before it starts. List the sections in the order of \`pages\`.`,
        );
      }
      previous = { page: from, at };
      if (minutes === undefined || minutes <= 0) return;
      timing.sections.push({ ...(name === undefined ? {} : { name }), from, minutes });
    });
  }
  return check.problems.length === before ? timing : undefined;
}

export function readDeck(text: string, file: string): Read<Deck> {
  const check = new Checker(file, text);
  const top = parse(text, check);
  if (top === undefined) return { problems: check.problems };
  check.onlyKnown(top, ["title", "theme", "pages", "footer", "continued", "stream-videos", "timing"], []);
  const title = check.string(top, "title", [], true);
  const theme = name(check, check.string(top, "theme", [], true), ["theme"], "Theme");
  const listed = check.strings(top, "pages", [], true) ?? [];
  if (top.pages !== undefined && listed.length === 0 && Array.isArray(top.pages)) check.problem(["pages"], "`pages` lists no pages.");
  const pages: string[] = [];
  for (const page of listed) {
    if (!name(check, page, ["pages"], "Page")) continue;
    if (pages.includes(page)) check.problem(["pages"], `Page "${page}" is listed twice in \`pages\`.`);
    else pages.push(page);
  }
  if (title === undefined || theme === undefined) return { problems: check.problems };
  const deck: Deck = { title, theme, pages };
  const footer = check.string(top, "footer", []);
  if (footer !== undefined) deck.footer = footer;
  const continued = check.string(top, "continued", []);
  if (continued !== undefined) deck.continued = continued;
  if (check.boolean(top, "stream-videos", []) === true) deck.streamVideos = true;
  const before = check.problems.length;
  const timing = readTiming(check, top, pages);
  if (timing !== undefined) deck.timing = timing;
  if (check.problems.length > before) deck.timingProblems = check.problems.slice(before);
  return { value: deck, problems: check.problems };
}
