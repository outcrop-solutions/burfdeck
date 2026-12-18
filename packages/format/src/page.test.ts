import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RootContent } from "mdast";
import { describe, expect, it } from "vitest";
import { boxMarkdown, readPage, type Item } from "./index.js";

/** Joins lines into a page, so each test's page reads like a file with known line numbers. */
const page = (...lines: string[]): string => lines.join("\n") + "\n";
const kinds = (items: Item[]): string[] => items.map((item) => item.kind);

describe("rule 1: the first # heading is the title", () => {
  it("takes the first # heading as the title, not as body", () => {
    const read = readPage(page("# Why cells need membranes", "", "- Keeps the inside in"));
    expect(read.title?.text).toBe("Why cells need membranes");
    expect(read.title?.line).toBe(1);
    expect(kinds(read.body)).toEqual(["bullet"]);
  });

  it("keeps the title's emphasis, and gives its plain text", () => {
    const read = readPage(page("# How a model gets *hands*: `tool calling`"));
    expect(read.title?.text).toBe("How a model gets hands: tool calling");
    expect(read.title?.content.map((node) => node.type)).toEqual(["text", "emphasis", "text", "inlineCode"]);
  });

  it("leaves a second # heading in the body, for the checks to warn about", () => {
    const read = readPage(page("# First", "", "# Second"));
    expect(read.title?.text).toBe("First");
    expect(kinds(read.body)).toEqual(["heading"]);
  });

  it("does not take a # heading inside a box as the title", () => {
    const read = readPage(page("::: caption", "# Not the title", ":::", "", "# The title"));
    expect(read.title?.text).toBe("The title");
    expect(kinds(read.boxes.caption?.items ?? [])).toEqual(["heading"]);
  });

  it("allows a page with no title", () => {
    expect(readPage(page("- Just a point")).title).toBeUndefined();
  });
});

describe("a title over two lines: a # line ending in \\", () => {
  it("breaks the title where the backslash is, and reads the next line as the title, not the body", () => {
    const read = readPage(page("# Breaking Down \\", "the Work", "", "- One"));
    expect(read.title?.content.map((node) => node.type)).toEqual(["text", "break", "text"]);
    expect(read.title?.line).toBe(1);
    expect(kinds(read.body)).toEqual(["bullet"]);
    expect(read.body[0]?.line).toBe(4);
  });

  it("gives the title's plain text with a space where it breaks, and no backslash", () => {
    expect(readPage(page("# Breaking Down \\", "the Work")).title?.text).toBe("Breaking Down the Work");
    expect(readPage(page("# Breaking Down\\", "the Work")).title?.text).toBe("Breaking Down the Work");
  });

  it("carries on over more lines while each ends in a backslash, keeping emphasis", () => {
    const read = readPage(page("# One \\", "*two* \\", "three", "Body text"));
    expect(read.title?.text).toBe("One two three");
    expect(read.title?.content.filter((node) => node.type === "break")).toHaveLength(2);
    expect(read.title?.content.some((node) => node.type === "emphasis")).toBe(true);
    // The line after the last line of the title is the body's, even with no blank line between.
    expect(kinds(read.body)).toEqual(["paragraph"]);
    expect(read.body[0]?.line).toBe(4);
  });

  it("works after front matter, counting the file's lines", () => {
    const read = readPage(page("---", "type: section", "---", "# Part Two: \\", "Breaking Down the Work", "", "Body"));
    expect(read.title).toMatchObject({ text: "Part Two: Breaking Down the Work", line: 4 });
    expect(read.body[0]?.line).toBe(7);
  });

  it("leaves a title alone when its backslash is escaped, or nothing follows it", () => {
    expect(readPage(page("# A path: C:\\\\", "Body")).title?.text).toBe("A path: C:\\");
    expect(readPage(page("# Ends in \\", "", "Body")).title?.text).toBe("Ends in \\");
  });

  it("does not take a list on the next line into the title", () => {
    const read = readPage(page("# Points \\", "- One"));
    expect(read.title?.text).toBe("Points \\");
    expect(kinds(read.body)).toEqual(["bullet"]);
  });

  it("gives a title written as text over `===` with a break a space in its plain text too", () => {
    expect(readPage(page("Breaking Down\\", "the Work", "===")).title?.text).toBe("Breaking Down the Work");
  });
});

