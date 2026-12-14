// The measurer: the desktop app with no window, as the server will use it. These run the real
// Electron, built fresh before the tests (test-setup.ts), with no display (measure.ts removes the
// display variables and passes the switches for running without one), so they show measuring
// works on a machine with no screen.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMeasurer, type Measurer } from "./measure.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");

let measurer: Measurer | undefined;
const measure = (): Measurer => {
  if (measurer === undefined) throw new Error("The measurer did not start.");
  return measurer;
};

beforeAll(async () => {
  measurer = await startMeasurer();
}, 120_000);

afterAll(async () => {
  await measurer?.close();
});

/** A PNG's width and height, from its header. */
function pngSize(png: Buffer): { width: number; height: number } {
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** How many dark pixels (text, not the pale background) a picture has inside a rectangle. */
function inkIn(png: Buffer, area: { left: number; top: number; right: number; bottom: number }): number {
  const picture = PNG.sync.read(png);
  let dark = 0;
  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) {
      const at = (y * picture.width + x) * 4;
      if ((picture.data[at] ?? 255) + (picture.data[at + 1] ?? 255) + (picture.data[at + 2] ?? 255) < 3 * 128) dark++;
    }
  }
  return dark;
}

describe("the measurer", () => {
  it("fits a page from the deck's files, with no display", async () => {
    // Twenty-four bullets: the spill-test page that splits into two screens of twelve.
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "one-long-list" });
    expect(fit.page).toBe("one-long-list");
    expect(fit.screens.map((screen) => screen.items.length)).toEqual([12, 12]);
    expect(fit.titleSize).toBe(64);
    expect(fit.bodySize).toBe(30);
    expect(fit.problems).toEqual([]);
  });

  it("fits text typed but not yet saved, instead of the file", async () => {
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "one-long-list", text: "# Short now\n\n- One\n- Two\n" });
    expect(fit.screens).toHaveLength(1);
    expect(fit.bodySize).toBe(35);
  });

  it("reports a page's problems with their lines", async () => {
    const title = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "one-long-list", text: `---\ntype: title-body\n---\n\n# ${title}\n` });
    expect(fit.problems).toMatchObject([{ code: "title-too-long", line: 5 }]);
  });

  it("draws any screen as a picture at the canvas's full size", async () => {
    const first = await measure().picture({ deck: SPILL_TESTS, page: "one-long-list", screen: 0 });
    const second = await measure().picture({ deck: SPILL_TESTS, page: "one-long-list", screen: 1 });
    expect(pngSize(first)).toEqual({ width: 1920, height: 1080 });
    expect(pngSize(second)).toEqual({ width: 1920, height: 1080 });
    // Not blank, and not the same screen twice: a blank picture compresses to almost nothing.
    expect(first.length).toBeGreaterThan(20_000);
    expect(first.equals(second)).toBe(false);
  });

  it("answers a mistake with an error and carries on", async () => {
    await expect(measure().fit({ deck: SPILL_TESTS, page: "no-such-page" })).rejects.toThrow(/no-such-page\.md/);
    await expect(measure().fit({ deck: SPILL_TESTS, page: "forced-break" })).resolves.toMatchObject({ page: "forced-break" });
  });

  it("never fetches anything from the network, even a picture a page links to", async () => {
    // A web server on this computer, counting the requests it gets. Presenting must never need the
    // network, so a picture linked from the web is not drawn at all (CLAUDE.md, the four rules).
    let requests = 0;
    const server = createServer((_request, response) => {
      requests++;
      response.end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const { port } = server.address() as AddressInfo;
      const text = `# A linked picture\n\n![From the web](http://127.0.0.1:${port}/chart.png)\n`;
      await measure().fit({ deck: SPILL_TESTS, page: "one-long-list", text });
      await measure().picture({ deck: SPILL_TESTS, page: "one-long-list", text, screen: 0 });
      expect(requests).toBe(0);
    } finally {
      server.close();
    }
  });

  it("gives the same answer every time", async () => {
    const again = await measure().fit({ deck: SPILL_TESTS, page: "parent-with-many-sub-bullets" });
    expect(await measure().fit({ deck: SPILL_TESTS, page: "parent-with-many-sub-bullets" })).toEqual(again);
  });
});

