// Runs in Chromium (the `browser` project in vitest.config.ts): every line counted here is a line
// the browser drew in the real title font.
//
// The font is Bricolage Grotesque, the burfdeck theme's title font, bundled beside the tests with
// its licence (fonts/BricolageGrotesque-OFL.txt), so the line counts are the same on any
// machine. The titles are made by taking more and more words of one long sentence: in a box 1680
// wide (the presentation set's body width), 12 words fit in 2 lines at 64px, 20 need 56px, 23 need
// 48px and 26 do not fit at all. Each test checks the size above the one it expects as well, so a
// change of font or wrapping that moved those boundaries fails here rather than passing by luck.
import { readLayout, readPage, type Title } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import fontUrl from "./fonts/BricolageGrotesque.ttf?url";
import { drawCanvas, drawTitle, fitTitle, type TitleStyle } from "./index.js";

const FONT = "Bricolage Grotesque";

/** The burfdeck theme's title style on the presentation set (docs/file-formats.md, section 5). */
const STYLE: TitleStyle = { font: FONT, weight: 800, sizes: [64, 56, 48], lineHeight: 1.1, tracking: -0.01, maxLines: 2 };

const SENTENCE =
  "Shipping code in the age of AI: what the Model Context Protocol changes for every team that builds software with assistants and agents today and tomorrow";

