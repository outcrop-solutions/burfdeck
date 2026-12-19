import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MARKS_DEFAULTS, marksFor, readDeck, readDemo, readLayout, readLayoutSet, readTheme, resolvePageType, themeExtends, transitionFor, type FileProblem, type Read, type Theme } from "./index.js";

const lines = (...rows: string[]): string => rows.join("\n") + "\n";
/** The problems' lines and messages, for compact expectations. */
const at = (read: Read<unknown>): { line: number; message: string }[] => read.problems.map(({ line, message }: FileProblem) => ({ line, message }));

describe("every example in docs/file-formats.md", () => {
  // Each example starts with a comment giving its path, which says which reader it is for.
  const guide = readFileSync(join(import.meta.dirname, "../../../docs/file-formats.md"), "utf8");
  const examples = [...guide.matchAll(/^```toml\n# ([^\n]+)\n([\s\S]*?)^```$/gm)].map((match) => ({
    path: (match[1] ?? "").trim(),
    text: `# ${match[1] ?? ""}\n${match[2] ?? ""}`,
  }));

  const readerFor = (path: string): ((text: string) => Read<unknown>) => {
    const layout = /^layouts\/[a-z0-9-]+\/([a-z0-9-]+)\.toml$/.exec(path);
    if (path.endsWith("/set.toml")) return (text) => readLayoutSet(text, path);
    if (layout?.[1] !== undefined) return (text) => readLayout(text, path, layout[1] ?? "");
    // A theme that builds on another is given its parent from the guide's own examples.
    if (path.endsWith("/theme.toml")) {
      return (text) => {
        const name = path.split("/")[1] ?? "";
        const parent = themeExtends(text);
        const parentExample = examples.find((example) => example.path === `themes/${parent ?? ""}/theme.toml`);
        const parents = parentExample === undefined ? [] : [{ name: parent ?? "", text: parentExample.text, file: parentExample.path }];
        return readTheme(text, path, { name, parents });
      };
    }
    if (path.endsWith("/deck.toml")) return (text) => readDeck(text, path);
    if (path.endsWith("/demo.toml")) return (text) => readDemo(text, path);
    throw new Error(`No reader for an example at ${path}`);
  };

  it("has an example of each kind of file", () => {
    const kinds = new Set(examples.map(({ path }) => (path.endsWith("set.toml") ? "set" : path.split("/")[0])));
    expect([...kinds].sort()).toEqual(["cell-biology-01", "layouts", "set", "themes"]);
  });

  it.each(examples)("$path reads with no problems", ({ path, text }) => {
    const read = readerFor(path)(text);
    expect(at(read)).toEqual([]);
    expect(read.value).toBeDefined();
  });
});

