// `pnpm export <deck folder> [--pdf <file>] [--png <folder>] [--set <layout set>]`: see export.ts.
import { exportDeck } from "./export.js";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const deck = args.find((arg, index) => !arg.startsWith("--") && !["--pdf", "--png", "--set"].includes(args[index - 1] ?? ""));
const pdf = flag("--pdf");
const png = flag("--png");
const set = flag("--set");
if (deck === undefined || (pdf === undefined && png === undefined)) {
  console.error("Usage: pnpm export <deck folder> [--pdf <file>] [--png <folder>] [--set <layout set>]");
  process.exit(1);
}
const result = await exportDeck({ deck, ...(pdf === undefined ? {} : { pdf }), ...(png === undefined ? {} : { png }), ...(set === undefined ? {} : { set }) });
console.log(`Exported ${result.sheets === undefined ? `${result.screens} screens` : `${result.sheets} ${result.scroll === true ? "pages" : "sheets"}`}: ${result.files.length === 1 ? (result.files[0] ?? "") : `${result.files.length} files`}.`);
