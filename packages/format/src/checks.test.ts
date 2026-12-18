// The warnings a page gets on its lines while it is written, one rule at a time. Pages are read
// from markdown, the layouts from TOML as the sample project writes them.
import { describe, expect, it } from "vitest";
import { checkPage, type CheckContext } from "./checks.js";
import { readLayout, readTheme, type Layout } from "./files.js";
import { readPage } from "./page.js";

const lines = (...text: string[]): string => text.join("\n") + "\n";

function layout(name: string, toml: string): Layout {
  const read = readLayout(toml, `${name}.toml`, name).value;
  if (read === undefined) throw new Error(`${name} did not read`);
  return read;
}

const layouts: Record<string, Layout> = {
  "title-body": layout("title-body", lines('areas = """', "title", "body", '"""', "[box.title]", "required = true", "[box.body]", "flows = true", "required = true")),
  "text-image": layout(
    "text-image",
    lines('areas = """', "title title", "body  figure", "body  caption", '"""', "[box.body]", "flows = true", "[box.figure]", "required = true"),
  ),
};

/** No theme yet: a page's type is a layout's name. */
const withoutTheme: CheckContext = { set: "presentation", layouts };

const warnings = (context: CheckContext, ...page: string[]) => checkPage(readPage(lines(...page)), context);
const codes = (context: CheckContext, ...page: string[]) => warnings(context, ...page).map((warning) => [warning.code, warning.line]);

