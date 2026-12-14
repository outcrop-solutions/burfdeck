// Works out how a page looks: from the page type it names, the layout and the look, and from
// those, every box's final style, the palette, the safe area, the gap and the background, for
// the layout set in use (summary, section 8; docs/file-formats.md, section 5).
//
// A box's style is built up in four steps, each able to change anything the one before set:
//
//   1. the theme's style for the box's role            [role.body]
//   2. the theme's override for the layout             [layout.title.box.title]
//   3. the look                                        [look.dark.role.body]
//   4. the look's override for the layout              [look.dark.layout.title.box.title]
//
// At every step the version written for one layout set (`[set.paper.role.body]`) comes after,
// and so wins over, the version for all sets. The page has no step: it only names a page type,
// which fixes the layout and the look. This is what lets a theme be written once and never laid
// out again: nothing a page says can change how it looks (CLAUDE.md, the four rules).
//
// This is plain data in, plain data out, with no browser and no Node, so the server, the engine
// and the checks all get the same answer.
import { ROLES, type BlockLabelStyle, type BlockPanelStyle, type BulletStyle, type FooterStyle, type Insets, type Layout, type LayoutOverride, type Look, type Palette, type Role, type SetSection, type Style, type Theme } from "./files.js";
import type { Page } from "./page.js";

/** Everything a page type means on one layout set: what the engine needs to draw a page. */
export interface ResolvedPageType {
  /** The page type's name: the one the page named, or the theme's default. */
  pageType: string;
  layout: string;
  /** The look's name; undefined for the default look. */
  look?: string;
  /** Every slot's colour, as `#RRGGBB`, for this look: the 8 every theme gives, and any it adds. */
  palette: Palette;
  /**
   * The margin between the canvas's edges and the boxes, after every override, and with the
   * footer's `gap` kept clear above the footer's rule on a layout that shows the footer.
   */
  safeArea: Insets;
  /**
   * The layout set's own safe area, `[set.<set>] safe-area`, before any layout's or look's
   * override. The footer is placed by this one, never by `safeArea` (issue 144): an override
   * narrows a page's boxes to clear a drawing, and a footer that followed it jumped sideways from
   * one slide to the next. The words, number and rule sit in the same place on every page of a set.
   */
  setSafeArea: Insets;
  /**
   * The layout set's own gap, `[set.<set>] gap`: the space between boxes unless the layout says
   * otherwise, and between the pages stacked down a handout sheet, which belong to the sheet and
   * not to any one page's layout.
   */
  gap: number;
  /**
   * The space between this layout's rows and between its columns, as the grid draws them: the
   * set's gap, with the layout file's `gap`, then the theme's overrides for the layout, laid over
   * it in the order the safe area takes them. One gap for a whole set left a title page unable to
   * keep its kicker tight to its title while keeping its logos well clear of it.
   */
  rowGap: number;
  columnGap: number;
  /** The background SVG, relative to the theme's folder, if this page type has one. */
  background?: string;
  /** Each box's final style, by the box's name in the layout. Colours are still slot names. */
  boxes: Record<string, Style>;
  /**
   * Each role's style in this look, before any layout's override: what a code block inside the
   * body is drawn in, since it has a role but no box of its own.
   */
  roles: Partial<Record<Role, Style>>;
  /** The footer's style, the theme's with this set's laid over it. Colours are still slot names. */
  footer?: FooterStyle;
  /** The line above each block when this set stacks its screens, from the set's section only. */
  blockLabel?: BlockLabelStyle;
  /** The panel a block in another paper colour sits on when this set stacks, from the set's section only. */
  blockPanel?: BlockPanelStyle;
}

/** A reason a page cannot be drawn as it asks, or a setting it may not have, with its line. */
export interface StyleProblem {
  code: "unknown-page-type" | "unknown-set" | "layout-not-in-set" | "no-safe-area" | "page-setting";
  message: string;
  /** The line in the page file, or undefined for a problem with the theme itself. */
  line?: number;
}