describe("rule 2: ::: name to ::: puts content in that box", () => {
  it("reads a box written with a space, as Pandoc and burfdeck write it", () => {
    const read = readPage(page("# Title", "", "::: figure", "![A cell](cell.svg)", ":::"));
    expect(kinds(read.boxes.figure?.items ?? [])).toEqual(["picture"]);
    expect(read.body).toEqual([]);
  });

  it("reads a box written without the space too", () => {
    const read = readPage(page(":::caption", "Figure 2.", ":::"));
    expect(kinds(read.boxes.caption?.items ?? [])).toEqual(["paragraph"]);
  });

  it("keeps both blocks of a box named twice, in order", () => {
    const read = readPage(page("::: caption", "One", ":::", "", "::: caption", "Two", ":::"));
    expect(read.boxes.caption?.items.map((item) => item.line)).toEqual([2, 6]);
  });

  it("does not open a box for ::: inside a code block", () => {
    const read = readPage(page("```", "::: figure", "```"));
    expect(read.boxes).toEqual({});
    expect(kinds(read.body)).toEqual(["code"]);
  });

  it("reports a box that is never closed, and still reads its content", () => {
    const read = readPage(page("# Title", "", "::: figure", "![A cell](cell.svg)"));
    expect(read.problems).toEqual([expect.objectContaining({ code: "box-not-closed", line: 3 })]);
    expect(kinds(read.boxes.figure?.items ?? [])).toEqual(["picture"]);
  });

  it("reports a box opened inside another, since boxes do not nest", () => {
    const read = readPage(page("::: figure", "x", "::: caption", "y", ":::"));
    expect(read.problems).toEqual([expect.objectContaining({ code: "box-not-closed", line: 1 })]);
  });
});

describe("rule 3: everything outside a box goes to the body", () => {
  it("collects the body from before, between and after boxes, in order", () => {
    const read = readPage(page("Before", "", "::: caption", "Inside", ":::", "", "After"));
    expect(read.body.map((item) => item.line)).toEqual([1, 7]);
  });

  it("reads each kind of item", () => {
    const read = readPage(
      page(
        "## A sub-heading",
        "",
        "A paragraph.",
        "",
        "| a | b |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "```js",
        "run();",
        "```",
        "",
        "![A picture](p.svg)",
        "",
        "> A quote",
      ),
    );
    expect(kinds(read.body)).toEqual(["heading", "paragraph", "table", "code", "picture", "quote"]);
  });

  it("makes each bullet its own item, sub-bullets pointing at their parent", () => {
    const read = readPage(page("- One", "  - One A", "  - One B", "- Two"));
    expect(read.body.map(({ kind, depth, parent }) => ({ kind, depth, parent }))).toEqual([
      { kind: "bullet", depth: 1, parent: undefined },
      { kind: "bullet", depth: 2, parent: 0 },
      { kind: "bullet", depth: 2, parent: 0 },
      { kind: "bullet", depth: 1, parent: undefined },
    ]);
    // A bullet's own content leaves out its sub-bullets, which are items of their own.
    expect(read.body[0]?.content.map((node) => node.type)).toEqual(["paragraph"]);
  });

  it("numbers the bullets of a numbered list", () => {
    const read = readPage(page("3. Three", "4. Four"));
    expect(read.body.map((item) => item.number)).toEqual([3, 4]);
  });

  it("keeps a heading, and a line leading into a list, with what follows", () => {
    const read = readPage(page("## Heading", "", "Three reasons:", "", "- One", "", "Closing words."));
    expect(read.body.map((item) => item.keepWithNext)).toEqual([true, true, false, false]);
  });

  it("treats a paragraph with a picture and words as a paragraph, not a picture", () => {
    expect(kinds(readPage(page("See ![this](p.svg) here.")).body)).toEqual(["paragraph"]);
  });
});

