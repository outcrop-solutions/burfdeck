// The background and the footer, in Chromium, on the sample project's own layout files.
import { readLayout } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { page as browserPage } from "vitest/browser";
import titleBodyToml from "../../../examples/layouts/presentation/title-body.toml?raw";
import titleToml from "../../../examples/layouts/presentation/title.toml?raw";
import atkinsonUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import { drawBackground, drawCanvas, drawFooter, paintPalette, type DrawnCanvas, type FooterLook, type Frame } from "./index.js";

const FRAME: Frame = { canvas: { width: 1920, height: 1080 }, safeArea: { top: 96, right: 120, bottom: 120, left: 120 }, gap: 64 };
const FOOTER: FooterLook = { font: "Atkinson Hyperlegible Next", weight: 500, size: 20, colour: "#5A5350", rule: "#DFD5BF" };

beforeAll(async () => {
  const face = new FontFace("Atkinson Hyperlegible Next", `url(${atkinsonUrl})`, { weight: "200 800" });
  await face.load();
  document.fonts.add(face);
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

function laidOut(toml: string, name: string, frame = FRAME): DrawnCanvas {
  const layout = readLayout(toml, `${name}.toml`, name).value;
  if (layout === undefined) throw new Error(`${name} did not read`);
  const result = drawCanvas(document, layout, frame);
  result.canvas.style.background = "#FFFDF8";
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

/** Where something sits on the canvas, in canvas pixels. */
function rectOf(result: DrawnCanvas, selector: string): { x: number; y: number; width: number; height: number } {
  const canvas = result.canvas.getBoundingClientRect();
  const rect = result.canvas.querySelector(selector)?.getBoundingClientRect();
  if (rect === undefined) throw new Error(`nothing at ${selector}`);
  const tenth = (value: number): number => Math.round(value * 10) / 10;
  return { x: tenth(rect.left - canvas.left), y: tenth(rect.top - canvas.top), width: tenth(rect.width), height: tenth(rect.height) };
}

// A band across the top in the look's accent, and a corner mark in its muted colour.
const BACKGROUND = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
  <rect id="band" x="0" y="0" width="1920" height="40" fill="var(--colour-accent)"/>
  <circle id="mark" cx="1840" cy="1000" r="40" fill="var(--colour-muted)"/>
</svg>`;

describe("drawBackground", () => {
  it("paints the SVG with the look's palette", () => {
    const result = laidOut(titleBodyToml, "title-body");
    paintPalette(result, { accent: "#2F5BFF", muted: "#5A5350" });
    expect(drawBackground(result, BACKGROUND)).toBe(true);
    expect(getComputedStyle(result.canvas.querySelector("#band") as Element).fill).toBe("rgb(47, 91, 255)");
    // Another look, the same file: only the palette changes.
    paintPalette(result, { accent: "#7C95FF" });
    expect(getComputedStyle(result.canvas.querySelector("#band") as Element).fill).toBe("rgb(124, 149, 255)");
  });

  it("draws it behind everything, at the canvas's size, and replaces the one before", () => {
    const result = laidOut(titleBodyToml, "title-body");
    drawBackground(result, BACKGROUND);
    drawBackground(result, BACKGROUND);
    expect(result.canvas.querySelectorAll("[data-burfdeck='background']")).toHaveLength(1);
    expect(result.canvas.firstElementChild?.getAttribute("data-burfdeck")).toBe("background");
    expect(rectOf(result, "[data-burfdeck='background'] svg")).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it("removes anything in the SVG that could run or reach out", () => {
    const result = laidOut(titleBodyToml, "title-body");
    const unsafe = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="window.burfdeckRan = true">
      <script>window.burfdeckRan = true</script>
      <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">HTML</div></foreignObject>
      <image href="https://example.com/x.png" width="10" height="10"/>
      <rect onclick="window.burfdeckRan = true" width="10" height="10"/>
    </svg>`;
    expect(drawBackground(result, unsafe)).toBe(true);
    const svg = result.canvas.querySelector("[data-burfdeck='background'] svg");
    expect(svg?.querySelector("script, foreignObject")).toBeNull();
    expect(svg?.hasAttribute("onload")).toBe(false);
    expect(svg?.querySelector("rect")?.hasAttribute("onclick")).toBe(false);
    expect(svg?.querySelector("image")?.hasAttribute("href")).toBe(false);
  });

  it("draws nothing for a file that is not an SVG", () => {
    const result = laidOut(titleBodyToml, "title-body");
    expect(drawBackground(result, "<html><body>not a drawing</body></html>")).toBe(false);
    expect(result.canvas.querySelector("[data-burfdeck='background']")).toBeNull();
  });
});

