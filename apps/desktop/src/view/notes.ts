// The page's speaker notes in the presenter view, drawn as they were written: bold and italic,
// bulleted and numbered lists with their sub-lists indented, quotes, code and links (issue 209).
// The page's cues, the prompts for the presenter alone (`::: cues`, issue 211), are drawn the same
// way, by the same two functions, above the notes.
//
// The notes used to be flattened to plain text, one paragraph per item, so a bold label, a
// bulleted summary or a command to type all came out as one run of words. The page's parser
// already gives the presenter view the notes box's whole markdown tree; it was being thrown away.
//
// Turning that markdown into HTML with a library of its own here would have been shorter, but it
// would be a second way of drawing markdown in burfdeck, free to disagree with the first: the same
// notes printed at the foot of an A4 handout could keep a quote or a list that the presenter view
// dropped, or the other way round. So the notes are drawn by the engine's own `drawItems`, the
// call that draws every box's items on a slide and the notes box on a handout. What the notes
// keep is therefore the same in both places. How they look is not: the handout takes the theme's
// sizes and colours, while the presenter view keeps its own type, sized for reading at a glance
// from a step or two away (view.css, "#presenter .notes-text"). So the sizes `applyStep` would set
// are never applied here; the presenter view's style sheet sizes everything instead.
//
// Two things are changed after drawing, because the presenter view is not a page:
//
// - A link is drawn as text, not as a link. Clicking a link in the presenter view would send the
//   presenter's window to the address in the middle of a talk, which nobody wants.
// - A picture is left out, as it always was here (pictures in notes are a later piece of work).
//   It has to go from the markdown before it is drawn, not afterwards: the browser starts loading
//   a picture as soon as the element exists, and a picture from the web would then reach the
//   network while presenting, which a deck's slides never do.
import { STAND_IN_STYLES, drawItems } from "@burfdeck/engine";
import type { Item, Page } from "@burfdeck/format";

/** How far each level of a list is indented, in the notes' own text size. */
const INDENT_EM = 1.3;

type Node = Item["content"][number];

/** The markdown with its pictures taken out, at any depth (a picture inside a link, say). */
function withoutPictures(nodes: Node[]): Node[] {
  return nodes
    .filter((node) => node.type !== "image" && node.type !== "imageReference")
    .map((node) => ("children" in node ? ({ ...node, children: withoutPictures(node.children as Node[]) } as Node) : node));
}

/** Whether markdown has any words in it: an item that was only a picture has none left. */
function hasText(nodes: unknown[]): boolean {
  return nodes.some((node) => {
    if (typeof node !== "object" || node === null) return false;
    const value = (node as { value?: unknown }).value;
    if (typeof value === "string" && value.trim() !== "") return true;
    const children = (node as { children?: unknown[] }).children;
    return Array.isArray(children) && hasText(children);
  });
}

/**
 * The items worth drawing from the page's `box`, its notes or its cues: pictures taken out, and
 * items left with no words dropped. None at all when nothing but `---` breaks is left, so a page
 * with no notes shows "No notes for this page." and a page with no cues shows no cues.
 */
export function notesItems(page: Page, box: "notes" | "cues"): Item[] {
  const items = (page.boxes[box]?.items ?? [])
    .map((item) => ({ ...item, content: withoutPictures(item.content) }))
    .filter((item) => item.kind === "break" || hasText(item.content));
  return items.some((item) => item.kind !== "break") ? items : [];
}

/**
 * Draws `items` (from `notesItems`) into `into`, replacing what was there. Gives nothing back: the
 * caller already knows from `items` whether there were any notes.
 */
export function drawNotes(into: HTMLElement, items: Item[]): void {
  // Only the number after each numeral ("1.") is read from these styles; every size and font is
  // left to view.css, because drawItems sets no sizes until applyStep, which is never called here.
  const flow = drawItems(into, items, STAND_IN_STYLES.flow);
  // Each level of a list is indented by its depth. On a slide applyStep does this in pixels at the
  // theme's size; here it is in the notes' own text size, so it follows view.css.
  for (const bullet of flow.querySelectorAll<HTMLElement>('[data-kind="bullet"]')) {
    const depth = Number(bullet.dataset.depth ?? "1");
    bullet.style.paddingLeft = `${INDENT_EM * depth}em`;
    const marker = bullet.querySelector<HTMLElement>(":scope > [data-marker]");
    if (marker !== null) Object.assign(marker.style, { left: `${INDENT_EM * (depth - 1)}em`, width: `${INDENT_EM}em` });
  }
  // A link becomes plain text in a span, marked so view.css can underline it. With no `href` left
  // there is nothing for a click to open.
  for (const link of flow.querySelectorAll("a")) {
    const text = into.ownerDocument.createElement("span");
    text.className = "link";
    text.append(...link.childNodes);
    link.replaceWith(text);
  }
}
