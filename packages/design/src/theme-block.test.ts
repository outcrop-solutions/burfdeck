// The part of the theme file pnpm theme writes, from the exported tokens.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BEGIN, END, replaceBlock, themeBlock } from "./theme-block.js";
import { readTokens } from "./tokens.js";

const DESIGN_TOKENS = join(import.meta.dirname, "..", "..", "..", "design", "tokens");

/** The lines of one table in the generated text, from its header to the blank line after it. */
async function table(header: string): Promise<string[]> {
  const lines = themeBlock(await readTokens(DESIGN_TOKENS)).split("\n");
  const start = lines.findIndex((line) => line.startsWith(header));
  if (start === -1) throw new Error(`No ${header} in the generated part.`);
  const end = lines.findIndex((line, index) => index > start && (line === "" || line === END));
  return lines.slice(start, end);
}

describe("the theme's part from the tokens", () => {
  it("gives each look's palette, every colour naming its token", async () => {
    expect(await table("[colours]")).toEqual([
      "[colours]",
      'bg = "#FFFDF8"  # neutral.0',
      'title = "#141114"  # neutral.950',
      'body = "#1A171A"  # neutral.900',
      'muted = "#5A5350"  # neutral.600',
      'accent = "#2F5BFF"  # cobalt.500',
      'code-bg = "#F6EEDC"  # neutral.50',
      'code-text = "#141114"  # neutral.950',
      'rule = "#DFD5BF"  # neutral.200',
    ]);
    expect(await table("[look.accent.colours]")).toContain('accent = "#141114"  # neutral.950');
    expect(await table("[look.dark.colours]")).toContain('bg = "#141114"  # neutral.950');
  });

  it("gives a role its font, weight, sizes and line height, with Penpot's letter spacing as a fraction of the size", async () => {
    expect(await table("[role.title]")).toEqual([
      "[role.title]  # type.slide.title",
      'font = "Bricolage Grotesque"',
      "weight = 800",
      "sizes = [64, 56, 48]",
      "line-height = 1.1",
      "tracking = -0.009  # -0.6px at 64px in Penpot",
      'colour = "title"',
      "max-lines = 2",
    ]);
    // Weight 400 and no letter spacing are the defaults, so they are left out.
    expect(await table("[role.body]")).toEqual([
      "[role.body]  # type.slide.body",
      'font = "Atkinson Hyperlegible Next"',
      "sizes = [35, 30, 25]",
      "line-height = 1.35",
      'colour = "body"',
      'bullet = { shape = "square", colour = "accent" }',
    ]);
  });

  it("gives the layouts' own boxes, in capitals where Penpot sets them so", async () => {
    expect(await table("[layout.title.box.kicker]")).toEqual([
      "[layout.title.box.kicker]  # type.slide.override.title.kicker",
      'font = "Atkinson Hyperlegible Next"',
      "weight = 700",
      "sizes = [24]",
      "line-height = 1.2",
      "tracking = 0.079  # 1.9px at 24px in Penpot",
      'case = "upper"',
      'colour = "accent"',
    ]);
    expect(await table("[layout.section.box.title]")).toContain("sizes = [96, 84, 72]");
  });

  it("gives the footer and the presentation set's safe area and gap", async () => {
    expect(await table("[footer]")).toEqual([
      "[footer]  # type.slide.footer",
      'font = "Atkinson Hyperlegible Next"',
      "weight = 500",
      "size = 20",
      'colour = "muted"',
      'rule = "rule"',
      'mark = "backgrounds/deck-mark.svg"',
    ]);
    expect(await table("[set.presentation]")).toEqual([
      "[set.presentation]  # slide.safe.*, slide.gap",
      "safe-area = { top = 96, right = 120, bottom = 120, left = 120 }",
      "gap = 64",
    ]);
  });
});

describe("the code role's panel (issue 199)", () => {
  // Each set's corners come from its own `<set>.radius.code` token: 16 on slides, 8 on paper and
  // the phone. The padding has no token yet, so it is the generator's own (CODE_PADDING).
  it("rounds and pads the panel on slides, from slide.radius.code", async () => {
    expect(await table("[role.code]")).toEqual([
      "[role.code]  # type.slide.code",
      'font = "Atkinson Hyperlegible Mono"',
      "sizes = [28, 25, 22]",
      "line-height = 1.45",
      'colour = "code-text"',
      'background = "code-bg"',
      "padding = 28",
      "radius = 16  # slide.radius.code",
    ]);
  });

  it("gives paper and the phone their own, smaller corners and padding", async () => {
    expect(await table("[set.paper.role.code]")).toEqual(["[set.paper.role.code]  # size.paper.code.*", "sizes = [13, 12, 11]", "padding = 12", "radius = 8  # paper.radius.code"]);
    expect(await table("[set.phone.role.code]")).toEqual(["[set.phone.role.code]  # size.phone.code.*", "sizes = [14, 13, 12]", "padding = 12", "radius = 8  # phone.radius.code"]);
  });

  it("no longer lists radius.code among the tokens not carried over", async () => {
    const block = themeBlock(await readTokens(DESIGN_TOKENS));
    expect(block).not.toContain("radius.code,");
    expect(block).not.toContain("radius.code.");
    expect(block).toContain("slide.radius.figure");
  });
});

