// Keeps docs/file-formats.md honest. That guide is the reference for every field in burfdeck's
// files, and its examples are what people and assistants copy. An example that no longer parses,
// or a theme example that contradicts itself, would teach the wrong thing, and nothing else would
// notice until someone copied it. So every TOML example and every page's front matter in the guide
// is parsed here, and the full theme example is checked against itself.
//
// This file runs in Node, to read the guide from disk. The rest of `format` must not use Node,
// because it also runs in Chromium; eslint.config.js enforces that outside test files.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

const guidePath = join(import.meta.dirname, "../../../docs/file-formats.md");
const guide = readFileSync(guidePath, "utf8");

/** Every fenced code block of the given language, with the line it starts on. */
function blocks(language: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const fence = new RegExp("^```" + language + "\\n([\\s\\S]*?)^```$", "gm");
  for (const match of guide.matchAll(fence)) {
    const line = guide.slice(0, match.index).split("\n").length;
    found.push({ line, text: match[1] ?? "" });
  }
  return found;
}

/** The YAML between a page's opening `---` lines, or undefined if it has none. */
function frontMatter(page: string): string | undefined {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(page);
  return match?.[1];
}

type Table = Record<string, unknown>;
const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value);

describe("docs/file-formats.md", () => {
  it("opens with the question it answers", () => {
    const firstLine = guide.split("\n")[0] ?? "";
    expect(firstLine).toMatch(/^# .+\?$/);
  });

  const tomlBlocks = blocks("toml");
  const pageBlocks = blocks("markdown");

  it("has examples to check", () => {
    expect(tomlBlocks.length).toBeGreaterThan(5);
    expect(pageBlocks.length).toBeGreaterThan(1);
  });

  it.each(tomlBlocks)("TOML example at line $line parses", ({ text }) => {
    expect(() => parseToml(text)).not.toThrow();
  });

  it.each(pageBlocks)("page example at line $line has front matter naming its `type`, and at most `build: true` besides", ({ text }) => {
    const yaml = frontMatter(text);
    expect(yaml, "every page example shows its front matter").toBeDefined();
    const parsed: unknown = parseYaml(yaml ?? "");
    expect(isTable(parsed)).toBe(true);
    const table = parsed as Table;
    expect(Object.keys(table).filter((key) => key !== "build")).toEqual(["type"]);
    if ("build" in table) expect(table.build).toBe(true);
  });

  describe("the complete theme example", () => {
    const themeBlock = tomlBlocks.find(({ text }) => text.startsWith("# themes/burfdeck/theme.toml"));
    const theme = parseToml(themeBlock?.text ?? "") as Table;
    const layouts = theme.layouts as string[];
    const pageTypes = theme["page-types"] as Record<string, { layout: string; look?: string }>;
    const looks = Object.keys((theme.look as Table | undefined) ?? {});
    const fontFamilies = new Set((theme.fonts as { family: string }[]).map((font) => font.family));
    const slots = new Set(Object.keys(theme.colours as Table));

    it("is in the guide", () => {
      expect(themeBlock).toBeDefined();
    });

    it("has a default page type that exists", () => {
      expect(Object.keys(pageTypes)).toContain(theme["default-page-type"]);
    });

    it("builds every page type from a supported layout and an existing look", () => {
      for (const [name, pageType] of Object.entries(pageTypes)) {
        expect(layouts, `page type ${name}`).toContain(pageType.layout);
        if (pageType.look !== undefined) expect(looks, `page type ${name}`).toContain(pageType.look);
      }
    });

    // Walks every table in the theme and collects the fonts and colour slots its styles use, so a
    // style naming an undeclared font or a slot the palette lacks is caught wherever it sits.
    const used = { fonts: new Set<string>(), slots: new Set<string>() };
    const colourKeys = new Set(["colour", "background", "rule"]);
    const walk = (table: Table, path: string): void => {
      for (const [key, value] of Object.entries(table)) {
        if (key === "colours") continue; // a palette defines slots rather than using them
        if (key === "font" && typeof value === "string") used.fonts.add(value);
        if (colourKeys.has(key) && typeof value === "string" && !value.endsWith(".svg")) used.slots.add(value);
        if (isTable(value)) walk(value, `${path}.${key}`);
      }
    };
    walk(theme, "theme");

    it("declares every font its styles use", () => {
      for (const font of used.fonts) expect(fontFamilies, font).toContain(font);
    });

    it("uses only colour slots its palette has", () => {
      for (const slot of used.slots) expect(slots, slot).toContain(slot);
    });

    it("gives every look a palette with only known slots", () => {
      for (const look of looks) {
        const colours = ((theme.look as Table)[look] as Table).colours as Table | undefined;
        for (const slot of Object.keys(colours ?? {})) expect(slots, `look ${look}`).toContain(slot);
      }
    });
  });
});
