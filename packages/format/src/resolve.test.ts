// The four-step style order (summary, section 8), one rule at a time. Each test reads a small
// theme written in TOML, so what it checks is what a theme author would write.
import { describe, expect, it } from "vitest";
import { readLayout, readTheme, type Layout, type Theme } from "./files.js";
import { readPage } from "./page.js";
import { resolvePage, resolvePageType } from "./resolve.js";

const lines = (...text: string[]): string => text.join("\n") + "\n";

/** A theme that reads cleanly, with `extra` added at the end. */
function theme(...extra: string[]): Theme {
  const read = readTheme(
    lines(
      'name = "test"',
      'sets = ["presentation", "paper"]',
      'layouts = ["title", "title-body"]',
      'default-page-type = "title-body"',
      "[[fonts]]",
      'family = "Display"',
      'file = "fonts/display.ttf"',
      "weight = 800",
      "[[fonts]]",
      'family = "Text"',
      'file = "fonts/text.ttf"',
      "[colours]",
      'bg = "#FFFFFF"',
      'title = "#000001"',
      'body = "#000002"',
      'muted = "#000003"',
      'accent = "#000004"',
      'code-bg = "#000005"',
      'code-text = "#000006"',
      'rule = "#000007"',
      "[role.title]",
      'font = "Display"',
      "weight = 800",
      "sizes = [64, 56, 48]",
      "line-height = 1.1",
      'colour = "title"',
      "[role.body]",
      'font = "Text"',
      "sizes = [35, 30, 25]",
      "line-height = 1.35",
      'colour = "body"',
      'bullet = { shape = "square", colour = "accent" }',
      "[role.caption]",
      'font = "Text"',
      "sizes = [24]",
      'colour = "muted"',
      // The dark look exists, so page types can name it; it changes only the code role, which no
      // test looks at, so each test can add the parts of the look it is about.
      "[look.dark.role.code]",
      'colour = "code-text"',
      "[set.presentation]",
      "safe-area = { top = 96, right = 120, bottom = 120, left = 120 }",
      "gap = 64",
      "[set.paper]",
      "safe-area = { top = 56, right = 48, bottom = 64, left = 48 }",
      "gap = 24",
      "[page-types]",
      'title = { layout = "title" }',
      'title-dark = { layout = "title", look = "dark" }',
      'title-body = { layout = "title-body" }',
      'title-body-dark = { layout = "title-body", look = "dark" }',
      ...extra,
    ),
    "theme.toml",
  );
  expect(read.problems).toEqual([]);
  if (read.value === undefined) throw new Error("the theme did not read");
  return read.value;
}

/** One of the two layouts the tests use, read from its TOML. */
function readTestLayout(name: string, toml: string): Layout {
  const layout = readLayout(toml, `${name}.toml`, name).value;
  if (layout === undefined) throw new Error(`${name} did not read`);
  return layout;
}

/** The two layouts the tests use, the same in every set. */
const layouts: Record<string, Layout> = {
  title: readTestLayout("title", lines('areas = """', "kicker", "title", '"""', "[box.kicker]", 'role = "caption"')),
  "title-body": readTestLayout("title-body", lines('areas = """', "title", "body", '"""', "[box.body]", "flows = true")),
};

/** A page type's final styles on a set, by box. */
function styles(from: Theme, pageType: string, set = "presentation") {
  const resolved = resolvePageType(from, set, pageType, layouts);
  expect(resolved.problems).toEqual([]);
  if (resolved.value === undefined) throw new Error("did not resolve");
  return resolved.value;
}

