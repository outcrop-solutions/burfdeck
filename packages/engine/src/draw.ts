// What every part of the engine that draws text shares: the size steps a style is drawn at, the
// check that its font has been loaded (fonts never come from the computer), turning a page's
// markdown into DOM without ever reading it as HTML, and the few rules every drawn item needs.
//
// The body (fit.ts) and the title (title.ts) both draw through here, so text is drawn and
// measured the same way wherever it is on a slide.
import type { Item } from "@burfdeck/format";
import { toDom } from "hast-util-to-dom";
import { toHast } from "mdast-util-to-hast";

/** How one kind of text looks, as far as fitting needs: everything that changes its size. */
export interface TextStyle {
  font: string;
  weight?: number;
  italic?: boolean;
  /** The size steps in canvas pixels, largest first. */
  sizes: number[];
  /** A multiple of the size. */
  lineHeight: number;
  /** Letter spacing, as a fraction of the size. */
  tracking?: number;
  /**
   * The font code written inside a sentence is drawn in: the theme's code role's font. Without
   * it, inline code is drawn in the text's own font. It is part of the text's style, rather than
   * only paint, because a different font takes a different width and so moves where lines break:
   * whatever measures the text has to load it first (`fontsReady`).
   */
  codeFont?: string;
}

/**
 * Turns an item's markdown into DOM nodes. Raw HTML written in a page is dropped, never drawn: a
 * page is words and pictures, and HTML in it could restyle the slide (which pages may never do)
 * or run script. `toHast` already drops raw HTML unless told to keep it; the filter states the rule
 * here as well, so turning that option on for some other reason cannot quietly let HTML through.
 * (The tests cannot tell the two guards apart: they show only that no HTML is drawn.) Each
 * top-level node is converted on its own into one fragment, so an item left with nothing to draw
 * is simply empty.
 */
export function toFragment(document: Document, content: Item["content"]): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const hast = toHast({ type: "root", children: content.filter((node) => node.type !== "html") });
  for (const child of hast.type === "root" ? hast.children : [hast]) {
    if (child.type === "doctype") continue;
    fragment.append(toDom(child, { document }));
  }
  return fragment;
}

/** The size a style takes at a step. A style with fewer steps than the body keeps its smallest. */
export function sizeAt(style: TextStyle, step: number): number {
  return style.sizes[Math.min(step, style.sizes.length - 1)] ?? 0;
}

/**
 * Waits for every font the styles name, and fails if one has not been loaded into the page. The
 * browser would otherwise draw the text in some font from the computer without a word, and a
 * different font wraps differently: the page would split one way here and another way on the
 * lecture-hall machine. Fonts come only from the theme's folder.
 */
