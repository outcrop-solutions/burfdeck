// The burfdeck theme as it is in the repository: made from the tokens as they are, readable, and
// with every text colour of every page type readable against its background.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { marksFor, resolveLayoutInLook } from "@burfdeck/format";
import { contrast, contrastProblems, MARKS, TEXT } from "./contrast.js";
import { checkTheme, readThemeFiles } from "./theme.js";
import { replaceBlock, themeBlock } from "./theme-block.js";
import { readTokens } from "./tokens.js";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const THEME = join(ROOT, "examples", "themes", "burfdeck", "theme.toml");
const LAYOUTS = join(ROOT, "examples", "layouts", "presentation");

describe("the burfdeck theme", () => {
  it("is what pnpm theme makes from the tokens: running it again would change nothing", async () => {
    const file = await readFile(THEME, "utf8");
    expect(replaceBlock(file, themeBlock(await readTokens(join(ROOT, "design", "tokens"))))).toBe(file);
  });

  it("reads without a mistake, and every text colour of every page type is readable", async () => {
    expect(await checkTheme(THEME, LAYOUTS)).toEqual([]);
  });

  it("has a page type for every layout, and the six the design draws", async () => {
    const { theme } = await readThemeFiles(THEME, LAYOUTS);
    expect(Object.keys(theme?.pageTypes ?? {}).sort()).toEqual(
      ["code", "full-image", "quote", "quote-dark", "section", "section-dark", "text-image", "title", "title-accent", "title-body", "title-body-accent", "title-body-dark", "two-columns"].sort(),
    );
  });
});

describe("the burfdeck theme's marks", () => {
  // A demo's marks are drawn over terminals and web pages, whose background the theme does not
  // decide, so each surface draws a mark in whichever of the theme's two mark colours stands out
  // more there. Over the theme's own terminal (the code panel of the look `[demo]` names, or of the
  // default look), a white page and a dark one, that one must reach the 3:1 marks need.
  it("stand out on its terminal, on a white web page and on a dark one, and their callouts read", async () => {
    const { theme } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    const { mark, callout } = marksFor(theme);
    const look = theme.demo?.look;
    const terminal = (look === undefined ? undefined : theme.looks[look]?.colours["code-bg"]) ?? theme.colours["code-bg"];
    for (const behind of [terminal, "#FFFFFF", "#0D1117"]) {
      expect(Math.max(contrast(mark.colour, behind), contrast(mark.colourOnLight, behind)), `a mark on ${behind}`).toBeGreaterThanOrEqual(MARKS);
    }
    expect(contrast(callout.colour, callout.background)).toBeGreaterThanOrEqual(TEXT);
  });
});

describe("a layout in a look", () => {
  it("is styled as a page type would be: a spilled text-image page's title-body screens in its own look", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    const resolved = resolveLayoutInLook(theme, "presentation", "title-body", "dark", layouts).value;
    expect(resolved).toMatchObject({ layout: "title-body", look: "dark", palette: { bg: "#141114", title: "#F6EEDC" } });
    // Each role's own style, for code inside the body, and the footer, both from the theme.
    expect(resolved?.roles.code).toMatchObject({ font: "Atkinson Hyperlegible Mono", colour: "code-text", background: "code-bg" });
    expect(resolved?.footer).toMatchObject({ size: 20, colour: "muted", mark: "backgrounds/deck-mark.svg" });
  });
});