describe("the paper set's part", () => {
  it("gives its safe area and gap from the paper.* tokens", async () => {
    expect(await table("[set.paper]")).toEqual([
      "[set.paper]  # paper.safe.*, paper.gap",
      "safe-area = { top = 72, right = 72, bottom = 96, left = 72 }",
      "gap = 24",
    ]);
  });

  it("gives sizes for every role, the footer and the bigger titles, from the size.paper.* tokens", async () => {
    expect(await table("[set.paper.role.body]")).toEqual(["[set.paper.role.body]  # size.paper.body.*", "sizes = [16, 15, 14]"]);
    expect(await table("[set.paper.footer]")).toEqual(["[set.paper.footer]  # size.paper.footer.1", "size = 11"]);
    expect(await table("[set.paper.layout.title.box.title]")).toEqual(["[set.paper.layout.title.box.title]  # size.paper.override.title.title.*", "sizes = [56, 48, 40]"]);
    const block = themeBlock(await readTokens(DESIGN_TOKENS));
    for (const role of ["title", "body", "caption", "quote", "code"]) expect(block).toContain(`[set.paper.role.${role}]`);
  });

  it("gives the label and rule above each stacked block, from type.paper.block-label and paper.block.rule", async () => {
    expect(await table("[set.paper.block-label]")).toEqual([
      "[set.paper.block-label]  # type.paper.block-label, paper.block.rule",
      'font = "Atkinson Hyperlegible Next"',
      "weight = 700",
      "size = 11",
      "tracking = 0.082  # 0.9px at 11px in Penpot",
      'case = "upper"',
      'colour = "muted"',
      'rule = "rule"',
      "rule-width = 1",
    ]);
  });
});

describe("the phone set's part", () => {
  it("gives its safe area, gap and sizes from the phone.* and size.phone.* tokens", async () => {
    expect(await table("[set.phone]")).toEqual(["[set.phone]  # phone.safe.*, phone.gap", "safe-area = { top = 32, right = 20, bottom = 56, left = 20 }", "gap = 16"]);
    expect(await table("[set.phone.role.body]")).toEqual(["[set.phone.role.body]  # size.phone.body.*", "sizes = [17, 16, 15]"]);
    expect(await table("[set.phone.footer]")).toEqual(["[set.phone.footer]  # size.phone.footer.1", "size = 11"]);
    expect(await table("[set.phone.layout.section.box.title]")).toEqual(["[set.phone.layout.section.box.title]  # size.phone.override.section.title.*", "sizes = [34, 30, 26]"]);
  });

  it("has a block label, the line above each page of the phone's scrolling column (issue 136)", async () => {
    const block = themeBlock(await readTokens(DESIGN_TOKENS));
    expect(block).toContain(
      [
        "[set.phone.block-label]  # type.phone.block-label, phone.block.rule",
        'font = "Atkinson Hyperlegible Next"',
        "weight = 700",
        "size = 11",
        "tracking = 0.082  # 0.9px at 11px in Penpot",
        'case = "upper"',
        'colour = "muted"',
        'rule = "rule"',
        "rule-width = 1",
      ].join("\n"),
    );
  });

  it("has no block label for a set without the label's token, as the presentation set", async () => {
    expect(themeBlock(await readTokens(DESIGN_TOKENS))).not.toContain("[set.presentation.block-label]");
  });
});

describe("putting the part into the theme file", () => {
  it("replaces what is between the markers and keeps the rest", () => {
    const file = `name = "x"\n\n${BEGIN}\nold\n${END}\n\n[page-types]\n`;
    expect(replaceBlock(file, `${BEGIN}\nnew\n${END}`)).toBe(`name = "x"\n\n${BEGIN}\nnew\n${END}\n\n[page-types]\n`);
  });

  it("needs both markers, so the author decides where the part goes", () => {
    expect(() => replaceBlock('name = "x"\n', `${BEGIN}\n${END}`)).toThrow(/needs the two marker lines/);
  });
});
