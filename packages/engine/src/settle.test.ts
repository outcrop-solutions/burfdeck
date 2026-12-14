// Runs in Chromium (the `browser` project in vitest.config.ts): what the fit report says must be
// what is drawn. Each test is a page the lectures repository found cut off, or not drawn, while
// the report said it fitted, rebuilt here with the bundled fonts:
//
// - a title page whose three-line title squeezed its own row (902 pixels of rows and gaps in 864);
// - four boxes, each a heading and a sentence, whose rows together were taller than the slide;
// - four cards in a row that came out at different sizes;
// - the tail of a letter below a title's last line, cut off by the box;
// - text on a layout with no box for it, and a box for it in a row as tall as its content;
// - a table wider than a phone's page.
import { readLayout, readPage, type Layout, type Page } from "@burfdeck/format";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import atkinsonUrl from "./fonts/AtkinsonHyperlegibleNext.ttf?url";
import bricolageUrl from "./fonts/BricolageGrotesque.ttf?url";
import { drawCanvas, drawScreen, fitPage, type DrawnCanvas, type PagePlan, type PageStyles } from "./index.js";

const TEXT = { font: "Atkinson Hyperlegible Next", sizes: [40, 34, 28], lineHeight: 1.35 };
const STYLES: PageStyles = {
  title: { font: "Bricolage Grotesque", weight: 800, sizes: [120, 104, 88, 72], lineHeight: 1.1, maxLines: 3 },
  flow: { body: { font: "Atkinson Hyperlegible Next", sizes: [35, 30, 25], lineHeight: 1.35 }, gap: 0.57, indent: 48 / 35 },
};

beforeAll(async () => {
  for (const [family, url] of [
    ["Atkinson Hyperlegible Next", atkinsonUrl],
    ["Bricolage Grotesque", bricolageUrl],
  ] as const) {
    const face = new FontFace(family, `url(${url})`, { weight: "200 800" });
    await face.load();
    document.fonts.add(face);
  }
});

const drawn: HTMLElement[] = [];
afterEach(() => {
  for (const element of drawn.splice(0)) element.remove();
});

const layoutOf = (name: string, ...lines: string[]): Layout => {
  const read = readLayout(lines.join("\n") + "\n", `${name}.toml`, name);
  if (read.value === undefined) throw new Error(read.problems.map((problem) => problem.message).join("; "));
  return read.value;
};

/** `layout` on a canvas of `width` by `height`, with the presentation set's safe area and gap. */
function canvasOf(layout: Layout, width = 1920, height = 1080): DrawnCanvas {
  const margin = width < 1000 ? 24 : 120;
  const result = drawCanvas(document, layout, { canvas: { width, height }, safeArea: { top: 96, right: margin, bottom: 120, left: margin }, gap: 64 });
  document.body.style.margin = "0";
  document.body.append(result.canvas);
  drawn.push(result.canvas);
  return result;
}

const pageOf = (...lines: string[]): Page => readPage(lines.join("\n") + "\n");

/** Fits `page` on `canvas` and draws its first screen. */
async function fitted(canvas: DrawnCanvas, page: Page, styles: PageStyles = STYLES): Promise<PagePlan> {
  const plan = await fitPage(canvas, page, styles);
  drawScreen(canvas, page, styles, plan, 0);
  return plan;
}

/** How far each box's text runs past the room inside it, after drawing; 0 or less when it fits. */
function overruns(canvas: DrawnCanvas): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [name, box] of Object.entries(canvas.boxes)) {
    const text = box.querySelector<HTMLElement>("[data-burfdeck='title'], [data-burfdeck='flow']");
    if (text === null) continue;
    const style = getComputedStyle(box);
    const room = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    result[name] = Math.round(text.getBoundingClientRect().height - room);
  }
  return result;
}

