// The fit report as text an assistant reads: what `check_deck` returns (issue 51).
//
// The report is the first thing an assistant reads after writing pages, before any picture,
// because it is exact and costs almost nothing (summary, section 12). So it is written to be
// scanned: a line of totals, then one entry per page in the deck's order, then the pages worth a
// picture. Since every page fits one way or another (it shrinks, then spills), nothing here is an
// error. What it must make impossible to miss is a page that spilled onto three or more screens:
// it fits, but it is probably a bad slide, and an assistant that treats a successful spill as
// finished leaves the author a deck of overflowing pages.
import type { PageReport } from "@burfdeck/desktop/protocol";

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

const VERDICT: Record<PageReport["verdict"], string> = {
  fits: "fits",
  shrank: "shrank",
  spilled: "spilled",
  "too-long": "TOO LONG, probably a bad slide",
};

/** One page's entry: its verdict and numbers on the first line, then what to do, then problems. */
function pageText(page: PageReport): string[] {
  const madeByBreaks = page.breaks > 0 ? ` (${plural(page.breaks + 1, "part")} made with ---)` : "";
  const sizes = page.boxes.map((box) => `${box.box} ${box.size}px${box.step > 0 ? ` (size ${box.step + 1} of ${box.steps})` : ""}`).join(", ");
  // On a set that stacks its pages down each sheet, how much of a sheet a page takes; otherwise
  // how full its text box is.
  const full =
    page.sheet !== undefined
      ? ` Takes ${page.sheet.map((value) => `${Math.round(value * 100)}%`).join(", ")} of a sheet.`
      : page.boxes.some((box) => box.box === "body") && page.fullness.length > 0
        ? ` Text box ${page.fullness.map((value) => `${Math.round(value * 100)}%`).join(", ")} full.`
        : "";
  const lines = [`${page.number}. ${page.page}: ${VERDICT[page.verdict]}. ${plural(page.screens, "screen")}${madeByBreaks}.${sizes === "" ? "" : ` ${sizes[0]?.toUpperCase()}${sizes.slice(1)}.`}${full}`];
  if (page.verdict !== "fits") lines.push(`   ${page.summary}`);
  // Boxes the layout moves up under the box above (`follow`) or shrinks to their content
  // (`height = "content"`), so a picture is not needed to know where they are drawn.
  const placed = page.boxes.flatMap((box) => [
    ...(box.moved === undefined || box.follows === undefined
      ? []
      : [`${box.box} drawn ${new Set(box.moved).size === 1 ? `${box.moved[0]}px` : `${box.moved.map((by) => `${by}px`).join(", ")} (by screen)`} higher, under ${box.follows}`]),
    ...(box.height === undefined ? [] : [`${box.box} ${box.height}px tall, as its content`]),
  ]);
  if (placed.length > 0) lines.push(`   Placed: ${placed.join("; ")}.`);
  for (const problem of page.problems) lines.push(`   Line ${problem.line}: ${problem.message}`);
  return lines;
}

/**
 * The whole deck's report, as `check_deck` gives it. `projectProblems` are wrong with the project
 * rather than one page (a layout missing from one of the theme's sets, issue 37); they come first,
 * because a page type they rule out may be the very one an assistant was about to use.
 */
export function reportText(title: string, layoutSet: string, pages: PageReport[], projectProblems: string[] = []): string {
  const count = (verdict: PageReport["verdict"]): number => pages.filter((page) => page.verdict === verdict).length;
  const screens = pages.reduce((sum, page) => sum + page.screens, 0);
  const withProblems = pages.filter((page) => page.problems.length > 0);
  const totals = [
    `${count("fits")} fit at the largest size`,
    `${count("shrank")} shrank`,
    `${count("spilled")} spilled onto a second screen`,
    `${count("too-long")} spilled onto three or more (probably bad slides)`,
  ].join(", ");
  const header = `${title}, ${layoutSet} layouts: ${plural(pages.length, "page")}, ${plural(screens, "screen")}. ${totals}. ${
    withProblems.length === 0 ? "No page has problems." : `${plural(withProblems.length, "page has", "pages have")} problems.`
  }`;

  // The pages worth a picture: the ones that spilled or have problems. A page that only shrank
  // fits, and its numbers say how far it shrank.
  const flagged = pages.filter((page) => page.verdict === "spilled" || page.verdict === "too-long" || page.problems.length > 0);
  const why = (page: PageReport): string =>
    [page.verdict === "too-long" ? "too long" : page.verdict === "spilled" ? "spilled" : "", page.problems.length > 0 ? plural(page.problems.length, "problem") : ""]
      .filter((reason) => reason !== "")
      .join(", ");
  const footer =
    flagged.length === 0
      ? "Nothing is flagged. Look at a picture (render_slide) only of pages you changed."
      : `Worth fixing, then a look with render_slide: ${flagged.map((page) => `${page.number}. ${page.page} (${why(page)})`).join("; ")}.`;

  const project = projectProblems.length === 0 ? [] : ["The project:", ...projectProblems.map((problem) => `   ${problem}`), ""];
  return [header, "", ...project, ...pages.flatMap(pageText), "", footer].join("\n");
}
