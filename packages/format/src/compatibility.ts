// Whether a theme's layout sets fit together (issue 37; summary, section 7, "A layout must exist
// in every set the theme supports"; docs/file-formats.md, section 8).
//
// A page names a page type, and the page type names a layout by name. The same page is shown on
// a projector, printed and read on a phone by looking that name up in each layout set in turn, so
// a layout the theme lists has to be in every set the theme supports. If the paper set has no
// `full-image`, a page built on it would show on the projector and then be missing from the
// handouts, and nobody would find out until they were printed.
//
// So the check is made once, against the whole project, when the theme and the layouts are read,
// rather than page by page: "Not compatible: paper is missing full-image". Until the layout is
// added, every page type built on it cannot be chosen, and a page that names one anyway is warned
// on its `type` line (checks.ts).
//
// This needs two kinds of file at once, a theme and every set's layouts, which is why it is not
// part of reading either (files.ts reads one file at a time). It is plain data in and out, so it
// runs in Node and in Chromium alike.
import type { Layout, Theme } from "./files.js";

export interface Compatibility {
  /** What is wrong, one message a set, in the order of the theme's `sets`. Empty when all is well. */
  problems: string[];
  /** Each of the theme's layouts that some set lacks, with the sets that lack it. */
  missing: Record<string, string[]>;
  /** Each page type that cannot be chosen, with why, for anything that lists page types. */
  cannotChoose: Record<string, string>;
}

/** Names joined for a sentence: "a", "a and b", "a, b and c". */
function listed(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/**
 * Checks `theme` against the project's layout sets, `sets` (each set's layouts by name, for every
 * set the project has, whether or not the theme supports it).
 */
export function checkCompatibility(theme: Theme, sets: Record<string, Record<string, Layout>>): Compatibility {
  const problems: string[] = [];
  const missing: Record<string, string[]> = {};
  const lacks = (layout: string, set: string): void => {
    (missing[layout] ??= []).push(set);
  };
  for (const set of theme.sets) {
    const layouts = sets[set];
    if (layouts === undefined) {
      // A whole set missing means every layout is missing from it, so pages built on any of them
      // say which set they cannot be seen in, as they would for one missing layout.
      problems.push(
        `Not compatible: the theme "${theme.name}" supports the ${set} layout set, but the project has no layouts/${set}/ folder with a set.toml in it. Add the set, or take ${set} out of the theme's \`sets\`.`,
      );
      for (const layout of theme.layouts) lacks(layout, set);
      continue;
    }
    const absent = theme.layouts.filter((layout) => layouts[layout] === undefined);
    if (absent.length === 0) continue;
    for (const layout of absent) lacks(layout, set);
    const files = absent.map((layout) => `layouts/${set}/${layout}.toml`);
    problems.push(
      `Not compatible: ${set} is missing ${listed(absent)}. The theme "${theme.name}" supports ${listed(theme.sets)}, so every layout it lists must be in each. Until ${listed(files)} ${absent.length === 1 ? "exists" : "exist"}, the page types built on ${absent.length === 1 ? "it" : "them"} cannot be chosen.`,
    );
  }

  const cannotChoose: Record<string, string> = {};
  for (const [name, pageType] of Object.entries(theme.pageTypes)) {
    const lacking = missing[pageType.layout];
    if (lacking === undefined) continue;
    cannotChoose[name] = `The page type "${name}" cannot be chosen: its layout, ${pageType.layout}, is missing from the ${listed(lacking)} layout ${lacking.length === 1 ? "set" : "sets"}, so a page of this type could not be seen there.`;
  }
  return { problems, missing, cannotChoose };
}