describe("pictures and links written by reference (issue 107)", () => {
  /** Every node in an item's content, depth first. */
  const nodesOf = (item: Item | undefined): RootContent[] => {
    const found: RootContent[] = [];
    const walk = (node: RootContent): void => {
      found.push(node);
      if ("children" in node) for (const child of node.children as RootContent[]) walk(child);
    };
    for (const node of item?.content ?? []) walk(node);
    return found;
  };

  it("reads a picture written by reference as a picture, wherever its definition is in the part", () => {
    const read = readPage(page("# Results", "", "![The chart][1]", "", "- A point", "", '[1]: images/chart.png "Growth"'));
    expect(kinds(read.body)).toEqual(["picture", "bullet"]);
    const picture = nodesOf(read.body[0]).find((node) => node.type === "image");
    expect(picture).toMatchObject({ type: "image", url: "images/chart.png", alt: "The chart", title: "Growth" });
    // The reference's own line, so a warning about the picture points at it, not at its definition.
    expect(picture?.position?.start.line).toBe(3);
    expect(nodesOf(read.body[0]).some((node) => node.type === "imageReference")).toBe(false);
  });

  it("reads the collapsed and shortcut forms, and a definition that comes first", () => {
    const read = readPage(page("[chart]: images/chart.png", "", "![chart][]", "", "![chart]"));
    expect(kinds(read.body)).toEqual(["picture", "picture"]);
    expect(read.body.map((item) => nodesOf(item).find((node) => node.type === "image"))).toMatchObject([{ url: "images/chart.png" }, { url: "images/chart.png" }]);
  });

  it("reads a link written by reference as a link, keeping its words", () => {
    const read = readPage(page("- See [the spec][mcp] for more", "", "[MCP]: https://modelcontextprotocol.io"));
    const link = nodesOf(read.body[0]).find((node) => node.type === "link");
    expect(link).toMatchObject({ type: "link", url: "https://modelcontextprotocol.io" });
    expect(link !== undefined && "children" in link ? link.children : []).toMatchObject([{ type: "text", value: "the spec" }]);
  });

  it("reads one inside a box, from the box's own definition, but not from the body's", () => {
    const read = readPage(page("[1]: images/body.png", "", "::: figure", "![Mine][2]", "", "[2]: images/box.png", ":::", "", "::: caption", "![Not mine][1]", ":::"));
    expect(kinds(read.boxes.figure?.items ?? [])).toEqual(["picture"]);
    expect(nodesOf(read.boxes.figure?.items[0]).find((node) => node.type === "image")).toMatchObject({ url: "images/box.png" });
    // Each part is read on its own, so the body's [1] means nothing in the caption: plain text.
    expect(kinds(read.boxes.caption?.items ?? [])).toEqual(["paragraph"]);
    expect(nodesOf(read.boxes.caption?.items[0]).some((node) => node.type === "image")).toBe(false);
  });
});

describe("rule 4: --- on a line of its own forces a new screen", () => {
  it("reads --- between blank lines as a break", () => {
    const read = readPage(page("- One", "", "---", "", "- Two"));
    expect(kinds(read.body)).toEqual(["bullet", "break", "bullet"]);
    expect(read.body[1]?.line).toBe(3);
  });

  it("reads --- straight under a line of text as that text, then a break", () => {
    // In markdown this is a heading; a burfdeck author means a line and then a new screen.
    const read = readPage(page("Some text", "---", "", "More"));
    expect(kinds(read.body)).toEqual(["paragraph", "break", "paragraph"]);
    expect(read.body[1]?.line).toBe(2);
  });

  it("does not break on --- inside a code block", () => {
    expect(kinds(readPage(page("```", "---", "```")).body)).toEqual(["code"]);
  });
});

describe("rule 5: ::: notes is speaker notes", () => {
  it("keeps notes as the box named notes, out of the body", () => {
    const read = readPage(page("# Title", "", "::: notes", "Ask who remembers osmosis.", ":::"));
    expect(kinds(read.boxes.notes?.items ?? [])).toEqual(["paragraph"]);
    expect(read.body).toEqual([]);
  });
});

