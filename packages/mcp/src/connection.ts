// The assistant tools' way to a burfdeck server for one deck.
//
// The tools never fit or draw anything themselves: only the measurer, Electron's own Chromium,
// decides where a page splits (CLAUDE.md, the four rules), and the burfdeck server is what drives
// it. So the tools ask a server, over the same WebSocket the window and nvim use.
//
// Which server: the one the author already has running (`pnpm app` or `pnpm serve`, on port 7330)
// when it is serving this deck. That one knows what is typed in nvim but not yet saved, so the
// assistant sees the deck exactly as the author does, and it has most pages fitted already. When
// there is none, or it is serving another deck, the tools start a server of their own for the
// deck, on a free port so it never takes 7330 from a `pnpm app` started later, and keep it until
// they stop. A server is checked by the folder its deck message names: two decks can have the
// same title, and the tools must never report on the wrong one.
//
// Once connected, the tools keep using that server. If it goes away (the author closes the app),
// the request in flight fails with a plain message and the next one finds a server afresh. The
// tools that drive what the author sees (`show_slide` and the like) move from the tools' own server
// to the author's as soon as the author has burfdeck open, since only that one has a window.
//
// The deck can change: `open_deck` with another deck's folder points the tools at it for the rest
// of the session, and opens burfdeck's window on it.
//
// Starting a server of the tools' own is something only the standard-input tools do (cli.ts gives
// `start`). Inside the app (http.ts) every deck the tools work on already has the app's server, so
// they are given no `start`, and this file does not load the server's code itself: the app carries
// these tools in its main process, and the server, with its file watching and demos, has no
// business there.
import { DEFAULT_PORT, type ClientMessage, type PageReport, type PageTypeInfo, type PresentingAction, type ServerMessage } from "@burfdeck/desktop/protocol";
import type { Server } from "@burfdeck/server";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { WebSocket, type RawData } from "ws";
import { launchApp } from "./decks.js";

/** A WebSocket message's text. It arrives as one buffer, several, or an ArrayBuffer. */
function messageText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  return Buffer.from(new Uint8Array(data)).toString("utf8");
}

export type Picture = Extract<ServerMessage, { type: "picture" }>;
type Deck = Extract<ServerMessage, { type: "deck" }>;
type Answer = Extract<ServerMessage, { type: "report" | "picture" | "page-types" | "shown" }>;
export type Shown = Extract<ServerMessage, { type: "shown" }>;

export interface ConnectionOptions {
  /** The deck's folder: the one holding deck.toml and pages/. */
  deck: string;
  /** Where to look for a running server; DEFAULT_PORT (7330) unless given. */
  port?: number;
  /**
   * Opens burfdeck's window on a deck, its server on `port` when given; `launchApp` unless given.
   * The tests give a stand-in, which starts a server with no window.
   */
  launch?: (deck: string, port?: number) => void | Promise<void>;
  /** How long to wait for a window opened by `open_deck` to answer; 60 seconds unless given. */
  launchTimeout?: number;
  /**
   * Starts a server of the tools' own for a deck no running burfdeck serves, on any free port.
   * Without it, the tools never start one: they say the deck's burfdeck did not answer instead.
   * The standard-input tools give it (cli.ts); the app's own tools do not, since the app runs a
   * server for every deck it has open.
   */
  start?: (deck: string) => Promise<Server>;
}

/** Whether nothing listens on `port` on this computer. */
function portFree(port: number): Promise<boolean> {
  return new Promise((answer) => {
    const probe = createServer();
    probe.once("error", () => answer(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => answer(true)));
  });
}

/** A port nothing listens on: one the system hands out, then let go. */
function anyFreePort(): Promise<number> {
  return new Promise((answer, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (address !== null && typeof address !== "string" ? answer(address.port) : fail(new Error("No free port."))));
    });
  });
}

/** One open connection to a server, with the deck it serves and the requests waiting on it. */
interface Link {
  socket: WebSocket;
  deck: Deck;
  waiting: Map<number, { resolve: (answer: Answer) => void; reject: (error: Error) => void }>;
}

/**
 * Opens a connection to `url` and waits for the deck message the server sends first. Gives up
 * after `timeout` milliseconds, or when nothing is listening there.
 */