describe("checkPage", () => {
  it("finds nothing wrong with a well-formed page", () => {
    expect(warnings(withoutTheme, "# A title", "", "- A point")).toEqual([]);
  });

  it("warns about a box the layout does not have, on the box's line, and says which it has", () => {
    const found = warnings(withoutTheme, "---", "type: text-image", "---", "# A title", "", "- A point", "", "::: figure", "![x](x.png)", ":::", "", "::: callout", "Read this", ":::");
    expect(found).toEqual([
      {
        code: "unknown-box",
        line: 12,
        message: "The text-image layout has no `callout` box, so what is in it is not shown. Its other boxes are `figure`, `caption`.",
      },
    ]);
  });

  it("never warns about speaker notes, which every layout has", () => {
    expect(warnings(withoutTheme, "# A title", "", "- A point", "", "::: notes", "Say this.", ":::")).toEqual([]);
  });

  it("never warns about the presenter's cues, which every layout has too", () => {
    expect(warnings(withoutTheme, "# A title", "", "- A point", "", "::: cues", "**Ask:** hands up.", ":::")).toEqual([]);
    expect(warnings(withoutTheme, "---", "type: text-image", "---", "# A title", "", "- A point", "", "::: figure", "![x](x.png)", ":::", "", "::: cues", "Next: the demo.", ":::")).toEqual([]);
  });

  it("warns about each required box left empty", () => {
    // title-body needs a title and some text; text-image needs a figure.
    expect(codes(withoutTheme, "Only text, no title.")).toEqual([["empty-box", 1]]);
    expect(codes(withoutTheme, "# Only a title")).toEqual([["empty-box", 1]]);
    expect(warnings(withoutTheme, "---", "type: text-image", "---", "# A title", "", "- A point")[0]?.message).toBe(
      "The text-image layout needs its `figure` filled: give the page a `::: figure` box.",
    );
    // An empty box written out is warned about on its own line.
    expect(codes(withoutTheme, "---", "type: text-image", "---", "# A title", "", "- A point", "", "::: figure", ":::")).toEqual([["empty-box", 8]]);
  });

  it("warns about a picture linked from the web, on its line, wherever it is on the page", () => {
    expect(
      codes(
        withoutTheme,
        "# A title",
        "",
        "- A point with ![a chart](https://example.com/chart.png) in it",
        "- A local one: ![fine](images/chart.png)",
        "",
        "Over two lines, then a picture from",
        "![a map](http://example.com/map.png)",
        "",
        "::: notes",
        "![in the notes](https://example.com/notes.png)",
        ":::",
      ),
    ).toEqual([
      ["web-picture", 3],
      ["web-picture", 7],
    ]);
  });

  it("says what to do about a picture from the web, in a box too, and counts one with no scheme", () => {
    const found = warnings(withoutTheme, "---", "type: text-image", "---", "# A title", "", "::: figure", "![chart](https://example.com/c.png)", ":::", "", "![x](//example.com/x.png)");
    expect(found.map((warning) => [warning.code, warning.line])).toEqual([
      ["web-picture", 7],
      ["web-picture", 10],
    ]);
    expect(found[0]?.message).toBe(
      "This picture is linked from the web (https://example.com/c.png), so it is never shown: burfdeck never uses the network, so that a deck looks the same with it off. Save the picture in the deck's folder and link that file.",
    );
  });

  it("warns about a picture written by reference to the web, on the reference's line (issue 107)", () => {
    expect(codes(withoutTheme, "# A title", "", "- A point", "", "![a chart][chart]", "", "[chart]: https://example.com/chart.png", "", "![fine][local]", "", "[local]: images/chart.png")).toEqual([["web-picture", 5]]);
  });

  it("warns about a video or sound file of a kind that does not play, saying how to convert it", () => {
    const found = warnings(withoutTheme, "# A title", "", "- A point", "", "![cells](media/cells.mov)", "", "![fine](media/cells.mp4)");
    expect(found.map((warning) => [warning.code, warning.line])).toEqual([["media-cannot-play", 5]]);
    expect(found[0]?.message).toContain("burfdeck cannot play media/cells.mov, a QuickTime video");
    expect(found[0]?.message).toContain("`ffmpeg -i media/cells.mov media/cells.mp4`");
  });

  it("warns about a missing video only when it can look, finding it by its file without the clip's part", () => {
    const page = ["# A title", "", "![here](media/here.webm#t=2,5)", "", "![gone](media/gone.mp4)", "", "![a picture](gone.png)"];
    expect(codes(withoutTheme, ...page)).toEqual([]);
    const asked: string[] = [];
    const exists = (url: string): boolean => (asked.push(url), url.startsWith("media/here.webm"));
    expect(codes({ ...withoutTheme, mediaExists: exists }, ...page)).toEqual([["media-missing", 5]]);
    // A picture is not asked about: only videos and sound.
    expect(asked).toEqual(["media/here.webm#t=2,5", "media/gone.mp4"]);
  });

  it("warns about a video on the web unless the deck allows streaming, and still warns about a web picture", () => {
    const page = ["# A title", "", "![a talk](https://youtu.be/aqz-KE-bpKQ)", "", "![a file](https://example.com/talk.mp4)", "", "![a chart](https://example.com/c.png)"];
    const found = warnings(withoutTheme, ...page);
    expect(found.map((warning) => [warning.code, warning.line])).toEqual([
      ["web-video", 3],
      ["web-video", 5],
      ["web-picture", 7],
    ]);
    expect(found[0]?.message).toContain("Add `stream-videos = true` to deck.toml");
    expect(codes({ ...withoutTheme, streamVideos: true }, ...page)).toEqual([["web-picture", 7]]);
  });

  it("warns about a second title on its line", () => {
    expect(codes(withoutTheme, "# The title", "", "- A point", "", "# Another title", "", "- More")).toEqual([["second-title", 5]]);
  });

  it("does not take a `##` heading for a second title", () => {
    expect(codes(withoutTheme, "# The title", "", "## A part of the page", "", "- A point")).toEqual([]);
  });

  it("does not take a `#` inside a box for a second title", () => {
    expect(codes(withoutTheme, "---", "type: text-image", "---", "# The title", "", "- A point", "", "::: figure", "# Not a title", ":::")).toEqual([]);
  });

  it("warns about anything in the front matter but the type, on its line", () => {
    expect(codes(withoutTheme, "---", "type: title-body", "font: Comic Sans", "---", "# A title", "", "- A point")).toEqual([["page-setting", 3]]);
  });

  it("passes on what stops the page being read as written", () => {
    expect(codes(withoutTheme, "# A title", "", "- A point", "", "::: figure", "never closed")).toEqual(expect.arrayContaining([["box-not-closed", 5]]));
  });

  it("without a theme, warns about a type that names no layout, on the type's line", () => {
    expect(warnings(withoutTheme, "---", "type: two-columns", "---", "# A title", "", "- A point")).toEqual([
      {
        code: "unknown-page-type",
        line: 2,
        message: 'There is no "two-columns" layout, and the deck\'s theme does not exist yet to name page types. The layouts are text-image, title-body.',
      },
    ]);
  });

  describe("with a theme", () => {
    const theme = readTheme(
      lines(
        'name = "test"',
        'sets = ["presentation"]',
        'layouts = ["title-body", "text-image"]',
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
        "[set.presentation]",
        "safe-area = { top = 96, right = 120, bottom = 120, left = 120 }",
        "[page-types]",
        'title-body = { layout = "title-body" }',
        'picture = { layout = "text-image" }',
      ),
      "theme.toml",
    ).value;
    const context: CheckContext = { ...(theme === undefined ? {} : { theme }), set: "presentation", layouts };

    it("finds the layout through the page type", () => {
      // `picture` is text-image, which has no callout box.
      expect(codes(context, "---", "type: picture", "---", "# A title", "", "- A point", "", "::: figure", "![x](x.png)", ":::", "", "::: callout", "x", ":::")).toEqual([
        ["unknown-box", 12],
      ]);
    });

    it("warns about a page type the theme does not have, on the type's line", () => {
      expect(codes(context, "---", "type: text-image", "---", "# A title", "", "- A point")).toEqual([["unknown-page-type", 2]]);
    });
  });
});