describe("the four steps", () => {
  it("1. starts every box from its role's style", () => {
    const resolved = styles(theme(), "title-body");
    expect(resolved.boxes.body).toEqual({ font: "Text", sizes: [35, 30, 25], lineHeight: 1.35, colour: "body", bullet: { shape: "square", colour: "accent" } });
    expect(resolved.boxes.title?.sizes).toEqual([64, 56, 48]);
  });

  it("2. lets the theme's override for a layout change a box on that layout only", () => {
    const withOverride = theme("[layout.title.box.title]", "sizes = [120, 104, 88]");
    expect(styles(withOverride, "title").boxes.title).toMatchObject({ sizes: [120, 104, 88], font: "Display", weight: 800 });
    expect(styles(withOverride, "title-body").boxes.title?.sizes).toEqual([64, 56, 48]);
  });

  it("2. styles boxes by their name in the layout, so two captions can differ", () => {
    const withKicker = theme("[layout.title.box.kicker]", 'case = "upper"', 'colour = "accent"');
    expect(styles(withKicker, "title").boxes.kicker).toMatchObject({ font: "Text", sizes: [24], case: "upper", colour: "accent" });
  });

  it("3. lets a look change a role on every layout, over the theme's layout override", () => {
    const withLook = theme("[layout.title.box.title]", 'colour = "accent"', "[look.dark.role.title]", 'colour = "muted"');
    expect(styles(withLook, "title-dark").boxes.title?.colour).toBe("muted");
    expect(styles(withLook, "title-body-dark").boxes.title?.colour).toBe("muted");
    // Without the look, the layout override stands.
    expect(styles(withLook, "title").boxes.title?.colour).toBe("accent");
  });

  it("4. lets a look's override for a layout change a box there, over the look", () => {
    const withBoth = theme("[look.dark.role.title]", 'colour = "muted"', "[look.dark.layout.title.box.title]", 'colour = "rule"');
    expect(styles(withBoth, "title-dark").boxes.title?.colour).toBe("rule");
    expect(styles(withBoth, "title-body-dark").boxes.title?.colour).toBe("muted");
  });

  it("keeps everything a later step does not change", () => {
    const changed = theme("[look.dark.role.body]", 'colour = "muted"');
    expect(styles(changed, "title-body-dark").boxes.body).toMatchObject({ font: "Text", sizes: [35, 30, 25], lineHeight: 1.35, colour: "muted" });
  });

  it("merges a bullet's shape and colour separately", () => {
    const changed = theme("[look.dark.role.body]", 'bullet = { colour = "muted" }');
    expect(styles(changed, "title-body-dark").boxes.body?.bullet).toEqual({ shape: "square", colour: "muted" });
  });
});

describe("bullets by level, numbers and headings (issue 138)", () => {
  const levels = 'bullet = [{ shape = "chevron", colour = "accent" }, { shape = "dash", colour = "muted" }]';

  it("keeps each level's shape when a look recolours every level with one table", () => {
    // The levels set for title-body's body box (step 2), then the dark look's one table (step 3).
    const dark = theme("[layout.title-body.box.body]", levels, "[look.dark.role.body]", 'bullet = { colour = "title" }');
    expect(styles(dark, "title-body").boxes.body?.bullet).toEqual([
      { shape: "chevron", colour: "accent" },
      { shape: "dash", colour: "muted" },
    ]);
    expect(styles(dark, "title-body-dark").boxes.body?.bullet).toEqual([
      { shape: "chevron", colour: "title" },
      { shape: "dash", colour: "title" },
    ]);
  });

  it("lays a list over a single table level by level, the table's shape under every level", () => {
    // The base theme's body bullet is { shape = "square", colour = "accent" }.
    const overList = theme("[look.dark.role.body]", 'bullet = [{ colour = "title" }, { shape = "dash" }]');
    expect(styles(overList, "title-body-dark").boxes.body?.bullet).toEqual([
      { shape: "square", colour: "title" },
      { shape: "dash", colour: "accent" },
    ]);
  });

  it("merges a number and a heading field by field, so a look can recolour and keep the rest", () => {
    const numbered = theme(
      "[role.caption.number]",
      'shape = "circle"',
      'background = "accent"',
      'colour = "bg"',
      "[role.caption.heading]",
      'font = "Display"',
      "weight = 800",
      'colour = "title"',
      "[look.dark.role.caption]",
      'number = { background = "muted" }',
      'heading = { colour = "accent" }',
    );
    expect(styles(numbered, "title-dark").boxes.kicker).toMatchObject({
      number: { shape: "circle", background: "muted", colour: "bg" },
      heading: { font: "Display", weight: 800, colour: "accent" },
    });
  });

  it("merges a table field by field, so a look can recolour its lines and keep which are drawn", () => {
    const ruled = theme("[role.body.table]", 'lines = "grid"', 'rule = "rule"', "rule-width = 2", "[look.dark.role.body]", 'table = { rule = "muted" }');
    expect(styles(ruled, "title-body-dark").boxes.body?.table).toEqual({ lines: "grid", rule: "muted", ruleWidth: 2 });
  });
});