describe("the sample lecture's deck file", () => {
  it("reads with no problems", () => {
    const path = join(import.meta.dirname, "../../../examples/mcp-lecture/deck.toml");
    const read = readDeck(readFileSync(path, "utf8"), "examples/mcp-lecture/deck.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.pages.length).toBe(35);
    expect(read.value?.timing?.sections.map((section) => section.minutes)).toEqual([5, 15, 15, 20, 15, 10]);
  });

  it("lets a deck allow its videos to stream from the web, and only with true or false", () => {
    const deck = (...extra: string[]) => readDeck(lines('title = "A"', 'theme = "burfdeck"', 'pages = ["one"]', ...extra), "deck.toml");
    expect(deck().value?.streamVideos).toBeUndefined();
    expect(deck("stream-videos = true").value?.streamVideos).toBe(true);
    expect(deck("stream-videos = false").value?.streamVideos).toBeUndefined();
    expect(at(deck('stream-videos = "yes"'))).toHaveLength(1);
  });
});

describe("problems name the file and the line", () => {
  it("reports a TOML syntax error at its line", () => {
    const read = readDeck(lines('title = "A"', 'theme = "burfdeck"', "pages = [", '  "one",', "  oops", "]"), "deck.toml");
    expect(read.value).toBeUndefined();
    expect(read.problems[0]).toMatchObject({ file: "deck.toml", line: 5 });
    expect(read.problems[0]?.message).toMatch(/^Not valid TOML/);
  });

  it("suggests the field a misspelt one was meant to be, at the misspelt line", () => {
    const read = readLayout(lines('areas = """', "title", "body", '"""', "", "[box.body]", "flows = true", "colums = 2"), "two-columns.toml", "two-columns");
    expect(at(read)).toEqual([{ line: 8, message: "Unknown field `colums` in [box.body]. Did you mean `columns`?" }]);
  });

  it("reports a missing required field at its table's line, or line 1 at the top", () => {
    expect(at(readDeck(lines('theme = "burfdeck"', 'pages = ["one"]'), "deck.toml"))).toEqual([{ line: 1, message: "`title` is required." }]);
    expect(at(readLayoutSet(lines("[canvas]", "width = 1920"), "set.toml"))).toEqual([{ line: 1, message: "`height` in [canvas] is required." }]);
  });
});

describe("layout sets", () => {
  it("reads the canvas and the print size", () => {
    expect(readLayoutSet(lines("canvas = { width = 794, height = 1123 }", 'print = "A4"'), "set.toml").value).toEqual({
      canvas: { width: 794, height: 1123 },
      print: "A4",
    });
  });

  it("rejects an unknown print size", () => {
    const read = readLayoutSet(lines("canvas = { width = 1, height = 1 }", 'print = "A3"'), "set.toml");
    expect(read.problems[0]?.message).toBe('`print` must be one of "A4", "letter".');
  });

  it('reads a set that scrolls, stack = "scroll": stacked, and with no sheets', () => {
    const read = readLayoutSet(lines("canvas = { width = 390, height = 844 }", 'stack = "scroll"'), "set.toml");
    expect(read.problems).toEqual([]);
    expect(read.value).toEqual({ canvas: { width: 390, height: 844 }, stack: true, scroll: true });
    expect(readLayoutSet(lines("canvas = { width = 794, height = 1123 }", "stack = true"), "set.toml").value?.scroll).toBeUndefined();
    // Pages of their own heights cannot be printed on paper of one size.
    const paper = readLayoutSet(lines("canvas = { width = 794, height = 1123 }", 'print = "A4"', 'stack = "scroll"'), "set.toml");
    expect(paper.problems.map((problem) => problem.message)).toEqual([
      '`stack = "scroll"` gives each page its own height, so the set cannot also be printed on A4 paper (`print`). Leave `print` out, or stack onto sheets with `stack = true`.',
    ]);
  });

  it("reads whether the set stacks its screens, which it does not unless it says", () => {
    expect(readLayoutSet(lines("canvas = { width = 794, height = 1123 }", "stack = true"), "set.toml").value?.stack).toBe(true);
    expect(readLayoutSet(lines("canvas = { width = 794, height = 1123 }"), "set.toml").value?.stack).toBeUndefined();
    const read = readLayoutSet(lines("canvas = { width = 794, height = 1123 }", 'stack = "yes"'), "set.toml");
    expect(read.problems.map((problem) => problem.message)).toEqual(['`stack` must be true, false or "scroll".']);
    expect(readLayoutSet(lines("canvas = { width = 794, height = 1123 }", "stack = 1"), "set.toml").problems[0]?.message).toBe("`stack` must be true or false.");
  });
});

describe("a layout that takes a whole sheet", () => {
  it("says so with whole-sheet, and does not unless it says", () => {
    const drawing = ['areas = """', "title", '"""'];
    expect(readLayout(lines(...drawing, "whole-sheet = true"), "title.toml", "title").value?.wholeSheet).toBe(true);
    expect(readLayout(lines(...drawing), "title.toml", "title").value?.wholeSheet).toBe(false);
    expect(readLayout(lines(...drawing, "whole-sheet = 1"), "title.toml", "title").problems.map((problem) => problem.message)).toEqual(["`whole-sheet` must be true or false."]);
  });
});

describe("a layout's own gap", () => {
  const drawing = ['areas = """', "kicker", "title", '"""', "[box.kicker]", 'role = "caption"'];
  const gapOf = (...fields: string[]) => readLayout(lines(...fields, ...drawing), "title.toml", "title");

  it("reads `gap` as both directions, and `row-gap` or `column-gap` over it", () => {
    expect(gapOf("gap = 24").value?.gap).toEqual({ row: 24, column: 24 });
    expect(gapOf("gap = 24", "column-gap = 80").value?.gap).toEqual({ row: 24, column: 80 });
    // Only what the layout gives, so the theme's gap still decides the other direction.
    expect(gapOf("row-gap = 16").value?.gap).toEqual({ row: 16 });
    expect(gapOf().value?.gap).toBeUndefined();
  });

  it("refuses a gap below 0", () => {
    expect(at(gapOf("row-gap = -8"))).toEqual([{ line: 1, message: "`row-gap` must be at least 0." }]);
  });
});

describe("layouts", () => {
  const textImage = lines(
    'areas = """',
    "title title",
    "body  figure",
    "body  caption",
    '"""',
    'columns = "3fr 2fr"',
    "",
    "[box.body]",
    "flows = true",
    'continues-as = "title-body"',
  );

  it("reads boxes with their roles, the one that flows, and where each sits", () => {
    const layout = readLayout(textImage, "text-image.toml", "text-image").value;
    expect(layout?.boxes.body).toEqual({
      name: "body",
      role: "body",
      flows: true,
      columns: 1,
      continuesAs: "title-body",
      required: false,
      bleed: false,
      area: { top: 1, left: 0, bottom: 2, right: 0 },
    });
    expect(layout?.boxes.caption?.role).toBe("caption");
    expect(layout?.footer).toBe(true);
  });

  it("allows only one box to flow", () => {
    const read = readLayout(lines('areas = """', "body code", '"""', "[box.body]", "flows = true", "[box.code]", "flows = true"), "x.toml", "x");
    expect(at(read)).toEqual([{ line: 7, message: "Only one box may flow, and `body` already does." }]);
  });

  it("needs a role for a box whose name is not a role", () => {
    const read = readLayout(lines('areas = """', "kicker", "title", '"""'), "title.toml", "title");
    expect(read.problems[0]?.message).toMatch(/^Box `kicker` is not a role, so it needs one/);
    expect(readLayout(lines('areas = """', "kicker", '"""', "[box.kicker]", 'role = "caption"'), "t.toml", "t").problems).toEqual([]);
  });

  it("gives a notes box the caption role", () => {
    expect(readLayout(lines('areas = """', "body notes", '"""'), "t.toml", "t").value?.boxes.notes?.role).toBe("caption");
  });

  it("refuses a cues box, which is for the presenter alone and never drawn", () => {
    const read = readLayout(lines('areas = """', "body cues", '"""'), "t.toml", "t");
    expect(read.problems[0]?.message).toMatch(/^A layout cannot have a `cues` box/);
    expect(read.value?.boxes.cues).toBeUndefined();
  });

  it("rejects a box that is not a rectangle, and rows of different widths", () => {
    expect(readLayout(lines('areas = """', "title body", "body  body", '"""'), "t.toml", "t").problems[0]?.message).toMatch(/not a rectangle/);
    expect(readLayout(lines('areas = """', "title title", "body", '"""'), "t.toml", "t").problems[0]?.message).toMatch(/same number of cells/);
  });

  it("keeps columns and continues-as to the box that flows", () => {
    const read = readLayout(lines('areas = """', "title", "body", '"""', "[box.title]", "columns = 2"), "t.toml", "t");
    expect(read.problems[0]?.message).toMatch(/belong only on the box that flows/);
  });

  describe("a picture edge to edge, with a caption over it", () => {
    const fullImage = lines('areas = """', "figure", '"""', "[box.figure]", "bleed = true", "[box.caption]", 'over = "figure"', 'place = "bottom-left"');

    it("reads a box that bleeds, and one drawn over it in a corner", () => {
      const layout = readLayout(fullImage, "full-image.toml", "full-image");
      expect(layout.problems).toEqual([]);
      expect(layout.value?.boxes.figure).toMatchObject({ bleed: true });
      expect(layout.value?.boxes.caption).toMatchObject({ role: "caption", over: { box: "figure", place: "bottom-left" }, area: { top: 0, left: 0, bottom: 0, right: 0 } });
    });

    it("puts a box drawn over another in the bottom-left corner unless it says", () => {
      const read = readLayout(lines('areas = """', "figure", '"""', "[box.caption]", 'over = "figure"'), "t.toml", "t");
      expect(read.value?.boxes.caption?.over).toEqual({ box: "figure", place: "bottom-left" });
    });

    it("needs the box drawn over to be in the drawing, and itself to be out of it", () => {
      expect(at(readLayout(lines('areas = """', "figure", '"""', "[box.caption]", 'over = "picture"'), "t.toml", "t"))).toEqual([
        { line: 5, message: '`over = "picture"` names a box that is not in the `areas` drawing.' },
      ]);
      expect(readLayout(lines('areas = """', "figure", "caption", '"""', "[box.caption]", 'over = "figure"'), "t.toml", "t").problems[0]?.message).toBe(
        "`caption` is in the `areas` drawing, so it cannot also be drawn over `figure`. Take it out of the drawing.",
      );
    });

    it("keeps place to a box drawn over another, and to the four corners", () => {
      expect(readLayout(lines('areas = """', "figure", '"""', "[box.figure]", 'place = "top-left"'), "t.toml", "t").problems[0]?.message).toMatch(/^`place` goes with `over`/);
      expect(readLayout(lines('areas = """', "figure", '"""', "[box.caption]", 'over = "figure"', 'place = "middle"'), "t.toml", "t").problems[0]?.message).toMatch(
        /^`place` in \[box.caption\] must be one of "top-left", "top-right", "bottom-left", "bottom-right"/,
      );
    });

    it("does not let a box drawn over another flow", () => {
      expect(readLayout(lines('areas = """', "figure", '"""', "[box.body]", 'over = "figure"', "flows = true"), "t.toml", "t").problems[0]?.message).toMatch(
        /^A box drawn over another cannot flow/,
      );
    });
  });

  describe("a box that follows the one above it, and one only as tall as its content", () => {
    // Each box's own fields are added under its table, so a test names only what it is about.
    const read = (fields: Record<string, string[]> = {}) =>
      readLayout(
        lines(
          'areas = """',
          "title  title",
          "body   body",
          "callout caption",
          "card-1 card-2",
          '"""',
          ...["body", "callout", "card-1", "card-2"].flatMap((box) => [`[box.${box}]`, box === "body" ? "flows = true" : 'role = "body"', ...(fields[box] ?? [])]),
        ),
        "t.toml",
        "t",
      );

    it("reads both", () => {
      const layout = read({ callout: ['follow = "body"'], "card-1": ['height = "content"'] });
      expect(layout.problems).toEqual([]);
      expect(layout.value?.boxes.callout).toMatchObject({ follow: "body" });
      expect(layout.value?.boxes["card-1"]).toMatchObject({ height: "content" });
      expect(layout.value?.boxes.body?.follow).toBeUndefined();
    });

    it("needs the box followed to be above, in some of the same columns", () => {
      expect(at(read({ callout: ['follow = "kicker"'] }))).toEqual([{ line: 11, message: "`follow` names `kicker`, which is not a box of this layout." }]);
      expect(read({ callout: ['follow = "callout"'] }).problems[0]?.message).toBe("`callout` cannot follow itself: name the box above it.");
      expect(read({ callout: ['follow = "caption"'] }).problems[0]?.message).toMatch(/^`callout` must be below `caption`/);
      expect(read({ "card-2": ['follow = "callout"'] }).problems[0]?.message).toMatch(/^`card-2` must be below `callout`/);
      expect(read({ "card-2": ['follow = "caption"'] }).problems).toEqual([]);
      expect(read({ callout: ['follow = "kicker"'] }).value?.boxes.callout?.follow).toBeUndefined();
    });

    it("keeps both off the box that flows", () => {
      expect(read({ body: ['follow = "title"'] }).problems[0]?.message).toMatch(/^`follow` and `height` are for the other boxes of a layout; `body` is the box that flows/);
      expect(read({ body: ['height = "content"'] }).value?.boxes.body?.height).toBeUndefined();
    });

    it("takes only content as a height", () => {
      expect(read({ callout: ['height = "auto"'] }).problems[0]?.message).toMatch(/^`height` in \[box.callout\] must be one of "content"/);
    });
  });

  it("reports a box table for a box the drawing does not have", () => {
    expect(at(readLayout(lines('areas = """', "body", '"""', "[box.figure]", "required = true"), "t.toml", "t"))).toEqual([
      { line: 4, message: "[box.figure] is not in the `areas` drawing." },
    ]);
  });
});

describe("themes", () => {
  // A small theme that reads cleanly; each test changes one thing.
  const theme = (...extra: string[]): string =>
    lines(
      'name = "small"',
      'sets = ["presentation"]',
      'layouts = ["title-body"]',
      'default-page-type = "title-body"',
      "",
      "[[fonts]]",
      'family = "Sans"',
      'file = "fonts/Sans.ttf"',
      "",
      "[colours]",
      'bg = "#FFFFFF"',
      'title = "#000000"',
      'body = "#111111"',
      'muted = "#555555"',
      'accent = "#2F5BFF"',
      'code-bg = "#EEEEEE"',
      'code-text = "#000000"',
      'rule = "#DDDDDD"',
      "",
      "[role.body]",
      'font = "Sans"',
      "sizes = [35, 30, 25]",
      'colour = "body"',
      "",
      "[set.presentation]",
      "safe-area = { top = 96, right = 120, bottom = 120, left = 120 }",
      "",
      "[page-types]",
      'title-body = { layout = "title-body" }',
      ...extra,
    );

  it("reads a small theme cleanly", () => {
    const read = readTheme(theme(), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.roles.body).toEqual({ font: "Sans", sizes: [35, 30, 25], colour: "body" });
    expect(read.value?.continued).toBe("(continued)");
    expect(read.value?.fonts).toEqual([{ family: "Sans", file: "fonts/Sans.ttf", weight: 400, italic: false }]);
  });

  it("reads a gap for one layout, and the footer's gap, for every set and for one", () => {
    const read = readTheme(theme("[layout.title-body]", "row-gap = 24", "[footer]", "gap = 32", "[set.presentation.layout.title-body]", "gap = 40", "[set.presentation.footer]", "gap = 16"), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.layoutOverrides["title-body"]?.gap).toEqual({ row: 24 });
    expect(read.value?.footer?.gap).toBe(32);
    expect(read.value?.perSet.presentation?.layouts["title-body"]?.gap).toEqual({ row: 40, column: 40 });
    expect(read.value?.perSet.presentation?.footer?.gap).toBe(16);
    expect(readTheme(theme("[footer]", "gap = -1"), "theme.toml").problems[0]?.message).toBe("`gap` in [footer] must be at least 0.");
  });

  it("reads a title's most lines, a whole number of at least 1", () => {
    expect(readTheme(theme("[role.title]", 'font = "Sans"', "max-lines = 2"), "theme.toml").value?.roles.title?.maxLines).toBe(2);
    expect(readTheme(theme("[role.title]", 'font = "Sans"', "max-lines = 0"), "theme.toml").problems[0]?.message).toBe("`max-lines` in [role.title] must be at least 1.");
  });

  it("reads whether a title is optically aligned, true or false", () => {
    expect(readTheme(theme("[role.title]", 'font = "Sans"', "optical-align = true"), "theme.toml").value?.roles.title?.opticalAlign).toBe(true);
    expect(readTheme(theme("[role.title]", 'font = "Sans"'), "theme.toml").value?.roles.title?.opticalAlign).toBeUndefined();
    expect(readTheme(theme("[role.title]", 'font = "Sans"', 'optical-align = "yes"'), "theme.toml").problems[0]?.message).toMatch(/`optical-align` in \[role.title\]/);
  });

  it("reads the footer mark's size, per set too, and refuses a size below 1", () => {
    const read = readTheme(theme("[footer]", 'mark = "mark.svg"', "mark-size = 32", "", "[set.presentation.footer]", "mark-size = 30"), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.footer).toEqual({ mark: "mark.svg", markSize: 32 });
    expect(read.value?.perSet.presentation?.footer).toEqual({ markSize: 30 });
    expect(readTheme(theme("[footer]", "mark-size = 0"), "theme.toml").problems[0]?.message).toBe("`mark-size` in [footer] must be at least 1.");
  });

  it("needs size steps from largest to smallest", () => {
    const read = readTheme(theme().replace("sizes = [35, 30, 25]", "sizes = [25, 30, 35]"), "theme.toml");
    expect(at(read)).toEqual([{ line: 22, message: "`sizes` in [role.body] must go from largest to smallest, such as [35, 30, 25]." }]);
  });

  it("needs every font a style names to be in [[fonts]], at that weight", () => {
    expect(readTheme(theme("[role.title]", 'font = "Serif"'), "theme.toml").problems[0]?.message).toMatch(/Font "Serif" is not in the theme's \[\[fonts\]\]/);
    expect(readTheme(theme("[role.title]", 'font = "Sans"', "weight = 700"), "theme.toml").problems[0]?.message).toBe('No [[fonts]] file gives "Sans" at weight 700.');
  });

  it("needs colours to be palette slots", () => {
    const read = readTheme(theme().replace('colour = "body"', 'colour = "#FF0000"'), "theme.toml");
    expect(read.problems[0]?.message).toMatch(/names colour "#FF0000", which is not a palette slot/);
    expect(read.problems[0]?.line).toBe(23);
  });

  it("checks page types against the theme's layouts and looks, and the default page type", () => {
    expect(readTheme(theme('quote = { layout = "quote" }'), "theme.toml").problems[0]?.message).toMatch(/built on layout "quote", which is not in the theme's `layouts`/);
    expect(readTheme(theme('dark = { layout = "title-body", look = "dark" }'), "theme.toml").problems[0]?.message).toMatch(/uses look "dark", which the theme does not define/);
    expect(readTheme(theme().replace('default-page-type = "title-body"', 'default-page-type = "nope"'), "theme.toml").problems[0]?.message).toMatch(/not one of the theme's page types/);
  });

  it("needs a safe area for every set, and per-set sections only for its sets", () => {
    const missing = readTheme(theme().replace('sets = ["presentation"]', 'sets = ["presentation", "paper"]'), "theme.toml");
    expect(missing.problems[0]?.message).toMatch(/no safe area for the "paper" set/);
    expect(readTheme(theme("[set.phone]", "gap = 8"), "theme.toml").problems[0]?.message).toMatch(/not list in `sets`/);
  });

  it("reads a set's block label, the line above each page when the set stacks, and resolves it into that set's page types", () => {
    const read = readTheme(
      theme("", "[set.presentation.block-label]", 'font = "Sans"', "size = 11", "tracking = 0.08", 'case = "upper"', 'colour = "muted"', 'rule = "rule"', "rule-width = 2"),
      "theme.toml",
    );
    expect(at(read)).toEqual([]);
    expect(read.value?.perSet.presentation?.blockLabel).toEqual({ font: "Sans", size: 11, tracking: 0.08, case: "upper", colour: "muted", rule: "rule", ruleWidth: 2 });
    if (read.value === undefined) throw new Error("The theme did not read.");
    const layouts = { "title-body": readLayout(lines('areas = "body"', "[box.body]", "flows = true"), "title-body.toml", "title-body").value };
    if (layouts["title-body"] === undefined) throw new Error("The layout did not read.");
    expect(resolvePageType(read.value, "presentation", "title-body", { "title-body": layouts["title-body"] }).value?.blockLabel?.ruleWidth).toBe(2);
  });

  it("checks a block label's fields: palette slots, a font in [[fonts]], no unknown ones", () => {
    const label = (...fields: string[]) => readTheme(theme("", "[set.presentation.block-label]", ...fields), "theme.toml").problems.map((problem) => problem.message);
    expect(label('colour = "#FF0000"')[0]).toMatch(/names colour "#FF0000", which is not a palette slot/);
    expect(label('rule = "grey"')[0]).toMatch(/which is not a palette slot/);
    expect(label('font = "Serif"')[0]).toMatch(/Font "Serif" is not in the theme's \[\[fonts\]\]/);
    expect(label("rule-width = -1")[0]).toBe("`rule-width` in [set.presentation.block-label] must be at least 0.");
    expect(label("mark = \"x.svg\"")[0]).toMatch(/Unknown field `mark` in \[set.presentation.block-label\]/);
  });

  it("reads a set's block panel, what a page in another paper colour sits on when the set stacks, and resolves it", () => {
    const read = readTheme(theme("", "[set.presentation.block-panel]", "reach = 20", "padding = 10", "radius = 0"), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.perSet.presentation?.blockPanel).toEqual({ reach: 20, padding: 10, radius: 0 });
    if (read.value === undefined) throw new Error("The theme did not read.");
    const layouts = { "title-body": readLayout(lines('areas = "body"', "[box.body]", "flows = true"), "title-body.toml", "title-body").value };
    if (layouts["title-body"] === undefined) throw new Error("The layout did not read.");
    expect(resolvePageType(read.value, "presentation", "title-body", { "title-body": layouts["title-body"] }).value?.blockPanel).toEqual({ reach: 20, padding: 10, radius: 0 });
    const panel = (...fields: string[]) => readTheme(theme("", "[set.presentation.block-panel]", ...fields), "theme.toml").problems.map((problem) => problem.message);
    expect(panel("padding = -4")[0]).toBe("`padding` in [set.presentation.block-panel] must be at least 0.");
    expect(panel('reach = "wide"')[0]).toMatch(/`reach` in \[set.presentation.block-panel\] must be a number/);
    expect(panel('colour = "bg"')[0]).toMatch(/Unknown field `colour` in \[set.presentation.block-panel\]/);
  });

  it("adds colour slots of the theme's own, which styles can name and looks can change but not add", () => {
    const withSlots = (look: string): string =>
      theme(
        "[role.caption]",
        'colour = "spark"',
        'bullet = { colour = "lead" }',
        "[look.dark.colours]",
        look,
      ).replace('rule = "#DDDDDD"', 'rule = "#DDDDDD"\nlead = "#0B6B45"\nspark = "#FFD23F"');
    const read = readTheme(withSlots('spark = "#141114"'), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.colours).toMatchObject({ bg: "#FFFFFF", lead: "#0B6B45", spark: "#FFD23F" });
    expect(read.value?.roles.caption).toEqual({ colour: "spark", bullet: { colour: "lead" } });
    expect(read.value?.looks.dark?.colours).toEqual({ spark: "#141114" });
    // A look may not add a slot the theme's own [colours] does not have.
    expect(readTheme(withSlots('glow = "#FFFFFF"'), "theme.toml").problems.map((problem) => problem.message)).toEqual([
      "`glow` in [look.dark.colours] is not one of the theme's colour slots. A new slot is added in the theme's own [colours], so every look has a colour for it; a look can then change it.",
    ]);
    // A style naming a slot the theme does not have is still caught, and told the theme's slots.
    const typo = readTheme(withSlots('spark = "#141114"').replace('colour = "spark"', 'colour = "sprak"'), "theme.toml");
    expect(typo.problems[0]?.message).toBe('`colour` in [role.caption] names colour "sprak", which is not a palette slot. The slots are bg, title, body, muted, accent, code-bg, code-text, rule, lead, spark.');
    // An extra slot's name is a name, and its colour a colour.
    const bad = readTheme(theme().replace('rule = "#DDDDDD"', 'rule = "#DDDDDD"\nSpark = "#FFD23F"\nlead = "green"'), "theme.toml");
    expect(bad.problems.map((problem) => problem.message)).toEqual([
      'Colour slot "Spark" must be lower case, with words joined by hyphens, such as "title-body".',
      '`lead` in [colours] must be a colour written #RRGGBB, such as "#2F5BFF".',
    ]);
  });

  it("reads panels, bullets by level, numbers and headings in a style", () => {
    const read = readTheme(
      theme(
        "[role.caption]",
        'background = "muted"',
        "padding = 40",
        "radius = 12",
        'bullet = [{ shape = "chevron", colour = "accent" }, { shape = "dash", colour = "muted" }]',
        'number = { shape = "circle", background = "accent", colour = "bg", weight = 700, size = 0.8, suffix = "" }',
        "[role.caption.heading]",
        'font = "Sans"',
        "size = 1.1",
        'colour = "title"',
        'case = "upper"',
      ),
      "theme.toml",
    );
    expect(at(read)).toEqual([]);
    expect(read.value?.roles.caption).toEqual({
      background: "muted",
      padding: 40,
      radius: 12,
      bullet: [
        { shape: "chevron", colour: "accent" },
        { shape: "dash", colour: "muted" },
      ],
      number: { shape: "circle", background: "accent", colour: "bg", weight: 700, size: 0.8, suffix: "" },
      heading: { font: "Sans", size: 1.1, colour: "title", case: "upper" },
    });
  });

  it("checks the new style fields: shapes, slots, sizes, a heading's font, an empty bullet list", () => {
    const problems = (...extra: string[]): string[] => readTheme(theme("[role.caption]", ...extra), "theme.toml").problems.map((problem) => problem.message);
    expect(problems('bullet = [{ shape = "star" }]')).toEqual(['`shape` in [role.caption.bullet.0] must be one of "square", "round", "dash", "chevron".']);
    expect(problems("bullet = []")).toEqual(['`bullet` in [role.caption] needs at least one level, such as [{ shape = "chevron" }].']);
    expect(problems('bullet = ["dash"]')).toEqual(['Each level of `bullet` in [role.caption] must be a table, such as { shape = "dash", colour = "muted" }.']);
    expect(problems('number = { shape = "hexagon", background = "teal" }')).toEqual([
      '`shape` in [role.caption.number] must be one of "none", "circle", "square".',
      '`background` in [role.caption.number] names colour "teal", which is not a palette slot. The slots are bg, title, body, muted, accent, code-bg, code-text, rule.',
    ]);
    expect(problems("padding = -4")).toEqual(["`padding` in [role.caption] must be at least 0."]);
    expect(problems('heading = { font = "Serif", colour = "title", sizes = [40] }')).toEqual([
      "Unknown field `sizes` in [role.caption.heading]. Did you mean `size`?",
      'Font "Serif" is not in the theme\'s [[fonts]]. Fonts are never taken from the computer.',
    ]);
  });

  it("reads a heading's space before it and inline code's tint, and checks them", () => {
    const read = readTheme(theme("[role.code]", "inline-tint = 0.2", "[role.body.heading]", "space-before = 0.8"), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.roles.code?.inlineTint).toBe(0.2);
    expect(read.value?.roles.body?.heading).toEqual({ spaceBefore: 0.8 });
    const problems = (...extra: string[]): string[] => readTheme(theme(...extra), "theme.toml").problems.map((problem) => problem.message);
    expect(problems("[role.code]", "inline-tint = 1.5")).toEqual(["`inline-tint` in [role.code] must be from 0 to 1."]);
    expect(problems("[role.body.heading]", "space-before = -1")).toEqual(["`space-before` in [role.body.heading] must be from 0 to 4."]);
    // Written anywhere but the code role, the tint would do nothing, so it is reported.
    expect(problems("[role.caption]", "inline-tint = 0.2")).toEqual([
      "`inline-tint` in [role.caption] does nothing here: inline code's tint is read from the code role only, as `inline-tint` in [role.code].",
    ]);
  });

  it("reads a table's lines and header row, and checks them", () => {
    const read = readTheme(
      theme("[role.body.table]", 'lines = "grid"', 'rule = "muted"', "rule-width = 2", 'header-background = "accent"', 'header-colour = "bg"'),
      "theme.toml",
    );
    expect(at(read)).toEqual([]);
    expect(read.value?.roles.body?.table).toEqual({ lines: "grid", rule: "muted", ruleWidth: 2, headerBackground: "accent", headerColour: "bg" });
    const problems = (...extra: string[]): string[] => readTheme(theme("[role.caption]", ...extra), "theme.toml").problems.map((problem) => problem.message);
    expect(problems('table = { lines = "dotted", rule = "teal" }')).toEqual([
      '`lines` in [role.caption.table] must be one of "none", "rows", "grid".',
      '`rule` in [role.caption.table] names colour "teal", which is not a palette slot. The slots are bg, title, body, muted, accent, code-bg, code-text, rule.',
    ]);
    expect(problems("table = { border = 2 }")[0]).toBe("Unknown field `border` in [role.caption.table].");
  });

  it("reads a look's safe area for every layout, without needing every side", () => {
    const read = readTheme(theme("[look.art]", "safe-area = { right = 640 }"), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.looks.art?.safeArea).toEqual({ right: 640 });
  });

  it("reads the deck's transition and a layout's own, half a second's fade unless told", () => {
    const read = readTheme(theme("[transition]", 'effect = "push"', "seconds = 0.4", "", "[transition.layout.title-body]", 'effect = "fade"'), "theme.toml");
    expect(at(read)).toEqual([]);
    expect(read.value?.transition).toEqual({ effect: "push", seconds: 0.4, layouts: { "title-body": { effect: "fade", seconds: 0.4 } } });
    expect(readTheme(theme("[transition]"), "theme.toml").value?.transition).toEqual({ effect: "fade", seconds: 0.5, layouts: {} });
    expect(readTheme(theme(), "theme.toml").value?.transition).toBeUndefined();
    const wrong = readTheme(theme("[transition]", 'effect = "spin"', "", "[transition.layout.quote]", 'effect = "fade"'), "theme.toml");
    expect(at(wrong).map((problem) => problem.message)).toEqual([expect.stringMatching(/effect/), '[transition.layout.quote] is for layout "quote", which is not in the theme\'s `layouts`.']);
  });

  it("gives a screen its layout's own transition when it has one, and the deck's otherwise", () => {
    const read = readTheme(theme("[transition]", 'effect = "push"', "seconds = 0.4", "", "[transition.layout.title-body]", 'effect = "fade"'), "theme.toml").value;
    expect(transitionFor(read, "title-body")).toEqual({ effect: "fade", seconds: 0.4 });
    expect(transitionFor(read, "two-columns")).toMatchObject({ effect: "push", seconds: 0.4 });
    expect(transitionFor(readTheme(theme(), "theme.toml").value, "title-body")).toBeUndefined();
  });

  it("reads how a building page's bullets come in, a third of a second's fade unless told", () => {
    expect(readTheme(theme("[build]", 'effect = "fly"', "seconds = 0.5"), "theme.toml").value?.build).toEqual({ effect: "fly", seconds: 0.5 });
    expect(readTheme(theme("[build]"), "theme.toml").value?.build).toEqual({ effect: "fade", seconds: 0.35 });
    expect(readTheme(theme(), "theme.toml").value?.build).toBeUndefined();
    const wrong = readTheme(theme("[build]", 'effect = "spin"', "seconds = 35"), "theme.toml");
    expect(at(wrong).map((problem) => problem.message)).toEqual([expect.stringMatching(/effect/), expect.stringMatching(/seconds/)]);
  });

  it("reads the look and size demos are drawn in; the look must be one of its looks", () => {
    expect(readTheme(theme("[look.dark]", "", "[demo]", 'look = "dark"', "size = 40"), "theme.toml").value?.demo).toEqual({ look: "dark", size: 40 });
    expect(readTheme(theme(), "theme.toml").value?.demo).toBeUndefined();
    const wrong = readTheme(theme("[demo]", 'look = "night"', "size = 2"), "theme.toml");
    expect(at(wrong).map((problem) => problem.message)).toEqual(['Demos are drawn in look "night", which the theme does not define.', expect.stringMatching(/size/)]);
    expect(wrong.value?.demo).toEqual({});
  });

  it("reads how the pointer and a demo's marks look, every field it leaves out taking its default", () => {
    expect(readTheme(theme(), "theme.toml").value?.marks).toBeUndefined();
    expect(marksFor(readTheme(theme(), "theme.toml").value)).toEqual(MARKS_DEFAULTS);
    expect(marksFor(undefined)).toEqual(MARKS_DEFAULTS);
    expect(readTheme(theme("[marks]"), "theme.toml").value?.marks).toEqual(MARKS_DEFAULTS);
    const read = readTheme(
      theme(
        "[marks]",
        'pointer-colour = "cobalt"',
        "pointer-size = 0.25",
        "pointer-size-min = 10",
        "pointer-size-max = 80",
        "pointer-trail = 1200",
        'style = "highlighter"',
        'colour = "#ffe066"',
        'colour-on-light = "#8F5A00"',
        "thickness = 6",
        'effect = "fade"',
        "seconds = 0.5",
        'callout-placement = "under"',
        'callout-colour = "#FFFFFF"',
        'callout-background = "#222222"',
        "",
        "[marks.pointer-colours]",
        'cobalt = "#1C38B3"',
      ),
      "theme.toml",
    );
    expect(at(read)).toEqual([]);
    expect(read.value?.marks).toEqual({
      pointer: { colour: "cobalt", colours: { ...MARKS_DEFAULTS.pointer.colours, cobalt: "#1C38B3" }, size: 0.25, sizeMin: 10, sizeMax: 80, trail: 1200 },
      mark: { style: "highlighter", colour: "#FFE066", colourOnLight: "#8F5A00", thickness: 6, effect: "fade", seconds: 0.5 },
      callout: { placement: "under", colour: "#FFFFFF", background: "#222222" },
    });
  });

  it("reports a marks setting out of range or unknown, on its line, and uses the default in its place", () => {
    const read = readTheme(
      theme(
        "[marks]",
        'pointer-colour = "purple"',
        "pointer-size = 1.5",
        "pointer-trail = 5000",
        'style = "circle"',
        'colour = "amber"',
        "thickness = 0",
        'effect = "spin"',
        "seconds = 30",
        'callout-placement = "beside"',
        "glow = true",
        "",
        "[marks.pointer-colours]",
        'red = "#E038"',
        'purple = "#800080"',
      ),
      "theme.toml",
    );
    expect(read.value?.marks).toEqual(MARKS_DEFAULTS);
    expect(at(read).map((problem) => [problem.line, problem.message])).toEqual([
      [40, "Unknown field `glow` in [marks]."],
      [44, "Unknown field `purple` in [marks.pointer-colours]."],
      [43, '`red` in [marks.pointer-colours] must be a colour written #RRGGBB, such as "#2F5BFF".'],
      [31, '`pointer-colour` in [marks] must be one of "red", "cobalt", "amber", "green", "white".'],
      [32, "`pointer-size` in [marks] must be from 0 to 1."],
      [33, "`pointer-trail` in [marks] must be from 0 to 2000."],
      [34, '`style` in [marks] must be one of "box", "underline", "highlighter".'],
      [35, '`colour` in [marks] must be a colour written #RRGGBB, such as "#2F5BFF".'],
      [36, "`thickness` in [marks] must be from 1 to 20."],
      [37, '`effect` in [marks] must be one of "appear", "fade", "draw".'],
      [38, "`seconds` in [marks] must be from 0 to 10."],
      [39, '`callout-placement` in [marks] must be one of "margin", "under".'],
    ]);
  });

  it("reports a pointer whose smallest size is not smaller than its largest, and uses both defaults", () => {
    const read = readTheme(theme("[marks]", "pointer-size-min = 70"), "theme.toml");
    expect(at(read).map((problem) => problem.message)).toEqual(["`pointer-size-min` (70) must be smaller than `pointer-size-max` (64)."]);
    expect(read.value?.marks?.pointer).toMatchObject({ sizeMin: 16, sizeMax: 64 });
    expect(at(readTheme(theme("[marks]", "pointer-size-max = 300"), "theme.toml"))[0]?.message).toBe("`pointer-size-max` in [marks] must be from 4 to 200.");
  });

  it("only allows the six roles", () => {
    expect(readTheme(theme("[role.kicker]", 'colour = "accent"'), "theme.toml").problems[0]?.message).toMatch(/\[role.kicker\] is not a role/);
  });

  it("keeps files inside the theme's folder", () => {
    const withFont = (file: string): string => theme().replace('file = "fonts/Sans.ttf"', `file = "${file}"`);
    expect(readTheme(withFont("../shared/Sans.ttf"), "theme.toml").problems[0]?.message).toMatch(/climbs out of the theme's folder/);
    expect(readTheme(withFont("/usr/share/fonts/Sans.ttf"), "theme.toml").problems[0]?.message).toMatch(/must be a file inside the theme's folder/);
    expect(readTheme(withFont("https://fonts.example/Sans.ttf"), "theme.toml").problems[0]?.message).toMatch(/must be a file inside the theme's folder/);
    expect(readTheme(withFont("fonts/Sans.png"), "theme.toml").problems[0]?.message).toMatch(/must be a .ttf or .otf or .woff or .woff2 file/);
    expect(readTheme(withFont("./fonts/../fonts/Sans.ttf"), "theme.toml").value?.fonts[0]?.file).toBe("fonts/Sans.ttf");
  });

  it("still gives back the rest of a theme around a mistake", () => {
    const read = readTheme(theme("[role.title]", 'font = "Sans"', "sizez = [64]"), "theme.toml");
    expect(read.problems.map((problem) => problem.message)).toEqual(["Unknown field `sizez` in [role.title]. Did you mean `sizes`?"]);
    expect(read.value?.roles.body?.sizes).toEqual([35, 30, 25]);
    expect(read.value?.roles.title).toEqual({ font: "Sans" });
  });
});

describe("a theme built on another (issue 139)", () => {
  // The parent: the small theme from "themes" above, written out again so this block stands alone.
  const parent = lines(
    'name = "small"',
    'sets = ["presentation"]',
    'layouts = ["title-body"]',
    'default-page-type = "title-body"',
    "[[fonts]]",
    'family = "Sans"',
    'file = "fonts/Sans.ttf"',
    "[colours]",
    'bg = "#FFFFFF"',
    'title = "#000000"',
    'body = "#111111"',
    'muted = "#555555"',
    'accent = "#2F5BFF"',
    'code-bg = "#EEEEEE"',
    'code-text = "#000000"',
    'rule = "#DDDDDD"',
    "[role.body]",
    'font = "Sans"',
    "sizes = [35, 30, 25]",
    'colour = "body"',
    "[set.presentation]",
    "safe-area = { top = 96, right = 120, bottom = 120, left = 120 }",
    "[page-types]",
    'title-body = { layout = "title-body" }',
  );
  const small = { name: "small", text: parent, file: "themes/small/theme.toml" };
  const sibling = (...extra: string[]): Read<Theme> =>
    readTheme(lines('name = "small-lime"', 'extends = "small"', ...extra), "themes/small-lime/theme.toml", { name: "small-lime", parents: [small] });

  it("starts from its parent and changes only what it writes, table by table", () => {
    const read = sibling("[colours]", 'accent = "#A4D600"', "[role.body]", "sizes = [32, 28, 24]");
    expect(read.problems).toEqual([]);
    expect(read.value?.name).toBe("small-lime");
    expect(read.value?.colours).toMatchObject({ bg: "#FFFFFF", accent: "#A4D600", rule: "#DDDDDD" });
    expect(read.value?.roles.body).toEqual({ font: "Sans", sizes: [32, 28, 24], colour: "body" });
    expect(read.value?.fonts).toEqual([{ family: "Sans", file: "fonts/Sans.ttf", weight: 400, italic: false }]);
    expect(Object.keys(read.value?.pageTypes ?? {})).toEqual(["title-body"]);
  });

  it("replaces a list it writes whole, rather than adding to its parent's", () => {
    const read = sibling("[[fonts]]", 'family = "Sans"', 'file = "fonts/Sans-Wide.ttf"');
    expect(read.problems).toEqual([]);
    expect(read.value?.fonts).toEqual([{ family: "Sans", file: "fonts/Sans-Wide.ttf", weight: 400, italic: false }]);
  });

  it("reports a mistake in the file that wrote it: the parent's in the parent, its own in its own", () => {
    const wrongParent = { ...small, text: parent.replace("sizes = [35, 30, 25]", "sizes = [25, 30, 35]") };
    const read = readTheme(lines('name = "small-lime"', 'extends = "small"'), "themes/small-lime/theme.toml", { name: "small-lime", parents: [wrongParent] });
    expect(read.problems).toEqual([{ file: "themes/small/theme.toml", line: 19, message: "`sizes` in [role.body] must go from largest to smallest, such as [35, 30, 25]." }]);
    const wrongChild = sibling("[role.body]", "sizes = [20, 30]");
    expect(wrongChild.problems).toEqual([{ file: "themes/small-lime/theme.toml", line: 4, message: "`sizes` in [role.body] must go from largest to smallest, such as [35, 30, 25]." }]);
  });

  it("builds on a theme that builds on another, nearest parent over the furthest", () => {
    const middle = { name: "small-lime", text: lines('extends = "small"', "[colours]", 'accent = "#A4D600"', 'muted = "#666666"'), file: "themes/small-lime/theme.toml" };
    const read = readTheme(lines('name = "small-lime-dark"', 'extends = "small-lime"', "[colours]", 'bg = "#141114"'), "themes/small-lime-dark/theme.toml", {
      name: "small-lime-dark",
      parents: [middle, small],
    });
    expect(read.problems).toEqual([]);
    expect(read.value?.colours).toMatchObject({ bg: "#141114", accent: "#A4D600", muted: "#666666", title: "#000000" });
  });

  it("refuses a theme that builds on itself, on a circle of themes, or on one the project does not have, on its extends line", () => {
    const own = readTheme(lines('name = "small"', 'extends = "small"'), "themes/small/theme.toml", { name: "small", parents: [] });
    expect(own.problems).toEqual([{ file: "themes/small/theme.toml", line: 2, message: 'A theme cannot build on itself: `extends = "small"` names this theme.' }]);
    const back = { name: "b", text: lines('name = "b"', 'extends = "a"'), file: "themes/b/theme.toml" };
    const circle = readTheme(lines('name = "a"', 'extends = "b"'), "themes/a/theme.toml", { name: "a", parents: [back] });
    expect(circle.problems).toEqual([{ file: "themes/b/theme.toml", line: 2, message: "These themes build on each other in a circle, so none has a start: a builds on b builds on a." }]);
    const missing = readTheme(lines('name = "small-lime"', "", 'extends = "smal"'), "themes/small-lime/theme.toml", { name: "small-lime", parents: [] });
    expect(missing.problems).toEqual([
      { file: "themes/small-lime/theme.toml", line: 3, message: 'This theme builds on "smal", but the project has no theme "smal": add themes/smal/theme.toml, or name another theme.' },
    ]);
    expect(missing.value).toBeUndefined();
  });

  it("finds the theme a file builds on, for whoever reads the folders", () => {
    expect(themeExtends(lines('name = "small-lime"', 'extends = "small"'))).toBe("small");
    expect(themeExtends(parent)).toBeUndefined();
    expect(themeExtends("not = [toml")).toBeUndefined();
  });
});

describe("decks", () => {
  it("reads the title, theme, pages and footer", () => {
    expect(readDeck(lines('title = "T"', 'theme = "burfdeck"', 'footer = "BIO 101"', 'pages = ["intro", "cells"]'), "deck.toml").value).toEqual({
      title: "T",
      theme: "burfdeck",
      pages: ["intro", "cells"],
      footer: "BIO 101",
    });
  });

  it("reports a page listed twice, and a page name that is not a name", () => {
    expect(readDeck(lines('title = "T"', 'theme = "b"', 'pages = ["a", "a"]'), "deck.toml").problems[0]?.message).toBe('Page "a" is listed twice in `pages`.');
    expect(readDeck(lines('title = "T"', 'theme = "b"', 'pages = ["Intro Page"]'), "deck.toml").problems[0]?.message).toMatch(/must be lower case/);
  });

  it("rejects fields a deck file does not have, such as a layout set", () => {
    expect(readDeck(lines('title = "T"', 'theme = "b"', 'pages = ["a"]', 'set = "paper"'), "deck.toml").problems[0]?.message).toBe("Unknown field `set`.");
  });
});

describe("a deck's timing plan", () => {
  const deck = (...plan: string[]) => readDeck(lines('title = "T"', 'theme = "b"', 'pages = ["title", "agenda", "part-1", "part-2"]', ...plan), "deck.toml");

  it("is left out of a deck that gives none", () => {
    expect(deck().value?.timing).toBeUndefined();
    expect(deck().value?.timingProblems).toBeUndefined();
  });

  it("reads its start and its sections, a name being optional", () => {
    const read = deck(
      "[timing]",
      'start = "19:00"',
      "[[timing.section]]",
      'name = "Opening"',
      'from = "agenda"',
      "minutes = 7",
      "[[timing.section]]",
      'from = "part-1"',
      "minutes = 10.5",
    );
    expect(at(read)).toEqual([]);
    expect(read.value?.timing).toEqual({
      start: "19:00",
      sections: [
        { name: "Opening", from: "agenda", minutes: 7 },
        { from: "part-1", minutes: 10.5 },
      ],
    });
  });

  it("reports a section starting at a page the deck does not have, on its line, and leaves the plan out", () => {
    const read = deck("[timing]", "[[timing.section]]", 'from = "agenda"', "minutes = 7", "[[timing.section]]", 'name = "Part 1"', 'from = "part-one"', "minutes = 10");
    expect(at(read)).toEqual([{ line: 10, message: 'Section "Part 1" starts at page "part-one", which is not in `pages`.' }]);
    expect(read.value?.timing).toBeUndefined();
    expect(read.value?.timingProblems).toEqual(read.problems);
    // The rest of the deck reads as usual: presenting goes on without the plan.
    expect(read.value?.pages).toHaveLength(4);
  });

  it("reports sections out of order, and two starting at the same page", () => {
    const outOfOrder = deck("[timing]", "[[timing.section]]", 'from = "part-1"', "minutes = 7", "[[timing.section]]", 'from = "agenda"', "minutes = 10");
    expect(at(outOfOrder)).toEqual([
      { line: 9, message: 'Section 2 starts at page "agenda", which comes before "part-1", where the section before it starts. List the sections in the order of `pages`.' },
    ]);
    expect(outOfOrder.value?.timing).toBeUndefined();
    const same = deck("[timing]", "[[timing.section]]", 'from = "agenda"', "minutes = 7", "[[timing.section]]", 'from = "agenda"', "minutes = 10");
    expect(at(same)[0]?.message).toBe('Section 2 starts at page "agenda", as the section before it does. Each section starts at a later page than the one before.');
  });

  it("reports a start that is not a time of day, minutes that are not more than 0, and a plan with no sections", () => {
    expect(at(deck("[timing]", 'start = "7pm"', "[[timing.section]]", 'from = "agenda"', "minutes = 7"))).toEqual([
      { line: 5, message: '`start` in [timing] must be a time of day on a 24-hour clock, such as "19:00" or "9:30", not "7pm".' },
    ]);
    expect(at(deck("[timing]", "[[timing.section]]", 'from = "agenda"', "minutes = 0"))[0]?.message).toBe("Section 1 must be given more than 0 minutes.");
    expect(at(deck("[timing]", "[[timing.section]]", 'from = "agenda"'))[0]?.message).toBe("`minutes` in [timing.section.0] is required.");
    expect(at(deck("[timing]", 'start = "9:30"'))[0]?.message).toMatch(/^\[timing\] has no sections/);
    expect(at(deck("[timing]", "[[timing.section]]", 'from = "agenda"', "minits = 7"))[0]?.message).toBe("Unknown field `minits` in [timing.section.0]. Did you mean `minutes`?");
  });
});
