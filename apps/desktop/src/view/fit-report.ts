// The fit report panel under the slide, beside the editor (issue 57), to the Penpot boards "Main
// window / dark" and "Fit feedback" (design/app/).
//
// It shows how the page on show fitted, box by box: the size each settled on and which of the
// theme's sizes that is (the dots), how full the text box is on the screen shown, and the outcome
// in a word. On a layout set that stacks its pages down a sheet (a handout), a text box is never
// full in that sense, since the page is cut to its content; the row says instead how much of a
// sheet the screen takes, which is what decides whether the next page shares its sheet. Beside the rows, the page's verdict in a sentence, and its problems, each of which
// takes nvim to its line when clicked.
//
// It is drawn from the report the server sends with the page: the very report the assistant's
// check_deck reads (packages/server/src/report.ts), so the author and an assistant see the same
// thing. The window works nothing out about the fit itself.
import type { Page } from "@burfdeck/format";
import type { PageReport, Problem, ServerMessage } from "../protocol.js";

type PageMessage = Extract<ServerMessage, { type: "page" }>;

/** An outcome badge's kind: its colours, and its icon. */
type Outcome = "fits" | "shrunk" | "spilled" | "warning" | "error";
const ICONS: Record<Outcome, string> = { fits: "✓", shrunk: "⤡", spilled: "⧉", warning: "⚠", error: "⊗" };

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

/** Problems that stop something being shown as written, rather than warn about it. */
const ERRORS = new Set(["item-too-big", "title-too-long", "page-cut"]);

/** One box's outcome, in a word and a kind. */
function outcomeOf(box: PageReport["boxes"][number], report: PageReport, flows: boolean): { kind: Outcome; label: string } {
  const problems = report.problems;
  if (flows) {
    if (problems.some((problem) => problem.code === "item-too-big")) return { kind: "error", label: "Block too big" };
    const spilled = report.screens - (report.breaks + 1);
    if (spilled > 0) return { kind: spilled >= 2 ? "error" : "spilled", label: report.sheet === undefined ? `${report.screens} screens` : "Over a sheet" };
  }
  if (box.box === "title" && problems.some((problem) => problem.code === "title-too-long")) return { kind: "error", label: "Too long" };
  if (!flows && problems.some((problem) => problem.code === "box-too-long" && problem.message.includes(`\`${box.box}\``))) return { kind: "warning", label: "At smallest" };
  if (box.step > 0) return { kind: "shrunk", label: `Shrunk to ${box.size}` };
  return { kind: "fits", label: "Fits" };
}

/** The line where a page that spilled spills: its first item on its second screen. */
function spillLine(page: PageMessage, parsed: Page): number | undefined {
  const piece = page.fit.screens[1]?.pieces[0];
  return piece === undefined ? undefined : parsed.body[piece.item]?.line;
}

/** The verdict as a heading and the sentence under it. */
function verdictOf(page: PageMessage, parsed: Page): { kind: Outcome; heading: string; text: string } {
  const report = page.report;
  const line = spillLine(page, parsed);
  const at = line === undefined ? "" : ` at line ${line}`;
  switch (report.verdict) {
    case "too-long":
      return { kind: "error", heading: `Too long: ${report.screens} screens`, text: report.summary };
    case "spilled":
      // On a stacked handout a page spills only when it is taller than a whole sheet.
      return { kind: "spilled", heading: report.sheet === undefined ? `Spilled${at}` : `Continues on the next sheet${at}`, text: report.summary };
    case "shrank":
      return { kind: "shrunk", heading: "Shrank to fit", text: report.summary };
    default:
      return { kind: "fits", heading: "Fits", text: report.summary };
  }
}

/**
 * The panel for `page`, showing `screen` of it (the text box's fullness is the screen's own).
 * `goto` takes nvim to a line of the page.
 */
export function fitReportPanel(page: PageMessage, parsed: Page, screen: number, goto: (line: number) => void): HTMLElement {
  const report = page.report;
  const panel = element("section", "fit-report");
  panel.setAttribute("aria-label", "Fit report");

  const header = element("div", "report-header");
  header.append(
    element("h2", "report-title", "Fit report"),
    // The layout set it was fitted in, since the same page fits differently on slides and on paper.
    element("span", "report-about", `page ${report.number} · ${report.layoutSet}${page.took === undefined ? "" : ` · fitted in ${page.took} ms`}`),
  );

  // The rows, one a box.
  const rows = element("div", "rows");
  for (const box of report.boxes) {
    // The box the text flows into: neither the title nor one of the other boxes, which the fit
    // lists by name with their own sizes.
    const flows = box.box !== "title" && !(box.box in page.fit.boxSteps);
    const outcome = outcomeOf(box, report, flows);
    const row = element("div", "row");
    row.dataset.box = box.box;
    const name = element("div", "box");
    name.append(element("b", "name", box.box), element("span", "role", `role ${box.role ?? box.box}`));
    const size = element("div", "size");
    const dots = element("span", "dots");
    dots.title = `Size ${box.step + 1} of the ${box.steps} the theme allows`;
    for (let step = 0; step < box.steps; step++) dots.append(element("i", step === box.step ? "dot current" : "dot"));
    size.append(element("span", "px", `${box.size}px`), dots);
    const fullness = element("div", "fullness");
    const track = element("span", "track");
    const share = flows ? report.sheet?.[screen] : undefined;
    const full = share ?? (flows ? report.fullness[screen] : undefined);
    if (full !== undefined) {
      const fill = element("i", `fill ${outcome.kind}`);
      fill.style.width = `${Math.min(full, 1) * 100}%`;
      track.append(fill);
    }
    // A set that scrolls has no sheets: the share is of one screen of the column.
    const whole = report.scroll === true ? "screen" : "sheet";
    if (share !== undefined) {
      fullness.title = `How much of a ${whole} this screen takes, under its label`;
      fullness.classList.add("sheet");
    }
    fullness.append(track, element("span", "percent", full === undefined ? "n/a" : share === undefined ? `${Math.round(full * 100)}%` : `${Math.round(full * 100)}% of a ${whole}`));
    const badge = element("span", `badge ${outcome.kind}`);
    badge.append(element("i", "icon", ICONS[outcome.kind]), element("span", "label", outcome.label));
    row.append(name, size, fullness, badge);
    rows.append(row);
  }

  // Beside them: the verdict, and the page's problems.
  const side = element("div", "side");
  const verdict = verdictOf(page, parsed);
  const note = element("div", `note ${verdict.kind}`);
  note.append(element("b", "note-heading", verdict.heading), element("p", "note-text", verdict.text));
  side.append(note);
  if (report.problems.length > 0) {
    const list = element("ul", "problems");
    list.setAttribute("aria-label", "Problems");
    for (const problem of report.problems) list.append(problemItem(problem, page.page, goto));
    side.append(list);
  }

  const body = element("div", "report-body");
  body.append(rows, side);
  panel.append(header, body);
  return panel;
}

/** One problem: what is wrong, where, and a click that takes nvim there. */
function problemItem(problem: Problem, page: string, goto: (line: number) => void): HTMLLIElement {
  const item = element("li", "problem");
  const button = element("button", ERRORS.has(problem.code) ? "error" : "warning");
  button.type = "button";
  button.title = "Go to this line in nvim";
  const text = element("span", "text");
  text.append(element("span", "message", problem.message), element("span", "where", `pages/${page}.md:${problem.line}`));
  button.append(element("i", "icon", ERRORS.has(problem.code) ? ICONS.error : ICONS.warning), text);
  button.addEventListener("click", () => goto(problem.line));
  item.append(button);
  return item;
}