describe("the contrast check", () => {
  it("measures as WCAG does", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrast("#FFFFFF", "#FFFFFF")).toBe(1);
    // Ink on cobalt, the accent look's accent on its background: fine for marks, not for words.
    expect(contrast("#141114", "#2F5BFF")).toBeCloseTo(3.63, 2);
  });

  it("fails when a colour is made too faint", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    // The default look's muted colour, used by captions and the footer, made a pale grey.
    const faint = { ...theme, colours: { ...theme.colours, muted: "#C4BAA7" } };
    const problems = contrastProblems(faint, layouts);
    expect(problems.map((problem) => problem.message)).toContainEqual(expect.stringMatching(/^title-body: the footer in "muted" \(#C4BAA7\) on "bg" \(#FFFDF8\) is 1\.\d+:1; it needs 4\.5:1\.$/));
    expect(problems.some((problem) => problem.what === "the caption box's text" && problem.pageType === "quote")).toBe(true);
  });

  it("catches a pairing only one look gets wrong: the kicker in the accent colour on the accent look", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    const accent = theme.looks.accent;
    if (accent === undefined) throw new Error("No accent look.");
    // Without the theme's override that gives the kicker the title's colour there.
    const withoutOverride = { ...theme, looks: { ...theme.looks, accent: { ...accent, layouts: {} } } };
    expect(contrastProblems(withoutOverride, layouts).map((problem) => problem.message)).toEqual([
      'title-accent: the kicker box\'s text in "accent" (#141114) on "bg" (#2F5BFF) is 3.62:1; it needs 4.5:1.',
    ]);
  });

  it("checks code against its own panel, not the page behind it", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    // A dark panel under the default look's dark code text: fine against the pale page, unreadable on the panel.
    const dimPanel = { ...theme, colours: { ...theme.colours, "code-bg": "#2A2529" } };
    expect(contrastProblems(dimPanel, layouts).map((problem) => problem.message)).toContainEqual(
      expect.stringMatching(/^code: the code box's text in "code-text" \(#141114\) on "code-bg" \(#2A2529\) is 1\.\d+:1; it needs 4\.5:1\.$/),
    );
  });

  it("checks text on a panel, a heading, the bullets of each level and a number on its circle, in a slot of the theme's own", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    // A butter panel of the theme's own under title-body's callout, in the title colour: dark
    // ink on the default look, but cream on the dark look, where it cannot be read. A heading and
    // a second level of bullets in the same pale colour, and white numbers on a butter circle.
    const butter = {
      ...theme,
      colours: { ...theme.colours, spark: "#FFD23F" },
      layoutOverrides: {
        ...theme.layoutOverrides,
        "title-body": {
          boxes: {
            callout: {
              background: "spark",
              colour: "title",
              heading: { colour: "spark" },
              bullet: [{ colour: "title" }, { colour: "spark" }],
              number: { shape: "circle" as const, background: "spark", colour: "bg" },
            },
          },
        },
      },
    };
    const found = contrastProblems(butter, layouts)
      .filter((problem) => problem.pageType === "title-body" || problem.pageType === "title-body-dark")
      .map((problem) => `${problem.pageType}: ${problem.what}`);
    expect(found).toEqual([
      "title-body: the callout box's level 2 bullets",
      "title-body: the callout box's headings",
      "title-body: the callout box's numbers",
      "title-body-dark: the callout box's text",
      "title-body-dark: the callout box's bullets",
      "title-body-dark: the callout box's level 2 bullets",
      "title-body-dark: the callout box's headings",
    ]);
  });

  it("checks the label above each block on a stacked sheet against the sheet's own paper", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    const paper = theme.perSet.paper;
    if (paper?.blockLabel === undefined) throw new Error("The paper set has no block label.");
    expect(contrastProblems(theme, layouts, "paper")).toEqual([]);
    // The label put in the rule's colour, a pale line colour that is not meant for words.
    const pale = { ...theme, perSet: { ...theme.perSet, paper: { ...paper, blockLabel: { ...paper.blockLabel, colour: "rule" as const } } } };
    expect(contrastProblems(pale, layouts, "paper").map((problem) => problem.message)).toContainEqual(
      expect.stringMatching(/^Every stacked sheet: the block label in "rule" \(#DFD5BF\) on "bg" \(#FFFDF8\) is 1\.\d+:1; it needs 4\.5:1\.$/),
    );
  });

  it("holds bullets, which are marks and not text, to 3:1", async () => {
    const { theme, layouts } = await readThemeFiles(THEME, LAYOUTS);
    if (theme === undefined) throw new Error("The theme did not read.");
    const dark = theme.looks.dark;
    if (dark === undefined) throw new Error("No dark look.");
    // The dark look's accent made nearly as dark as its background.
    const dim = { ...theme, looks: { ...theme.looks, dark: { ...dark, colours: { ...dark.colours, accent: "#3D373A" } } } };
    const messages = contrastProblems(dim, layouts).map((problem) => problem.message);
    expect(messages.some((message) => message.startsWith("title-body-dark: the body box's bullets") && message.endsWith("it needs 3:1."))).toBe(true);
  });
});
