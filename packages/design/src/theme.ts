// The burfdeck theme file read from disk with its layouts, so it can be checked: the file must
// read without mistakes, and every text colour must be readable (contrast.ts).
import { readLayout, readTheme, type Layout, type Theme } from "@burfdeck/format";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { contrastProblems } from "./contrast.js";

/** A theme file and a layout set's folder, read. */
export async function readThemeFiles(themeFile: string, layoutsFolder: string): Promise<{ theme?: Theme; layouts: Record<string, Layout>; problems: string[] }> {
  const problems: string[] = [];
  const read = readTheme(await readFile(themeFile, "utf8"), themeFile);
  problems.push(...read.problems.map((problem) => `${themeFile}:${problem.line ?? "?"}: ${problem.message}`));
  const layouts: Record<string, Layout> = {};
  for (const file of await readdir(layoutsFolder)) {
    if (!file.endsWith(".toml") || file === "set.toml") continue;
    const name = basename(file, ".toml");
    const layout = readLayout(await readFile(join(layoutsFolder, file), "utf8"), file, name);
    if (layout.value !== undefined) layouts[name] = layout.value;
  }
  return { ...(read.value === undefined ? {} : { theme: read.value }), layouts, problems };
}

/** Every mistake in the theme file, and every pairing too faint to read, as sentences. */
export async function checkTheme(themeFile: string, layoutsFolder: string): Promise<string[]> {
  const { theme, layouts, problems } = await readThemeFiles(themeFile, layoutsFolder);
  if (theme === undefined) return problems;
  return [...problems, ...contrastProblems(theme, layouts).map((problem) => problem.message)];
}