function open(url: string, timeout: number): Promise<Link> {
  return new Promise((resolveLink, reject) => {
    const socket = new WebSocket(url);
    const waiting: Link["waiting"] = new Map();
    let link: Link | undefined;
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error(`No burfdeck server answered at ${url}.`));
    }, timeout);
    socket.on("message", (data) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(messageText(data)) as ServerMessage;
      } catch {
        return;
      }
      if (message.type === "deck") {
        if (link === undefined) {
          clearTimeout(timer);
          link = { socket, deck: message, waiting };
          resolveLink(link);
        } else {
          // Sent again when deck.toml changes, or a page's screen count does.
          link.deck = message;
        }
        return;
      }
      if ((message.type === "report" || message.type === "picture" || message.type === "page-types" || message.type === "shown") && waiting.has(message.id)) {
        waiting.get(message.id)?.resolve(message);
        waiting.delete(message.id);
      } else if (message.type === "error" && message.id !== undefined && waiting.has(message.id)) {
        waiting.get(message.id)?.reject(new Error(message.message));
        waiting.delete(message.id);
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      if (link === undefined) reject(error);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      if (link === undefined) reject(new Error(`The burfdeck server at ${url} closed the connection.`));
      for (const pending of waiting.values()) pending.reject(new Error("The burfdeck server stopped while answering. Ask again: the tools will find a server afresh."));
      waiting.clear();
    });
  });
}

/** The same folder, however it was written: absolute, with symbolic links followed. */
export async function sameFolder(a: string, b: string): Promise<boolean> {
  const real = (folder: string): Promise<string> => realpath(resolve(folder)).catch(() => resolve(folder));
  return (await real(a)) === (await real(b));
}

export class DeckConnection {
  private deck: string;
  private port: number;
  private readonly launch: (deck: string, port?: number) => void | Promise<void>;
  private readonly launchTimeout: number;
  private readonly start: ((deck: string) => Promise<Server>) | undefined;
  private link: Link | undefined;
  private connecting: Promise<Link> | undefined;
  private own: Server | undefined;
  private nextId = 1;

  constructor(options: ConnectionOptions) {
    this.deck = resolve(options.deck);
    this.port = options.port ?? DEFAULT_PORT;
    this.launch = options.launch ?? launchApp;
    this.launchTimeout = options.launchTimeout ?? 60_000;
    this.start = options.start;
  }

  /** The deck's folder, in full: the one the tools were started for, or the one opened since. */
  get folder(): string {
    return this.deck;
  }

  /** Which server the last request went to: the author's running one, or one the tools started. */
  get serving(): "running" | "own" | undefined {
    if (this.link === undefined) return undefined;
    return this.own !== undefined && this.link.socket.url === this.own.url ? "own" : "running";
  }

  /** The address of the server in use, if connected. */
  get url(): string | undefined {
    return this.link?.socket.url;
  }

  /** The deck's title, as the server last sent it. */
  async title(): Promise<string> {
    return (await this.ready()).deck.title;
  }

  /** The layout set the author's window is viewing the deck in, as the server last said. */
  async viewing(): Promise<string> {
    return (await this.ready()).deck.set.name;
  }

  /** The deck's pages, in order, as the server last sent them. */
  async pages(): Promise<string[]> {
    return (await this.ready()).deck.pages;
  }

  /** Every page's fit report, in the deck's order, and what is wrong with the project as a whole. */
  async report(layoutSet: string): Promise<{ pages: PageReport[]; problems: string[] }> {
    const answer = await this.ask({ type: "report", id: 0, layoutSet });
    if (answer.type !== "report") throw new Error("The burfdeck server did not answer with a report.");
    return { pages: answer.pages, problems: answer.problems ?? [] };
  }

  /** A picture of one screen of a page, from 0. */
  async picture(page: string, screen: number, layoutSet: string): Promise<Picture> {
    const answer = await this.ask({ type: "picture", id: 0, page, screen, layoutSet });
    if (answer.type !== "picture") throw new Error("The burfdeck server did not answer with a picture.");
    return answer;
  }

  /** Every page type of the deck's theme, and roughly how much each box holds, with the theme's name. */
  async pageTypes(layoutSet: string): Promise<{ theme: string; pageTypes: PageTypeInfo[]; cannotChoose: { name: string; reason: string }[] }> {
    const answer = await this.ask({ type: "page-types", id: 0, layoutSet });
    if (answer.type !== "page-types") throw new Error("The burfdeck server did not answer with page types.");
    return { theme: answer.theme, pageTypes: answer.pageTypes, cannotChoose: answer.cannotChoose ?? [] };
  }

  /**
   * Shows a screen in the author's window and takes their nvim there (a page and a screen of it,
   * from 0; a slide by its footer number; or the next or previous screen), or, asked for nothing,
   * just says which screen is on show. Only a server the author has running has a window: when the
   * tools are on their own server, `window` is false and nothing anyone sees has moved. `action`
   * presses one of the presenting windows' other keys (blank, a demo, a video) while presenting;
   * the answer's `note` says what the window did. `notes: true` adds the page's cues and notes,
   * as written, to the answer.
   */
  async navigate(request: {
    page?: string;
    screen?: number;
    slide?: number;
    move?: "next" | "previous";
    present?: "start" | "stop";
    action?: PresentingAction;
    notes?: boolean;
  }): Promise<{ shown: Shown; window: boolean }> {
    await this.preferRunning();
    const answer = await this.ask({ type: "navigate", id: 0, ...request });
    if (answer.type !== "shown") throw new Error("The burfdeck server did not answer with the slide on show.");
    return { shown: answer, window: this.serving === "running" };
  }

