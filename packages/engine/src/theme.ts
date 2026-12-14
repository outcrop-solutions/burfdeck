// Drawing a page in its theme (issue 35): the theme's fonts, each box's size steps, and the look's
// colours and background, all from a page type the format package has already worked out
// (resolvePageType: the four-step style order, with every override applied).
//
// What this adds to the engine is the paint. Sizes are not new (the engine has always fitted
// text in steps), but until now a canvas was drawn in one stand-in colour. Here a canvas takes
// its look's palette: the page's background colour, each box's text in its style's slot (a
// caption in muted, a title in title), bullets in their slot and shape, code on its panel, text
// in capitals where the style says so, and the background SVG painted with the same palette.
//
// The paint is put on before anything is measured. Colours never change a measurement, but
// capitals do, so a canvas must be painted first and then fitted, never the other way round.
//
// Fonts come only from the theme's folder, never from the computer: a different copy of a font
// can wrap text differently and move every split (CLAUDE.md, the four rules).
import { bulletLevels, type FontFile, type Layout, type ResolvedPageType, type Slot, type Style } from "@burfdeck/format";
import { drawBackground, paintPalette, type FooterLook } from "./chrome.js";
import { headerLookOf, PANEL_DEFAULTS, type HeaderLook, type PanelLook } from "./sheets.js";
import { BULLET_DEPTHS } from "./draw.js";
import type { BoxStyle } from "./boxes.js";
import { drawCanvas, type DrawnCanvas } from "./grid.js";
import type { PageStyles } from "./screens.js";
import { STAND_IN_STYLES } from "./stand-in.js";

/** The presentation set's canvas: the one a page is drawn on when no other set's is given. */
const PRESENTATION_CANVAS = { width: 1920, height: 1080 };

const loaded = new Set<string>();

/**
 * Loads a theme's fonts into the page, from its folder at `folderUrl` (ending in "/"), or from
 * wherever `folderUrl` says each file is: a theme built on another (issue 139) takes its fonts
 * from the nearest folder in its chain that has them. Each `[[fonts]]` entry is one face, at its
 * own weight; a variable font listed at several weights is loaded once per weight, and Chromium
 * draws each at that weight. Loading the same face twice does nothing.
 */
export async function loadThemeFonts(document: Document, fonts: FontFile[], folderUrl: string | ((file: string) => string)): Promise<void> {
  for (const font of fonts) {
    const url = typeof folderUrl === "string" ? new URL(font.file, folderUrl).href : folderUrl(font.file);
    const key = `${font.family}|${font.weight}|${font.italic}|${url}`;
    if (loaded.has(key)) continue;
    const face = new FontFace(font.family, `url("${url}")`, { weight: String(font.weight), style: font.italic ? "italic" : "normal" });
    await face.load();
    document.fonts.add(face);
    loaded.add(key);
  }
}

/** A theme style as the engine's text style, with the stand-in's values for anything it leaves out. */
function textStyle(style: Style | undefined, fallback: BoxStyle): BoxStyle {
  return {
    font: style?.font ?? fallback.font,
    ...(style?.weight ?? fallback.weight) === undefined ? {} : { weight: style?.weight ?? fallback.weight },
    ...(style?.italic === undefined ? {} : { italic: style.italic }),
    sizes: style?.sizes ?? fallback.sizes,
    lineHeight: style?.lineHeight ?? fallback.lineHeight,
    ...(style?.tracking ?? fallback.tracking) === undefined ? {} : { tracking: style?.tracking ?? fallback.tracking },
    ...(style?.maxLines ?? fallback.maxLines) === undefined ? {} : { maxLines: style?.maxLines ?? fallback.maxLines },
    ...(style?.heading === undefined ? {} : { heading: headingLookOf(style.heading) }),
    ...(style?.number?.suffix === undefined ? {} : { numberSuffix: style.number.suffix }),
  };
}

/** A heading's style as the engine measures it: its font, weight and size. Its colour and case are paint (themedCanvas). */
function headingLookOf(heading: NonNullable<Style["heading"]>): NonNullable<BoxStyle["heading"]> {
  return {
    ...(heading.font === undefined ? {} : { font: heading.font }),
    ...(heading.weight === undefined ? {} : { weight: heading.weight }),
    ...(heading.italic === undefined ? {} : { italic: heading.italic }),
    ...(heading.size === undefined ? {} : { size: heading.size }),
    ...(heading.tracking === undefined ? {} : { tracking: heading.tracking }),
    ...(heading.spaceBefore === undefined ? {} : { spaceBefore: heading.spaceBefore }),
  };
}

