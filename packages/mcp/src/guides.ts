// The guides an assistant can read through the tools (read_guide, and the guides as MCP resources,
// in guide-tools.ts): docs/authoring.md, how to write a deck burfdeck can fit, and
// docs/file-formats.md, every field of every file. Both are the documents in docs/ themselves, so
// a person and an assistant read the same words, and a change to a guide reaches assistants with
// no second copy to keep in step.
//
// Where the text comes from. The tools must have the guides with no network and with no copy of
// the repository, because the AppImage carries no docs/ folder: inside the app, the guides are
// written into the bundle when the app is built (apps/desktop/src/build.ts puts them in
// `__BURFDECK_GUIDES__`). Everywhere else, the tools run from a burfdeck checkout (the
// standard-input tools, scripts/mcp.sh, and the tests), and the guides are read from its docs/
// folder the first time they are asked for. Reading the files there, rather than building a copy
// of them into the package, means an edit to a guide needs no build step of its own to be seen.
//
// Sections. Each `## ` heading starts a section, and its name is the heading in lower case with
// words joined by hyphens: "## When a page spills" is `when-a-page-spills`. The headings are the
// only list of sections, so adding one to a guide adds it to read_guide and to the resources.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The guides, by the name the tools take, with the file each is in docs/. */
export const GUIDES = {
  authoring: { file: "authoring.md", title: "burfdeck's authoring guide", description: "How to write a deck burfdeck can fit: a deck from nothing, then pages, boxes, notes, builds, pictures, demos, the timing plan, layout sets, reading check_deck, and the rules." },
  "file-formats": { file: "file-formats.md", title: "burfdeck's file formats", description: "Every field of every burfdeck file: layout sets, layouts, themes, deck.toml, pages and demo.toml." },
} as const;

export type GuideName = keyof typeof GUIDES;
export const GUIDE_NAMES = Object.keys(GUIDES) as GuideName[];

/** Put into the app's bundle when it is built (apps/desktop/src/build.ts); not there otherwise. */
declare const __BURFDECK_GUIDES__: Readonly<Record<GuideName, string>> | undefined;

const read = new Map<GuideName, string>();

/** A guide's whole text, as markdown. */
export function guideText(name: GuideName): string {
  if (typeof __BURFDECK_GUIDES__ !== "undefined") return __BURFDECK_GUIDES__[name];
  const known = read.get(name);
  if (known !== undefined) return known;
  // From src/ and from dist/ alike, docs/ is three folders up: packages/mcp/<here>/ to the root.
  const path = join(import.meta.dirname, "..", "..", "..", "docs", GUIDES[name].file);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`The ${name} guide is not here (${path}). It ships inside the burfdeck app, and is read from a burfdeck checkout's docs/ folder otherwise.`);
  }
  read.set(name, text);
  return text;
}

export interface Section {
  /** What read_guide takes: the heading in lower case, words joined by hyphens. */
  name: string;
  /** The heading as written, without its `## `. */
  heading: string;
  /** The section's text, from its heading to the next one. */
  text: string;
}

export interface Guide {
  /** The guide's first heading, its question. */
  title: string;
  /** Everything before the first section: what the guide is, and how it is laid out. */
  opening: string;
  sections: Section[];
}

/** A heading's name: "## The deck folder and deck.toml" is `the-deck-folder-and-deck-toml`. */
export function sectionName(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * A guide split at its `## ` headings. A `## ` line inside a fenced code block is an example, not a
 * heading, so the fences are followed: file-formats.md's examples hold markdown of their own.
 */
export function splitGuide(text: string): Guide {
  const lines = text.split("\n");
  const title = (lines[0] ?? "").replace(/^#\s+/, "");
  const sections: Section[] = [];
  const opening: string[] = [];
  let current: { heading: string; lines: string[] } | undefined;
  let inFence = false;
  const close = (): void => {
    if (current !== undefined) sections.push({ name: sectionName(current.heading), heading: current.heading, text: current.lines.join("\n").trim() });
  };
  for (const line of lines.slice(1)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (!inFence && line.startsWith("## ")) {
      close();
      current = { heading: line.slice(3).trim(), lines: [line] };
    } else if (current === undefined) opening.push(line);
    else current.lines.push(line);
  }
  close();
  return { title, opening: opening.join("\n").trim(), sections };
}

/**
 * The section `asked` names: its name, its heading as written (in any case), or the start of its
 * name ("when-a-page" for `when-a-page-spills`; "6" for file-formats.md's "6. Deck files"), as long
 * as only one section starts that way. Gives the sections it could mean otherwise, none when
 * nothing matches.
 */
export function findSection(guide: Guide, asked: string): Section | { candidates: Section[] } {
  const wanted = sectionName(asked);
  const exact = guide.sections.find((section) => section.name === wanted || section.heading.toLowerCase() === asked.trim().toLowerCase());
  if (exact !== undefined) return exact;
  if (wanted === "") return { candidates: [] };
  // Whole words first, so "6" is file-formats.md's section 6 and not also a section 60.
  const byWords = guide.sections.filter((section) => section.name.startsWith(`${wanted}-`));
  const starting = byWords.length > 0 ? byWords : guide.sections.filter((section) => section.name.startsWith(wanted));
  const only = starting.length === 1 ? starting[0] : undefined;
  return only ?? { candidates: starting };
}
