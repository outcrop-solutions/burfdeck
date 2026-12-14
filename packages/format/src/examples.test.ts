// Keeps the sample project in examples/ consistent with itself until `format` can read decks
// properly (issue 8). The sample lecture is what the engine is judged on in milestone M1 and what
// the picture tests will render, so a page missing from its deck file, a stray page file, or a
// page carrying settings it must not have would quietly change what those tests see.
//
// This runs in Node, to read the files; the rest of `format` must not (see eslint.config.js).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { readLayout, readLayoutSet } from "./files.js";

const examples = join(import.meta.dirname, "../../../examples");
const decks = readdirSync(examples, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(examples, entry.name, "deck.toml")))
  .map((entry) => entry.name);

describe("the sample project", () => {
  it("has at least one deck", () => {
    expect(decks.length).toBeGreaterThan(0);
  });

  describe.each(decks)("deck %s", (deck) => {
    const folder = join(examples, deck);
    const file = parseToml(readFileSync(join(folder, "deck.toml"), "utf8")) as {
      title?: unknown;
      theme?: unknown;
      pages?: unknown;
    };
    const listed = Array.isArray(file.pages) ? (file.pages as string[]) : [];
    const onDisk = readdirSync(join(folder, "pages"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -".md".length));

    it("names a title, a theme and its pages", () => {
      expect(typeof file.title).toBe("string");
      expect(typeof file.theme).toBe("string");
      expect(listed.length).toBeGreaterThan(0);
    });

    it("lists every page once, and every listed page exists", () => {
      expect(new Set(listed).size).toBe(listed.length);
      expect([...listed].sort()).toEqual([...onDisk].sort());
    });

    it.each(onDisk)("page %s has front matter naming only `type` (and `build`), and one title", (page) => {
      const text = readFileSync(join(folder, "pages", `${page}.md`), "utf8");
      const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
      if (front) {
        const parsed = parseYaml(front[1] ?? "") as Record<string, unknown>;
        // `type`, and `build: true` on a page whose bullets come in one at a time.
        expect(Object.keys(parsed).filter((key) => key !== "build")).toEqual(["type"]);
      }
      const body = front ? text.slice(front[0].length) : text;
      const outsideCode = body.replace(/^```[\s\S]*?^```$/gm, "");
      expect(outsideCode.match(/^# /gm)?.length).toBe(1);
    });
  });
});

// The layout sets in examples/layouts/: every file reads with no problems, and the presentation
// set has the eight starter layouts the design names (summary, section 6), with the box names the
// Penpot spec cards give them. A layout's `continues-as` must be another layout of the same set,
// or a spilled page would have nothing to continue in.
const layoutsFolder = join(examples, "layouts");
const sets = existsSync(layoutsFolder)
  ? readdirSync(layoutsFolder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  : [];

describe("the sample project's layout sets", () => {
  it("include the presentation set", () => {
    expect(sets).toContain("presentation");
  });

  describe.each(sets)("set %s", (set) => {
    const folder = join(layoutsFolder, set);
    const names = readdirSync(folder)
      .filter((name) => name.endsWith(".toml") && name !== "set.toml")
      .map((name) => name.slice(0, -".toml".length));
    const layouts = names.map((layoutName) => {
      const file = join(folder, `${layoutName}.toml`);
      return { layoutName, read: readLayout(readFileSync(file, "utf8"), file, layoutName) };
    });

    it("has a set.toml that reads with no problems", () => {
      const file = join(folder, "set.toml");
      expect(readLayoutSet(readFileSync(file, "utf8"), file).problems).toEqual([]);
    });

    it.each(names)("layout %s reads with no problems", (layoutName) => {
      expect(layouts.find((layout) => layout.layoutName === layoutName)?.read.problems).toEqual([]);
    });

    it("continues only into layouts of the same set", () => {
      for (const { read } of layouts) {
        for (const box of Object.values(read.value?.boxes ?? {})) {
          if (box.continuesAs !== undefined) expect(names).toContain(box.continuesAs);
        }
      }
    });
  });

  it("stacks the paper set's pages, with only the cover, part openers and full pictures on sheets of their own", () => {
    const folder = join(layoutsFolder, "paper");
    const setFile = join(folder, "set.toml");
    expect(readLayoutSet(readFileSync(setFile, "utf8"), setFile).value?.stack).toBe(true);
    const whole = readdirSync(folder)
      .filter((name) => name.endsWith(".toml") && name !== "set.toml")
      .map((name) => name.slice(0, -".toml".length))
      .filter((layoutName) => {
        const file = join(folder, `${layoutName}.toml`);
        return readLayout(readFileSync(file, "utf8"), file, layoutName).value?.wholeSheet === true;
      })
      .sort();
    // Quote stacks with the pages around it; why is in quote.toml.
    expect(whole).toEqual(["full-image", "section", "title"]);
  });

  it("has the eight starter layouts in the presentation set, with their boxes", () => {
    const folder = join(layoutsFolder, "presentation");
    const boxes = (layoutName: string): string[] => {
      const file = join(folder, `${layoutName}.toml`);
      return Object.keys(readLayout(readFileSync(file, "utf8"), file, layoutName).value?.boxes ?? {}).sort();
    };
    expect({
      title: boxes("title"),
      section: boxes("section"),
      "title-body": boxes("title-body"),
      "two-columns": boxes("two-columns"),
      "text-image": boxes("text-image"),
      "full-image": boxes("full-image"),
      quote: boxes("quote"),
      code: boxes("code"),
    }).toEqual({
      title: ["kicker", "subtitle", "title"],
      section: ["kicker", "title"],
      "title-body": ["body", "callout", "curious", "title"],
      "two-columns": ["body", "title"],
      "text-image": ["body", "caption", "figure", "title"],
      "full-image": ["caption", "figure"],
      quote: ["caption", "quote"],
      code: ["code", "title"],
    });
  });
});