describe("drawFooter", () => {
  it("puts the deck's words on the left and the screen number on the right, below the safe area", () => {
    const result = laidOut(titleBodyToml, "title-body");
    drawFooter(result, FOOTER, "BIO 101 · Cell Biology 1: Membranes", 12);
    const band = rectOf(result, "[data-burfdeck='footer']");
    expect(band).toMatchObject({ x: 120, y: 960, width: 1680, height: 120 });
    const words = rectOf(result, "[data-footer='words']");
    const number = rectOf(result, "[data-footer='number']");
    expect(words.x).toBe(120);
    expect(number.x + number.width).toBeCloseTo(1800, 0);
    expect(result.canvas.querySelector("[data-footer='number']")?.textContent).toBe("12");
    expect(getComputedStyle(result.canvas.querySelector("[data-burfdeck='footer']") as Element).borderTopColor).toBe("rgb(223, 213, 191)");
  });

  it("draws no footer on a layout that switches it off", () => {
    const result = laidOut(titleToml, "title");
    drawFooter(result, FOOTER, "BIO 101", 1);
    expect(result.canvas.querySelector("[data-burfdeck='footer']")).toBeNull();
  });

  it("draws the mark at the SVG's own size, or at the theme's mark-size keeping its proportions", () => {
    // The burfdeck theme's mark is 30 by 24; a viewBox of the same shape, written smaller.
    const mark = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="24" viewBox="0 0 15 12"><rect width="15" height="12"/></svg>';
    const result = laidOut(titleBodyToml, "title-body");
    drawFooter(result, { ...FOOTER, mark }, "BIO 101", 1);
    expect(rectOf(result, "[data-footer='mark']")).toMatchObject({ width: 30, height: 24 });
    drawFooter(result, { ...FOOTER, mark, markSize: 32 }, "BIO 101", 1);
    expect(rectOf(result, "[data-footer='mark']")).toMatchObject({ width: 40, height: 32 });
    // An SVG that gives only its width and height is sized by them.
    drawFooter(result, { ...FOOTER, mark: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"></svg>', markSize: 16 }, "BIO 101", 1);
    expect(rectOf(result, "[data-footer='mark']")).toMatchObject({ width: 32, height: 16 });
  });

  it("replaces the footer drawn before, so a new screen's number shows", () => {
    const result = laidOut(titleBodyToml, "title-body");
    drawFooter(result, FOOTER, "BIO 101", 1);
    drawFooter(result, FOOTER, "BIO 101", 2);
    expect([...result.canvas.querySelectorAll("[data-footer='number']")].map((element) => element.textContent)).toEqual(["2"]);
  });
});

describe("a safe area narrowed by a background", () => {
  it("narrows the boxes with it", () => {
    // The title layout's cards take the right-hand side: the theme's override sets right = 560.
    const narrowed = laidOut(titleToml, "title", { ...FRAME, safeArea: { ...FRAME.safeArea, right: 560 } });
    expect(rectOf(narrowed, "[data-box='title']").width).toBe(1920 - 120 - 560);
  });
});

describe("a page with its background and footer", () => {
  it("looks right", async () => {
    const result = laidOut(titleBodyToml, "title-body");
    paintPalette(result, { accent: "#2F5BFF", muted: "#A0978A" });
    drawBackground(result, BACKGROUND);
    drawFooter(result, FOOTER, "BIO 101 · Cell Biology 1: Membranes", 12);
    await expect.element(browserPage.elementLocator(result.canvas)).toMatchScreenshot("background-and-footer");
  });
});