describe("one layout set only", () => {
  // Each step's `[set.paper…]` version wins over the all-sets one on paper, and only there.
  const cases: [string, string[], string, string, unknown][] = [
    ["1. the role", ["[set.paper.role.body]", "sizes = [16, 15, 14]"], "title-body", "body", { sizes: [16, 15, 14] }],
    ["2. the layout override", ["[layout.title.box.title]", "sizes = [120]", "[set.paper.layout.title.box.title]", "sizes = [40]"], "title", "title", { sizes: [40] }],
    ["3. the look", ["[look.dark.role.body]", 'colour = "muted"', "[set.paper.look.dark.role.body]", 'colour = "rule"'], "title-body-dark", "body", { colour: "rule" }],
    [
      "4. the look's layout override",
      ["[look.dark.layout.title.box.title]", 'colour = "muted"', "[set.paper.look.dark.layout.title.box.title]", 'colour = "rule"'],
      "title-dark",
      "title",
      { colour: "rule" },
    ],
  ];

  it.each(cases)("%s: the paper version wins on paper", (_, extra, pageType, box, expected) => {
    expect(styles(theme(...extra), pageType, "paper").boxes[box]).toMatchObject(expected as object);
  });

  it.each(cases)("%s: the paper version changes nothing on presentation", (_, extra, pageType, box, expected) => {
    expect(styles(theme(...extra), pageType, "presentation").boxes[box]).not.toMatchObject(expected as object);
  });

  it("puts a step's one-set version under the next step's all-sets version", () => {
    // Paper's own body colour (step 1) is still changed by the dark look (step 3).
    const layered = theme("[set.paper.role.body]", 'colour = "accent"', "[look.dark.role.body]", 'colour = "muted"');
    expect(styles(layered, "title-body-dark", "paper").boxes.body?.colour).toBe("muted");
  });
});