/**
 * Lays styles over one another, later ones winning, property by property. A bullet, a number, a
 * heading and a table are merged the same way, so a look can change the bullets' colour and keep
 * their shape, a layout can change a heading's colour and keep its font, and a look can recolour a
 * table's lines and keep which lines are drawn.
 *
 * Bullets may be one table for every level or a list, one table per level (issue 138). A single
 * table laid over a list changes every level, so a look that only recolours its bullets keeps the
 * theme's shape for each level. A list laid over anything is laid over it level by level.
 */
export function mergeStyles(...styles: (Style | undefined)[]): Style {
  const merged: Style = {};
  for (const style of styles) {
    if (style === undefined) continue;
    const { bullet, number, heading, table, ...rest } = style;
    Object.assign(merged, rest);
    if (bullet !== undefined) merged.bullet = mergeBullets(merged.bullet, bullet);
    if (number !== undefined) merged.number = { ...merged.number, ...number };
    if (heading !== undefined) merged.heading = { ...merged.heading, ...heading };
    if (table !== undefined) merged.table = { ...merged.table, ...table };
  }
  return merged;
}

function mergeBullets(under: Style["bullet"], over: BulletStyle | BulletStyle[]): Style["bullet"] {
  if (under === undefined) return over;
  if (!Array.isArray(over)) return Array.isArray(under) ? under.map((level) => ({ ...level, ...over })) : { ...under, ...over };
  const below = Array.isArray(under) ? under : [under];
  // Each level of the list over the same level beneath; past the end of the list beneath, over
  // its last level, which is the one any deeper level was drawn in.
  return over.map((level, index) => ({ ...(below[Math.min(index, below.length - 1)] ?? {}), ...level }));
}

/**
 * The bullet for each level of a list, from the first: a single table is every level, so it comes
 * back as one level. Any level deeper than the list is drawn as its last.
 */
export function bulletLevels(bullet: Style["bullet"]): BulletStyle[] {
  if (bullet === undefined) return [];
  return Array.isArray(bullet) ? bullet : [bullet];
}

/** A layout override's safe area changes, laid over a full safe area, side by side. */
function mergeInsets(base: Insets, ...changes: (Partial<Insets> | undefined)[]): Insets {
  return changes.reduce<Insets>((insets, change) => ({ ...insets, ...change }), base);
}

/**
 * The page type a page names (or the theme's default when it names none), worked out for one
 * layout set. Gives problems instead of a result when the page type, the set or the layout is
 * missing: a missing page type is reported and nothing is put in its place (summary, section 16),
 * since guessing would draw the page in a look the author never chose.
 *
 * Settings in the page's front matter other than `type` are reported, each on its line, and
 * ignored: a page names its page type and nothing else, never a font, size, colour or position.
 */
export function resolvePage(theme: Theme, set: string, page: Page, layouts: Record<string, Layout>): { value?: ResolvedPageType; problems: StyleProblem[] } {
  const problems: StyleProblem[] = pageSettingProblems(page);
  const name = page.type ?? theme.defaultPageType;
  const resolved = resolvePageType(theme, set, name, layouts);
  for (const problem of resolved.problems) {
    // A missing page type, or one this set cannot show, is reported on the line that names it.
    const onTypeLine = (problem.code === "unknown-page-type" || problem.code === "layout-not-in-set") && page.type !== undefined;
    problems.push(onTypeLine ? { ...problem, line: page.frontMatterLines.type ?? 1 } : problem);
  }
  return { ...(resolved.value === undefined ? {} : { value: resolved.value }), problems };
}

/**
 * Anything in a page's front matter but `type`, each on its line. A page names its page type and
 * nothing else, never a font, size, colour or position (CLAUDE.md, the four rules).
 */
