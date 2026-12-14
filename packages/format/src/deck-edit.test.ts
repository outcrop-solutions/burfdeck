import { describe, expect, it } from "vitest";
import { addPageLine, isPageName, newPageText } from "./deck-edit.js";

const DECK = `# The lecture of 4 December.
title = "Cell Biology 1"
theme = "burfdeck"

pages = [
  "title",        # the cards
  "why-membranes",
  # "draft-idea",
  "bilayer",
]
`;

/** The lines of `after` that are not in `before`, and the other way round. */
function changed(before: string, after: string): { added: string[]; removed: string[] } {
  const old = before.split("\n");
  const now = after.split("\n");
  return { added: now.filter((line) => !old.includes(line)), removed: old.filter((line) => !now.includes(line)) };
}

describe("adding a page to deck.toml", () => {
  it("adds one line after the page it follows, indented the same, and changes nothing else", () => {
    const result = addPageLine(DECK, "osmosis", "why-membranes");
    if (!("text" in result)) throw new Error(result.problem);
    expect(changed(DECK, result.text)).toEqual({ added: ['  "osmosis",'], removed: [] });
    expect(result.text).toContain('  "why-membranes",\n  "osmosis",\n  # "draft-idea",');
  });

  it("keeps a comment on the line it follows, and steps over pages commented out", () => {
    const result = addPageLine(DECK, "osmosis", "title");
    if (!("text" in result)) throw new Error(result.problem);
    expect(result.text).toContain('  "title",        # the cards\n  "osmosis",\n');
  });

  it("adds a comma to the last page when it has none, as TOML needs between two", () => {
    const deck = 'title = "T"\ntheme = "burfdeck"\npages = [\n    "one",\n    "two"\n]\n';
    const result = addPageLine(deck, "three", "two");
    if (!("text" in result)) throw new Error(result.problem);
    expect(result.text).toBe('title = "T"\ntheme = "burfdeck"\npages = [\n    "one",\n    "two",\n    "three",\n]\n');
  });

  it("adds at the end when there is no page to follow, or it is not listed", () => {
    for (const after of [undefined, "not-listed"]) {
      const result = addPageLine(DECK, "osmosis", after);
      if (!("text" in result)) throw new Error(result.problem);
      expect(result.text).toContain('  "bilayer",\n  "osmosis",\n]');
    }
  });

  it("adds within the line to a list written on one line", () => {
    const deck = 'title = "T"\ntheme = "burfdeck"\npages = ["one", "two"] # in order\n';
    const middle = addPageLine(deck, "new", "one");
    const end = addPageLine(deck, "new", "two");
    if (!("text" in middle) || !("text" in end)) throw new Error("Refused.");
    expect(middle.text).toBe('title = "T"\ntheme = "burfdeck"\npages = ["one", "new", "two"] # in order\n');
    expect(end.text).toBe('title = "T"\ntheme = "burfdeck"\npages = ["one", "two", "new"] # in order\n');
  });

  it("refuses a list laid out in a way it cannot add to without changing other lines", () => {
    // Two pages on one line: a line after it would put the new page after both.
    const deck = 'title = "T"\ntheme = "burfdeck"\npages = [\n  "one", "two",\n  "three",\n]\n';
    expect(addPageLine(deck, "new", "one")).toEqual({ problem: expect.stringContaining("without changing other lines") as unknown });
  });

  it("refuses a name that cannot be a page's, a page already listed, and a deck file that does not read", () => {
    expect(addPageLine(DECK, "Cell Membranes", "title")).toEqual({ problem: expect.stringContaining("lower case letters and digits") as unknown });
    expect(addPageLine(DECK, "bilayer", "title")).toEqual({ problem: '"bilayer" is already a page of this deck.' });
    expect(addPageLine("pages = [", "new", undefined)).toEqual({ problem: expect.stringContaining("could not be read") as unknown });
  });
});

describe("a new page", () => {
  it("names the theme's default page type, and has a title made from its name", () => {
    expect(newPageText("cell-membranes", "title-body")).toBe("---\ntype: title-body\n---\n# Cell membranes\n");
    expect(newPageText("osmosis")).toBe("# Osmosis\n");
  });

  it("knows a page's name when it sees one", () => {
    expect(["osmosis", "week-3", "a1"].map(isPageName)).toEqual([true, true, true]);
    expect(["Osmosis", "two words", "-x", "x-", "a--b", ""].map(isPageName)).toEqual([false, false, false, false, false, false]);
  });
});
