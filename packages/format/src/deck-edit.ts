// Adding a page to a deck, as the app's "New page" does it (issue 115): the new page's text, and
// the deck file with one more line in its `pages` list.
//
// The deck file is the author's, with their comments and their spacing, and git shows every line
// that changes. Reading the TOML and writing it out again would lose the comments and reflow the
// file, so git would show the whole of it rewritten. Instead the change is made to the text: one
// line, `"<name>",`, after the line that lists the page it follows, indented the same. The only
// other line that can change is that one, when it is the last in the list and has no comma after
// it, since TOML needs one between two entries.
//
// The result is then read back. If the pages it lists are not exactly the old ones with the new
// one in its place, the edit is refused rather than written: a list laid out in a way this did not
// foresee (two pages on one line, say) is better added to by hand than changed wrongly.
//
// This runs in Node and in Chromium, so it must not use Node.
import { readDeck } from "./files.js";

/** A page's name: lower case letters and digits, words joined by hyphens (docs/file-formats.md). */
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** True when `name` can be a page's name. */
export function isPageName(name: string): boolean {
  return NAME.test(name);
}

/**
 * A new page's text: the page type, when the theme has a default one, and a title made from the
 * name ("cell-membranes" becomes "Cell membranes"), for the author to write over.
 */
export function newPageText(name: string, pageType?: string): string {
  const words = name.split("-").join(" ");
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  return `${pageType === undefined ? "" : `---\ntype: ${pageType}\n---\n`}# ${title}\n`;
}

/** A string in the `pages` list, and where it is in the deck file's text. */
interface Entry {
  value: string;
  /** Where its opening quote is, and just past its closing one. */
  start: number;
  end: number;
}

/**
 * The `pages = [ … ]` list in a deck file: where its brackets are, and the strings in it. Comments
 * and strings are stepped over, so a `]` or a `#` inside either is not taken for the list's end.
 */
function pagesList(text: string): { open: number; close: number; entries: Entry[] } | undefined {
  const key = /^[ \t]*pages[ \t]*=[ \t]*\[/m.exec(text);
  if (key === null) return undefined;
  const open = key.index + key[0].length - 1;
  const entries: Entry[] = [];
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    const char = text[at];
    if (char === "#") {
      const end = text.indexOf("\n", at);
      if (end === -1) return undefined;
      at = end;
    } else if (char === '"' || char === "'") {
      const start = at;
      let value = "";
      for (at++; at < text.length && text[at] !== char; at++) {
        if (char === '"' && text[at] === "\\") at++;
        value += text[at] ?? "";
      }
      if (at >= text.length) return undefined;
      if (depth === 1) entries.push({ value, start, end: at + 1 });
    } else if (char === "[") depth++;
    else if (char === "]" && --depth === 0) return { open, close: at, entries };
  }
  return undefined;
}

/**
 * The deck file's text with `name` added to its pages, after the page `after` (at the end when it
 * is not given or not listed), or why it could not be added. `file` names the deck file in what it
 * says.
 */
export function addPageLine(text: string, name: string, after: string | undefined, file = "deck.toml"): { text: string } | { problem: string } {
  if (!isPageName(name)) {
    return { problem: `"${name}" cannot be a page's name: use lower case letters and digits, with words joined by hyphens, such as "cell-membranes".` };
  }
  const before = readDeck(text, file).value?.pages;
  if (before === undefined) return { problem: `${file} could not be read, so no page was added. Fix it first.` };
  if (before.includes(name)) return { problem: `"${name}" is already a page of this deck.` };
  const list = pagesList(text);
  if (list === undefined) return { problem: `${file} has no \`pages\` list that burfdeck can find, so no page was added. Add "${name}" to it by hand.` };

  const entry = list.entries.find((each) => each.value === after) ?? list.entries.at(-1);
  let next: string;
  if (entry === undefined) {
    // An empty list: the name goes straight in.
    next = `${text.slice(0, list.open + 1)}"${name}"${text.slice(list.open + 1)}`;
  } else {
    const lineEnd = text.indexOf("\n", entry.end);
    const comma = /^[ \t]*,/.exec(text.slice(entry.end));
    if (lineEnd === -1 || list.close < lineEnd) {
      // The list ends on this entry's line, as a list written on one line does: added in the line.
      next = comma === null ? `${text.slice(0, entry.end)}, "${name}"${text.slice(entry.end)}` : `${text.slice(0, entry.end + comma[0].length)} "${name}",${text.slice(entry.end + comma[0].length)}`;
    } else {
      // A line of its own, after the entry's line and indented like it. The entry gets a comma if
      // it was the last one and had none.
      const lineStart = text.lastIndexOf("\n", entry.start) + 1;
      const indent = /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? "";
      const withComma = comma === null ? `${text.slice(0, entry.end)},${text.slice(entry.end, lineEnd + 1)}` : text.slice(0, lineEnd + 1);
      next = `${withComma}${indent}"${name}",\n${text.slice(lineEnd + 1)}`;
    }
  }

  // Read back: the old pages, with the new one in its place, or nothing is changed.
  const at = after === undefined || !before.includes(after) ? before.length : before.indexOf(after) + 1;
  const expected = [...before.slice(0, at), name, ...before.slice(at)];
  const read = readDeck(next, file).value?.pages;
  if (read === undefined || read.join("\n") !== expected.join("\n")) {
    return { problem: `burfdeck could not add "${name}" to ${file} without changing other lines (its \`pages\` list is laid out in a way it does not know), so nothing was changed. Add "${name}" to it by hand.` };
  }
  return { text: next };
}