export async function fontsReady(document: Document, styles: TextStyle[]): Promise<void> {
  const loaded = new Set([...document.fonts].map((face) => face.family.replace(/^["']|["']$/g, "")));
  for (const style of styles) {
    if (!loaded.has(style.font)) {
      throw new Error(`Font "${style.font}" has not been loaded into the page. burfdeck never uses fonts from the computer, so it cannot measure text in it.`);
    }
    const face = `${style.italic === true ? "italic " : ""}${style.weight ?? 400} ${sizeAt(style, 0)}px "${style.font}"`;
    await document.fonts.load(face);
    // Inline code, in the code role's font, in the text's own weight and slant (draw.ts's base
    // styles): checked and waited for like the text's font, since it is measured with it.
    if (style.codeFont !== undefined && style.codeFont !== style.font) {
      if (!loaded.has(style.codeFont)) {
        throw new Error(`Font "${style.codeFont}" has not been loaded into the page. burfdeck never uses fonts from the computer, so it cannot measure inline code in it.`);
      }
      await document.fonts.load(face.replace(`"${style.font}"`, `"${style.codeFont}"`));
    }
  }
  await document.fonts.ready;
}

/**
 * The few rules every drawn item needs, added to the page once. They clear the browser's own
 * spacing (a paragraph's margins, a list's indent), because the space between items is the theme's
 * gap and nothing else, and a stray margin would change every measurement. A picture is never
 * taller than the box it is drawn in (`--burfdeck-room`, set by fitFlow), and each line of code is
 * one line tall even when it is empty. A code block too wide for its box even at the smallest code
 * size is marked `data-wrapped` (fit.ts, fitCodeWidth): its long lines then wrap, anywhere if they
 * must, and each line's continuation starts two characters further in than the line itself
 * (`--burfdeck-lead`, the line's own leading spaces, set by fit.ts's splitLines), so it reads as
 * part of the line above rather than as a line of its own. A table too wide for its box is marked
 * the same way (fit.ts, fitTableWidth), and the words in its cells may then break anywhere.
 *
 * Colours come from variables the theme sets on the canvas (theme.ts): a bullet is drawn in
 * `--burfdeck-bullet`, and its box's `data-bullet` gives its shape. A code block sits on a panel in
 * `--burfdeck-code-bg`. When the theme gives the code role `padding`, the canvas is marked
 * `data-code-panel` and each block has that padding inside its panel, with corners rounded by the
 * role's `radius` (`--burfdeck-code-padding`, `--burfdeck-code-radius`, set by theme.ts). The text
 * is then fitted inside the padding, so the panel stays inside its box. Without padding, the panel
 * reaches past the code by a shadow of half the code's size, as it always has; a box clips at its
 * edges, so that shadow is cut off wherever the code fills the box's width, which is why themes
 * that want room around their code give it padding. Without a theme the variables are unset, and
 * bullets take the text's colour and code has no panel.
 */
/**
 * The rules that draw each level of bullet in its own shape and colour (issue 138). The theme
 * writes each level's shape on the box as `data-bullet-1`, `data-bullet-2` and so on, and its
 * colour as `--burfdeck-bullet-1` and so on (theme.ts); these rules pick them by the item's depth.
 * The chevron is the stroke M2 1 L7 5 L2 9 in a 10 by 10 box, cut out of a square of the bullet's
 * colour, so it takes any colour the theme names. A theme with one bullet table writes the same
 * shape and colour at every level, and draws exactly as before bullets had levels.
 */
const CHEVRON = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><path d='M2 1 L7 5 L2 9' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/></svg>")}")`;
/** The deepest level a theme's bullets are written out for; deeper items take this level's bullet. */
export const BULLET_DEPTHS = 6;
function bulletLevelRules(): string {
  const rules: string[] = [];
  for (let depth = 1; depth <= BULLET_DEPTHS; depth++) {
    const marker = (shape?: string): string =>
      `[data-bullet-${depth}${shape === undefined ? "" : `="${shape}"`}] [data-kind="bullet"][data-depth="${depth}"] > [data-marker]:empty::before`;
    rules.push(
      `${marker()} { width: 0.4em; height: 0.4em; border-radius: 0; background: var(--burfdeck-bullet-${depth}, currentColor); }`,
      `${marker("round")} { border-radius: 50%; }`,
      `${marker("dash")} { width: 0.6em; height: 0.12em; }`,
      `${marker("chevron")} { width: 0.5em; height: 0.5em; mask: ${CHEVRON} center / contain no-repeat; }`,
    );
  }
  return rules.join("\n");
}

/** Each font's overhang at a size, worked out once: see inkOverhang. */
const overhangs = new Map<string, number>();

/**
 * How far a style's letters reach past the top and bottom of their lines, in pixels, at `size`.
 *
 * A line is `line-height` tall, but a font draws its letters in a taller space when its ascent and
 * descent add up to more than that: Literata as shipped reaches 1.177 of its size above the
 * baseline and 0.308 below, 1.485 in all, and a title set at a line height of 1.1 has its letters
 * standing 0.19 of the size past each line, top and bottom. Inside the line that does no harm. But
 * a box ends where its last line ends, and it clipped everything past its edge, so the tail of the
 * g in "Agenda" was cut off while the fit report said the title fitted: the fit measures lines,
 * and the lines did fit.
 *
 * So a box lets its letters reach this far past its edge (`allowInk`), and still clips anything
 * further, such as a line that does not fit at all. The figure comes from the font itself, as
 * Chromium reads it, the same ascent and descent it draws with, through a canvas's measureText,
 * so nothing here is estimated. The letters of the first and last lines are then drawn whole, in
 * the gap around the box, and nothing about where lines break or pages split changes.
 */
export function inkOverhang(document: Document, style: TextStyle, size: number): number {
  const face = `${style.italic === true ? "italic " : ""}${style.weight ?? 400} ${size}px "${style.font}"`;
  const key = `${face} / ${style.lineHeight}`;
  const known = overhangs.get(key);
  if (known !== undefined) return known;
  const context = document.createElement("canvas").getContext("2d");
  if (context === null) return 0;
  context.font = face;
  const metrics = context.measureText("Hg");
  const overhang = Math.max(0, Math.ceil((metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent - size * style.lineHeight) / 2));
  overhangs.set(key, overhang);
  return overhang;
}

/**
 * Lets the letters of a box's first and last lines draw `overhang` pixels past its edge
 * (inkOverhang says why). Boxes clip with `overflow: clip` (grid.ts) so that this margin applies.
 */
export function allowInk(box: HTMLElement | null, overhang: number): void {
  box?.style.setProperty("overflow-clip-margin", `${overhang}px`);
}

/**
 * The room inside a box's padding: what its text is fitted into. A box drawn on a panel has
 * padding, and its text must never touch the panel's edge or run past it (issue 138). The box's
 * own size includes the padding, so every place that asks how much room a box has asks this.
 */
export function roomOf(element: HTMLElement): { width: number; height: number; padding: { top: number; bottom: number } } {
  const style = getComputedStyle(element);
  const top = parseFloat(style.paddingTop) || 0;
  const bottom = parseFloat(style.paddingBottom) || 0;
  const sides = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return { width: element.clientWidth - sides, height: element.clientHeight - top - bottom, padding: { top, bottom } };
}

/**
 * Adds the base rules (described above, before the bullet rules) to the page, once. Three of them
 * carry more reasoning than a line of CSS can:
 *
 * Inline code (code inside a sentence, not a code block) is drawn in the code role's font, named
 * by `--burfdeck-code-font` on each item (fit.ts's applyStep, title.ts's drawTitle), at the size
 * of the text around it, and it wraps like the words around it. It used to inherit the text's font
 * and keep `white-space: pre`, so `project_final_v3_really_final.c` looked like any other word and
 * could not break: near the end of a line it ran past the box. `overflow-wrap: anywhere` lets a long
 * name break between its letters when nothing else fits, so it never pokes past the box, but not in
 * a title, where a word too wide must stay whole so it is seen and reported (title.ts). Without a
 * code font the variable is unset, and inline code is in the text's font, as before. When the
 * theme asks for a tint (`inline-tint`, theme.ts marks the canvas `data-inline-code-tint`), inline
 * code sits on a light wash of the code panel's colour, with a little room each side; that room
 * changes the line's width, which is why the mark is on the canvas before anything is measured.
 * Code blocks are untouched by all of this: they keep the rules above.
 *
 * A heading that follows something else in its part of the page gets the theme's `space-before`
 * (`--burfdeck-space-before`, set by applyStep) as a margin above it. A margin, not padding, so the
 * heading's own measured height stays the height of its lines, and the split adds the space only
 * where the heading is not first on its screen (fit.ts's stackHeight): the first item in a part,
 * on a screen or in a column is drawn as its first child, and gets no space. Measured and drawn
 * therefore agree wherever the split puts the heading.
 *
 * A figure box's picture (boxes.ts) is drawn at exactly the size it takes once fitted to the box,
 * rather than as an element filling the box with the picture shrunk inside it (`object-fit`), so
 * the theme's `radius` rounds the picture's own corners. The box's inner wrapper is a size
 * container (`data-picture-room`), and once the picture's shape is known (`--burfdeck-shape`, its
 * width over its height, set when it has loaded) the picture is as wide as the room allows without
 * being taller than it. Until then it fills the box and is shrunk inside it, as before, so a picture
 * still loading is never stretched or cropped. On a stacked handout sheet (`data-block`, grid.ts's
 * asBlock) the box has no fixed height, so the picture is as wide as the box and no taller than
 * `--burfdeck-block-picture`.
 */
export function addBaseStyles(document: Document): void {
  if (document.getElementById("burfdeck-engine-base") !== null) return;
  const sheet = document.createElement("style");
  sheet.id = "burfdeck-engine-base";
  sheet.textContent = `
[data-burfdeck-item] { position: relative; margin: 0; }
[data-burfdeck-item] :is(p, h1, h2, h3, h4, h5, h6, ul, ol, pre, blockquote, table, figure) { margin: 0; }
[data-burfdeck-item] :is(h1, h2, h3, h4, h5, h6) { font: inherit; }
[data-burfdeck-item] pre, [data-burfdeck-item] code { font: inherit; white-space: pre; }
[data-burfdeck-item] code:not(pre > code) { font-family: var(--burfdeck-code-font); white-space: inherit; overflow-wrap: anywhere; }
[data-burfdeck="title"] code:not(pre > code) { overflow-wrap: inherit; }
[data-inline-code-tint] [data-burfdeck-item] code:not(pre > code) { background: var(--burfdeck-inline-code-bg); padding: 0 0.15em; border-radius: 0.2em; box-decoration-break: clone; }
[data-burfdeck-item][data-wrapped] :is(pre, code) { white-space: pre-wrap; overflow-wrap: anywhere; }
[data-burfdeck-item][data-kind="table"][data-wrapped] :is(th, td) { overflow-wrap: anywhere; }
[data-burfdeck-item][data-wrapped] [data-line] { padding-left: calc(var(--burfdeck-lead, 0ch) + 2ch); text-indent: calc(-1 * (var(--burfdeck-lead, 0ch) + 2ch)); }
[data-burfdeck-item] img { display: block; max-width: 100%; max-height: var(--burfdeck-room, none); width: auto; height: auto; }
[data-picture-room] { container-type: size; display: flex; align-items: center; justify-content: center; }
[data-burfdeck-item] img[data-fitted] { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: contain; border-radius: var(--burfdeck-picture-radius, 0px); }
[data-burfdeck-item] img[data-fitted][data-shape] { width: min(100cqw, 100cqh * var(--burfdeck-shape)); height: auto; }
[data-block] [data-picture-room] { container-type: normal; }
[data-block] [data-burfdeck-item] img[data-fitted][data-shape] { width: min(100%, var(--burfdeck-block-picture, 100000px) * var(--burfdeck-shape)); }
[data-burfdeck-item] [data-line] { display: block; min-height: 1lh; }
[data-burfdeck-item] table { border-collapse: collapse; }
[data-burfdeck-item] :is(th, td) { padding: 0.15em 0.5em 0.15em 0; text-align: left; vertical-align: top; }
:is([data-table-lines], [data-table-header]) [data-burfdeck-item] :is(th, td) { padding: 0.3em 0.6em; }
[data-table-lines="rows"] [data-burfdeck-item] tr { border-bottom: var(--burfdeck-table-rule-width, 1px) solid var(--burfdeck-table-rule, currentColor); }
[data-table-lines="grid"] [data-burfdeck-item] :is(th, td) { border: var(--burfdeck-table-rule-width, 1px) solid var(--burfdeck-table-rule, currentColor); }
[data-table-header] [data-burfdeck-item] th { background: var(--burfdeck-table-head-bg); }
[data-burfdeck-item] th { color: var(--burfdeck-table-head-colour, inherit); }
[data-burfdeck-item] blockquote { padding-left: 0.6em; border-left: 0.12em solid currentColor; }
[data-kind="bullet"] > [data-marker] { position: absolute; top: 0; height: calc(1em * var(--line, 1.35)); display: flex; align-items: center; }
[data-kind="bullet"] > [data-marker]:empty::before { content: ""; width: 0.4em; height: 0.4em; background: var(--burfdeck-bullet, currentColor); }
[data-bullet="round"] [data-kind="bullet"] > [data-marker]:empty::before { border-radius: 50%; }
[data-bullet="dash"] [data-kind="bullet"] > [data-marker]:empty::before { width: 0.6em; height: 0.12em; }
${bulletLevelRules()}
[data-numeral] { display: inline-flex; align-items: center; justify-content: center; flex: none; color: var(--burfdeck-number-colour, inherit); font-weight: var(--burfdeck-number-weight, inherit); font-size: calc(var(--burfdeck-number-size, 1) * 1em); line-height: 1; }
:is([data-number="circle"], [data-number="square"]) [data-numeral] { width: var(--burfdeck-mark); height: var(--burfdeck-mark); background: var(--burfdeck-number-bg, currentColor); }
[data-number="circle"] [data-numeral] { border-radius: 50%; }
[data-number="square"] [data-numeral] { border-radius: 0.15em; }
[data-kind="heading"] { color: var(--burfdeck-heading); }
[data-part] > [data-kind="heading"]:not(:first-child) { margin-top: var(--burfdeck-space-before, 0px); }
[data-heading-case="upper"] [data-kind="heading"] { text-transform: uppercase; }
[data-burfdeck-item][data-kind="code"] { background: var(--burfdeck-code-bg, transparent); color: var(--burfdeck-code-text, inherit); border-radius: var(--burfdeck-code-radius, 0.3em); box-shadow: 0 0 0 0.5em var(--burfdeck-code-bg, transparent); }
[data-code-panel] [data-burfdeck-item][data-kind="code"] { box-shadow: none; padding: var(--burfdeck-code-padding); }
`;
  document.head.append(sheet);
}