export function pageSettingProblems(page: Page): (StyleProblem & { line: number })[] {
  const problems = Object.keys(page.frontMatter)
    .filter((key) => key !== "type" && key !== "build")
    .map((key) => ({
      code: "page-setting" as const,
      message: `A page names its \`type\`, and whether it builds (\`build: true\`), and nothing else; \`${key}\` belongs in the theme, where it applies to every page of that type.`,
      line: page.frontMatterLines[key] ?? 1,
    }));
  // `build` is a yes or no. "yes" or 1 would be ignored without a word, and the bullets would all
  // be there at once in front of the room.
  if (page.frontMatter.build !== undefined && typeof page.frontMatter.build !== "boolean") {
    problems.push({
      code: "page-setting" as const,
      message: "`build` is `true`, for the page's bullets to come in one at a time while presenting, or `false`.",
      line: page.frontMatterLines.build ?? 1,
    });
  }
  return problems;
}

/** A page type, by name, worked out for one layout set, with every box's final style. */
export function resolvePageType(theme: Theme, set: string, name: string, layouts: Record<string, Layout>): { value?: ResolvedPageType; problems: StyleProblem[] } {
  const pageType = theme.pageTypes[name];
  if (pageType === undefined) {
    const known = Object.keys(theme.pageTypes).sort().join(", ");
    return { problems: [{ code: "unknown-page-type", message: `The theme "${theme.name}" has no page type "${name}". Its page types are ${known}.` }] };
  }
  return resolveLayoutInLook(theme, set, pageType.layout, pageType.look, layouts, name);
}

/**
 * A layout in a look, worked out for one layout set, as a page type would be. Besides building
 * page types, this is how a spilled page's later screens are styled when its layout continues in
 * another (text-image continues as title-body): the other layout, in the page type's own look, so
 * a dark page stays dark on every screen. `pageType` is the name reported in the result.
 */