describe("the measurer lists the theme's page types, and how much each box holds", () => {
  it("gives every page type, its layout and look, and the default", async () => {
    const types = await measure().pageTypes(SPILL_TESTS);
    expect(types.map((type) => type.name)).toContain("title-body-dark");
    expect(types.find((type) => type.name === "title-body-dark")).toMatchObject({ layout: "title-body", look: "dark", isDefault: false });
    expect(types.filter((type) => type.isDefault).map((type) => type.name)).toEqual(["title-body"]);
    const textImage = types.find((type) => type.name === "text-image");
    expect(textImage?.boxes.find((box) => box.flows)).toMatchObject({ name: "body", columns: 1, continuesAs: "title-body" });
    expect(textImage?.boxes.find((box) => box.name === "figure")).toMatchObject({ role: "figure", steps: [] });
    expect(types.find((type) => type.name === "title")?.boxes.find((box) => box.name === "title")).toMatchObject({ maxLines: 2 });
    // A caption drawn over a full-slide picture can grow across the whole safe area, like the
    // "Curious?" line under a body: both are 24px captions.
    const across = (type: string, box: string) => types.find((t) => t.name === type)?.boxes.find((b) => b.name === box)?.steps[0]?.characters;
    expect(across("full-image", "caption")).toBe(across("title-body", "curious"));
  });

  it("holds more at smaller sizes, and in a column of two-columns, fewer characters a line", async () => {
    const types = await measure().pageTypes(SPILL_TESTS);
    const body = (name: string) => types.find((type) => type.name === name)?.boxes.find((box) => box.flows);
    const single = body("title-body");
    const double = body("two-columns");
    expect(single?.steps.map((step) => step.size)).toEqual([35, 30, 25]);
    const points = single?.steps.map((step) => step.points ?? 0) ?? [];
    expect(points[0]).toBeGreaterThan(5);
    expect(points[1]).toBeGreaterThanOrEqual(points[0] ?? 0);
    expect(points[2]).toBeGreaterThan(points[0] ?? 0);
    expect(double?.columns).toBe(2);
    expect((double?.steps[0]?.characters ?? 0) * 2).toBeLessThan(single?.steps[0]?.characters ?? 0);
  });

  it("gives figures the fitter agrees with: that many one-line points fit at full size, and a few more do not", async () => {
    const types = await measure().pageTypes(SPILL_TESTS);
    const step = types.find((type) => type.name === "title-body")?.boxes.find((box) => box.flows)?.steps[0];
    const points = step?.points ?? 0;
    // Points as long as most of a line, so each takes one line.
    const words = "a membrane lets some things through and keeps others out, which is how a cell keeps itself alive and well";
    const line = (i: number): string => `- ${i}: ${words}`.slice(0, Math.floor((step?.characters ?? 0) * 0.8));
    const pageOf = (count: number): string => ["---", "type: title-body", "---", "", "# Membranes", "", ...Array.from({ length: count }, (_, i) => line(i + 1))].join("\n") + "\n";
    const fits = await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: pageOf(points) });
    expect(fits).toMatchObject({ bodyStep: 0, screens: [expect.anything()] });
    const over = await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: pageOf(points + 2) });
    expect(over.bodyStep).toBeGreaterThan(0);
  });
});