/**
 * A text style given the font its inline code is drawn in: the code role's. Code inside a sentence
 * can be in any box, the title included, and is measured with the text around it, so each style
 * names the font for fontsReady to wait for. A theme whose code role names no font leaves inline
 * code in the text's own font.
 */
function withCodeFont(style: BoxStyle, codeFont: string | undefined): BoxStyle {
  return codeFont === undefined ? style : { ...style, codeFont };
}

/**
 * The engine's styles for a page type on its layout: the title box's, the flowing box's (with
 * code blocks in the code role's style), and every other box's. The space between items and the
 * bullet indent are not theme fields yet, so they stay the engine's (docs/file-formats.md, "Style
 * properties", expects them in M3).
 */
export function pageStylesOf(resolved: ResolvedPageType, layout: Layout): PageStyles {
  const boxes = Object.values(layout.boxes);
  const flowing = boxes.find((box) => box.flows);
  const title = layout.boxes.title === undefined ? resolved.roles.title : resolved.boxes.title;
  const codeFont = resolved.roles.code?.font;
  const body = withCodeFont(textStyle(flowing === undefined ? resolved.roles.body : resolved.boxes[flowing.name], STAND_IN_STYLES.flow.body), codeFont);
  const others: Record<string, BoxStyle> = {};
  for (const box of boxes) {
    if (box.name === "title" || box.flows || box.role === "figure") continue;
    others[box.name] = withCodeFont(textStyle(resolved.boxes[box.name], STAND_IN_STYLES.flow.body), codeFont);
  }
  return {
    // Optical alignment is the title's alone (title.ts, alignOptically), so only the title takes it.
    title: { ...withCodeFont(textStyle(title, STAND_IN_STYLES.title), codeFont), ...(title?.opticalAlign === true ? { opticalAlign: true } : {}) },
    flow: {
      ...STAND_IN_STYLES.flow,
      body,
      code: textStyle(resolved.roles.code, STAND_IN_STYLES.flow.code ?? STAND_IN_STYLES.flow.body),
      ...(body.heading === undefined ? {} : { heading: body.heading }),
      ...(body.numberSuffix === undefined ? {} : { numberSuffix: body.numberSuffix }),
    },
    boxes: others,
  };
}

/**
 * An empty canvas of `layout`, painted for `resolved`: its safe area and gap, the look's colours
 * on every box, and the background SVG when one is given (its text, read from the theme's folder
 * by whoever has the files). Not yet on the page.
 *
 * `canvas` is the layout set's own size, from its set.toml: A4 on paper is 794 by 1123, so the
 * same layout drawn there wraps and splits as a printed page does. It is the presentation set's
 * 1920 by 1080 when none is given.
 */
