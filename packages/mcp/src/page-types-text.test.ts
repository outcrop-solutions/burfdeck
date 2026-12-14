// The page types' text, as list_page_types gives it, from page types made by hand.
import type { PageTypeInfo } from "@burfdeck/desktop/protocol";
import { describe, expect, it } from "vitest";
import { pageTypesText } from "./page-types-text.js";

const SLIDES: PageTypeInfo = {
  name: "slides",
  layout: "title-body",
  isDefault: true,
  boxes: [
    { name: "title", role: "title", required: true, flows: false, maxLines: 2, steps: [{ size: 64, characters: 57 }] },
    { name: "body", role: "body", required: true, flows: true, columns: 1, steps: [{ size: 35, characters: 108, lines: 15, points: 11 }] },
    { name: "callout", role: "body", required: false, flows: false, steps: [{ size: 35, characters: 108 }] },
  ],
};
const CODE: PageTypeInfo = {
  name: "code-dark",
  layout: "code",
  look: "dark",
  isDefault: false,
  boxes: [{ name: "code", role: "code", required: true, flows: true, columns: 1, steps: [{ size: 28, characters: 94, lines: 17, points: 13 }] }],
};
const PICTURE: PageTypeInfo = {
  name: "picture",
  layout: "full-image",
  isDefault: false,
  boxes: [
    { name: "figure", role: "figure", required: true, flows: false, steps: [] },
    { name: "caption", role: "caption", required: false, flows: false, steps: [{ size: 24, characters: 157 }] },
  ],
};

describe("the page types' text", () => {
  const lines = pageTypesText("mine", "presentation", [SLIDES, CODE, PICTURE]).split("\n");

  it("shows how a page names one, using a page type with a look", () => {
    expect(lines.slice(4, 7)).toEqual(["    ---", "    type: code-dark", "    ---"]);
    expect(lines).toContain("slides: the title-body layout, in the default look (the default).");
  });

  it("counts code in lines, and text in one-line points", () => {
    expect(lines).toContain("- code (the page's text below the title, required): 28px. One screen holds about 17 lines of code of about 94 characters at 28px. More spills onto another screen.");
    expect(lines).toContain(
      "- body (the page's text below the title, required): 35px. One screen holds about 11 one-line points (15 lines of about 108 characters) at 35px. More spills onto another screen.",
    );
  });

  it("says an optional box takes room from the text, and what a picture's box does", () => {
    expect(lines).toContain("- callout (`::: callout` … `:::`, optional): 35px; about 108 characters a line at 35px. Filling it leaves less room for the text.");
    expect(lines).toContain("- figure (`::: figure` holding a picture, `![what it shows](file.png)`, required): the picture is scaled to fill the box, never cropped.");
    // No text box on a full-image page spills, so its caption takes nothing from it.
    expect(lines).toContain("- caption (`::: caption` … `:::`, optional): 24px; about 157 characters a line at 24px.");
  });

  it("says every page must name a page type when the theme has no default", () => {
    expect(pageTypesText("mine", "presentation", [{ ...SLIDES, isDefault: false }])).toContain("Every page must name one.");
  });

  it("names, last, the page types that cannot be chosen, with why", () => {
    const reason = 'The page type "picture" cannot be chosen: its layout, full-image, is missing from the paper layout set.';
    const text = pageTypesText("mine", "presentation", [SLIDES], [{ name: "picture", reason }]).split("\n");
    expect(text.slice(-2)).toEqual(["Not to be used: 1 page type of the theme cannot be chosen until its layout is added to every set.", `picture: ${reason}`]);
    expect(pageTypesText("mine", "presentation", [SLIDES])).not.toContain("Not to be used");
  });
});