export function resolveLayoutInLook(
  theme: Theme,
  set: string,
  layoutName: string,
  lookName: string | undefined,
  layouts: Record<string, Layout>,
  name = layoutName,
): { value?: ResolvedPageType; problems: StyleProblem[] } {
  if (!theme.sets.includes(set)) {
    return { problems: [{ code: "unknown-set", message: `The theme "${theme.name}" does not support the ${set} layout set; it supports ${theme.sets.join(", ")}.` }] };
  }
  const layout = layouts[layoutName];
  if (layout === undefined) {
    return {
      problems: [
        {
          code: "layout-not-in-set",
          message: `This page cannot be seen in the ${set} layout set: the set has no "${layoutName}" layout, which the page type "${name}" is built on. Add layouts/${set}/${layoutName}.toml, or choose another page type.`,
        },
      ],
    };
  }
  const perSet: Partial<SetSection> = theme.perSet[set] ?? {};
  if (perSet.safeArea === undefined) {
    return { problems: [{ code: "no-safe-area", message: `The theme "${theme.name}" gives no safe area for the ${set} layout set: \`[set.${set}] safe-area = { ... }\`.` }] };
  }

  const look: Partial<Look> | undefined = lookName === undefined ? undefined : theme.looks[lookName];
  const setLook: Partial<Look> | undefined = lookName === undefined ? undefined : perSet.looks?.[lookName];
  // The overrides for this layout, in the order they apply: the theme's, then the look's, each
  // with its one-set version after its all-sets one.
  const overrides: (LayoutOverride | undefined)[] = [
    theme.layoutOverrides[layoutName],
    perSet.layouts?.[layoutName],
    look?.layouts?.[layoutName],
    setLook?.layouts?.[layoutName],
  ];

  const boxes: Record<string, Style> = {};
  for (const box of Object.values(layout.boxes)) {
    const role: Role = box.role;
    boxes[box.name] = mergeStyles(
      // 1. the role, for the whole theme
      theme.roles[role],
      perSet.roles?.[role],
      // 2. the theme's override for the layout
      theme.layoutOverrides[layoutName]?.boxes[box.name],
      perSet.layouts?.[layoutName]?.boxes[box.name],
      // 3. the look
      look?.roles?.[role],
      setLook?.roles?.[role],
      // 4. the look's override for the layout
      look?.layouts?.[layoutName]?.boxes[box.name],
      setLook?.layouts?.[layoutName]?.boxes[box.name],
    );
  }

  // Each role in this look, with no layout's override: steps 1 and 3 only.
  const roles: Partial<Record<Role, Style>> = {};
  for (const role of ROLES) roles[role] = mergeStyles(theme.roles[role], perSet.roles?.[role], look?.roles?.[role], setLook?.roles?.[role]);
  const footer: FooterStyle | undefined = theme.footer === undefined && perSet.footer === undefined ? undefined : { ...theme.footer, ...perSet.footer };

  const palette: Palette = { ...theme.colours, ...look?.colours, ...setLook?.colours } as Palette;
  // Backgrounds: the layout's, then the look's, then the look's for this layout; the last one
  // given is drawn.
  const background = [
    theme.layoutOverrides[layoutName]?.background,
    perSet.layouts?.[layoutName]?.background,
    look?.background,
    setLook?.background,
    look?.layouts?.[layoutName]?.background,
    setLook?.layouts?.[layoutName]?.background,
  ].reduce<string | undefined>((found, next) => next ?? found, undefined);

  // The safe area in the four-step order, side by side: the set's, the theme's override for the
  // layout, the look's for every layout (and its version for this set), then the look's override
  // for the layout. So a look that draws on the right keeps every layout's text short of its
  // drawing, and can still be changed for one layout (issue 138).
  const pageSafeArea = mergeInsets(perSet.safeArea, overrides[0]?.safeArea, overrides[1]?.safeArea, look?.safeArea, setLook?.safeArea, overrides[2]?.safeArea, overrides[3]?.safeArea);
  // The footer's gap: the boxes stop at least this far above the footer's rule, which sits on the
  // set's own safe area's bottom edge (the footer never moves with a page's safe area, issue 144).
  // Without it a box that fills its room (a picture, a card's panel, a long list) sat right on
  // the rule. The gap comes out of the boxes' room, not the footer's, so the rule and the screen
  // number stay where they are on every page; and because the boxes are drawn and fitted in that
  // smaller room, text is measured in the space it is drawn in. A page whose own safe area already
  // stops higher (a look that leaves room at the bottom) is left as it is: it has its gap already,
  // and adding the gap on top would take room it does not need to give. One whose safe area reaches
  // lower than the set's, into the footer's band, is brought back up to the gap with the rest:
  // keeping boxes clear of the rule is what the gap is for. A layout with no footer
  // keeps its whole safe area, since there is no rule to keep clear of. With no gap, or 0, nothing
  // changes, so existing themes draw exactly as before.
  const footerGap = layout.footer ? (footer?.gap ?? 0) : 0;
  const safeArea = footerGap > 0 ? { ...pageSafeArea, bottom: Math.max(pageSafeArea.bottom, perSet.safeArea.bottom + footerGap) } : pageSafeArea;

  // The space between the grid's rows and between its columns: the set's gap, then the layout
  // file's own, then the theme's overrides for the layout in the same order as the safe area's.
  // Each says only what it gives, so a theme's `row-gap` for a layout keeps the layout's columns.
  const setGap = perSet.gap ?? 0;
  const gaps = [layout.gap, ...overrides.map((override) => override?.gap)].reduce<{ row: number; column: number }>(
    (found, next) => ({ ...found, ...next }),
    { row: setGap, column: setGap },
  );

  return {
    value: {
      pageType: name,
      layout: layoutName,
      ...(lookName === undefined ? {} : { look: lookName }),
      palette,
      safeArea,
      setSafeArea: perSet.safeArea,
      gap: setGap,
      rowGap: gaps.row,
      columnGap: gaps.column,
      ...(background === undefined ? {} : { background }),
      boxes,
      roles,
      ...(footer === undefined ? {} : { footer }),
      ...(perSet.blockLabel === undefined ? {} : { blockLabel: perSet.blockLabel }),
      ...(perSet.blockPanel === undefined ? {} : { blockPanel: perSet.blockPanel }),
    },
    problems: [],
  };
}
