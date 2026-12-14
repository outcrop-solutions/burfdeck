// The fit report for one page: how it fitted, in numbers and in a sentence (issue 49). The app
// shows it to the author and the assistant tools give it to an assistant (summary, section 12),
// so both see the same thing.
//
// Since every page fits one way or another (it shrinks, then spills), the report is information,
// not a list of failures. What it has to make plain is which pages are probably bad slides even
// though they fit: one that spilled onto three or more screens has too much on it. Screens the
// author asked for with `---` are not spilling, so they are counted apart.
import type { PageFit, PageReport, Problem } from "@burfdeck/desktop/protocol";
import type { Layout, Page } from "@burfdeck/format";

/**
 * How page `name` fitted. With its `layout`, each box also says its role, and the box the text
 * flows into is named as the layout names it ("code" on the code layout) rather than "body".
 */
export function reportPage(name: string, number: number, layoutSet: string, page: Page, fit: PageFit, checks: Problem[], layout?: Layout, scroll = false): PageReport {
  const breaks = page.body.filter((item) => item.kind === "break").length;
  // Screens beyond the parts the author made with `---` are the ones the page spilled onto.
  const spilled = Math.max(fit.screens.length - (breaks + 1), 0);

  const boxes: PageReport["boxes"] = [];
  const role = (box: string): { role?: string } => {
    const found = layout?.boxes[box]?.role;
    return found === undefined ? {} : { role: found };
  };
  if (page.title !== undefined && fit.titleStep !== undefined && fit.titleSize !== undefined) {
    boxes.push({ box: "title", ...role("title"), size: fit.titleSize, step: fit.titleStep, steps: fit.sizes.title.length });
  }
  if (page.body.some((item) => item.kind !== "break")) {
    const flowing = Object.values(layout?.boxes ?? {}).find((box) => box.flows)?.name ?? "body";
    boxes.push({ box: flowing, ...role(flowing), size: fit.bodySize, step: fit.bodyStep, steps: fit.sizes.body.length });
  }
  // Where a box is drawn, when the layout moves it up under the box it follows or shrinks it to its
  // content. Not on a set that stacks its screens: there every row is already only as tall as its
  // content, and nothing is moved or shrunk (engine, grid.ts's asBlock).
  const stacked = fit.heights !== undefined;
  const placed = (box: string): Pick<PageReport["boxes"][number], "height" | "follows" | "moved"> => {
    const height = stacked ? undefined : fit.boxHeights?.[box];
    const follows = layout?.boxes[box]?.follow;
    const moved = stacked || follows === undefined ? undefined : fit.moved?.map((screen) => screen[box] ?? 0);
    return {
      ...(height === undefined ? {} : { height }),
      ...(moved === undefined || follows === undefined || moved.every((by) => by === 0) ? {} : { follows, moved }),
    };
  };
  for (const [box, step] of Object.entries(fit.boxSteps)) {
    const sizes = fit.sizes.boxes[box] ?? fit.sizes.body;
    boxes.push({ box, ...role(box), size: sizes[Math.min(step, sizes.length - 1)] ?? 0, step, steps: sizes.length, ...placed(box) });
  }

  const shrank = boxes.filter((box) => box.step > 0);
  const verdict: PageReport["verdict"] = spilled >= 2 ? "too-long" : spilled === 1 ? "spilled" : shrank.length > 0 ? "shrank" : "fits";
  const smaller = shrank.map((box) => `${box.box} at ${box.size}px`).join(", ");
  // On a set that stacks its screens down each sheet, how full a text box is says little: the box
  // is only as tall as its text. What matters is how much of a sheet the page takes, and a page
  // spills only when it is taller than a whole sheet.
  const room = fit.sheetRoom;
  const sheet = fit.heights === undefined || room === undefined || room <= 0 ? undefined : fit.heights.map((height) => Math.round(Math.min(height / room, 1) * 100) / 100);
  const share = sheet === undefined ? "" : sheet.map((value) => `${Math.round(value * 100)}%`).join(" and ");
  // On a set that scrolls (the phone's, issue 136) there are no sheets: each page is its own
  // printed page, as tall as its block, so the report says how tall that is, in pixels and as a
  // share of one screen, which is what a reader scrolls past.
  const tall = (fit.heights ?? []).map((height) => `${height} pixels`).join(" and ");
  const summary =
    sheet !== undefined && scroll
      ? {
          fits: `Is ${tall} tall, ${share} of a screen.`,
          shrank: `Is ${tall} tall, ${share} of a screen, smaller: ${smaller}.`,
          spilled: "Taller than a whole screen, so it continues onto a second. Fine if the page is meant to be long; cut it if not.",
          "too-long": `Taller than a whole screen, continuing onto ${spilled + 1}: probably a bad slide. Cut it, or split it into pages.`,
        }[verdict]
      : sheet === undefined
      ? {
          fits: "Fits at the largest size.",
          shrank: `Fits, smaller: ${smaller}.`,
          spilled: `Spilled onto a second screen${smaller === "" ? "" : `, ${smaller}`}. Fine if the page is meant to be long; cut it if not.`,
          "too-long": `Spilled onto ${spilled + 1} screens${smaller === "" ? "" : `, ${smaller}`}: probably a bad slide. Cut it, or split it into pages.`,
        }[verdict]
      : {
          fits: `Takes ${share} of a sheet.`,
          shrank: `Takes ${share} of a sheet, smaller: ${smaller}.`,
          spilled: "Taller than a whole sheet, so it continues onto a second. Fine if the page is meant to be long; cut it if not.",
          "too-long": `Taller than a whole sheet, continuing onto ${spilled + 1}: probably a bad slide. Cut it, or split it into pages.`,
        }[verdict];

  return {
    page: name,
    number,
    layoutSet,
    screens: fit.screens.length,
    breaks,
    boxes,
    fullness: fit.fullness.map((value) => Math.round(value * 100) / 100),
    ...(sheet === undefined ? {} : { sheet }),
    ...(sheet !== undefined && scroll ? { scroll: true } : {}),
    problems: [...checks, ...fit.problems].sort((a, b) => a.line - b.line),
    verdict,
    summary,
  };
}