  /**
   * Moves to the author's server when the tools are on their own and the author has since opened
   * burfdeck on this deck. Without this, an assistant that checked the deck before the app was
   * opened would keep driving a server with no window, and its "next slide" would show nothing.
   */
  private async preferRunning(): Promise<boolean> {
    if (this.serving === "running" && this.link?.socket.readyState === WebSocket.OPEN) return true;
    const running = await this.findRunning();
    if (running === undefined) return false;
    const hello: ClientMessage = { type: "hello", client: "assistant" };
    running.socket.send(JSON.stringify(hello));
    this.link?.socket.close();
    this.link = running;
    await this.own?.close();
    this.own = undefined;
    return true;
  }

  /** A connection to the author's server for this deck, if one is running where the tools look. */
  private async findRunning(): Promise<Link | undefined> {
    const running = await open(`ws://127.0.0.1:${this.port}/`, 2000).catch(() => undefined);
    if (running === undefined) return undefined;
    if (await sameFolder(running.deck.folder, this.deck)) return running;
    running.socket.close();
    return undefined;
  }

  /**
   * Opens burfdeck's window on the deck (`folder`, or the tools' own deck), unless it is open
   * already, and from then on asks that burfdeck. Another deck's folder points the tools at that
   * deck for the rest of the session. Says whether the window was already open.
   */
  async openWindow(folder?: string): Promise<"already open" | "opened"> {
    if (folder !== undefined) {
      const deck = resolve(folder);
      if (!existsSync(join(deck, "deck.toml"))) throw new Error(`There is no deck in ${deck}: a deck is a folder with a deck.toml file in it.`);
      if (!(await sameFolder(deck, this.deck))) {
        await this.close();
        this.deck = deck;
      }
    }
    if (await this.preferRunning()) return "already open";
    // The usual port when it is free, so the next session's tools find it there too; any free one
    // when burfdeck is open there on another deck.
    if (!(await portFree(this.port))) this.port = await anyFreePort();
    await this.launch(this.deck, this.port === DEFAULT_PORT ? undefined : this.port);
    const deadline = Date.now() + this.launchTimeout;
    while (Date.now() < deadline) {
      if (await this.preferRunning()) return "opened";
      await new Promise((done) => setTimeout(done, 500));
    }
    throw new Error(`burfdeck was started on ${this.deck}, but did not answer within ${Math.round(this.launchTimeout / 1000)} seconds. If its window opened, ask again; if not, open it by hand (pnpm app <deck folder>, or the burfdeck app).`);
  }

  /** Disconnects, and stops the server the tools started, if they did. */
  async close(): Promise<void> {
    this.link?.socket.close();
    this.link = undefined;
    await this.own?.close();
    this.own = undefined;
  }

  private async ask(request: Extract<ClientMessage, { type: "report" | "picture" | "page-types" | "navigate" }>): Promise<Answer> {
    const link = await this.ready();
    const id = this.nextId++;
    const answer = new Promise<Answer>((resolveAnswer, reject) => link.waiting.set(id, { resolve: resolveAnswer, reject }));
    link.socket.send(JSON.stringify({ ...request, id }));
    return answer;
  }

  /** The open connection, making one first if there is none. */
  private async ready(): Promise<Link> {
    if (this.link !== undefined && this.link.socket.readyState === WebSocket.OPEN) return this.link;
    this.link = undefined;
    this.connecting ??= this.connect().finally(() => {
      this.connecting = undefined;
    });
    this.link = await this.connecting;
    return this.link;
  }

  private async connect(): Promise<Link> {
    const link = await this.choose();
    // Said once the server is chosen, so the app's status bar shows an assistant connected; not
    // while looking at a running server that turns out to serve another deck.
    const hello: ClientMessage = { type: "hello", client: "assistant" };
    link.socket.send(JSON.stringify(hello));
    return link;
  }

  private async choose(): Promise<Link> {
    // The author's running server, if it is serving this deck.
    if (this.own === undefined) {
      const running = await open(`ws://127.0.0.1:${this.port}/`, 2000).catch(() => undefined);
      if (running !== undefined) {
        if (await sameFolder(running.deck.folder, this.deck)) return running;
        running.socket.close();
      }
    }
    // Otherwise a server of the tools' own, started once and kept.
    if (this.start === undefined) throw new Error(`burfdeck's server for ${this.deck} did not answer. If its window was just closed, open the deck again (open_deck).`);
    this.own ??= await this.start(this.deck);
    return open(this.own.url, 10_000);
  }
}
