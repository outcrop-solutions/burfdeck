// Exporting the spill-test deck, with the real measurer and no display: a PDF with one page per
// screen, at the canvas's size, and one picture per screen; and the same in the paper and phone
// layout sets of the sample project the deck sits in. Paper stacks its pages onto A4 sheets; the
// phone scrolls, each page a PDF page of its own height (issue 136).
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportDeck } from "./export.js";
import { startMeasurer, type Measurer } from "./measure.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");
const PAGES = ["one-long-list", "sub-bullets-split", "parent-with-many-sub-bullets", "headings-near-the-end", "lead-ins", "forced-break", "code-too-big", "table-too-long"];

let measurer: Measurer | undefined;
let out = "";
let total = 0;
beforeAll(async () => {
  measurer = await startMeasurer();
  out = await mkdtemp(join(tmpdir(), "burfdeck-export-"));
  for (const page of PAGES) total += (await measurer.fit({ deck: SPILL_TESTS, page })).screens.length;
}, 120_000);
afterAll(async () => {
  await measurer?.close();
  if (out !== "") await rm(out, { recursive: true, force: true });
});

const run = (options: { pdf?: string; png?: string; set?: string }) => exportDeck({ deck: SPILL_TESTS, ...options, ...(measurer === undefined ? {} : { measurer }) });