export function themedCanvas(
  document: Document,
  layout: Layout,
  resolved: ResolvedPageType,
  background?: string,
  canvas: { width: number; height: number } = PRESENTATION_CANVAS,
): DrawnCanvas {
  const drawn = drawCanvas(document, layout, { canvas, safeArea: resolved.safeArea, gap: resolved.gap, rowGap: resolved.rowGap, columnGap: resolved.columnGap });
  const { palette } = resolved;
  const colour = (slot: Slot | undefined): string | undefined => (slot === undefined ? undefined : palette[slot]);
  Object.assign(drawn.canvas.style, { background: palette.bg, color: palette.body });
  drawn.canvas.dataset.look = resolved.look ?? "default";
  paintPalette(drawn, palette);

  for (const [name, element] of Object.entries(drawn.boxes)) {
    const style = resolved.boxes[name];
    if (style === undefined) continue;
    const text = colour(style.colour);
    if (text !== undefined) element.style.color = text;
    if (style.case === "upper") element.style.textTransform = "uppercase";
    // Bullets, level by level: the shape on the box as data-bullet-1, -2 and so on, and the colour
    // as --burfdeck-bullet-1 and so on, which the base styles pick by each item's depth (draw.ts).
    // Levels past the theme's list take its last. data-bullet and --burfdeck-bullet keep the
    // first level's, as before bullets had levels.
    const levels = bulletLevels(style.bullet);
    const first = colour(levels[0]?.colour);
    if (first !== undefined) element.style.setProperty("--burfdeck-bullet", first);
    element.dataset.bullet = levels[0]?.shape ?? "square";
    for (let depth = 1; depth <= BULLET_DEPTHS; depth++) {
      const level = levels[Math.min(depth, levels.length) - 1];
      element.setAttribute(`data-bullet-${depth}`, level?.shape ?? "square");
      const bullet = colour(level?.colour);
      if (bullet !== undefined) element.style.setProperty(`--burfdeck-bullet-${depth}`, bullet);
    }
    // Numbers: a shape behind the numeral, in the theme's colours (draw.ts draws them).
    if (style.number !== undefined) {
      element.dataset.number = style.number.shape ?? "none";
      const back = colour(style.number.background);
      const numeral = colour(style.number.colour);
      if (back !== undefined) element.style.setProperty("--burfdeck-number-bg", back);
      if (numeral !== undefined) element.style.setProperty("--burfdeck-number-colour", numeral);
      if (style.number.weight !== undefined) element.style.setProperty("--burfdeck-number-weight", String(style.number.weight));
      if (style.number.size !== undefined) element.style.setProperty("--burfdeck-number-size", String(style.number.size));
    }
    // Headings inside the box: their colour, and capitals, put on before anything is measured.
    const heading = colour(style.heading?.colour);
    if (heading !== undefined) element.style.setProperty("--burfdeck-heading", heading);
    if (style.heading?.case !== undefined) element.dataset.headingCase = style.heading.case;
    // Tables inside the box: which lines, their colour and thickness, and the header row's colours
    // (draw.ts draws them). Set before anything is measured, so the lines and the padding they
    // bring are part of how big the table is.
    const table = style.table;
    if (table !== undefined) {
      if (table.lines !== undefined && table.lines !== "none") element.dataset.tableLines = table.lines;
      const rule = colour(table.rule ?? "rule");
      if (rule !== undefined) element.style.setProperty("--burfdeck-table-rule", rule);
      element.style.setProperty("--burfdeck-table-rule-width", `${table.ruleWidth ?? 1}px`);
      const headBack = colour(table.headerBackground);
      const headText = colour(table.headerColour);
      if (headBack !== undefined) {
        element.style.setProperty("--burfdeck-table-head-bg", headBack);
        element.dataset.tableHeader = "";
      }
      if (headText !== undefined) element.style.setProperty("--burfdeck-table-head-colour", headText);
    }
    // A panel behind the whole box, with its text inset by the padding (issue 138). Code is left
    // out: its role's background is the panel each code block sits on, drawn as before, and a
    // code box on a panel of its own would draw two.
    const panel = colour(style.background);
    if (panel !== undefined && layout.boxes[name]?.role !== "code") {
      Object.assign(element.style, { background: panel, boxSizing: "border-box", padding: `${style.padding ?? 0}px`, borderRadius: `${style.radius ?? 0}px` });
      element.dataset.panel = "";
    }
    // A figure's `radius` rounds the picture itself, as drawn once fitted to the box (boxes.ts,
    // draw.ts), not the box: the box is usually wider or taller than the picture, so rounding the
    // box rounds empty space and leaves the photo's corners square. A figure on a panel is the
    // exception: there the radius rounds the panel, as on any box, and the picture inside keeps
    // its corners. The panel's corners are what show, and rounding a logo set on a panel as well
    // would clip the corners of its drawing. Paint only: the rounding never changes a size.
    if (layout.boxes[name]?.role === "figure" && style.radius !== undefined && panel === undefined) {
      element.style.setProperty("--burfdeck-picture-radius", `${style.radius}px`);
    }
  }
  // Code blocks, wherever they are, sit on the code role's panel in its colours.
  const code = resolved.roles.code;
  const panel = colour(code?.background);
  const codeText = colour(code?.colour);
  if (panel !== undefined) drawn.canvas.style.setProperty("--burfdeck-code-bg", panel);
  if (codeText !== undefined) drawn.canvas.style.setProperty("--burfdeck-code-text", codeText);
  // Code inside a sentence, on a light wash of the code panel's colour when the theme asks for one
  // (`inline-tint`, the share of the panel's colour laid over the page). The wash brings a little
  // room each side of the code (draw.ts), which moves where lines break, so the mark goes on the
  // canvas here, before anything is measured, as capitals do.
  if (panel !== undefined && code?.inlineTint !== undefined && code.inlineTint > 0) {
    drawn.canvas.style.setProperty("--burfdeck-inline-code-bg", `color-mix(in srgb, ${panel} ${Math.round(code.inlineTint * 100)}%, transparent)`);
    drawn.canvas.dataset.inlineCodeTint = "";
  }
  // A theme that gives the code role `padding` puts room between each block's text and its
  // panel's edge, as on any other panel. Without it, the panel reaches past the text by half the
  // code's size and is rounded a little, as it always was (draw.ts). The padding is inside the
  // block, so its text is fitted, and split between screens, with the padding counted (fit.ts).
  if (panel !== undefined && code?.padding !== undefined) {
    drawn.canvas.dataset.codePanel = "";
    drawn.canvas.style.setProperty("--burfdeck-code-padding", `${code.padding}px`);
  }
  if (panel !== undefined && code?.radius !== undefined) drawn.canvas.style.setProperty("--burfdeck-code-radius", `${code.radius}px`);

  if (background !== undefined) drawBackground(drawn, background);
  return drawn;
}

