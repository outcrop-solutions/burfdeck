// The assistant tools end to end: an MCP client (the SDK's own, as an assistant's would be)
// calling check_deck and render_slide, which ask a real burfdeck server, which asks the real
// measurer. Run on a copy of the spill-test deck inside a copy of the sample project's layouts,
// so pages can be changed without touching the examples.
import { startMeasurer, type Measurer } from "@burfdeck/desktop";
import { messageText, startServer, type Server } from "@burfdeck/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { DeckConnection } from "./connection.js";
import { createTools } from "./tools.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let project = "";
let measurer: Measurer | undefined;
let running: Server | undefined;

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "burfdeck-mcp-"));
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "deck"), { recursive: true });
  // A second project with layouts but no theme file.
  await cp(join(EXAMPLES, "layouts"), join(project, "bare", "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "bare", "deck"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "other-deck"), { recursive: true });
  measurer = await startMeasurer();
  // The author's running server, as `pnpm app` would have it.
  running = await startServer({ deck: join(project, "deck"), port: 0, measurer });
}, 120_000);

afterAll(async () => {
  await running?.close();
  await measurer?.close();
  if (project !== "") await rm(project, { recursive: true, force: true });
});

/** An assistant connected to the tools, which look for a running server on `port`. */
async function assistant(
  deck: string,
  port: number,
  launch?: (deck: string, port?: number) => Promise<void>,
): Promise<{ client: Client; connection: DeckConnection; close: () => Promise<void> }> {
  const connection = new DeckConnection({ deck, port, start: (folder) => startServer({ deck: folder, port: 0 }), ...(launch === undefined ? {} : { launch, launchTimeout: 20_000 }) });
  const tools = createTools(connection);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await tools.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return {
    client,
    connection,
    close: async () => {
      await client.close();
      await connection.close();
    },
  };
}

