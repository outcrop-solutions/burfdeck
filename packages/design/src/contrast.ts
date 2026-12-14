// Whether a theme's text can be read: every text colour of every page type against what it sits
// on (issue 34).
//
// The rule is the one the design was drawn to (WCAG's contrast ratio): text at least 4.5:1
// against its background, and marks that are not text, such as bullets, at least 3:1. Text is
// held to 4.5:1 whatever its size, because a slide's small print (a caption, the footer) is read
// from the back of a room.
//
// It is checked page type by page type, with each box's style worked out the way the engine will
// draw it (the role, the layout's override, the look, the look's override), because that is the
// only way to catch a combination nobody looked at: a kicker in the accent colour is fine on the
// default look and unreadable on the accent look, where the accent is ink on cobalt.
import { bulletLevels, resolvePageType, type Layout, type Slot, type Theme } from "@burfdeck/format";

/** How bright a colour looks, from 0 (black) to 1 (white): WCAG's relative luminance. */
export function luminance(hex: string): number {
  const channel = (at: number): number => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The contrast ratio between two `#RRGGBB` colours, from 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The least contrast text needs, and marks that are not text. */
export const TEXT = 4.5;
export const MARKS = 3;

export interface ContrastProblem {
  pageType: string;
  /** What is too faint: a box's text, its bullets, or the footer. */
  what: string;
  foreground: { slot: Slot; colour: string };
  background: { slot: Slot; colour: string };
  ratio: number;
  needs: number;
  message: string;
}

/** Every pairing in the theme's page types, on one layout set, that is too faint to read. */
export function contrastProblems(theme: Theme, layouts: Record<string, Layout>, set = "presentation"): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  for (const pageType of Object.keys(theme.pageTypes).sort()) {
    const resolved = resolvePageType(theme, set, pageType, layouts).value;
    if (resolved === undefined) continue;
    const { palette } = resolved;
    const check = (what: string, front: Slot | undefined, back: Slot, needs: number): void => {
      if (front === undefined) return;
      // Every slot a style names is in the palette (the theme's checks refuse any other), the
      // theme's own extra slots included, so an extra slot is checked wherever text is drawn in it.
      const fore = palette[front] ?? palette.body;
      const behind = palette[back] ?? palette.bg;
      const ratio = contrast(fore, behind);
      if (ratio >= needs) return;
      const rounded = Math.floor(ratio * 100) / 100;
      problems.push({
        pageType,
        what,
        foreground: { slot: front, colour: fore },
        background: { slot: back, colour: behind },
        ratio: rounded,
        needs,
        message: `${pageType}: ${what} in "${front}" (${fore}) on "${back}" (${behind}) is ${rounded}:1; it needs ${needs}:1.`,
      });
    };
    const layout = layouts[resolved.layout];
    for (const [box, style] of Object.entries(resolved.boxes)) {
      // A figure holds a picture, not text.
      if (layout?.boxes[box]?.role === "figure") continue;
      const back = style.background ?? "bg";
      check(`the ${box} box's text`, style.colour, back, TEXT);
      // Each level of bullet, which may each have their own colour.
      bulletLevels(style.bullet).forEach((level, index) => check(index === 0 ? `the ${box} box's bullets` : `the ${box} box's level ${index + 1} bullets`, level.colour, back, MARKS));
      // A heading inside the box is text on the box's panel too.
      check(`the ${box} box's headings`, style.heading?.colour, back, TEXT);
      // A number is text: on its shape when it has one, otherwise on the box.
      const number = style.number;
      if (number !== undefined) {
        const onShape = number.shape !== undefined && number.shape !== "none" && number.background !== undefined;
        check(`the ${box} box's numbers`, number.colour, onShape ? (number.background ?? back) : back, TEXT);
      }
    }
    if (layout?.footer !== false) check("the footer", theme.perSet[set]?.footer?.colour ?? theme.footer?.colour, "bg", TEXT);
  }
  // The label above each block on a stacked sheet. It sits on the sheet itself, which is always the
  // default look's paper, so it is checked once against the theme's own colours rather than each
  // page type's.
  const label = theme.perSet[set]?.blockLabel?.colour;
  if (label !== undefined) {
    const labelColour = theme.colours[label] ?? theme.colours.body;
    const ratio = contrast(labelColour, theme.colours.bg);
    if (ratio < TEXT) {
      const rounded = Math.floor(ratio * 100) / 100;
      problems.push({
        pageType: "(every stacked sheet)",
        what: "the block label",
        foreground: { slot: label, colour: labelColour },
        background: { slot: "bg", colour: theme.colours.bg },
        ratio: rounded,
        needs: TEXT,
        message: `Every stacked sheet: the block label in "${label}" (${labelColour}) on "bg" (${theme.colours.bg}) is ${rounded}:1; it needs ${TEXT}:1.`,
      });
    }
  }
  return problems;
}
