// A theme against its project's layout sets (issue 37): a layout missing from one set is reported
// once, for the whole theme, and the page types built on it cannot be chosen; a page that names one
// anyway is warned on its `type` line, and cannot be seen in the set that lacks it.
import { describe, expect, it } from "vitest";
import { checkPage } from "./checks.js";
import { checkCompatibility } from "./compatibility.js";
import { readLayout, readTheme, type Layout, type Theme } from "./files.js";
import { readPage } from "./page.js";

const lines = (...text: string[]): string => text.join("\n") + "\n";

function layout(name: string): Layout {
  const read = readLayout(lines('areas = """', "title", "body", '"""', "[box.body]", "flows = true"), `${name}.toml`, name).value;
  if (read === undefined) throw new Error(`${name} did not read`);
  return read;
}

/** A theme supporting `sets`, listing title-body and full-image, with a page type on each. */
function theme(sets: string[]): Theme {
  const read = readTheme(
    lines(
      'name = "test"',
      `sets = [${sets.map((set) => `"${set}"`).join(", ")}]`,
      'layouts = ["title-body", "full-image"]',
      'default-page-type = "title-body"',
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
      ...sets.flatMap((set) => [`[set.${set}]`, "safe-area = { top = 10, right = 10, bottom = 10, left = 10 }"]),
      "[page-types]",
      'title-body = { layout = "title-body" }',
      'picture = { layout = "full-image" }',
      'picture-dark = { layout = "full-image" }',
    ),
    "theme.toml",
  );
  if (read.value === undefined) throw new Error(read.problems.map((problem) => problem.message).join(" "));
  return read.value;
}

const both = { "title-body": layout("title-body"), "full-image": layout("full-image") };
const titleBodyOnly = { "title-body": layout("title-body") };

describe("checkCompatibility", () => {
  it("finds nothing wrong when every set has every layout", () => {
    expect(checkCompatibility(theme(["presentation", "paper"]), { presentation: both, paper: both })).toEqual({ problems: [], missing: {}, cannotChoose: {} });
  });

  it("says which set is missing which layout, and rules out the page types built on it", () => {
    const found = checkCompatibility(theme(["presentation", "paper"]), { presentation: both, paper: titleBodyOnly });
    expect(found.problems).toEqual([
      'Not compatible: paper is missing full-image. The theme "test" supports presentation and paper, so every layout it lists must be in each. Until layouts/paper/full-image.toml exists, the page types built on it cannot be chosen.',
    ]);
    expect(found.missing).toEqual({ "full-image": ["paper"] });
    expect(Object.keys(found.cannotChoose)).toEqual(["picture", "picture-dark"]);
    expect(found.cannotChoose.picture).toBe(
      'The page type "picture" cannot be chosen: its layout, full-image, is missing from the paper layout set, so a page of this type could not be seen there.',
    );
  });

  it("ignores a set the theme does not support", () => {
    // A phone set half drawn does not stop a theme that only supports presentation and paper.
    expect(checkCompatibility(theme(["presentation", "paper"]), { presentation: both, paper: both, phone: titleBodyOnly }).problems).toEqual([]);
  });

  it("reports a whole set missing once, and every layout as missing from it", () => {
    const found = checkCompatibility(theme(["presentation", "phone"]), { presentation: both });
    expect(found.problems).toEqual([
      'Not compatible: the theme "test" supports the phone layout set, but the project has no layouts/phone/ folder with a set.toml in it. Add the set, or take phone out of the theme\'s `sets`.',
    ]);
    expect(found.missing).toEqual({ "title-body": ["phone"], "full-image": ["phone"] });
    expect(Object.keys(found.cannotChoose).sort()).toEqual(["picture", "picture-dark", "title-body"]);
  });

  it("names every set a layout is missing from", () => {
    const found = checkCompatibility(theme(["presentation", "paper", "phone"]), { presentation: both, paper: titleBodyOnly, phone: titleBodyOnly });
    expect(found.problems).toHaveLength(2);
    expect(found.cannotChoose.picture).toContain("missing from the paper and phone layout sets");
  });
});

describe("a page whose page type cannot be chosen", () => {
  const twoSets = theme(["presentation", "paper"]);
  const { cannotChoose } = checkCompatibility(twoSets, { presentation: both, paper: titleBodyOnly });
  const page = readPage(lines("---", "type: picture", "---", "# A title", "", "Some text"));

  it("is warned on its type line where it can be seen, saying why", () => {
    const found = checkPage(page, { theme: twoSets, set: "presentation", layouts: both, cannotChoose });
    expect(found.map((warning) => [warning.code, warning.line])).toEqual([["page-type-not-compatible", 2]]);
    expect(found[0]?.message).toBe(
      'The page type "picture" cannot be chosen: its layout, full-image, is missing from the paper layout set, so a page of this type could not be seen there. Choose another page type until the layout is added.',
    );
  });

  it("cannot be seen in the set that lacks its layout, and is told so once", () => {
    const found = checkPage(page, { theme: twoSets, set: "paper", layouts: titleBodyOnly, cannotChoose });
    expect(found.map((warning) => [warning.code, warning.line])).toEqual([["layout-not-in-set", 2]]);
    expect(found[0]?.message).toBe(
      'This page cannot be seen in the paper layout set: the set has no "full-image" layout, which the page type "picture" is built on. Add layouts/paper/full-image.toml, or choose another page type.',
    );
  });

  it("leaves a page of a page type that every set has alone", () => {
    const fine = readPage(lines("---", "type: title-body", "---", "# A title", "", "Some text"));
    expect(checkPage(fine, { theme: twoSets, set: "paper", layouts: titleBodyOnly, cannotChoose })).toEqual([]);
  });
});
