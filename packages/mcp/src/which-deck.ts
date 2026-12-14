// Which deck a call to the assistant tools is about.
//
// The tools were first written for one deck: Claude Code starts them over standard input with a
// deck's folder (cli.ts), and every call is about that deck until `open_deck` names another. That
// is `OneDeck`, and it works as it always has.
//
// The app serves the same tools at one address however many decks it has open (http.ts, issue
// 193), so a call can no longer carry its deck with the connection. The tools' names and arguments
// stay as they are, so an assistant's instructions and docs/assistant.md need not change; instead
// `AppDecks` answers the question the way the author would expect:
//
// - One deck open: that one.
// - Several: the one whose window the author used last. That is the deck they are looking at, and
//   so the one "this slide" and "check the deck" mean. Since the assistant cannot see which that
//   is, every answer then starts by naming the deck, so neither of them is misled about which deck
//   a report or a picture came from.
// - None (the no-project screen): the tools that need a deck say so, and point at `open_deck`,
//   which opens one in the app; `list_decks` lists the decks opened lately, to choose from.
//
// Choosing by an argument on every tool was the alternative. It would change every tool's
// arguments, and an assistant would have to be told the deck's folder before it could do
// anything, which is exactly the configuration this feature takes away.
import type { AssistantApp, OpenDeck } from "@burfdeck/desktop/assistant";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { DeckConnection, sameFolder } from "./connection.js";
import { decksBeside } from "./decks.js";

/** What the tools ask about decks. */
export interface Decks {
  /** The deck a call is about, ready to ask. Throws, in words for the assistant, when there is none. */
  current(): Promise<DeckConnection>;
  /** A sentence naming `connection`'s deck, put before every answer when that is needed; "" when not. */
  naming(connection: DeckConnection): Promise<string>;
  /** list_decks' answer. */
  list(): Promise<string>;
  /**
   * Opens a deck, given as the assistant wrote it (a folder from list_decks, or in full), or the
   * current deck when not given. Gives the deck's connection and whether it was opened just now.
   */
  open(deck?: string): Promise<{ connection: DeckConnection; opened: "opened" | "already open" }>;
}

/** The folder `written` names: one of `decks`' as list_decks wrote it, in full, or under `project`. */
function folderNamed(written: string, project: string, decks: { path: string; folder: string }[]): string {
  const trimmed = written.replace(/\/+$/, "");
  return decks.find((each) => each.path === trimmed || each.folder === trimmed)?.folder ?? (isAbsolute(trimmed) ? trimmed : join(project, trimmed));
}

/** The tools on one deck, which `open_deck` can change (the standard-input tools, cli.ts). */
export class OneDeck implements Decks {
  constructor(private readonly connection: DeckConnection) {}

  current(): Promise<DeckConnection> {
    return Promise.resolve(this.connection);
  }

  naming(): Promise<string> {
    return Promise.resolve("");
  }

  async list(): Promise<string> {
    const { project, decks } = await decksBeside(this.connection.folder);
    if (decks.length === 0) return `No decks were found in ${project}.`;
    const lines = decks.map((deck) => `- ${deck.path}: "${deck.title}"${deck.folder === this.connection.folder ? " (the deck the tools are on)" : ""}`);
    return [`The decks in ${project}:`, ...lines].join("\n");
  }

  async open(deck?: string): Promise<{ connection: DeckConnection; opened: "opened" | "already open" }> {
    let folder: string | undefined;
    if (deck !== undefined) {
      const { project, decks } = await decksBeside(this.connection.folder);
      folder = folderNamed(deck, project, decks);
    }
    return { connection: this.connection, opened: await this.connection.openWindow(folder) };
  }
}

const NO_DECK =
  "burfdeck is open, but on no deck: it shows its start screen. Ask the author which deck to work on, then open it with open_deck and the deck's folder. list_decks lists the decks opened lately.";

/** The tools inside the app, on whichever deck its windows show (http.ts). */
export class AppDecks implements Decks {
  /** A connection to each open deck's server, kept between calls, by deck and server. */
  private readonly connections = new Map<string, DeckConnection>();

  constructor(private readonly app: AssistantApp) {}

  current(): Promise<DeckConnection> {
    const last = this.openDecks()[0];
    return last === undefined ? Promise.reject(new Error(NO_DECK)) : Promise.resolve(this.connectionFor(last));
  }