describe("a box's markdown as written (boxMarkdown)", () => {
  const markdownOf = (text: string, box: string): string => boxMarkdown(readPage(text), text, box);

  it("gives a box's lines as written, marks and all", () => {
    const text = page("# Title", "", "::: notes", "**Ask:** who remembers *osmosis*?", ":::");
    expect(markdownOf(text, "notes")).toBe("**Ask:** who remembers *osmosis*?");
  });

  it("keeps a list as written: its bullet marks, numbers and sub-bullets' indents", () => {
    const text = page("::: notes", "* First", "  * Under it", "* Second", "", "3. Third", "4. Fourth", ":::");
    expect(markdownOf(text, "notes")).toBe(["* First", "  * Under it", "* Second", "", "3. Third", "4. Fourth"].join("\n"));
  });

  it("separates paragraphs by one blank line, however many the author left", () => {
    const text = page("::: cues", "Next: the demo.", "", "", "", "Check the time.", ":::");
    expect(markdownOf(text, "cues")).toBe("Next: the demo.\n\nCheck the time.");
  });

  it("keeps a code block whole, with its fences", () => {
    const text = page("::: notes", "Type:", "", "```sh", "git log --oneline", "```", ":::");
    expect(markdownOf(text, "notes")).toBe(["Type:", "", "```sh", "git log --oneline", "```"].join("\n"));
  });

  it("gives both blocks of a box named twice, in order, and nothing of the page between", () => {
    const text = page("::: notes", "One", ":::", "", "Body text", "", "::: notes", "Two", ":::");
    expect(markdownOf(text, "notes")).toBe("One\n\nTwo");
  });

  it("reads lines after front matter at their place in the file", () => {
    const text = page("---", "type: text-dark", "---", "# Title", "", "::: notes", "A note", ":::");
    expect(markdownOf(text, "notes")).toBe("A note");
  });

  it("gives nothing for a box the page does not have, or one with nothing in it", () => {
    const text = page("# Title", "", "::: cues", "", ":::");
    expect(markdownOf(text, "notes")).toBe("");
    expect(markdownOf(text, "cues")).toBe("");
  });

  it("reads Windows line endings", () => {
    const text = "# Title\r\n\r\n::: notes\r\nOne\r\n\r\nTwo\r\n:::\r\n";
    expect(markdownOf(text, "notes")).toBe("One\n\nTwo");
  });
});

describe("the front matter", () => {
  it("reads the page type", () => {
    expect(readPage(page("---", "type: text-image-dark", "---", "# Title")).type).toBe("text-image-dark");
  });

  it("keeps every field as read, for the checks to warn about", () => {
    const read = readPage(page("---", "type: quote-dark", "font-size: 40", "---"));
    expect(read.frontMatter).toEqual({ type: "quote-dark", "font-size": 40 });
  });

  it("allows a page with no front matter", () => {
    const read = readPage(page("# Title"));
    expect(read.type).toBeUndefined();
    expect(read.frontMatter).toEqual({});
  });

  it("reports front matter that is not valid YAML, at its line in the file", () => {
    const read = readPage(page("---", "type: ok", "bad: [unclosed", "---", "# Title"));
    expect(read.problems).toEqual([expect.objectContaining({ code: "front-matter-invalid" })]);
    expect(read.problems[0]?.line).toBeGreaterThanOrEqual(2);
    expect(read.title?.text).toBe("Title");
  });
});

describe("line numbers are the file's own", () => {
  it("counts lines after the front matter from the top of the file", () => {
    const read = readPage(page("---", "type: title-body", "---", "# Title", "", "- One"));
    expect(read.title?.line).toBe(4);
    expect(read.body[0]?.line).toBe(6);
  });

  it("counts lines inside a box from the top of the file", () => {
    const read = readPage(page("# Title", "", "::: notes", "First note", "", "Second note", ":::"));
    expect(read.boxes.notes?.line).toBe(3);
    expect(read.boxes.notes?.items.map((item) => item.line)).toEqual([4, 6]);
  });

  it("gives a bullet's own last line, not its sub-bullets'", () => {
    const read = readPage(page("- One", "  continued", "  - One A"));
    expect(read.body[0]).toMatchObject({ line: 1, endLine: 2 });
    expect(read.body[1]).toMatchObject({ line: 3, endLine: 3 });
  });
});

describe("the sample lecture", () => {
  const pages = join(import.meta.dirname, "../../../examples/mcp-lecture/pages");
  const files = readdirSync(pages).filter((name) => name.endsWith(".md"));

  it.each(files)("%s reads with no problems and one title", (file) => {
    const read = readPage(readFileSync(join(pages, file), "utf8"));
    expect(read.problems).toEqual([]);
    expect(read.title?.text).toMatch(/\S/);
    expect(read.body.every((item) => item.line > 0)).toBe(true);
  });
});
