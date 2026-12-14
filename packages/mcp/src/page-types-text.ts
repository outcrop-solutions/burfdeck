// The theme's page types as text an assistant reads before writing a page: what `list_page_types`
// returns (issue 50).
//
// This is the tool that lets an assistant write a page that fits first time (summary, section
// 12): told that the body holds about 11 one-line points of about 108 characters, it writes 9
// rather than 20. So each box says how a page writes it, whether it is required, and how much it
// holds at each size, in plain counts (points, lines, characters) rather than pixels. The counts
// are rough, and say so: check_deck gives the exact answer once the page is written.
import type { BoxInfo, PageTypeInfo } from "@burfdeck/desktop/protocol";

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** Sizes as an assistant reads them: "64, 56 or 48px". */
function sizes(box: BoxInfo): string {
  const all = box.steps.map((step) => step.size);
  if (all.length === 1) return `${all[0]}px`;
  return `${all.slice(0, -1).join(", ")} or ${all.at(-1)}px`;
}

/** How a page writes a box. */
function written(box: BoxInfo): string {
  if (box.name === "title") return "`# Title`";
  if (box.flows) return "the page's text below the title";
  if (box.role === "figure") return `\`::: ${box.name}\` holding a picture, \`![what it shows](file.png)\``;
  return `\`::: ${box.name}\` … \`:::\``;
}

/** One box's line. */
function boxText(box: BoxInfo, layoutHasFlow: boolean): string {
  const how = [written(box), box.required ? "required" : "optional"];
  const head = `- ${box.name} (${how.join(", ")})`;
  if (box.role === "figure") return `${head}: the picture is scaled to fill the box, never cropped.`;
  if (box.flows) {
    const where = box.columns !== undefined && box.columns > 1 ? `, in ${box.columns} columns, each holding` : ". One screen holds";
    // Code is counted in lines; anything else in one-line points, which have a little space
    // between them, and in lines for running text.
    const amounts = box.steps
      .map((step) =>
        box.role === "code"
          ? `${plural(step.lines ?? 0, "line")} of code of about ${step.characters} characters at ${step.size}px`
          : `${plural(step.points ?? 0, "one-line point")} (${plural(step.lines ?? 0, "line")} of about ${step.characters} characters) at ${step.size}px`,
      )
      .join("; ");
    const spill = box.continuesAs === undefined ? "More spills onto another screen." : `More spills onto another screen, drawn in the ${box.continuesAs} layout.`;
    return `${head}: ${sizes(box)}${where} about ${amounts}. ${spill}`;
  }
  const first = box.steps[0];
  const limit = box.maxLines === undefined ? "" : `, at most ${plural(box.maxLines, "line")}`;
  const across = first === undefined ? "" : `; about ${first.characters} characters a line at ${first.size}px`;
  const room = layoutHasFlow && !box.required ? " Filling it leaves less room for the text." : "";
  return `${head}: ${sizes(box)}${limit}${across}.${room}`;
}

/**
 * The theme's page types, as `list_page_types` gives them. `cannotChoose` are the page types left
 * out because their layout is missing from one of the theme's sets (issue 37): they are named, with
 * why, so an assistant that finds one named in a page knows not to copy it.
 */
export function pageTypesText(theme: string, layoutSet: string, pageTypes: PageTypeInfo[], cannotChoose: { name: string; reason: string }[] = []): string {
  const fallback = pageTypes.find((pageType) => pageType.isDefault)?.name;
  const lines = [
    `The ${theme} theme, ${layoutSet} layouts: ${plural(pageTypes.length, "page type")}.`,
    "",
    "A page names its page type in its front matter, and nothing else: no font, size, colour or position, which all come from the theme.",
    "",
    "    ---",
    `    type: ${pageTypes.find((pageType) => pageType.look !== undefined)?.name ?? fallback ?? "title-body"}`,
    "    ---",
    "",
    `${fallback === undefined ? "Every page must name one." : `A page that names none is ${fallback}.`} A page writes its title as \`# Title\` (a \`#\` line ending in \`\\\` breaks the title there and carries it on to the next line), its main text (points, paragraphs, tables, code) below it, and any other box as \`::: name\` on a line, its content, then \`:::\`. A page can split itself into screens with a line of \`---\`.`,
    "",
    "The amounts below are rough, measured in the theme's own fonts. Write to them, then check with check_deck: a page that does not fit shrinks its text, then spills onto more screens, and three screens or more is probably a bad slide.",
  ];
  for (const pageType of pageTypes) {
    const look = pageType.look === undefined ? "the default look" : `the ${pageType.look} look`;
    lines.push("", `${pageType.name}: the ${pageType.layout} layout, in ${look}${pageType.isDefault ? " (the default)" : ""}.`);
    const hasFlow = pageType.boxes.some((box) => box.flows);
    for (const box of pageType.boxes) lines.push(boxText(box, hasFlow));
  }
  if (cannotChoose.length > 0) {
    lines.push("", `Not to be used: ${plural(cannotChoose.length, "page type")} of the theme cannot be chosen until its layout is added to every set.`);
    for (const ruledOut of cannotChoose) lines.push(`${ruledOut.name}: ${ruledOut.reason}`);
  }
  return lines.join("\n");
}