describe("boxes squeezed by the grid", () => {
  // The lectures' title page: the title's row and its neighbours' are as tall as their text, and
  // the empty rows between share what is left.
  const titlePage = layoutOf(
    "title",
    'areas = """',
    "kicker",
    ".",
    "title",
    "subtitle",
    ".",
    "credit",
    '"""',
    'rows = "auto 1fr auto auto 1fr auto"',
    "[box.kicker]",
    'role = "caption"',
    "[box.subtitle]",
    'role = "caption"',
    "[box.credit]",
    'role = "caption"',
  );
  const styles: PageStyles = { ...STYLES, boxes: { kicker: TEXT, subtitle: TEXT, credit: TEXT } };
  const longTitle = "# Shipping code in the age of AI, and what the Model Context Protocol changes";

  it("steps a title down when the rows around it leave it less room than its lines", async () => {
    const canvas = canvasOf(titlePage);
    const page = pageOf(
      longTitle,
      "",
      "::: kicker",
      "Innovation sprint lab, lecture one",
      ":::",
      "",
      "::: subtitle",
      "How assistants and agents change the way a team plans, writes, reviews and ships its software",
      ":::",
      "",
      "::: credit",
      "JP Burford",
      ":::",
    );
    const plan = await fitted(canvas, page, styles);
    expect(plan.titleStep).toBeGreaterThan(0);
    expect(overruns(canvas).title).toBeLessThanOrEqual(0);
    expect(plan.problems).toEqual([]);
  });

  it("says when the title is still cut off at its smallest size, and by how much", async () => {
    const canvas = canvasOf(titlePage);
    const crowded = Array.from({ length: 12 }, () => "A long line of words that the subtitle box carries over several lines of the slide").join(" ");
    const page = pageOf(longTitle, "", "::: subtitle", crowded, ":::", "", "::: kicker", crowded, ":::");
    const plan = await fitted(canvas, page, styles);
    const cut = plan.problems.filter((problem) => / is cut off even at \d+px, the smallest size the theme allows: the boxes around it leave it \d+px of the \d+px it needs\.$/.test(problem.message));
    expect(cut.length).toBeGreaterThan(0);
  });

  it("steps boxes down when, a heading and a sentence each, they are together taller than the slide", async () => {
    const commands = layoutOf("commands", 'areas = """', "what-1", "what-2", "what-3", "what-4", '"""', ...[1, 2, 3, 4].flatMap((n) => [`[box.what-${n}]`, 'role = "body"']));
    const canvas = canvasOf(commands);
    const sentence = "Claude drafts the design from the issue, and the team reviews it before anyone writes a line of code for it.";
    const page = pageOf(...[1, 2, 3, 4].flatMap((n) => [`::: what-${n}`, `### Step ${n}: write the design`, sentence, ":::", ""]));
    const plan = await fitted(canvas, page, { ...STYLES, boxes: { "what-1": TEXT, "what-2": TEXT, "what-3": TEXT, "what-4": TEXT } });
    expect(Math.max(...Object.values(plan.boxSteps))).toBeGreaterThan(0);
    for (const overrun of Object.values(overruns(canvas))) expect(overrun).toBeLessThanOrEqual(0);
    expect(plan.problems).toEqual([]);
  });
});

describe("boxes that step down together", () => {
  const cards = (together: boolean): Layout =>
    layoutOf("cards", 'areas = """', "card-1 card-2 card-3 card-4", '"""', ...[1, 2, 3, 4].flatMap((n) => [`[box.card-${n}]`, 'role = "body"', ...(together ? ['together = "cards"'] : [])]));
  const page = pageOf(
    "::: card-1",
    "### Branch",
    "A line of work kept apart from the main line until it is ready, reviewed and merged back in by the team.",
    ":::",
    "::: card-2",
    "### Commit",
    "A saved step.",
    ":::",
    "::: card-3",
    "### Merge",
    "Two lines joined.",
    ":::",
    "::: card-4",
    "### Tag",
    "A name for a commit.",
    ":::",
  );
  const styles: PageStyles = { ...STYLES, boxes: Object.fromEntries([1, 2, 3, 4].map((n) => [`card-${n}`, { ...TEXT, maxLines: 4 }])) };

  it("each takes its own size without `together`, and the size of the one that needs the smallest with it", async () => {
    const apart = await fitted(canvasOf(cards(false)), page, styles);
    expect(new Set(Object.values(apart.boxSteps)).size).toBeGreaterThan(1);
    const together = await fitted(canvasOf(cards(true)), page, styles);
    const steps = Object.values(together.boxSteps);
    expect(new Set(steps).size).toBe(1);
    expect(steps[0]).toBe(Math.max(...Object.values(apart.boxSteps)));
  });

  it("is refused on the title and on the box that flows", () => {
    const read = readLayout('areas = """\ntitle\nbody\n"""\n[box.title]\ntogether = "top"\n[box.body]\nflows = true\ntogether = "top"\n', "bad.toml", "bad");
    expect(read.problems.map((problem) => problem.message)).toEqual([
      "`together` is for the other boxes of a layout, such as cards; `title` is the title, which is sized by its own rule.",
      "`together` is for the other boxes of a layout, such as cards; `body` is the box that flows, which is sized by its own rule.",
    ]);
  });
});

