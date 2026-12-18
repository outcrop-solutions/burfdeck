// What the window, the presenting window and the measurer share: reading the project's layouts
// and the deck's theme, choosing the layout and look a page is drawn in, building its canvas, and
// loading the fonts. Each of them draws a page the same way from here, so what is presented, shown
// beside the editor and measured is the same drawing (CLAUDE.md, the four rules).
import { readLayout, readTheme, resolveLayoutInLook, type Layout, type Page, type ResolvedPageType, type Theme } from "@burfdeck/format";
import {
  blockLabelLookOf,
  blockPanelLookOf,
  footerLookOf,
  loadStandInFonts,
  loadThemeFonts,
  pageStylesOf,
  scaleCanvas,
  stackedHeight,
  STAND_IN_FOOTER,
  standInCanvas,
  standInStyles,
  themedCanvas,
  type DrawnCanvas,
  type FooterLook,
  type HeaderLook,
  type PanelLook,
  type PageOptions,
  type PagePlan,
  type PageProblem,
  type PageStyles,
} from "@burfdeck/engine";
import { themeFamily, themeFileUrl, type LayoutSetInput, type PageFit, type ThemeInput } from "../protocol.js";

/** Resolves once the engine's own fonts are loaded; nothing is fitted or drawn before then. */
export const ready = loadStandInFonts(document);

/** The options fitPage and drawScreen need for one page. */
export function optionsFor(page: { pagesUrl: string; continued?: string }): PageOptions {
  return {
    pictureUrl: (src) => new URL(src, page.pagesUrl).href,
    ...(page.continued === undefined ? {} : { continued: page.continued }),
  };
}

/** Layouts read from their files' text, kept while the text is unchanged. */
const readLayouts = new Map<string, { text: string; layout: Layout | undefined }>();
export function layoutNamed(name: string | undefined, texts: Record<string, string> | undefined): Layout | undefined {
  const text = name === undefined ? undefined : texts?.[name];
  if (name === undefined || text === undefined) return undefined;
  const kept = readLayouts.get(name);
  if (kept?.text === text) return kept.layout;
  const layout = readLayout(text, `${name}.toml`, name).value;
  readLayouts.set(name, { text, layout });
  return layout;
}

/**
 * The theme, read, kept until its file or the file of a theme it builds on changes. The key is
 * every file's text in the chain, so saving a sibling's parent is read again too (issue 139).
 */
let readThemeText: { key: string; theme: Theme | undefined } | undefined;
export function themeOf(input: ThemeInput | undefined): Theme | undefined {
  if (input === undefined) return undefined;
  const key = JSON.stringify([input.text, ...(input.parents ?? []).map((parent) => parent.text)]);
  if (readThemeText?.key !== key) readThemeText = { key, theme: readTheme(input.text, "theme.toml", themeFamily(input)).value };
  return readThemeText.theme;
}

/**
 * What a page is drawn from besides its own text: the layouts of the set in use, the deck's
 * theme, and the set itself (its name and canvas), which is the presentation set when not given.
 */
export interface Project {
  layouts?: Record<string, string> | undefined;
  theme?: ThemeInput | undefined;
  set?: LayoutSetInput | undefined;
}

/**
 * A layout to draw in, by name (undefined for the stand-in title-body), in a look: its styles,
 * and, with a theme, everything the look paints (its resolved page type, background and footer).
 */
export interface LaidOut {
  name: string;
  look?: string;
  layout?: Layout;
  styles: PageStyles;
  resolved?: ResolvedPageType;
  /** The background SVG's text, when the look gives this layout one. */
  background?: string;
  footer: FooterLook;
  /** The layout set's canvas, when it is not the presentation set's. */
  canvas?: { width: number; height: number };
}
export function laidOut(name: string, look: string | undefined, project: Project): LaidOut {
  const layout = layoutNamed(name, project.layouts);
  const theme = themeOf(project.theme);
  const layouts: Record<string, Layout> = {};
  for (const other of Object.keys(project.layouts ?? {})) {
    const read = layoutNamed(other, project.layouts);
    if (read !== undefined) layouts[other] = read;
  }
  const resolved = theme === undefined || layout === undefined ? undefined : resolveLayoutInLook(theme, project.set?.name ?? "presentation", name, look, layouts).value;
  if (resolved === undefined || layout === undefined) {
    return { name, ...(layout === undefined ? {} : { layout }), styles: standInStyles(name), footer: STAND_IN_FOOTER };
  }
  const svgs = project.theme?.svgs ?? {};
  const background = resolved.background === undefined ? undefined : svgs[resolved.background];
  const mark = resolved.footer?.mark === undefined ? undefined : svgs[resolved.footer.mark];
  return {
    name,
    ...(look === undefined ? {} : { look }),
    layout,
    styles: pageStylesOf(resolved, layout),
    resolved,
    ...(background === undefined ? {} : { background }),
    footer: footerLookOf(resolved, mark) ?? STAND_IN_FOOTER,
    ...(project.set === undefined ? {} : { canvas: project.set.canvas }),
  };
}

/**
 * The layouts a page is drawn in: the one its page type names in the theme (or, with no theme,
 * the layout its type names), or title-body, in the page type's look; and the one its later
 * screens continue in, in the same look, when the layout says so (text-image continues as
 * title-body).
 */