/** A port nothing listens on: one the system hands out, then let go. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise<void>((done) => probe.close(() => done()));
  if (address === null || typeof address === "string") throw new Error("No port.");
  return address.port;
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;

const textIn = (result: CallToolResult): string =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");

const pngIn = (result: CallToolResult): PNG => {
  const image = result.content.find((part) => part.type === "image");
  if (image === undefined) throw new Error(`No picture: ${textIn(result)}`);
  expect(image.mimeType).toBe("image/png");
  return PNG.sync.read(Buffer.from(image.data, "base64"));
};

describe("the assistant tools, with the author's server running", () => {
  let tools: Awaited<ReturnType<typeof assistant>> | undefined;
  const client = (): Client => {
    if (tools === undefined) throw new Error("Not connected.");
    return tools.client;
  };

  beforeAll(async () => {
    if (running === undefined) throw new Error("The server did not start.");
    tools = await assistant(join(project, "deck"), running.port);
  });
  afterAll(async () => {
    await tools?.close();
  });

  it("tell the server an assistant is connected, so the app's status bar can say so", async () => {
    if (running === undefined) throw new Error("The server did not start.");
    // The tools connect on their first call.
    await call(client(), "check_deck");
    const window = new WebSocket(running.url);
    const statuses: number[] = [];
    window.on("message", (data) => {
      const message = JSON.parse(messageText(data)) as { type: string; assistants?: number };
      if (message.type === "status" && message.assistants !== undefined) statuses.push(message.assistants);
    });
    await new Promise((open) => window.once("open", open));
    try {
      // The window is told how many assistants are connected when it connects.
      const deadline = Date.now() + 5000;
      while (!statuses.some((count) => count >= 1) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
      expect(statuses.some((count) => count >= 1)).toBe(true);
    } finally {
      window.close();
    }
  });

  it("offers the tools that look at the deck and those that move what the author sees, marked apart", async () => {
    const { tools: listed } = await client().listTools();
    expect(listed.map((tool) => tool.name).sort()).toEqual([
      "check_deck",
      "current_slide",
      "list_decks",
      "list_page_types",
      "open_deck",
      "presenting_action",
      "read_guide",
      "render_slide",
      "show_slide",
      "start_presenting",
      "stop_presenting",
    ]);
    expect(listed.filter((tool) => tool.annotations?.readOnlyHint !== true).map((tool) => tool.name).sort()).toEqual([
      "open_deck",
      "presenting_action",
      "show_slide",
      "start_presenting",
      "stop_presenting",
    ]);
  });

  it("list_decks lists every deck of the project, marking the one the tools are on", async () => {
    const text = textIn(await call(client(), "list_decks"));
    expect(text.split("\n")).toEqual([`The decks in ${project}:`, '- bare/deck: "Spill tests"', '- deck: "Spill tests" (the deck the tools are on)', '- other-deck: "Spill tests"']);
  });

  it("start_presenting is refused by a burfdeck with no presenting windows to open, and stop_presenting when nothing is presented", async () => {
    const start = await call(client(), "start_presenting", { slide: 2 });
    expect(start.isError).toBe(true);
    expect(textIn(start)).toMatch(/^This burfdeck cannot open presenting windows/);
    const stop = await call(client(), "stop_presenting");
    expect(stop.isError).toBe(true);
    expect(textIn(stop)).toBe("The deck is not being presented.");
  });

  it("presenting_action is refused when the deck is not being presented, and takes only the keys it knows", async () => {
    const blank = await call(client(), "presenting_action", { action: "blank" });
    expect(blank.isError).toBe(true);
    expect(textIn(blank)).toBe("The deck is not being presented: start_presenting first.");
    const unknown = await call(client(), "presenting_action", { action: "explode" });
    expect(unknown.isError).toBe(true);
  });

  it("show_slide brings a slide up in the window and takes nvim to it, by footer number, page, or a step either way", async () => {
    if (running === undefined) throw new Error("The server did not start.");
    // The author's window and nvim, as one connection that keeps what it is sent.
    const author = new WebSocket(running.url);
    const heard: { type: string; page?: string; screen?: number; file?: string; line?: number }[] = [];
    author.on("message", (data) => heard.push(JSON.parse(messageText(data)) as (typeof heard)[number]));
    await new Promise((open) => author.once("open", open));
    /** Waits for the focus message for `page`'s `screen`, and the nvim jump to that page that follows. */
    const moved = async (page: string, screen: number): Promise<void> => {
      const deadline = Date.now() + 10_000;
      const seen = (): boolean => {
        const focus = heard.findIndex((message) => message.type === "focus" && message.page === page && message.screen === screen);
        return focus !== -1 && heard.slice(focus).some((message) => message.type === "goto" && message.file?.endsWith(`/pages/${page}.md`) === true);
      };
      while (!seen() && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
      expect(seen()).toBe(true);
      heard.length = 0;
    };
    try {
      // The first page spills onto two screens, so slide 2 is its second screen.
      expect(textIn(await call(client(), "show_slide", { slide: 2 }))).toBe('Slide 2 of 16: page 1, "Spill test: one long list" (one-long-list), screen 2 of 2.');
      await moved("one-long-list", 1);
      expect(textIn(await call(client(), "show_slide", { move: "next" }))).toMatch(/^Slide 3 of 16: page 2, .* \(sub-bullets-split\), screen 1 of /);
      await moved("sub-bullets-split", 0);
      // Back into a page that spilled: its last screen, as the window's ← does.
      expect(textIn(await call(client(), "show_slide", { move: "previous" }))).toMatch(/^Slide 2 of 16: page 1, .*screen 2 of 2\.$/);
      await moved("one-long-list", 1);
      expect(textIn(await call(client(), "show_slide", { page: "lead-ins" }))).toMatch(/^Slide \d+ of 16: page 5, .* \(lead-ins\), screen 1 of \d+\.$/);
      await moved("lead-ins", 0);
      expect(textIn(await call(client(), "current_slide"))).toMatch(/: page 5, .* \(lead-ins\), screen 1 of/);
      expect(textIn(await call(client(), "show_slide", { page: "1" }))).toMatch(/: page 1, .*screen 1 of 2\.$/);
      expect(textIn(await call(client(), "show_slide", { move: "previous" }))).toMatch(/^This is already the deck's first slide\. Slide 1 of 16/);
    } finally {
      author.close();
    }
  }, 30_000);

  it("show_slide says what is wrong with what it was asked, and can bring back a picture of the slide", async () => {
    const none = await call(client(), "show_slide", {});
    expect(none.isError).toBe(true);
    expect(textIn(none)).toBe("Give exactly one of `slide`, `page` or `move`. current_slide says which slide is on show without moving.");
    expect(textIn(await call(client(), "show_slide", { slide: 99 }))).toBe("There is no slide 99: the slides are numbered 1 to 16.");
    const picture = pngIn(await call(client(), "show_slide", { slide: 1, picture: true }));
    expect([picture.width, picture.height]).toEqual([1920, 1080]);
  }, 30_000);

  it("show_slide and current_slide give the page's cues and notes as written, unsaved typing included, when asked", async () => {
    if (running === undefined) throw new Error("The server did not start.");
    // nvim, with cues and notes typed into a page and not saved: the tools must give what the
    // author sees, not the file on disk, which has neither.
    const nvim = new WebSocket(running.url);
    await new Promise((open) => nvim.once("open", open));
    const file = join(project, "deck", "pages", "lead-ins.md");
    const saved = await readFile(file, "utf8");
    const cues = ["**Ask:** hands up if you have split a page by hand.", "", "* Next: the demo"].join("\n");
    const notes = ["Lead-ins stay with their lists.", "", "```sh", "git log --oneline", "```"].join("\n");
    nvim.send(JSON.stringify({ type: "edit", file, text: `${saved}\n::: cues\n${cues}\n:::\n\n::: notes\n${notes}\n:::\n` }));
    try {
      // The typing reaches the server on a connection of its own, so ask until it has arrived.
      const deadline = Date.now() + 10_000;
      let parts: string[] = [];
      while (Date.now() < deadline) {
        const result = await call(client(), "show_slide", { page: "lead-ins", notes: true });
        parts = result.content.filter((part) => part.type === "text").map((part) => part.text);
        if (parts.some((part) => part.startsWith("Cues:"))) break;
        await new Promise((done) => setTimeout(done, 50));
      }
      expect(parts[0]).toMatch(/^Slide \d+ of 16: page 5, .* \(lead-ins\), screen 1 of/);
      expect(parts.slice(1)).toEqual([`Cues:\n${cues}`, `Notes:\n${notes}`]);
      // current_slide gives the same; without asking, neither gives them.
      const current = await call(client(), "current_slide", { notes: true });
      expect(current.content.filter((part) => part.type === "text").slice(1).map((part) => part.text)).toEqual([`Cues:\n${cues}`, `Notes:\n${notes}`]);
      expect(textIn(await call(client(), "current_slide"))).not.toMatch(/Cues:|Notes:/);
      // A page with neither says so, rather than leaving the answer looking cut short.
      expect(textIn(await call(client(), "show_slide", { page: "one-long-list", notes: true }))).toMatch(/\nThis page has no cues and no notes\.$/);
    } finally {
      nvim.send(JSON.stringify({ type: "revert", file }));
      nvim.close();
    }
  }, 30_000);

  it("list_page_types gives every page type, how a page writes each box, and how much it holds", async () => {
    const result = await call(client(), "list_page_types");
    expect(result.isError).not.toBe(true);
    const text = textIn(result);
    expect(text.split("\n")[0]).toBe("The burfdeck theme, presentation layouts: 13 page types.");
    expect(text).toContain("A page that names none is title-body.");
    expect(text).toContain("title-body-dark: the title-body layout, in the dark look.");
    expect(text).toContain("title-body: the title-body layout, in the default look (the default).");
    expect(text).toMatch(/^- body \(the page's text below the title, required\): 35, 30 or 25px\. One screen holds about \d+ one-line points \(\d+ lines of about \d+ characters\) at 35px; /m);
    expect(text).toMatch(/^- body \(the page's text below the title, required\): 35, 30 or 25px, in 2 columns, each holding about \d+ one-line points/m);
    expect(text).toMatch(/drawn in the title-body layout\.$/m);
    expect(text).toMatch(/^- title \(`# Title`, required\): 120, 104 or 88px, at most 2 lines; about \d+ characters a line at 120px\.$/m);
    expect(text).toMatch(/^- code \(the page's text below the title, required\): 28, 25 or 22px\. One screen holds about \d+ lines of code of about \d+ characters at 28px;/m);
    expect(text).toContain("- callout (`::: callout` … `:::`, optional)");
  });

  it("check_deck reports every page, from the running server", async () => {
    const result = await call(client(), "check_deck");
    expect(result.isError).not.toBe(true);
    const text = textIn(result);
    expect(text.split("\n")[0]).toMatch(/^Spill tests, presentation layouts: 8 pages, \d+ screens\./);
    expect(text).toMatch(/^1\. one-long-list: spilled\. 2 screens\./m);
    expect(text).toMatch(/^6\. forced-break: \w+\. 2 screens \(2 parts made with ---\)\./m);
    expect(tools?.connection.serving).toBe("running");
  });

  it("check_deck sees what the author has typed but not saved, and flags a page on three screens", async () => {
    if (running === undefined) throw new Error("The server did not start.");
    // The author's nvim, typing into a page without saving it.
    const nvim = new WebSocket(running.url);
    await new Promise((open) => nvim.once("open", open));
    const points = Array.from({ length: 40 }, (_, i) => `- Point ${i + 1}: a membrane lets some things through and keeps others out`);
    const file = join(project, "deck", "pages", "lead-ins.md");
    nvim.send(JSON.stringify({ type: "edit", file, text: ["# Membranes", "", ...points].join("\n") + "\n" }));
    try {
      let text = "";
      for (let tries = 0; tries < 50 && !text.includes("5. lead-ins: TOO LONG"); tries++) {
        text = textIn(await call(client(), "check_deck"));
        if (!text.includes("5. lead-ins: TOO LONG")) await new Promise((wait) => setTimeout(wait, 100));
      }
      expect(text).toMatch(/^5\. lead-ins: TOO LONG, probably a bad slide\. [3-9] screens\./m);
      expect(text).toContain("probably a bad slide. Cut it, or split it into pages.");
      expect(text.split("\n").at(-1)).toContain("5. lead-ins (too long)");
      // Pictures are drawn from the typed text too.
      expect(textIn(await call(client(), "render_slide", { page: "lead-ins", screen: 3 }))).toMatch(/^5\. lead-ins, screen 3 of [3-9], drawn/);
    } finally {
      // Leaving drops the unsaved typing: the page goes back to its file.
      nvim.close();
    }
  });

  it("render_slide draws a screen at full size, with a line saying which", async () => {
    const result = await call(client(), "render_slide", { page: "one-long-list", screen: 2 });
    expect(result.isError).not.toBe(true);
    const picture = pngIn(result);
    expect([picture.width, picture.height]).toEqual([1920, 1080]);
    expect(textIn(result)).toBe("1. one-long-list, screen 2 of 2, drawn in the title-body layout.");
  });

  it("render_slide numbers a screen across the deck in its footer, as the export does", async () => {
    // one-long-list has two screens, so the next page's first screen is the deck's third. The
    // footer's number is the only difference between these two pictures.
    const result = await call(client(), "render_slide", { page: "sub-bullets-split" });
    const deck = join(project, "deck");
    const third = await measurer?.picture({ deck, page: "sub-bullets-split", screen: 0, footer: { number: 3 } });
    const first = await measurer?.picture({ deck, page: "sub-bullets-split", screen: 0, footer: { number: 1 } });
    const drawn = pngIn(result).data;
    expect(third === undefined ? false : drawn.equals(PNG.sync.read(third).data)).toBe(true);
    expect(first === undefined ? true : drawn.equals(PNG.sync.read(first).data)).toBe(false);
  });

  it("render_slide takes a page by its number, and the first screen unless told", async () => {
    const byNumber = await call(client(), "render_slide", { page: "1" });
    expect(textIn(byNumber)).toBe("1. one-long-list, screen 1 of 2, drawn in the title-body layout.");
    const second = await call(client(), "render_slide", { page: "one-long-list", screen: 2 });
    expect(pngIn(byNumber).data.equals(pngIn(second).data)).toBe(false);
  });

  it("render_slide says plainly when a page or a screen does not exist", async () => {
    const page = await call(client(), "render_slide", { page: "no-such-page" });
    expect(page.isError).toBe(true);
    expect(textIn(page)).toBe(`"no-such-page" is not a page of this deck. Give a page's name (its file name without .md, as check_deck lists them) or its number, from 1 to 8.`);
    const screen = await call(client(), "render_slide", { page: "one-long-list", screen: 9 });
    expect(screen.isError).toBe(true);
    expect(textIn(screen)).toBe(`"one-long-list" has 2 screens; there is no screen 9.`);
  });

  it("says a layout set the deck's theme does not support, and which it does", async () => {
    for (const [name, args] of [
      ["check_deck", { layout_set: "tablet" }],
      ["render_slide", { page: "1", layout_set: "tablet" }],
    ] as const) {
      const result = await call(client(), name, args);
      expect(result.isError).toBe(true);
      expect(textIn(result)).toBe('The theme "burfdeck" does not support the tablet layout set; it supports presentation, paper, phone.');
    }
  });
});

describe("the assistant tools, with no server running for the deck", () => {
  it("start a server of their own when nothing is running, and stop it when they stop", async () => {
    const tools = await assistant(join(project, "deck"), await freePort());
    let url: string | undefined;
    try {
      const text = textIn(await call(tools.client, "check_deck"));
      expect(text.split("\n")[0]).toMatch(/^Spill tests, presentation layouts: 8 pages/);
      expect(tools.connection.serving).toBe("own");
      url = tools.connection.url;
    } finally {
      await tools.close();
    }
    expect(tools.connection.serving).toBeUndefined();
    // Their server is gone: nothing answers at its address any more.
    const socket = new WebSocket(url ?? "ws://127.0.0.1:1/");
    await expect(new Promise((opened, failed) => {
      socket.once("open", opened);
      socket.once("error", failed);
    })).rejects.toThrow();
  }, 60_000);

  it("say plainly that no window shows a slide when burfdeck is not open on the deck", async () => {
    const tools = await assistant(join(project, "deck"), await freePort());
    try {
      const text = textIn(await call(tools.client, "show_slide", { slide: 2 }));
      expect(text).toMatch(/^burfdeck is not open on this deck, so no window shows it and nothing the author sees has moved\./);
    } finally {
      await tools.close();
    }
  }, 60_000);

  it("move to the author's server for show_slide once burfdeck is opened on the deck after they started their own", async () => {
    const port = await freePort();
    const tools = await assistant(join(project, "deck"), port);
    let opened: Server | undefined;
    try {
      await call(tools.client, "check_deck");
      expect(tools.connection.serving).toBe("own");
      opened = await startServer({ deck: join(project, "deck"), port, ...(measurer === undefined ? {} : { measurer }) });
      expect(textIn(await call(tools.client, "show_slide", { slide: 1 }))).toMatch(/^Slide 1 of 16/);
      expect(tools.connection.serving).toBe("running");
    } finally {
      await tools.close();
      await opened?.close();
    }
  }, 60_000);

  it("present the deck from the slide asked for, move the presentation with show_slide, and end it", async () => {
    const port = await freePort();
    const opened: string[] = [];
    // The app's server, with a stand-in for opening the two presenting windows.
    const app = await startServer({ deck: join(project, "deck"), port, ...(measurer === undefined ? {} : { measurer }), present: (page) => opened.push(page) });
    const tools = await assistant(join(project, "deck"), port);
    // A presenting window, as it connects once opened: it says hello from its page's first screen.
    const heard: { type: string; page?: string; screen?: number; ended?: boolean }[] = [];
    let room: WebSocket | undefined;
    const said = async (check: (message: (typeof heard)[number]) => boolean): Promise<void> => {
      const deadline = Date.now() + 10_000;
      while (!heard.some(check) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
      expect(heard.some(check)).toBe(true);
      heard.length = 0;
    };
    try {
      expect(textIn(await call(tools.client, "start_presenting", { slide: 2 }))).toBe(
        'Started presenting. Presenting slide 2 of 16: page 1, "Spill test: one long list" (one-long-list), screen 2 of 2.',
      );
      expect(opened).toEqual(["one-long-list"]);
      room = new WebSocket(app.url);
      room.on("message", (data) => heard.push(JSON.parse(messageText(data)) as (typeof heard)[number]));
      await new Promise((open) => room?.once("open", open));
      room.send(JSON.stringify({ type: "hello", client: "presenting", page: "one-long-list", screen: 0 }));
      // Taken on to the second screen, the slide asked for.
      await said((message) => message.type === "presenting" && message.page === "one-long-list" && message.screen === 1);
      const again = await call(tools.client, "start_presenting");
      expect(again.isError).toBe(true);
      expect(textIn(again)).toMatch(/^The deck is already being presented/);
      expect(textIn(await call(tools.client, "show_slide", { move: "next" }))).toMatch(/^Presenting slide 3 of 16: page 2, .* \(sub-bullets-split\), screen 1 of /);
      await said((message) => message.type === "presenting" && message.page === "sub-bullets-split" && message.screen === 0);
      // A key pressed in a presenting window moves where "next" goes from.
      room.send(JSON.stringify({ type: "presenting", page: "lead-ins", screen: 0, blank: false }));
      await new Promise((done) => setTimeout(done, 200));
      expect(textIn(await call(tools.client, "current_slide"))).toMatch(/^Presenting slide \d+ of 16: page 5, .* \(lead-ins\)/);
      expect(textIn(await call(tools.client, "stop_presenting"))).toMatch(/^Stopped presenting\. Slide \d+ of 16: page 5, .* \(lead-ins\), screen 1 of/);
      await said((message) => message.type === "presenting" && message.ended === true);
    } finally {
      room?.close();
      await tools.close();
      await app.close();
    }
  }, 60_000);

  it("presenting_action hands the key to the presenter view, which does it and says what happened", async () => {
    const port = await freePort();
    const app = await startServer({ deck: join(project, "deck"), port, ...(measurer === undefined ? {} : { measurer }), present: () => undefined });
    const tools = await assistant(join(project, "deck"), port);
    type Heard = { type: string; id?: number; action?: string; page?: string; screen?: number; blank?: boolean };
    /** A stand-in presenting window: what it hears, and its connection. */
    const window = async (role: "audience" | "presenter", answer?: (socket: WebSocket, message: Heard) => void): Promise<{ socket: WebSocket; heard: Heard[] }> => {
      const socket = new WebSocket(app.url);
      const heard: Heard[] = [];
      socket.on("message", (data) => {
        const message = JSON.parse(messageText(data)) as Heard;
        heard.push(message);
        if (message.type === "present-action") answer?.(socket, message);
      });
      await new Promise((open) => socket.once("open", open));
      socket.send(JSON.stringify({ type: "hello", client: "presenting", role, page: "one-long-list", screen: 0 }));
      return { socket, heard };
    };
    // The presenter view, as present.ts answers: blank does it and tells the others where it is;
    // the timing plan is refused, as for a deck without one; close finds nothing to close.
    const presenterView = (socket: WebSocket, message: Heard): void => {
      if (message.action === "blank") {
        socket.send(JSON.stringify({ type: "presenting", page: "one-long-list", screen: 0, blank: true }));
        socket.send(JSON.stringify({ type: "present-action-done", id: message.id, note: "The room's screen is blank. blank again brings it back." }));
      } else if (message.action === "timing") {
        socket.send(JSON.stringify({ type: "present-action-done", id: message.id, note: "This deck has no timing plan ([timing] in deck.toml), so there is nothing to show.", refused: true }));
      } else if (message.action === "close") {
        socket.send(JSON.stringify({ type: "present-action-done", id: message.id, note: "Nothing to close: the slide is on show." }));
      }
      // demo: never answered, and the window then closes.
    };
    const windows: WebSocket[] = [];
    try {
      await call(tools.client, "start_presenting", { slide: 1 });
      const room = await window("audience");
      const presenter = await window("presenter", presenterView);
      windows.push(room.socket, presenter.socket);
      await new Promise((done) => setTimeout(done, 200));

      const blank = await call(tools.client, "presenting_action", { action: "blank" });
      expect(blank.isError).toBeFalsy();
      expect(textIn(blank)).toBe('The room\'s screen is blank. blank again brings it back. Presenting slide 1 of 16: page 1, "Spill test: one long list" (one-long-list), screen 1 of 2.');
      // Only the presenter view was asked; the room's window followed it, as for a key pressed by hand.
      expect(presenter.heard.filter((message) => message.type === "present-action").map((message) => message.action)).toEqual(["blank"]);
      expect(room.heard.some((message) => message.type === "present-action")).toBe(false);
      const deadline = Date.now() + 5000;
      while (!room.heard.some((message) => message.type === "presenting" && message.blank === true) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
      expect(room.heard.some((message) => message.type === "presenting" && message.blank === true)).toBe(true);

      const close = await call(tools.client, "presenting_action", { action: "close" });
      expect(close.isError).toBeFalsy();
      expect(textIn(close)).toMatch(/^Nothing to close: the slide is on show\. Presenting slide 1 of 16/);

      const timing = await call(tools.client, "presenting_action", { action: "timing" });
      expect(timing.isError).toBe(true);
      expect(textIn(timing)).toBe("This deck has no timing plan ([timing] in deck.toml), so there is nothing to show.");

      // A window that closes before answering is said, not waited on.
      const demo = call(tools.client, "presenting_action", { action: "demo" });
      await new Promise((done) => setTimeout(done, 200));
      presenter.socket.close();
      const lost = await demo;
      expect(lost.isError).toBe(true);
      expect(textIn(lost)).toBe("The presenting window closed before it said what it did.");

      // With the slides presented alone, the room's window is the one asked.
      await new Promise((done) => setTimeout(done, 200));
      const alone = await window("audience", (socket, message) => socket.send(JSON.stringify({ type: "present-action-done", id: message.id, note: "No video is playing." })));
      windows.push(alone.socket);
      room.socket.close();
      await new Promise((done) => setTimeout(done, 200));
      expect(textIn(await call(tools.client, "presenting_action", { action: "pause" }))).toMatch(/^No video is playing\. Presenting slide/);
    } finally {
      for (const each of windows) each.close();
      await tools.close();
      await app.close();
    }
  }, 60_000);

  it("open_deck opens burfdeck on the deck, leaves it be when open, and switches every tool to another deck", async () => {
    const port = await freePort();
    // A stand-in for starting the app: its server, as the app starts it, on the port it is given.
    const apps: Server[] = [];
    const launched: { deck: string; port: number | undefined }[] = [];
    const launch = async (deck: string, given?: number): Promise<void> => {
      launched.push({ deck, port: given });
      apps.push(await startServer({ deck, port: given ?? port, ...(measurer === undefined ? {} : { measurer }) }));
    };
    const tools = await assistant(join(project, "deck"), port, launch);
    try {
      expect(textIn(await call(tools.client, "open_deck"))).toBe(`Opened "Spill tests" (${join(project, "deck")}), 8 pages. The tools now work on this deck.`);
      expect(tools.connection.serving).toBe("running");
      expect(textIn(await call(tools.client, "open_deck", { deck: "deck" }))).toMatch(/^Already open: "Spill tests"/);
      expect(launched).toHaveLength(1);
      // The usual port is taken by the deck already open, so the other opens on another.
      expect(textIn(await call(tools.client, "open_deck", { deck: "other-deck" }))).toBe(
        `Opened "Spill tests" (${join(project, "other-deck")}), 8 pages. The tools now work on this deck.`,
      );
      expect(launched[1]?.deck).toBe(join(project, "other-deck"));
      expect(launched[1]?.port).not.toBe(port);
      expect(tools.connection.folder).toBe(join(project, "other-deck"));
      expect(textIn(await call(tools.client, "list_decks"))).toContain('- other-deck: "Spill tests" (the deck the tools are on)');
      const missing = await call(tools.client, "open_deck", { deck: "no-such-deck" });
      expect(missing.isError).toBe(true);
      expect(textIn(missing)).toBe(`There is no deck in ${join(project, "no-such-deck")}: a deck is a folder with a deck.toml file in it.`);
    } finally {
      await tools.close();
      for (const app of apps) await app.close();
    }
  }, 90_000);

  it("say plainly that a deck with no theme file has no page types", async () => {
    const tools = await assistant(join(project, "bare", "deck"), await freePort());
    try {
      const result = await call(tools.client, "list_page_types");
      expect(result.isError).toBe(true);
      expect(textIn(result)).toBe(
        'The deck\'s theme "burfdeck" has no theme file in its project (themes/burfdeck/theme.toml), so there are no page types: a page\'s type names a layout instead.',
      );
    } finally {
      await tools.close();
    }
  }, 60_000);

  it("never use a running server that serves another deck", async () => {
    if (running === undefined) throw new Error("The server did not start.");
    // The author's server is serving "deck"; the tools are for "other-deck", whose title is the same.
    const tools = await assistant(join(project, "other-deck"), running.port);
    try {
      await call(tools.client, "check_deck");
      expect(tools.connection.serving).toBe("own");
    } finally {
      await tools.close();
    }
  }, 60_000);
});