describe("exportDeck", () => {
  it("prints the deck as a PDF, one page per screen, each the canvas's size", async () => {
    const file = join(out, "deck.pdf");
    const result = await run({ pdf: file });
    expect(result.screens).toBe(total);
    const pdf = (await readFile(file)).toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    // Each page is an object of type /Page; 1920 by 1080 pixels is 1440 by 810 points.
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(total);
    for (const box of pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)) {
      expect([Math.round(Number(box[1])), Math.round(Number(box[2]))]).toEqual([1440, 810]);
    }
  }, 120_000);

  it("draws one picture per screen, at the canvas's size, named by page and screen", async () => {
    const folder = join(out, "pictures");
    const result = await run({ png: folder });
    const files = (await readdir(folder)).sort();
    expect(files).toHaveLength(total);
    expect(result.screens).toBe(total);
    expect(files.slice(0, 2)).toEqual(["01-one-long-list-1.png", "01-one-long-list-2.png"]);
    const png = await readFile(join(folder, files[0] ?? ""));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1920, 1080]);
  }, 120_000);

  it("prints handouts on A4 from the paper set, one sheet per screen", async () => {
    const file = join(out, "handout.pdf");
    const result = await run({ pdf: file, set: "paper" });
    const pdf = (await readFile(file)).toString("latin1");
    // One sheet per screen, and no blank sheets between them.
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(result.screens);
    // A4 is 595.28 by 841.89 points; Chromium rounds a page's size, and gives 595.92 by 841.92. The
    // paper canvas printed at its own size would be 842.25 points high.
    const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
    expect(boxes).toHaveLength(result.screens);
    for (const box of boxes) {
      expect(Math.abs(Number(box[1]) - 595.28)).toBeLessThan(0.7);
      expect(Math.abs(Number(box[2]) - 841.89)).toBeLessThan(0.24);
    }
  }, 120_000);

  it("draws a phone's pages from the phone set, one picture per page, at the phone's width", async () => {
    const folder = join(out, "phone");
    const result = await run({ png: folder, set: "phone" });
    const files = (await readdir(folder)).sort();
    expect(result.scroll).toBe(true);
    expect(files).toEqual(Array.from({ length: result.sheets ?? 0 }, (_, index) => `page-${String(index + 1).padStart(2, "0")}.png`));
    const png = await readFile(join(folder, files[0] ?? ""));
    expect(png.readUInt32BE(16)).toBe(390);
  }, 120_000);

  /**
   * The sample lecture in a copy of the sample project, made once: its slides are short, which is
   * what stacking is for. (The spill tests' pages are long on purpose, and fill a sheet each
   * either way.)
   */
  let lecture: string | undefined;
  const sampleLecture = async (): Promise<string> => {
    if (lecture !== undefined) return lecture;
    const project = join(out, "stacking");
    for (const folder of ["layouts", "themes"]) await cp(join(SPILL_TESTS, "..", folder), join(project, folder), { recursive: true });
    await cp(join(SPILL_TESTS, "..", "mcp-lecture"), join(project, "deck"), { recursive: true });
    lecture = join(project, "deck");
    return lecture;
  };

  it("prints a stacking set's handout as sheets of pages, far fewer than its screens", async () => {
    // The sample project's paper set, which stacks.
    const deck = await sampleLecture();
    const file = join(out, "stacked.pdf");
    const folder = join(out, "stacked");
    const result = await exportDeck({ deck, pdf: file, png: folder, set: "paper", ...(measurer === undefined ? {} : { measurer }) });
    const sheets = result.sheets ?? 0;
    // The lecture's 35 pages take 35 sheets unstacked; stacked, under half that.
    expect(sheets).toBeGreaterThan(0);
    expect(sheets).toBeLessThan(35 / 2);
    const pdf = (await readFile(file)).toString("latin1");
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(sheets);
    for (const box of pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)) expect(Math.abs(Number(box[2]) - 841.89)).toBeLessThan(0.24);
    const pictures = (await readdir(folder)).sort();
    expect(pictures).toEqual(Array.from({ length: sheets }, (_, index) => `sheet-${String(index + 1).padStart(2, "0")}.png`));
    const png = await readFile(join(folder, pictures[0] ?? ""));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([794, 1123]);
  }, 180_000);

  it("prints a scrolling set as one PDF page per block, each as tall as its content, for a phone to scroll through", async () => {
    // The sample project's phone set, `stack = "scroll"`.
    const deck = await sampleLecture();
    const file = join(out, "phone.pdf");
    const folder = join(out, "phone-pages");
    const result = await exportDeck({ deck, pdf: file, png: folder, set: "phone", ...(measurer === undefined ? {} : { measurer }) });
    const pages = result.sheets ?? 0;
    expect(result.scroll).toBe(true);
    // At least one page per page of the lecture, and no sheets: nothing shares a printed page.
    expect(pages).toBeGreaterThanOrEqual(35);
    const pdf = (await readFile(file)).toString("latin1");
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(pages);
    // Each page's size in CSS pixels (96 to the inch; PDF points are 72). Chromium makes a page
    // slightly larger than asked, by under a pixel.
    const sizes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((box) => [(Number(box[1]) * 96) / 72, (Number(box[2]) * 96) / 72] as const);
    expect(sizes).toHaveLength(pages);
    for (const [width] of sizes) expect(Math.abs(width - 390)).toBeLessThan(1);
    const heights = sizes.map(([, height]) => height);
    // The title page takes a whole screen; the pages after it are only as tall as their content.
    expect(Math.abs((heights[0] ?? 0) - 844)).toBeLessThan(1);
    // Given a whole screen each, most of the lecture's pages left the bottom third of it empty.
    expect(heights.filter((height) => height < 844 * 0.7).length).toBeGreaterThan(pages * 0.75);
    expect(new Set(heights.map(Math.round)).size).toBeGreaterThan(10);
    // One picture per printed page, each the same size as its PDF page.
    const pictures = (await readdir(folder)).sort();
    expect(pictures).toEqual(Array.from({ length: pages }, (_, index) => `page-${String(index + 1).padStart(2, "0")}.png`));
    for (const [index, picture] of pictures.entries()) {
      const png = await readFile(join(folder, picture));
      expect(png.readUInt32BE(16)).toBe(390);
      expect(Math.abs(png.readUInt32BE(20) - (heights[index] ?? 0))).toBeLessThan(1);
    }
  }, 180_000);

  it("refuses a set the theme does not support, before writing anything", async () => {
    const file = join(out, "tablet.pdf");
    await expect(run({ pdf: file, set: "tablet" })).rejects.toThrow('The theme "burfdeck" does not support the tablet layout set; it supports presentation, paper, phone.');
    await expect(readFile(file)).rejects.toThrow();
  });
});