/**
 * The footer's look for a page type: the theme's footer style with its slots turned into the
 * look's colours, and its mark's SVG text when the theme gives one. Undefined when the theme has
 * no footer style.
 */
export function footerLookOf(resolved: ResolvedPageType, mark?: string): FooterLook | undefined {
  const footer = resolved.footer;
  if (footer === undefined) return undefined;
  const { palette } = resolved;
  return {
    font: footer.font ?? STAND_IN_STYLES.flow.body.font,
    ...(footer.weight === undefined ? {} : { weight: footer.weight }),
    size: footer.size ?? 20,
    // A slot a style names is always in the palette: the theme's checks refuse any other.
    colour: palette[footer.colour ?? "muted"] ?? palette.muted,
    ...(footer.rule === undefined || palette[footer.rule] === undefined ? {} : { rule: palette[footer.rule] }),
    ...(mark === undefined ? {} : { mark }),
    ...(footer.markSize === undefined ? {} : { markSize: footer.markSize }),
    // The set's safe area, not the page's: the footer stays put when a page narrows its boxes.
    safeArea: resolved.setSafeArea,
  };
}

/**
 * The panel a block in another paper colour sits on, on a stacked sheet: the theme's
 * `[set.<set>.block-panel]`, with whatever it leaves out from `PANEL_DEFAULTS`. Like the block
 * label, it belongs to the sheet, so pass the sheet's page type.
 */
export function blockPanelLookOf(resolved: ResolvedPageType | undefined): PanelLook {
  return { ...PANEL_DEFAULTS, ...resolved?.blockPanel };
}

/**
 * The line above each block on a stacked sheet, for a page type: the theme's
 * `[set.<set>.block-label]` with its colour slots turned into the look's colours. Whatever it
 * leaves out comes from the footer, and a theme with no such table gets the footer's look whole,
 * as handouts had before themes could say.
 *
 * Pass the page type of the sheet itself (the default look), not a block's: a sheet's label sits
 * on the sheet's paper, and a block in the dark look would otherwise give it a light label on a
 * light sheet.
 */
export function blockLabelLookOf(resolved: ResolvedPageType | undefined, footer: FooterLook): HeaderLook {
  const fallback = headerLookOf(footer);
  const label = resolved?.blockLabel;
  if (resolved === undefined || label === undefined) return fallback;
  const { palette } = resolved;
  const weight = label.weight ?? fallback.weight;
  return {
    font: label.font ?? fallback.font,
    ...(weight === undefined ? {} : { weight }),
    size: label.size ?? fallback.size,
    ...(label.tracking === undefined ? {} : { tracking: label.tracking }),
    ...(label.case === undefined ? {} : { case: label.case }),
    colour: (label.colour === undefined ? undefined : palette[label.colour]) ?? fallback.colour,
    rule: (label.rule === undefined ? undefined : palette[label.rule]) ?? fallback.rule,
    ...(label.ruleWidth === undefined ? {} : { ruleWidth: label.ruleWidth }),
  };
}