  async naming(connection: DeckConnection): Promise<string> {
    const open = this.app.decks();
    if (open.length < 2) return "";
    return `About "${await connection.title()}" (${connection.folder}), the deck in the burfdeck window used last, of ${open.length} open.`;
  }

  async list(): Promise<string> {
    const open = this.openDecks();
    const last = open[0];
    if (last === undefined) {
      const recent = await this.app.recent();
      if (recent.length === 0) return "burfdeck has no deck open, and none was opened lately. Ask the author for the deck's folder, then open_deck with it in full.";
      return ["burfdeck has no deck open. The decks opened lately, newest first (open_deck takes the folder):", ...recent.map((deck) => `- ${deck.folder}: "${deck.title}"`)].join("\n");
    }
    const { project, decks } = await decksBeside(last.folder);
    const isOpen = (folder: string): boolean => open.some((each) => each.folder === folder);
    const lines = decks.map((deck) => `- ${deck.path}: "${deck.title}"${deck.folder === last.folder ? " (the deck the tools are on)" : isOpen(deck.folder) ? " (open in burfdeck)" : ""}`);
    // Decks open in the app from another project are named too, in full, so none is hidden.
    const elsewhere = open.filter((each) => !decks.some((deck) => deck.folder === each.folder)).map((each) => `- ${each.folder} (open in burfdeck)`);
    return [
      decks.length === 0 ? `No decks were found in ${project}.` : `The decks in ${project}:`,
      ...lines,
      ...(elsewhere.length === 0 ? [] : ["Also open in burfdeck:", ...elsewhere]),
    ].join("\n");
  }

  async open(deck?: string): Promise<{ connection: DeckConnection; opened: "opened" | "already open" }> {
    const last = this.openDecks()[0];
    let folder: string;
    if (deck === undefined) {
      if (last === undefined) throw new Error("burfdeck has no deck open, so there is no deck to open by default. Give `deck`, the deck's folder: list_decks lists the decks opened lately.");
      folder = last.folder;
    } else if (last !== undefined) {
      const { project, decks } = await decksBeside(last.folder);
      folder = folderNamed(deck, project, decks);
    } else {
      // No deck open to be relative to: a folder in full, or the end of a recent deck's folder.
      const written = deck.replace(/\/+$/, "");
      const recent = (await this.app.recent()).find((each) => each.folder === written || each.folder.endsWith(sep + written));
      if (recent === undefined && !isAbsolute(written)) {
        throw new Error(`"${deck}" is not one of the decks opened lately, and burfdeck has no deck open to find it from. Give the deck's folder in full.`);
      }
      folder = recent?.folder ?? written;
    }
    folder = resolve(folder);
    if (!existsSync(join(folder, "deck.toml"))) throw new Error(`There is no deck in ${folder}: a deck is a folder with a deck.toml file in it.`);
    const opened = await this.app.open(folder);
    for (const each of this.openDecks()) {
      if (await sameFolder(each.folder, folder)) return { connection: this.connectionFor(each), opened };
    }
    throw new Error(`burfdeck opened ${folder}, but its window has gone again.`);
  }

  /** Stops every connection. */
  async close(): Promise<void> {
    await Promise.all([...this.connections.values()].map((connection) => connection.close()));
    this.connections.clear();
  }

  /** The decks open now, letting go of the connections to any closed since. */
  private openDecks(): OpenDeck[] {
    const open = this.app.decks();
    const keys = new Set(open.map((deck) => key(deck)));
    for (const [each, connection] of this.connections) {
      if (keys.has(each)) continue;
      void connection.close();
      this.connections.delete(each);
    }
    return open;
  }

  private connectionFor(deck: OpenDeck): DeckConnection {
    const existing = this.connections.get(key(deck));
    if (existing !== undefined) return existing;
    // No `start`: the app runs the deck's server, so the tools never start one of their own. And
    // no way to launch another app: opening a deck goes through `open`, into this app's windows.
    const connection = new DeckConnection({
      deck: deck.folder,
      port: Number(new URL(deck.server).port),
      launch: () => {
        throw new Error("Decks are opened in this burfdeck's own windows.");
      },
    });
    this.connections.set(key(deck), connection);
    return connection;
  }
}

/** A connection is kept for one deck on one server: a deck reopened gets a server of its own. */
const key = (deck: OpenDeck): string => `${deck.folder}\n${deck.server}`;
