// A connection to the server for tests, playing the part of nvim or the window: it keeps every
// message it receives, so a test can wait for the one it expects.
import type { ClientMessage, ServerMessage } from "@burfdeck/desktop/protocol";
import { WebSocket } from "ws";
import { messageText } from "./server.js";

export type PageMessage = Extract<ServerMessage, { type: "page" }>;

/** Matches a page message, for `page` and with `text` when given. */
export const isPage =
  (page?: string, text?: string) =>
  (message: ServerMessage): message is PageMessage =>
    message.type === "page" && (page === undefined || message.page === page) && (text === undefined || message.text === text);

/** Matches the focus message for `screen` of `page`. */
export const isFocus =
  (page: string, screen: number) =>
  (message: ServerMessage): message is Extract<ServerMessage, { type: "focus" }> =>
    message.type === "focus" && message.page === page && message.screen === screen;

export class Client {
  readonly messages: ServerMessage[] = [];
  private readonly socket: WebSocket;
  private readonly waiters: (() => void)[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data) => {
      this.messages.push(JSON.parse(messageText(data)) as ServerMessage);
      for (const wake of this.waiters.splice(0)) wake();
    });
  }

  /** Connects, as a web page at `origin` would when one is given. */
  static async connect(url: string, options: { origin?: string } = {}): Promise<Client> {
    const socket = new WebSocket(url, options.origin === undefined ? {} : { origin: options.origin });
    // Listening starts before the connection opens: the server sends the deck at once, and a
    // listener added after "open" can miss it.
    const client = new Client(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    return client;
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  /** The first message from `from` on that matches, waiting up to `timeout` for one. */
  async next<T extends ServerMessage>(match: (message: ServerMessage) => message is T, from = 0, timeout = 5000): Promise<T> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const found = this.messages.slice(from).find(match);
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error(`No matching message; received: ${JSON.stringify(this.messages.map((message) => message.type))}`);
      await new Promise<void>((wake) => {
        this.waiters.push(wake);
        setTimeout(wake, 50);
      });
    }
  }

  close(): void {
    this.socket.close();
  }
}
