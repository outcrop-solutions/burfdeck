// `pnpm theme`: writes the part of the burfdeck theme file that comes from the Penpot tokens
// (theme-block.ts), then checks the theme's contrast and says what is too faint.
//
// Run it after exporting the tokens from Penpot into design/tokens/ again (design/README.md).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkTheme } from "./theme.js";
import { replaceBlock, themeBlock } from "./theme-block.js";
import { readTokens } from "./tokens.js";

// This file is packages/design/dist/cli.js once built, so the repository is three folders up.
const ROOT = join(import.meta.dirname, "..", "..", "..");
const THEME = join(ROOT, "examples", "themes", "burfdeck", "theme.toml");

const tokens = await readTokens(join(ROOT, "design", "tokens"));
const before = await readFile(THEME, "utf8");
const after = replaceBlock(before, themeBlock(tokens));
if (after === before) {
  console.log("The theme already matches the tokens: nothing changed.");
} else {
  await writeFile(THEME, after);
  console.log(`Wrote the tokens' part of ${THEME}.`);
}

const problems = await checkTheme(THEME, join(ROOT, "examples", "layouts", "presentation"));
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
console.log("Every text colour of every page type is readable against its background.");