export function layoutsOf(parsed: Page, project: Project): { first: LaidOut; later?: LaidOut } {
  const theme = themeOf(project.theme);
  const pageType = theme?.pageTypes[parsed.type ?? theme.defaultPageType];
  const wanted = theme === undefined ? parsed.type : pageType?.layout;
  const found = wanted !== undefined && layoutNamed(wanted, project.layouts) !== undefined;
  const named = found ? wanted : "title-body";
  const look = found ? pageType?.look : undefined;
  const first = laidOut(named, look, project);
  const continuesAs = Object.values(first.layout?.boxes ?? {}).find((box) => box.flows)?.continuesAs;
  return { first, ...(continuesAs === undefined || layoutNamed(continuesAs, project.layouts) === undefined ? {} : { later: laidOut(continuesAs, look, project) }) };
}

/** An empty canvas of a layout, painted in its look when there is a theme. */
export const canvasOf = (laid: LaidOut): DrawnCanvas =>
  laid.resolved !== undefined && laid.layout !== undefined ? themedCanvas(document, laid.layout, laid.resolved, laid.background, laid.canvas) : standInCanvas(document, laid.layout);

/**
 * Scales a drawn canvas to fit `room`, keeping its shape, and sizes `frame` around it. The frame
 * takes the canvas's own size, not the slide's: an A4 page or a phone held upright is taller than
 * it is wide, and a frame sized for 1920 by 1080 would cut it off or leave it in a wide empty box.
 */
export function frameCanvas(frame: HTMLElement, canvas: HTMLElement, room: { width: number; height: number }): number {
  const scale = scaleCanvas(canvas, room);
  Object.assign(frame.style, { width: `${parseFloat(canvas.style.width) * scale}px`, height: `${parseFloat(canvas.style.height) * scale}px` });
  return scale;
}

/** Loads the theme's fonts, once each, before anything is measured in them. */
export async function themeFonts(project: Project): Promise<void> {
  const theme = themeOf(project.theme);
  const input = project.theme;
  // Each font from the nearest folder in the theme's chain that has it: a sibling theme's are
  // its parent's files.
  if (theme !== undefined && input !== undefined) await loadThemeFonts(document, theme.fonts, (file) => themeFileUrl(input, file));
}

/** A plan back from plain data, as the server sent it. */
export function planOf(fit: PageFit): PagePlan {
  return {
    ...(fit.titleStep === undefined ? {} : { titleStep: fit.titleStep }),
    bodyStep: fit.bodyStep,
    screens: fit.screens,
    boxHeight: fit.boxHeight,
    columns: fit.columns,
    boxSteps: fit.boxSteps,
    code: fit.code,
    ...(fit.lanes === undefined ? {} : { lanes: fit.lanes }),
    fullness: fit.fullness,
    ...(fit.heights === undefined ? {} : { heights: fit.heights }),
    ...(fit.later === undefined ? {} : { later: fit.later }),
    ...(fit.boxHeights === undefined ? {} : { boxHeights: fit.boxHeights }),
    ...(fit.moved === undefined ? {} : { moved: fit.moved }),
    problems: fit.problems as PageProblem[],
  };
}

/**
 * The label above a page's block on a stacked sheet: the number the audience saw on the slide's
 * footer, `slides[position]` (the first screen of each page on slides), so the handout can be
 * followed during the talk, and "continued" on a page's later blocks. Without those numbers, it
 * is the page's place in the deck. The window's stage, its filmstrip and the printed sheets all
 * label a block this way, so the author sees the label the handout will have.
 */
export function blockLabelText(slides: number[] | undefined, position: number, screen: number): string {
  const slide = slides?.[position];
  const label = slide === undefined ? `Page ${position + 1}` : `Slide ${slide}`;
  return screen === 0 ? label : `${label}, continued`;
}

/**
 * A stacked sheet's own look, for a page in layout `layout`: that layout in the theme's default
 * look, whatever look the page is in. Its paper is the sheet's colour, its palette the sheet's
 * (the footer's mark is painted from it), its block label the line above every block, and its
 * panel what a block in another paper colour sits on.
 *
 * The sheet's colour was first taken from its first block, and a sheet that began with the
 * accent title page came out blue from top to bottom, with the pages after it on white bands; a
 * label or footer in a dark page's colours would likewise be light grey on white paper.
 */
export function sheetLookOf(layout: string, project: Project): { header: HeaderLook; footer: FooterLook; background: string; panel: PanelLook; palette?: Record<string, string> } {
  const plain = laidOut(layout, undefined, project);
  const palette = plain.resolved?.palette;
  return {
    header: blockLabelLookOf(plain.resolved, plain.footer),
    footer: plain.footer,
    background: palette?.bg ?? "#ffffff",
    panel: blockPanelLookOf(plain.resolved),
    ...(palette === undefined ? {} : { palette }),
  };
}

/**
 * The most a screen of a page in layout `layout` may be as a block on a sheet of `project`'s set
 * (grid.ts's fitBlock): the room inside the sheet's safe area, less the header line drawn above
 * the block and the panel's room when the block sits on one. Undefined on a set that does not stack
 * onto sheets: one that scrolls has no sheets, so its blocks may be any height.
 *
 * Fitting, printing, the stage and the filmstrip all ask this, so a block is the same height in
 * each. Without it a page with a tall picture and long notes was a block taller than a sheet, and
 * its notes were printed over the sheet's footer (issue 212).
 */
export function blockRoomOf(canvas: DrawnCanvas, layout: string, project: Project): number | undefined {
  if (project.set?.stack !== true || project.set.scroll === true) return undefined;
  const { frame } = canvas;
  const room = frame.canvas.height - frame.safeArea.top - frame.safeArea.bottom;
  return room - stackedHeight({ canvas, height: 0 }, sheetLookOf(layout, project), frame);
}
