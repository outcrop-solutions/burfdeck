// Keeps the README's first deck working (issue 64). A newcomer copies its deck file and its two
// pages into the sample project, as the README says, and opens them; if the README drifts from
// what burfdeck reads, their first deck shows warnings, or does not open at all, and they have no
// way to know whether they or the guide got it wrong. So the examples are read from the README
// itself and checked against the sample's real theme and layouts, in each of its three sets.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPage } from "./checks.js";
import { readDeck, readLayout, readTheme, type Layout } from "./files.js";
import { readPage } from "./page.js";

const ROOT = join(import.meta.dirname, "../../..");
const readme = readFileSync(join(ROOT, "README.md"), "utf8");

/** The deck file: the toml block whose first line names `my-talk/deck.toml`. */
const deckText = /```toml\n(# my-talk\/deck\.toml\n[\s\S]*?)```/.exec(readme)?.[1];
/** Each page: a markdown block straight after a line naming `my-talk/pages/<name>.md`. */
const pages = Object.fromEntries([...readme.matchAll(/`my-talk\/pages\/([a-z0-9-]+)\.md`:\n\n```markdown\n([\s\S]*?)```/g)].map((match) => [match[1] ?? "", match[2] ?? ""]));

const theme = readTheme(readFileSync(join(ROOT, "examples/themes/burfdeck/theme.toml"), "utf8"), "themes/burfdeck/theme.toml").value;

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

describe("the README's first deck", () => {
  it("is found in the README: a deck file and two pages", () => {
    expect(deckText).toBeDefined();
    expect(Object.keys(pages).sort()).toEqual(["title", "why"]);
  });

  it("reads with no problems, in the burfdeck theme, and lists exactly its pages", () => {
    const deck = readDeck(deckText ?? "", "my-talk/deck.toml");
    expect(deck.problems).toEqual([]);
    expect(deck.value?.theme).toBe("burfdeck");
    expect(deck.value?.pages).toEqual(Object.keys(pages));
  });

  it.each(["presentation", "paper", "phone"])("has pages with nothing to warn about in the %s set", (set) => {
    expect(theme).toBeDefined();
    const layouts = layoutsOf(set);
    for (const [name, text] of Object.entries(pages)) {
      const found = checkPage(readPage(text), { ...(theme === undefined ? {} : { theme }), set, layouts });
      expect(found.map((warning) => `${warning.line}: ${warning.message}`), name).toEqual([]);
    }
  });

  it("names a page type for each page that the theme has", () => {
    for (const text of Object.values(pages)) {
      const type = /^type: ([a-z0-9-]+)$/m.exec(text)?.[1] ?? "";
      expect(Object.keys(theme?.pageTypes ?? {})).toContain(type);
    }
  });
});

describe("the README's list of page types", () => {
  it("names every page type of the burfdeck theme, and only those", () => {
    const paragraph = /The burfdeck theme has (\d+) page types: ([\s\S]*?)\. A page without a type is\s+`([a-z-]+)`/.exec(readme);
    const named = [...(paragraph?.[2] ?? "").matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1]);
    expect(named.sort()).toEqual(Object.keys(theme?.pageTypes ?? {}).sort());
    expect(Number(paragraph?.[1])).toBe(named.length);
    expect(paragraph?.[3]).toBe(theme?.defaultPageType);
  });
});
