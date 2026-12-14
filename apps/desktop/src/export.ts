// Exports a deck: as a PDF, one page per screen, and as PNG pictures, one per screen (issue 45).
//
// Both come from the measurer, the app with no window, so they are drawn by the same Chromium and
// the same code as the window, and split exactly as the window shows them (CLAUDE.md, the four
// rules). The PDF is printed by Chromium itself rather than assembled from pictures, so its text
// stays text: searchable, and sharp at any size. Screens are numbered across the deck in the
// footer, as in the window.
//
// A deck exports in one layout set at a time: slides unless another is asked for, so
// `--set paper` gives A4 handouts with each page's speaker notes, and `--set phone` a copy to read
// on a phone (issue 41). The set must be one the deck's theme supports and its project has, the
// same rule the window's switcher and the assistant tools follow.
//
// A set that stacks its screens down each sheet (set.toml's `stack`, issue 128) exports sheets: the
// PDF has one page per sheet, and the PNGs are one per sheet. Each page on a sheet is labelled with
// the slide number the audience saw, so a handout can be followed during the talk; working those
// numbers out means fitting the deck on slides as well, which takes a moment and draws nothing.
//
// A set that scrolls (`stack = "scroll"`, issue 136), the phone's, has no sheets: each page's block
// is a PDF page of its own, only as tall as the block, so a phone's PDF viewer scrolls through the
// deck as one column. Its pictures are one per printed page, named page-01.png and on.
import { readDeck, readTheme } from "@burfdeck/format";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { startMeasurer, type Measurer } from "./measure.js";
import { projectLayouts, projectSet, projectTheme } from "./project.js";
import { themeFamily, type ProjectInput } from "./protocol.js";

export interface ExportOptions {
  /** The deck's folder. */
  deck: string;
  /** Where to write the PDF, if one is wanted. */
  pdf?: string;
  /** The folder to write one PNG per screen into, if they are wanted. */
  png?: string;
  /** The layout set to export in, such as "paper"; the presentation set when not given. */
  set?: string;
  /** A measurer to use; one is started (and stopped) when not given. */
  measurer?: Measurer;
}

/** Writes what `options` asks for, and returns how many screens the deck has and the files written. */
export async function exportDeck(options: ExportOptions): Promise<{ screens: number; files: string[]; sheets?: number; scroll?: boolean }> {
  const folder = resolve(options.deck);
  const deckFile = join(folder, "deck.toml");
  const deck = readDeck(await readFile(deckFile, "utf8"), deckFile);
  if (deck.value === undefined) throw new Error(`${deckFile} could not be read: ${deck.problems.map((problem) => problem.message).join(" ")}`);
  const { pages, footer } = deck.value;
  const project = await exportedSet(folder, deck.value.theme, options.set ?? "presentation");
  const measurer = options.measurer ?? (await startMeasurer());
  const files: string[] = [];
  let screens = 0;
  try {
    if (project.set?.stack === true) {
      const slides = await slideNumbers(folder, deck.value.theme, pages, measurer);
      let sheets = 0;
      if (options.png !== undefined) {
        await mkdir(options.png, { recursive: true });
        const pictures = await measurer.sheets(folder, project, slides);
        for (const [index, picture] of pictures.entries()) {
          const file = join(options.png, `${project.set.scroll === true ? "page" : "sheet"}-${String(index + 1).padStart(2, "0")}.png`);
          await writeFile(file, picture);
          files.push(file);
        }
        sheets = pictures.length;
      }
      if (options.pdf !== undefined) {
        const printed = await measurer.pdf(folder, project, slides);
        await mkdir(dirname(options.pdf), { recursive: true });
        await writeFile(options.pdf, printed.pdf);
        files.push(options.pdf);
        sheets = printed.screens;
      }
      return { screens: sheets, sheets, files, ...(project.set.scroll === true ? { scroll: true } : {}) };
    }
    if (options.png !== undefined) {
      await mkdir(options.png, { recursive: true });
      let number = 0;
      for (const [position, page] of pages.entries()) {
        const fit = await measurer.fit({ deck: folder, page, project });
        for (const screen of fit.screens.keys()) {
          number++;
          const png = await measurer.picture({ deck: folder, page, screen, footer: { ...(footer === undefined ? {} : { words: footer }), number }, project });
          const file = join(options.png, `${String(position + 1).padStart(2, "0")}-${page}-${screen + 1}.png`);
          await writeFile(file, png);
          files.push(file);
        }
      }
      screens = number;
    }
    if (options.pdf !== undefined) {
      const printed = await measurer.pdf(folder, project);
      await mkdir(dirname(options.pdf), { recursive: true });
      await writeFile(options.pdf, printed.pdf);
      files.push(options.pdf);
      screens = printed.screens;
    }
  } finally {
    if (options.measurer === undefined) await measurer.close();
  }
  return { screens, files };
}

/**
 * Each page's slide number, for its label in a stacked handout: the number the audience saw on the
 * footer of the page's first screen on slides, counting screens across the deck. Undefined when the
 * deck cannot be fitted on slides (a theme without the presentation set); the labels then give the
 * page's place in the deck instead.
 */
async function slideNumbers(folder: string, themeName: string, pages: string[], measurer: Measurer): Promise<number[] | undefined> {
  let slides: ProjectInput;
  try {
    slides = await exportedSet(folder, themeName, "presentation");
  } catch {
    return undefined;
  }
  const numbers: number[] = [];
  let next = 1;
  for (const page of pages) {
    numbers.push(next);
    next += (await measurer.fit({ deck: folder, page, project: slides })).screens.length;
  }
  return numbers;
}

/**
 * What the measurer draws an export with: one layout set's layouts and canvas, and the deck's
 * theme. Refuses a set the theme does not list, or one the project has no folder for, in the
 * words the assistant tools use, before anything is drawn or written.
 */
async function exportedSet(folder: string, themeName: string, set: string): Promise<ProjectInput> {
  const theme = await projectTheme(folder, themeName);
  const sets = theme === undefined ? undefined : readTheme(theme.text, `themes/${themeName}/theme.toml`, themeFamily(theme)).value?.sets;
  if (sets !== undefined && !sets.includes(set)) {
    throw new Error(`The theme "${themeName}" does not support the ${set} layout set; it supports ${sets.join(", ")}.`);
  }
  const canvas = await projectSet(folder, set);
  if (canvas === undefined && set !== "presentation") {
    throw new Error(`The project has no ${set} layout set: there is no layouts/${set}/ folder with a set.toml in it.`);
  }
  return { layouts: await projectLayouts(folder, set), ...(theme === undefined ? {} : { theme }), ...(canvas === undefined ? {} : { set: canvas }) };
}