describe("the measurer draws a page in the layout its type names", () => {
  // The spill-test deck is inside the sample project, so it has the project's eight layouts.
  const typed = (type: string, ...lines: string[]): string => ["---", `type: ${type}`, "---", "", ...lines].join("\n") + "\n";
  const points = (count: number, words = "what changes when every tool speaks one protocol"): string[] => Array.from({ length: count }, (_, i) => `- Point ${i + 1}: ${words}`);

  it("in two columns, for a two-columns page", async () => {
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("two-columns", "# Before and after", "", ...points(8)) });
    expect(fit.layout).toBe("two-columns");
    expect(fit.lanes?.count).toBe(2);
    expect(fit.screens[0]?.columns).toHaveLength(2);
  });

  it("in text-image, continuing in title-body when it spills", async () => {
    const long = points(16, "a membrane lets some things through and keeps others out, which is how a cell keeps itself alive");
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("text-image", "# Membranes", "", ...long) });
    expect(fit).toMatchObject({ layout: "text-image", continuesAs: "title-body" });
    expect(fit.screens.length).toBeGreaterThan(1);
    expect(fit.later).toBeDefined();
  });

  it("in a layout with nothing that spills, such as a quote", async () => {
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("quote", "::: quote", "The model never touches the server.", ":::") });
    expect(fit).toMatchObject({ layout: "quote", screens: [{ items: [] }] });
    expect(fit.boxSteps.quote).toBe(0);
  });

  it("in the layout its page type names in the deck's theme", async () => {
    // The burfdeck theme's title-accent is the title layout in the accent look.
    expect((await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("title-accent", "# A title page") })).layout).toBe("title");
    expect((await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("title-body-dark", "# Dark", "", "- One") })).layout).toBe("title-body");
  });

  it("painted in its page type's look, in the theme's colours and with its background", async () => {
    const pixel = (png: Buffer, x: number, y: number): string => {
      const picture = PNG.sync.read(png);
      const at = (y * picture.width + x) * 4;
      return [picture.data[at], picture.data[at + 1], picture.data[at + 2]].map((value) => (value ?? 0).toString(16).padStart(2, "0")).join("").toUpperCase();
    };
    const dark = await measure().picture({ deck: SPILL_TESTS, page: "lead-ins", text: typed("title-body-dark", "# In the dark", "", "- One point"), screen: 0 });
    const accent = await measure().picture({ deck: SPILL_TESTS, page: "lead-ins", text: typed("title-accent", "# A title page"), screen: 0 });
    const plain = await measure().picture({ deck: SPILL_TESTS, page: "lead-ins", text: typed("title-body", "# In the light"), screen: 0 });
    // The corner is the page's background: neutral.950, cobalt.500 and neutral.0 in the tokens.
    expect([pixel(dark, 20, 20), pixel(accent, 20, 20), pixel(plain, 20, 20)]).toEqual(["141114", "2F5BFF", "FFFDF8"]);
    // The accent title page's stack of cards, in the bottom-right corner, its front card cream.
    expect(pixel(accent, 1800, 1000)).toBe("FFFDF8");
  });

  it("in the theme's default page type's layout when it names none, and in title-body when its type is unknown", async () => {
    expect((await measure().fit({ deck: SPILL_TESTS, page: "lead-ins" })).layout).toBe("title-body");
    expect((await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("no-such-type", "# A page") })).layout).toBe("title-body");
  });

  it("draws a later screen of a page that continues in another layout from that layout", async () => {
    const long = points(16, "a membrane lets some things through and keeps others out, which is how a cell keeps itself alive");
    const text = typed("text-image", "# Membranes", "", ...long);
    const first = await measure().picture({ deck: SPILL_TESTS, page: "lead-ins", text, screen: 0 });
    const second = await measure().picture({ deck: SPILL_TESTS, page: "lead-ins", text, screen: 1 });
    expect(pngSize(first)).toEqual({ width: 1920, height: 1080 });
    expect(pngSize(second)).toEqual({ width: 1920, height: 1080 });
    // The right-hand side, below the title: text-image keeps it for the picture (none here, so it
    // stays empty), while title-body, which the later screens continue in, runs the text across it.
    const right = { left: 1300, top: 260, right: 1780, bottom: 940 };
    expect(inkIn(first, right)).toBe(0);
    expect(inkIn(second, right)).toBeGreaterThan(1000);
  });

  it("with the title layout's bigger title", async () => {
    const fit = await measure().fit({ deck: SPILL_TESTS, page: "lead-ins", text: typed("title", "# Membranes") });
    expect(fit).toMatchObject({ layout: "title", titleSize: 120 });
  });
});