describe("the page type's palette, safe area, gap and background", () => {
  it("lays the look's colours over the theme's, slot by slot", () => {
    const dark = theme("[look.dark.colours]", 'bg = "#141114"', 'title = "#F6EEDC"');
    expect(styles(dark, "title-body-dark").palette).toMatchObject({ bg: "#141114", title: "#F6EEDC", body: "#000002" });
    expect(styles(dark, "title-body").palette.bg).toBe("#FFFFFF");
  });

  it("takes the set's safe area and gap, and changes one side for a layout", () => {
    const narrowed = theme("[set.presentation.layout.title]", "safe-area = { right = 560 }");
    expect(styles(narrowed, "title")).toMatchObject({ safeArea: { top: 96, right: 560, bottom: 120, left: 120 }, gap: 64 });
    expect(styles(narrowed, "title-body").safeArea.right).toBe(120);
    expect(styles(narrowed, "title", "paper")).toMatchObject({ safeArea: { top: 56, right: 48, bottom: 64, left: 48 }, gap: 24 });
  });

  it("lets a look's layout override change the safe area too, last", () => {
    const both = theme("[layout.title]", "safe-area = { left = 200 }", "[look.dark.layout.title]", "safe-area = { left = 300 }");
    expect(styles(both, "title").safeArea.left).toBe(200);
    expect(styles(both, "title-dark").safeArea.left).toBe(300);
  });

  it("lets a look set the safe area for every layout, over the theme's per-layout one, under its own", () => {
    const art = theme(
      "[layout.title]",
      "safe-area = { left = 200, right = 300 }",
      "[look.dark]",
      "safe-area = { right = 640 }",
      "[look.dark.layout.title]",
      "safe-area = { top = 40 }",
      "[set.paper.look.dark]",
      "safe-area = { right = 20 }",
    );
    // Every layout in the look stops short of its drawing on the right, with no per-layout table.
    expect(styles(art, "title-body-dark").safeArea).toEqual({ top: 96, right: 640, bottom: 120, left: 120 });
    // On title, the look's right beats the theme's override for title, side by side: the theme's
    // left stays, and the look's own override for title still comes last.
    expect(styles(art, "title-dark").safeArea).toEqual({ top: 40, right: 640, bottom: 120, left: 200 });
    // The look's version for paper wins over its version for every set, on paper.
    expect(styles(art, "title-body-dark", "paper").safeArea).toEqual({ top: 56, right: 20, bottom: 64, left: 48 });
    // The default look is untouched.
    expect(styles(art, "title-body").safeArea.right).toBe(120);
  });

  it("gives the grid the set's gap in both directions when nothing else says", () => {
    expect(styles(theme(), "title")).toMatchObject({ gap: 64, rowGap: 64, columnGap: 64 });
    expect(styles(theme(), "title", "paper")).toMatchObject({ gap: 24, rowGap: 24, columnGap: 24 });
  });

  it("lays a layout's own gap over the set's, then the theme's overrides for the layout over that", () => {
    const own = { ...layouts, title: readTestLayout("title", lines("row-gap = 24", 'areas = """', "kicker", "title", '"""', "[box.kicker]", 'role = "caption"')) };
    const resolve = (from: Theme, pageType: string, set = "presentation") => resolvePageType(from, set, pageType, own).value;
    // The layout's row gap; its columns keep the set's.
    expect(resolve(theme(), "title")).toMatchObject({ gap: 64, rowGap: 24, columnGap: 64 });
    // The theme's override for every set wins over the layout's; its version for paper wins on paper.
    const overridden = theme("[layout.title]", "gap = 32", "[set.paper.layout.title]", "column-gap = 8");
    expect(resolve(overridden, "title")).toMatchObject({ rowGap: 32, columnGap: 32 });
    expect(resolve(overridden, "title", "paper")).toMatchObject({ rowGap: 32, columnGap: 8 });
    // A look's override for the layout comes last.
    expect(resolve(theme("[layout.title]", "gap = 32", "[look.dark.layout.title]", "row-gap = 12"), "title-dark")).toMatchObject({ rowGap: 12, columnGap: 32 });
    // Other layouts keep the set's gap, and the set's own gap, for stacking handouts, never changes.
    expect(resolve(overridden, "title-body")).toMatchObject({ rowGap: 64, columnGap: 64 });
    expect(resolve(overridden, "title")?.gap).toBe(64);
  });

  it("keeps the footer's gap clear above its rule, out of the boxes' room, on layouts that show the footer", () => {
    const gapped = theme("[footer]", "gap = 32", "[set.paper.footer]", "gap = 12");
    // The rule sits on the set's bottom margin, 120; the boxes now stop 32 above it.
    expect(styles(gapped, "title-body")).toMatchObject({ safeArea: { top: 96, right: 120, bottom: 152, left: 120 }, setSafeArea: { bottom: 120 } });
    expect(styles(gapped, "title-body", "paper").safeArea.bottom).toBe(64 + 12);
    // A page whose own safe area already stops higher than that keeps its own.
    expect(styles(theme("[footer]", "gap = 32", "[layout.title-body]", "safe-area = { bottom = 300 }"), "title-body").safeArea.bottom).toBe(300);
    expect(styles(theme("[footer]", "gap = 32", "[layout.title-body]", "safe-area = { bottom = 130 }"), "title-body").safeArea.bottom).toBe(152);
    // No gap, nothing changes.
    expect(styles(theme(), "title-body").safeArea.bottom).toBe(120);
    // A layout with no footer has no rule to keep clear of.
    const noFooter = { ...layouts, title: readTestLayout("title", lines("footer = false", 'areas = """', "kicker", "title", '"""', "[box.kicker]", 'role = "caption"')) };
    expect(resolvePageType(gapped, "presentation", "title", noFooter).value?.safeArea.bottom).toBe(120);
  });

  it("draws the last background given: the layout's, then the look's, then the look's for the layout", () => {
    const backgrounds = theme(
      "[layout.title]",
      'background = "backgrounds/cards.svg"',
      "[look.dark]",
      'background = "backgrounds/dark.svg"',
      "[look.dark.layout.title]",
      'background = "backgrounds/dark-cards.svg"',
    );
    expect(styles(backgrounds, "title").background).toBe("backgrounds/cards.svg");
    expect(styles(backgrounds, "title-body-dark").background).toBe("backgrounds/dark.svg");
    expect(styles(backgrounds, "title-dark").background).toBe("backgrounds/dark-cards.svg");
    expect(styles(backgrounds, "title-body").background).toBeUndefined();
  });
});

