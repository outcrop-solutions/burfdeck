// The keep-together rules: which pieces of a page must stay on one screen when it is split
// (summary, section 4).
//
//   1. A bullet, paragraph, table, code block or picture is never split, unless it is too tall for
//      a whole screen at the smallest size. Then a table is split between rows, with its header
//      row shown again at the top of each later screen, and a code block between lines. A picture
//      is never split: it is drawn smaller to fit (fit.ts).
//   2. A sub-bullet stays with its parent. If a parent has too many sub-bullets for one screen, the
//      split falls between sub-bullets and the parent is repeated at the top of the next screen.
//   3. A sub-heading, or a line that introduces a list, is never the last thing on a screen.
//   4. A `---` is a fixed boundary. (The split handles parts on their own.)
//   5. Anything still too big for a whole screen, such as a single table row, is reported. (The
//      split gives it a screen of its own.)
//
// The split works on pieces: a whole item, or one row of a table, or one line of a code block
// (fit.ts). This file turns rules 1 to 3 into groups of pieces for splitPage, which moves each
// group as one, and into the pieces to repeat. The split itself never needs to know why pieces
// are grouped.
//
// Rules 1 and 2 are the same rule. A table is a parent (its header row) with children (its other
// rows), and is opened exactly as a bullet with too many sub-bullets is: only when it is too tall
// for a screen, with the header kept with the first row and shown again over later rows. Tables
// were first never split at all; a table too tall for any screen was then cut off at the foot of
// its screen, which the design forbids (issue 79).
//
// Where keeping a rule would make a group too tall for any screen, the rule gives way: a heading
// left at the foot of a screen is better than a whole group reported as too big to show.
import type { Item } from "@burfdeck/format";
import type { FitResult } from "./fit.js";
import { groupHeight, splitPage, type SplitOptions, type SplitResult } from "./split.js";

/**
 * Splits a page's body items into screens, keeping together what must stay together. `later` is
 * the page measured in the layout its later screens continue in, when that differs (text-image
 * continuing as title-body); the first screen is measured in `fit`.
 *
 * Whether a group is too tall for any screen, and so must be opened, is judged on the later
 * screens when there are any: they are most of a long page's screens, and usually the roomier.
 */
export function splitItems(items: Item[], fit: FitResult, later?: FitResult): SplitResult {
  return splitPage(fit, { ...keepTogether(items, later ?? fit), ...(later === undefined ? {} : { later }) });
}

/** The groups and repeated pieces that carry the keep-together rules into the split. */
export function keepTogether(items: Item[], fit: FitResult): Required<Pick<SplitOptions, "grouping" | "repeat">> {
  const pieces = fit.pieces;
  const smallest = fit.steps.length - 1;
  // A group "fits" if it fits a screen at the smallest size: that is the most room it can ever have.
  const fits = (group: number[]): boolean => groupHeight(fit, smallest, group) <= fit.boxHeight + 0.01;

  /** The item a piece belongs to. */
  const itemOf = (piece: number): Item | undefined => items[pieces[piece]?.item ?? -1];
  /** Each item's first piece: a bullet is always one piece, so this is how a parent is found. */
  const firstPiece = new Map<number, number>();
  pieces.forEach((piece, index) => {
    if (piece.index === 0) firstPiece.set(piece.item, index);
  });

  /** A bullet's parents, outermost first, as pieces: what a screen starting with it must show again. */
  const parentsOf = (piece: number): number[] => {
    const chain: number[] = [];
    for (let parent = itemOf(piece)?.parent; parent !== undefined; parent = items[parent]?.parent) {
      const parentPiece = firstPiece.get(parent);
      if (parentPiece !== undefined) chain.unshift(parentPiece);
    }
    return chain;
  };

  /**
   * A family, split into groups. Kept as one group if it fits a screen. Otherwise opened one
   * level, and each part opened further only if it too is too tall:
   *
   * - A table: the header row stays with the first row (a header alone at the foot of a screen
   *   says nothing), and each later row is a group.
   * - A code block: each line is a group.
   * - A bullet and everything beneath it: the bullet stays with its first sub-bullet (it must not
   *   be left alone at the foot of a screen), and each later sub-bullet, with its own sub-bullets,
   *   becomes a group.
   */
  const open = (family: number[]): number[][] => {
    if (fits(family)) return [family];
    const [root, ...rest] = family;
    if (root === undefined) return [];
    const kind = itemOf(root)?.kind;
    if (kind === "code") return family.map((piece) => [piece]);

    const children: number[][] = [];
    if (kind === "table") {
      for (const piece of rest) children.push([piece]);
    } else {
      const rootItem = pieces[root]?.item;
      for (const piece of rest) {
        if (itemOf(piece)?.parent === rootItem || children.length === 0) children.push([piece]);
        else children.at(-1)?.push(piece);
      }
    }
    const groups = children.flatMap(open);
    const [first, ...later] = groups;
    if (first !== undefined && fits([root, ...first])) return [[root, ...first], ...later];
    return [[root], ...groups];
  };

  const grouping = (part: number[]): number[][] => {
    // Rules 1 and 2: the pieces of one item, and a top-level bullet with every bullet beneath it,
    // each form a family.
    const families: number[][] = [];
    for (const piece of part) {
      const item = itemOf(piece);
      const family = families.at(-1);
      const continuesItem = (pieces[piece]?.index ?? 0) > 0;
      const parentPiece = item?.parent === undefined ? undefined : firstPiece.get(item.parent);
      const isChild = item?.kind === "bullet" && item.depth > 1 && parentPiece !== undefined && family?.includes(parentPiece) === true;
      if ((continuesItem || isChild) && family !== undefined) family.push(piece);
      else families.push([piece]);
    }
    const groups = families.flatMap(open);

    // Rule 3: an item that must not end a screen joins the group after it, as long as the joined
    // group still fits a screen. Repeated, so a heading followed by a lead-in line stays with the
    // list after both.
    const joined: number[][] = [];
    for (const group of groups) {
      const previous = joined.at(-1);
      const last = previous === undefined ? undefined : itemOf(previous.at(-1) ?? -1);
      if (previous !== undefined && last?.keepWithNext === true && fits([...previous, ...group])) {
        previous.push(...group);
      } else {
        joined.push([...group]);
      }
    }
    return joined;
  };

  // A screen repeats something only when it starts part-way through it, which happens only where
  // a family was opened, since otherwise a family moves as one: a sub-bullet's parents, or a table
  // row's header. A header row with nothing written in it (`| | |`, as in a glossary) is not
  // repeated: it would only leave a blank strip at the top of the screen.
  const repeat = (piece: number): number[] => {
    const item = itemOf(piece);
    const index = pieces[piece]?.index ?? 0;
    if (item?.kind === "table" && index > 0) return hasHeader(item) ? [piece - index] : [];
    if (item?.kind === "bullet") return parentsOf(piece);
    return [];
  };

  return { grouping, repeat };
}

/** True when a table's header row has something written in it. */
function hasHeader(item: Item): boolean {
  const table = item.content[0];
  if (table?.type !== "table") return false;
  return table.children[0]?.children.some((cell) => cell.children.length > 0) === true;
}