describe("letters that reach past their lines", () => {
  it("are drawn whole: a box lets them reach past its edge by as much as the font says, and clips beyond", async () => {
    const titleBody = layoutOf("title-body", 'areas = """', "title", "body", '"""', "[box.body]", "flows = true");
    const canvas = canvasOf(titleBody);
    // A line height well under the font's own ascent and descent, as the lectures' Literata had.
    const tight: PageStyles = { ...STYLES, title: { ...STYLES.title, lineHeight: 0.8 } };
    await fitted(canvas, pageOf("# Agenda, going deeply", "", "- One point"), tight);
    const box = canvas.boxes.title;
    if (box === undefined) throw new Error("No title box.");
    const style = getComputedStyle(box);
    expect(style.overflow).toBe("clip");
    const margin = parseFloat(style.getPropertyValue("overflow-clip-margin"));
    expect(margin).toBeGreaterThan(0);
    // The letters' own top and bottom, as Chromium places them, lie inside the box and its margin.
    const range = document.createRange();
    range.selectNodeContents(box);
    const letters = [...range.getClientRects()];
    const edges = box.getBoundingClientRect();
    expect(Math.max(...letters.map((rect) => rect.bottom))).toBeLessThanOrEqual(edges.bottom + margin + 0.5);
    expect(Math.min(...letters.map((rect) => rect.top))).toBeGreaterThanOrEqual(edges.top - margin - 0.5);
  });
});

describe("a page's own text", () => {
  it("is reported when its layout has no box for it, rather than left out without a word", async () => {
    const profile = layoutOf("profile", 'areas = """', "title figure", "body figure", '"""', "[box.body]", 'role = "body"');
    const plan = await fitted(canvasOf(profile), pageOf("# About me", "", "I teach software engineering, and build tools for teaching it."));
    expect(plan.problems).toEqual([
      {
        code: "text-not-drawn",
        line: 3,
        message: "This text is not drawn: the profile layout has no box for a page's own text (one with `flows = true`). Move it into one of the layout's `:::` boxes, or give one of its boxes `flows = true`.",
      },
    ]);
  });

  it("is reported when the box it flows into sits in a row as tall as its content", async () => {
    const profile = layoutOf("profile", 'areas = """', "title", "body", ".", '"""', 'rows = "auto auto 1fr"', "[box.body]", "flows = true");
    const plan = await fitted(canvasOf(profile), pageOf("# About me", "", "I teach software engineering."));
    expect(plan.problems.map((problem) => problem.code)).toEqual(["text-box-unsized"]);
    expect(plan.problems[0]?.message).toMatch(/^The profile layout's `body` box, where this text goes, sits in a row as tall as its content/);
  });
});

describe("a table wider than its box", () => {
  it("has the words in its cells broken to fit, and is reported, on a phone's page", async () => {
    const titleBody = layoutOf("title-body", 'areas = """', "title", "body", '"""', "[box.body]", "flows = true");
    const canvas = canvasOf(titleBody, 390, 844);
    const phone: PageStyles = {
      title: { ...STYLES.title, sizes: [36, 30] },
      flow: { body: { font: "Atkinson Hyperlegible Next", sizes: [22, 18], lineHeight: 1.35 }, gap: 0.57, indent: 48 / 35 },
    };
    const page = pageOf(
      "# Ways of working",
      "",
      "| Practice | Scrum | Kanban | Extreme programming |",
      "|---|---|---|---|",
      "| Cadence | Sprints | Continuous | Iterations |",
      "| Roles | ProductOwner | Unprescribed | Customer-on-site |",
    );
    const plan = await fitted(canvas, page, phone);
    expect(plan.problems.map((problem) => problem.code)).toEqual(["table-wrapped"]);
    const table = canvas.boxes.body?.querySelector("table");
    const body = canvas.boxes.body;
    if (table === null || table === undefined || body === undefined) throw new Error("No table drawn.");
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(body.getBoundingClientRect().right + 0.5);
  });

  it("is left alone when it fits", async () => {
    const titleBody = layoutOf("title-body", 'areas = """', "title", "body", '"""', "[box.body]", "flows = true");
    const plan = await fitted(canvasOf(titleBody), pageOf("# Ways of working", "", "| A | B |", "|---|---|", "| one | two |"));
    expect(plan.problems).toEqual([]);
    expect(canvasOf(titleBody).boxes.body?.querySelector("[data-wrapped]")).toBeNull();
  });
});