describe("a page", () => {
  it("uses the theme's default page type when it names none", () => {
    const resolved = resolvePage(theme(), "presentation", readPage("# A page\n"), layouts);
    expect(resolved).toMatchObject({ value: { pageType: "title-body", layout: "title-body" }, problems: [] });
  });

  it("uses the page type it names, with its look", () => {
    const resolved = resolvePage(theme(), "presentation", readPage("---\ntype: title-dark\n---\n# A page\n"), layouts);
    expect(resolved.value).toMatchObject({ pageType: "title-dark", layout: "title", look: "dark" });
  });

  it("reports a page type the theme does not have on its line, and puts nothing in its place", () => {
    const resolved = resolvePage(theme(), "presentation", readPage("---\ntype: two-columns\n---\n# A page\n"), layouts);
    expect(resolved.value).toBeUndefined();
    expect(resolved.problems).toEqual([
      { code: "unknown-page-type", line: 2, message: 'The theme "test" has no page type "two-columns". Its page types are title, title-body, title-body-dark, title-dark.' },
    ]);
  });

  it("rejects anything in the front matter but its type, each on its line, and ignores it", () => {
    const resolved = resolvePage(theme(), "presentation", readPage("---\ntype: title\nfont: Comic Sans\ncolour: red\n---\n# A page\n"), layouts);
    expect(resolved.value?.boxes.title?.font).toBe("Display");
    expect(resolved.problems).toEqual([
      { code: "page-setting", line: 3, message: "A page names its `type`, and whether it builds (`build: true`), and nothing else; `font` belongs in the theme, where it applies to every page of that type." },
      { code: "page-setting", line: 4, message: "A page names its `type`, and whether it builds (`build: true`), and nothing else; `colour` belongs in the theme, where it applies to every page of that type." },
    ]);
  });

  it("takes `build: true` as the page's one other setting, and reports a build that is not true or false", () => {
    const building = readPage("---\ntype: title\nbuild: true\n---\n# A page\n");
    expect(building.build).toBe(true);
    expect(resolvePage(theme(), "presentation", building, layouts).problems).toEqual([]);
    expect(readPage("---\nbuild: false\n---\n# A page\n").build).toBeUndefined();
    const wrong = readPage("---\ntype: title\nbuild: yes please\n---\n# A page\n");
    expect(wrong.build).toBeUndefined();
    expect(resolvePage(theme(), "presentation", wrong, layouts).problems).toEqual([
      { code: "page-setting", line: 3, message: "`build` is `true`, for the page's bullets to come in one at a time while presenting, or `false`." },
    ]);
  });

  it("reports a layout set the theme does not support, or that lacks the page type's layout", () => {
    expect(resolvePageType(theme(), "phone", "title", layouts).problems[0]?.code).toBe("unknown-set");
    expect(resolvePageType(theme(), "presentation", "title", { "title-body": layouts["title-body"] as Layout }).problems[0]?.code).toBe("layout-not-in-set");
  });
});
