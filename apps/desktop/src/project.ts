// The project a deck is in, and what the view needs from it: the layouts and the deck's theme.
// The main process (for the measurer) and the server (for the window) both read them here, so
// the two always find the same files.
//
// The project is the nearest folder above the deck holding `layouts/presentation/`
// (docs/file-formats.md, section 1). A deck outside any project has no layouts and no theme, and
// is drawn in a stand-in title-body.
import { readLayoutSet, themeExtends } from "@burfdeck/format";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { LayoutSetInput, ThemeInput } from "./protocol.js";

/** The nearest folder above the deck holding `layouts/presentation/`: the deck's project. */
export function projectFolder(deckFolder: string): string | undefined {
  for (let folder = dirname(deckFolder); folder !== dirname(folder); folder = dirname(folder)) {
    if (existsSync(join(folder, "layouts", "presentation"))) return folder;
  }
  return undefined;
}

/** One layout set's layouts (the presentation set's unless named), as their files' text, by name. None outside a project. */
export async function projectLayouts(deckFolder: string, set = "presentation"): Promise<Record<string, string>> {
  const project = projectFolder(deckFolder);
  if (project === undefined) return {};
  const setFolder = join(project, "layouts", set);
  const texts: Record<string, string> = {};
  for (const file of await readdir(setFolder)) {
    if (file.endsWith(".toml") && file !== "set.toml") texts[basename(file, ".toml")] = await readFile(join(setFolder, file), "utf8");
  }
  return texts;
}

/**
 * One layout set of the deck's project as the measurer needs it: its name, its canvas and the paper
 * a PDF of it is printed on, from `layouts/<set>/set.toml`. Undefined when the project has no such
 * file (or the deck has no project); an error saying why when the file cannot be read.
 */
export async function projectSet(deckFolder: string, set: string): Promise<LayoutSetInput | undefined> {
  const project = projectFolder(deckFolder);
  const file = project === undefined ? undefined : join(project, "layouts", set, "set.toml");
  if (file === undefined || !existsSync(file)) return undefined;
  const read = readLayoutSet(await readFile(file, "utf8"), file);
  if (read.value === undefined) throw new Error(`${file} could not be read: ${read.problems.map((problem) => problem.message).join(" ")}`);
  return {
    name: set,
    canvas: read.value.canvas,
    ...(read.value.print === undefined ? {} : { print: read.value.print }),
    ...(read.value.stack === true ? { stack: true } : {}),
    ...(read.value.scroll === true ? { scroll: true } : {}),
  };
}

/**
 * The deck's theme, `themes/<name>/` in its project, as the view needs it: the theme file's text,
 * the folder's address for loading its fonts, and every SVG in the folder by its path there (its
 * backgrounds and the footer's mark), read here because the view never reads the disk.
 */
export async function projectTheme(deckFolder: string, name: string): Promise<ThemeInput | undefined> {
  const project = projectFolder(deckFolder);
  return project === undefined ? undefined : themeIn(project, name);
}

/**
 * The theme `name` of the project in `project`, as `projectTheme` gives it; none without its file.
 *
 * A theme that builds on another (`extends`, issue 139) comes with the chain of themes it builds
 * on, nearest first, each read from its own folder in the same `themes/` folder, and with every
 * file of the chain at the nearest folder that has it, so a sibling's fonts and drawings are its
 * parent's unless it has its own. The chain stops at a theme the project does not have, or at one
 * already in it, so a circle of themes cannot go round for ever; the theme reader then says which
 * `extends` line is wrong.
 */
export async function themeIn(project: string, name: string): Promise<ThemeInput | undefined> {
  const themes = join(project, "themes");
  const file = join(themes, name, "theme.toml");
  if (!existsSync(file)) return undefined;
  const text = await readFile(file, "utf8");
  const chain = [name];
  const parents: NonNullable<ThemeInput["parents"]> = [];
  for (let next = themeExtends(text); next !== undefined && !chain.includes(next); ) {
    const parentFile = join(themes, next, "theme.toml");
    if (!existsSync(parentFile)) break;
    const parentText = await readFile(parentFile, "utf8");
    parents.push({ name: next, text: parentText, file: `themes/${next}/theme.toml` });
    chain.push(next);
    next = themeExtends(parentText);
  }
  // Every file of the chain, the furthest theme first so a nearer folder's copy replaces it.
  const svgs: Record<string, string> = {};
  const files: Record<string, string> = {};
  for (const theme of [...chain].reverse()) {
    const folder = join(themes, theme);
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = join(entry.parentPath, entry.name);
      const path = full.slice(folder.length + 1).split("\\").join("/");
      files[path] = pathToFileURL(full).href;
      if (path.endsWith(".svg")) svgs[path] = await readFile(full, "utf8");
    }
  }
  return { name, text, folderUrl: pathToFileURL(join(themes, name) + "/").href, svgs, ...(parents.length === 0 ? {} : { parents, files }) };
}

/** The folders of the theme `name` and of every theme it builds on, nearest first, for watching. */
export async function themeChain(project: string, name: string): Promise<string[]> {
  const theme = await themeIn(project, name);
  return [name, ...(theme?.parents ?? []).map((parent) => parent.name)];
}
