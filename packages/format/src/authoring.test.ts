// Keeps docs/authoring.md honest. That guide teaches people and AI assistants how to write a deck,
// and the assistant tools hand it to every assistant that asks (read_guide, in packages/mcp). Its
// examples are what they copy, so an example burfdeck no longer reads, or a table of page types
// the theme no longer has, would teach every assistant the same mistake, and nothing else would
// notice. So every example in the guide is read here as burfdeck reads it: each page is checked
// against the sample project's burfdeck theme and layouts, in each of its three layout sets, and
// must have nothing to warn about; each deck.toml and demo.toml must read with no problems.
//
// The README's test (readme.test.ts) and the file-formats guide's (file-formats.test.ts) do the
// same for those two documents. This file runs in Node, to read the files; the rest of `format`
// must not (eslint.config.js).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { describe, expect, it } from "vitest";
import { checkPage } from "./checks.js";
import { readDemo } from "./demo.js";
import { readDeck, readLayout, readTheme, type Layout } from "./files.js";
import { readPage } from "./page.js";

const ROOT = join(import.meta.dirname, "../../..");
const guide = readFileSync(join(ROOT, "docs/authoring.md"), "utf8");
const fileFormats = readFileSync(join(ROOT, "docs/file-formats.md"), "utf8");
const theme = readTheme(readFileSync(join(ROOT, "examples/themes/burfdeck/theme.toml"), "utf8"), "themes/burfdeck/theme.toml").value;

/** Every fenced code block of the given language, with the line it starts on. */
function blocks(language: string): { line: number; text: string }[] {
  const fence = new RegExp("^```" + language + "\\n([\\s\\S]*?)^```$", "gm");
  return [...guide.matchAll(fence)].map((match) => ({ line: guide.slice(0, match.index).split("\n").length, text: match[1] ?? "" }));
}

/** A layout set of the sample, every layout read. */
function layoutsOf(set: string): Record<string, Layout> {
  const folder = join(ROOT, "examples/layouts", set);
  const layouts: Record<string, Layout> = {};
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".toml") && name !== "set.toml")) {
    const name = file.replace(/\.toml$/, "");
    const layout = readLayout(readFileSync(join(folder, file), "utf8"), file, name).value;
    if (layout !== undefined) layouts[name] = layout;
  }
  return layouts;
}

/** The text of the guide's section under the `## ` heading `heading`, up to the next one. */
function section(heading: string): string {
  const start = guide.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const next = guide.indexOf("\n## ", start + 1);
  return guide.slice(start, next === -1 ? undefined : next);
}

const pages = blocks("markdown");
const toml = blocks("toml");
/** Each TOML example names its file on its first line, as `# pond-life/deck.toml`. */
const fileOf = (text: string): string => /^# (\S+)\n/.exec(text)?.[1] ?? "";
const decks = toml.filter(({ text }) => fileOf(text).endsWith("/deck.toml"));
const demos = toml.filter(({ text }) => fileOf(text).endsWith("/demo.toml"));
/** The demos the guide's examples have, by folder name, so a page's `::: demo` can name them. */
const demoNames = demos.map(({ text }) => /\/demos\/([a-z0-9-]+)\/demo\.toml$/.exec(fileOf(text))?.[1] ?? "");

describe("docs/authoring.md", () => {
  it("opens with the question it answers", () => {
    expect(guide.split("\n")[0]).toMatch(/^# .+\?$/);
  });

  it("has examples of pages, a deck file and a demo to check", () => {
    expect(pages.length).toBeGreaterThan(8);
    expect(decks.length).toBeGreaterThan(0);
    expect(demos.length).toBeGreaterThan(0);
    expect(theme).toBeDefined();
  });

  it.each(toml)("TOML example at line $line names its file, and burfdeck reads it with no problems", ({ text }) => {
    const file = fileOf(text);
    expect(file, "the first line names the file, as `# pond-life/deck.toml`").not.toBe("");
    if (file.endsWith("/deck.toml")) expect(readDeck(text, file).problems).toEqual([]);
    else if (file.endsWith("/demo.toml")) expect(readDemo(text, file).problems).toEqual([]);
    else expect(() => parseToml(text)).not.toThrow();
  });

  it.each(["presentation", "paper", "phone"])("has page examples with nothing to warn about in the %s set", (set) => {
    const layouts = layoutsOf(set);
    for (const { line, text } of pages) {
      const found = checkPage(readPage(text), { ...(theme === undefined ? {} : { theme }), set, layouts, demos: demoNames });
      expect(found.map((warning) => `${warning.line}: ${warning.message}`), `the page at line ${line}`).toEqual([]);
    }
  });

  it("names every page type of the burfdeck theme in its table, and only those", () => {
    const table = section("Pages and page types");
    const named = [...table.matchAll(/^\| (`[a-z0-9-]+`(?:, `[a-z0-9-]+`)*) \|/gm)].flatMap((row) => [...(row[1] ?? "").matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1]));
    expect(named.sort()).toEqual(Object.keys(theme?.pageTypes ?? {}).sort());
    expect(table).toContain(`has ${named.length},`);
  });

  it("gives each presentation layout's boxes as its file has them, the one that flows in bold", () => {
    const layouts = layoutsOf("presentation");
    const rows = [...section("Boxes").matchAll(/^\| `([a-z0-9-]+)` \| (.+) \|$/gm)];
    expect(rows.map((row) => row[1]).sort()).toEqual(Object.keys(layouts).sort());
    for (const row of rows) {
      const layout = layouts[row[1] ?? ""];
      const named = [...(row[2] ?? "").matchAll(/(\*\*)?`([a-z0-9-]+)`/g)].map((match) => ({ box: match[2] ?? "", bold: match[1] !== undefined }));
      expect(named.map((each) => each.box).sort(), row[1]).toEqual(Object.keys(layout?.boxes ?? {}).sort());
      for (const { box, bold } of named) expect(bold, `${row[1]}'s ${box}`).toBe(layout?.boxes[box]?.flows === true);
    }
  });

  it("points only at sections file-formats.md has", () => {
    const pointers = [...guide.matchAll(/\[file-formats\.md\]\(file-formats\.md\),\s+section (\d+)/g)].map((match) => match[1]);
    expect(pointers.length).toBeGreaterThan(5);
    for (const number of pointers) expect(fileFormats).toMatch(new RegExp(`^## ${number}\\. `, "m"));
  });
});
