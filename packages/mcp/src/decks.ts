// Finding the decks of a project, and opening burfdeck's window on one, for the assistant tools'
// `list_decks` and `open_deck`: "open the git lecture", and Claude brings it up beside nvim.
//
// burfdeck is opened as the AppImage opens a deck: the Electron app given the deck's folder, which
// starts its own server on the usual port (7330) when that is free, so the tools find it there as
// they find `pnpm app`. When the port is taken (by burfdeck open on another deck), the app is told a
// free port instead, and the tools connect to it there.
import { appMain, electronEnvironment, electronPath, projectFolder } from "@burfdeck/desktop";
import { readDeck } from "@burfdeck/format";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

/** A deck of the project: its folder, from the project's folder and in full, and its title. */
export interface DeckFound {
  path: string;
  folder: string;
  title: string;
}

/** Folders never looked in for decks: they hold no decks, and some are very large. */
const SKIPPED = new Set(["node_modules", ".git", "exports", "preview", "themes", "layouts", "demos", "pages", "dist"]);

/**
 * Every deck in the project that `deck` belongs to (the folder above it holding `layouts/`), or,
 * outside a project, in the folder holding `deck`: each folder with a deck.toml, three levels down
 * at most. A deck.toml that cannot be read is still listed, by its folder's name.
 */
export async function decksBeside(deck: string): Promise<{ project: string; decks: DeckFound[] }> {
  const project = projectFolder(resolve(deck)) ?? dirname(resolve(deck));
  const decks: DeckFound[] = [];
  const look = async (folder: string, depth: number): Promise<void> => {
    if (existsSync(join(folder, "deck.toml"))) {
      const text = await readFile(join(folder, "deck.toml"), "utf8").catch(() => "");
      const title = readDeck(text, join(folder, "deck.toml")).value?.title ?? relative(project, folder);
      decks.push({ path: relative(project, folder) || ".", folder, title });
      return;
    }
    if (depth === 0) return;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIPPED.has(entry.name) && !entry.name.startsWith(".")) await look(join(folder, entry.name), depth - 1);
    }
  };
  await look(project, 3);
  decks.sort((a, b) => a.path.localeCompare(b.path));
  return { project, decks };
}

/**
 * Opens burfdeck's window on `deck`, with nvim beside it, as the AppImage does, on `port` when
 * given. It runs on its own, not as a child the tools wait for: closing the assistant leaves the
 * author's window open.
 */
export function launchApp(deck: string, port?: number): void {
  const child = spawn(electronPath(), [appMain(), deck, ...(port === undefined ? [] : [`--port=${port}`])], {
    detached: true,
    stdio: "ignore",
    env: electronEnvironment(),
  });
  child.unref();
}