beforeAll(async () => {
  // Loaded the way a theme's fonts will be: from a file, into the page, never from the computer.
  const face = new FontFace(FONT, `url(${fontUrl})`, { weight: "200 800" });
  await face.load();
  document.fonts.add(face);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

/** An empty box of the given width, on the page. */
function box(width = 1680): HTMLElement {
  const element = document.createElement("div");
  element.style.width = `${width}px`;
  document.body.append(element);
  drawn.push(element);
  return element;
}

/** A page's title, read by `format` from markdown, on line 1 unless front matter comes first. */
function title(markdown: string): Title {
  const read = readPage(markdown).title;
  if (read === undefined) throw new Error(`no title in ${markdown}`);
  return read;
}

/** The first `count` words of the long sentence, as a title. */
const words = (count: number): Title => title(`# ${SENTENCE.split(" ").slice(0, count).join(" ")}\n`);

/** How many lines a title takes at one size alone. */
async function linesAt(heading: Title, size: number, suffix?: string): Promise<number> {
  return (await fitTitle(box(), heading, { ...STYLE, sizes: [size] }, suffix === undefined ? {} : { suffix })).lines;
}

describe("fitTitle", () => {
  it("leaves a short title at the largest size", async () => {
    const result = await fitTitle(box(), words(12), STYLE);
    expect(result).toEqual({ step: 0, size: 64, lines: 2, fits: true });
  });

  it("steps down to the middle size when the largest takes too many lines", async () => {
    expect(await linesAt(words(20), 64)).toBe(3);
    const result = await fitTitle(box(), words(20), STYLE);
    expect(result).toEqual({ step: 1, size: 56, lines: 2, fits: true });
  });

  it("steps down to the smallest size when the middle one takes too many lines", async () => {
    expect(await linesAt(words(23), 56)).toBe(3);
    const result = await fitTitle(box(), words(23), STYLE);
    expect(result).toEqual({ step: 2, size: 48, lines: 2, fits: true });
  });

  it("leaves the title drawn at the size it chose", async () => {
    const element = box();
    await fitTitle(element, words(20), STYLE);
    const drawnTitle = element.querySelector<HTMLElement>("[data-burfdeck='title']");
    expect(drawnTitle?.style.fontSize).toBe("56px");
    expect(drawnTitle?.textContent).toBe(SENTENCE.split(" ").slice(0, 20).join(" "));
  });

  it("reports a title too long even at the smallest size, with its line in the page", async () => {
    const heading = title(`---\ntype: title-body\n---\n\n# ${SENTENCE.split(" ").slice(0, 26).join(" ")}\n`);
    expect(heading.line).toBe(5);
    const result = await fitTitle(box(), heading, STYLE);
    expect(result).toMatchObject({ step: 2, size: 48, lines: 3, fits: false });
    expect(result.problem).toEqual({
      code: "title-too-long",
      line: 5,
      message: "The title takes 3 lines even at 48px, the smallest size the theme allows; it may take 2 lines.",
    });
  });

  it("allows 2 lines when the theme gives no limit", async () => {
    const noLimit: TitleStyle = { ...STYLE };
    delete noLimit.maxLines;
    expect((await fitTitle(box(), words(12), noLimit)).step).toBe(0);
    expect((await fitTitle(box(), words(20), noLimit)).step).toBe(1);
  });

  it("follows the theme's limit when it gives one", async () => {
    // Twelve words take 2 lines at 64px, so a limit of 1 line sends them down a size or more.
    const result = await fitTitle(box(), words(12), { ...STYLE, maxLines: 1 });
    expect(result.step).toBeGreaterThan(0);
    expect(result.lines).toBe(1);
  });

  it("steps down when one word is too wide for the box, never breaking the word", async () => {
    // A box between the word's width at 56px and at 64px: it fits on one line only at 56.
    const word = "Interoperability";
    const at = (size: number): number => {
      const probe = document.createElement("span");
      Object.assign(probe.style, { font: `800 ${size}px "${FONT}"`, letterSpacing: "-0.01em", whiteSpace: "nowrap" });
      probe.textContent = word;
      document.body.append(probe);
      drawn.push(probe);
      return probe.getBoundingClientRect().width;
    };
    const width = Math.round((at(56) + at(64)) / 2);
    const result = await fitTitle(box(width), title(`# ${word}\n`), STYLE);
    expect(result).toEqual({ step: 1, size: 56, lines: 1, fits: true });
  });

  it("reports a word too wide for the box even at the smallest size", async () => {
    const result = await fitTitle(box(200), title("# Interoperability\n"), STYLE);
    expect(result.fits).toBe(false);
    expect(result.problem?.message).toBe("A word in the title is too wide for its box even at 48px, the smallest size the theme allows.");
  });

  it("counts the suffix when it fits the title", async () => {
    // Nineteen words fit at 64px alone; with " (continued)" after them they take 3 lines there.
    expect(await linesAt(words(19), 64)).toBe(2);
    expect(await linesAt(words(19), 64, " (continued)")).toBe(3);
    const element = box();
    const result = await fitTitle(element, words(19), STYLE, { suffix: " (continued)" });
    expect(result.step).toBe(1);
    expect(element.textContent?.endsWith(" (continued)")).toBe(true);
  });

  it("keeps emphasis and code in the title, in the title's font", async () => {
    const element = box();
    await fitTitle(element, title("# The *membrane* and `fitTitle`\n"), STYLE);
    const emphasis = element.querySelector("em");
    const code = element.querySelector("code");
    expect(emphasis?.textContent).toBe("membrane");
    expect(code?.textContent).toBe("fitTitle");
    expect(getComputedStyle(emphasis ?? element).fontFamily).toContain(FONT);
  });

  it("breaks a title written over two lines where the author broke it, and counts the line", async () => {
    // "Breaking Down the Work" is one line at 64px in this box; written over two lines it takes two.
    expect(await linesAt(title("# Breaking Down the Work\n"), 64)).toBe(1);
    const element = box();
    const result = await fitTitle(element, title("# Breaking Down \\\nthe Work\n"), STYLE);
    expect(result).toEqual({ step: 0, size: 64, lines: 2, fits: true });
    expect(element.querySelector("br")).not.toBeNull();
    // No backslash is drawn.
    expect(element.textContent).not.toContain("\\");
  });

  it("counts a title's own break against the line limit, and adds the suffix after its last line", async () => {
    // Two forced breaks make three lines at every size, more than the 2 allowed.
    const three = await fitTitle(box(), title("# One \\\nTwo \\\nThree\n"), STYLE);
    expect(three).toMatchObject({ fits: false, lines: 3 });
    const element = box();
    const continued = await fitTitle(element, title("# Breaking Down \\\nthe Work\n"), STYLE, { suffix: " (continued)" });
    expect(continued).toMatchObject({ fits: true, lines: 2 });
    expect(element.textContent?.endsWith("the Work (continued)")).toBe(true);
  });

  it("never draws raw HTML written in a title", async () => {
    const element = box();
    await fitTitle(element, title('# A title <img src="x" onerror="window.burfdeckHacked = true">\n'), STYLE);
    expect(element.querySelector("img")).toBeNull();
  });

  it("never measures in a font that has not been loaded into the page", async () => {
    await expect(fitTitle(box(), words(5), { ...STYLE, font: "A Font On This Computer" })).rejects.toThrow(/has not been loaded into the page/);
  });
});

describe("optical alignment (the theme's optical-align)", () => {
  // At 140px, Bricolage Grotesque's B starts 5px in from where the browser puts it, its W 1px and
  // its A not at all (measured in this Chromium).
  const BIG: TitleStyle = { ...STYLE, sizes: [140], maxLines: 4 };
  const ALIGNED: TitleStyle = { ...BIG, opticalAlign: true };

  /** Where each line's first letter is placed, from the box's left edge, and how far down. */
  function lineLefts(element: HTMLElement): { left: number; top: number; letter: string }[] {
    const lines: { left: number; top: number; letter: string }[] = [];
    const origin = element.getBoundingClientRect();
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (let offset = 0; offset < text.length; offset++) {
        if (text[offset]?.trim() === "") continue;
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        const rect = range.getBoundingClientRect();
        if (lines.length === 0 || rect.top - (lines.at(-1)?.top ?? 0) - origin.top > rect.height / 2) {
          lines.push({ left: Math.round(rect.left - origin.left), top: Math.round(rect.top - origin.top), letter: text[offset] ?? "" });
        }
      }
    }
    return lines;
  }

  /** The left side bearing of a letter at 140px, measured as alignOptically measures it. */
  function bearing(letter: string): number {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("no canvas");
    context.font = `800 140px "${FONT}"`;
    return -context.measureText(letter).actualBoundingBoxLeft;
  }

  it("pulls each line back by its own first letter's bearing, and leaves a line that has none", async () => {
    expect(bearing("B")).toBeGreaterThan(2);
    expect(bearing("A")).toBeLessThanOrEqual(0);
    const element = box();
    await fitTitle(element, title("# Breaking Down \\\nAll the Work\n"), ALIGNED);
    const [first, second] = lineLefts(element);
    expect(first).toMatchObject({ letter: "B", left: -bearing("B") });
    expect(second).toMatchObject({ letter: "A", left: 0 });
  });

  it("never moves where the title's lines break", async () => {
    // A long title at 140px takes several lines, each starting with a letter of its own bearing.
    const heading = words(14);
    const plain = box();
    const aligned = box();
    const plainFit = await fitTitle(plain, heading, BIG);
    const alignedFit = await fitTitle(aligned, heading, ALIGNED);
    expect(alignedFit).toEqual(plainFit);
    const plainLines = lineLefts(plain);
    const alignedLines = lineLefts(aligned);
    expect(plainLines.length).toBeGreaterThan(2);
    expect(alignedLines.map(({ top, letter }) => ({ top, letter }))).toEqual(plainLines.map(({ top, letter }) => ({ top, letter })));
    expect(aligned.getBoundingClientRect().height).toBe(plain.getBoundingClientRect().height);
    // Each line moves by its own letter's bearing, never further than to the box's edge.
    alignedLines.forEach((line, index) => {
      expect(line.left).toBe((plainLines[index]?.left ?? 0) - Math.max(0, bearing(line.letter)));
    });
  });

  it("aligns the title drawn on every screen as well as the one fitted", () => {
    const element = box();
    drawTitle(element, title("# Breaking Down the Work\n"), ALIGNED, 0, { suffix: " (continued)" });
    expect(lineLefts(element)[0]).toMatchObject({ letter: "B", left: -bearing("B") });
  });

  it("aligns a title drawn before its canvas is on the page, as presenting draws it", () => {
    // A canvas of its own fixed size, off the page, as the presenting windows make one.
    const canvas = document.createElement("div");
    canvas.style.width = "1680px";
    const titleBox = document.createElement("div");
    canvas.append(titleBox);
    drawTitle(titleBox, title("# Breaking Down \\\nthe Work\n"), ALIGNED, 0);
    expect(canvas.isConnected).toBe(false);
    document.body.append(canvas);
    drawn.push(canvas);
    expect(lineLefts(titleBox)[0]).toMatchObject({ letter: "B", left: -bearing("B") });
  });

  it("draws nothing differently unless the theme turns it on", async () => {
    const element = box();
    await fitTitle(element, title("# Breaking Down the Work\n"), BIG);
    expect(element.querySelector("[data-optical-align]")).toBeNull();
    expect(lineLefts(element)[0]?.left).toBe(0);
  });

  it("looks right beside a small line above it", async () => {
    const element = box(1200);
    element.style.background = "#FFFDF8";
    element.style.padding = "0";
    const kicker = document.createElement("div");
    Object.assign(kicker.style, { font: `800 24px "${FONT}"`, textTransform: "uppercase", letterSpacing: "0.08em", color: "#2F5BFF" });
    kicker.textContent = "Part two";
    const titleBox = document.createElement("div");
    // A thin line on the box's edge, to see the letters meet it.
    titleBox.style.boxShadow = "inset 2px 0 0 #E2462C";
    element.append(kicker, titleBox);
    await fitTitle(titleBox, title("# Breaking Down \\\nthe Work\n"), ALIGNED);
    await expect.element(page.elementLocator(element)).toMatchScreenshot("title-optically-aligned");
  });
});

describe("a variable font's optical size", () => {
  // Bricolage Grotesque, like Literata, has an optical size axis (12 to 96): the browser draws it
  // with the shapes made for the size it is drawn at, unless told not to.
  function widthAt(size: number, opticalSizing: string): number {
    const probe = document.createElement("span");
    Object.assign(probe.style, { font: `800 ${size}px "${FONT}"`, fontOpticalSizing: opticalSizing, whiteSpace: "nowrap" });
    probe.textContent = "Breaking Down the Work";
    document.body.append(probe);
    drawn.push(probe);
    return probe.getBoundingClientRect().width;
  }

  it("is applied to a drawn title, so its width depends on the size's own shapes", async () => {
    const element = box();
    await fitTitle(element, title("# Breaking Down the Work\n"), { ...STYLE, tracking: 0, sizes: [48] });
    const drawnTitle = element.querySelector<HTMLElement>("[data-burfdeck='title']");
    if (drawnTitle === null) throw new Error("no title drawn");
    expect(getComputedStyle(drawnTitle).fontOpticalSizing).toBe("auto");
    // At 48px the axis takes 48, not the font's default of 96, and the line comes out wider.
    expect(widthAt(48, "auto")).not.toBe(widthAt(48, "none"));
    const line = document.createRange();
    line.selectNodeContents(drawnTitle);
    expect(line.getBoundingClientRect().width).toBe(widthAt(48, "auto"));
  });

  it("is applied the same way by the canvas that measures the bearings", () => {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("no canvas");
    for (const size of [24, 48, 72, 140]) {
      context.font = `800 ${size}px "${FONT}"`;
      expect(context.measureText("Breaking Down the Work").width).toBeCloseTo(widthAt(size, "auto"), 0);
    }
  });
});

describe("a long title, shrunk to fit", () => {
  it("looks right on the slide", async () => {
    // The title-body layout on the presentation canvas, with a title that needs the smallest size.
    const layout = readLayout('areas = """\ntitle\nbody\n"""\n[box.body]\nflows = true\n', "title-body.toml", "title-body").value;
    if (layout === undefined) throw new Error("title-body did not read");
    const result = drawCanvas(document, layout, {
      canvas: { width: 1920, height: 1080 },
      safeArea: { top: 96, right: 120, bottom: 120, left: 120 },
      gap: 64,
    });
    Object.assign(result.canvas.style, { background: "#FFFDF8", color: "#141114" });
    document.body.style.margin = "0";
    document.body.append(result.canvas);
    drawn.push(result.canvas);
    const titleBox = result.boxes.title;
    if (titleBox === undefined) throw new Error("no title box");
    expect((await fitTitle(titleBox, words(23), STYLE)).size).toBe(48);
    await expect.element(page.elementLocator(result.canvas)).toMatchScreenshot("title-shrunk-to-48px");
  });
});
