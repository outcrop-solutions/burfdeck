// The assistant tools served over HTTP, as the app serves them (http.ts), with a stand-in for the
// app's main process that says which decks are open. Each deck has a real burfdeck server and the
// real measurer behind it, and the tools are called by the MCP SDK's own HTTP client, as Claude
// Code would call them. The app itself serving them is tested in apps/desktop/src/assistant.test.ts.
import type { AssistantApp, AssistantEndpoint, OpenDeck } from "@burfdeck/desktop/assistant";
import { startMeasurer, type Measurer } from "@burfdeck/desktop";
import { startServer, type Server } from "@burfdeck/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { allowed, serveTools } from "./http.js";
import { INSTRUCTIONS } from "./instructions.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let project = "";
let measurer: Measurer | undefined;
const servers: Server[] = [];

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "burfdeck-mcp-http-"));
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "week-1"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "week-2"), { recursive: true });
  measurer = await startMeasurer();
}, 120_000);

afterAll(async () => {
  for (const server of servers) await server.close();
  await measurer?.close();
  if (project !== "") await rm(project, { recursive: true, force: true });
});

/** A server for `deck`, as the app runs one for each deck it has open. */
async function serverFor(deck: string): Promise<OpenDeck> {
  const server = await startServer({ deck, port: 0, ...(measurer === undefined ? {} : { measurer }) });
  servers.push(server);
  return { folder: deck, server: server.url };
}

/** The app's main process, standing in: the decks its windows show, the one used last first. */
class StandInApp implements AssistantApp {
  open_: OpenDeck[] = [];
  opened: string[] = [];
  decks(): OpenDeck[] {
    return this.open_;
  }
  async open(folder: string): Promise<"opened" | "already open"> {
    const found = this.open_.find((each) => each.folder === folder);
    if (found !== undefined) {
      this.open_ = [found, ...this.open_.filter((each) => each !== found)];
      return "already open";
    }
    this.opened.push(folder);
    this.open_ = [await serverFor(folder), ...this.open_];
    return "opened";
  }
  recent(): Promise<{ folder: string; title: string }[]> {
    return Promise.resolve([{ folder: join(project, "week-2"), title: "Spill tests" }]);
  }
}

let endpoint: AssistantEndpoint | undefined;
const clients: Client[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await endpoint?.close();
  endpoint = undefined;
});

/** The tools served for `app` on a free port, and an assistant connected to them. */
async function connect(app: AssistantApp): Promise<{ client: Client; port: number }> {
  endpoint = await serveTools({ port: 0, app });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/mcp`)));
  clients.push(client);
  return { client, port: endpoint.port };
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;

const textIn = (result: CallToolResult): string =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");

const INITIALIZE = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } };

/** A raw POST to the tools with the headers given (an `initialize` unless another body is), for the refusals; gives the status. */
function post(port: number, headers: Record<string, string>, body: unknown = INITIALIZE): Promise<{ status: number; body: string }> {
  return new Promise((done, failed) => {
    const sent = httpRequest(
      { host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } },
      (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
        response.on("end", () => done({ status: response.statusCode ?? 0, body }));
      },
    );
    sent.on("error", failed);
    sent.end(JSON.stringify(body));
  });
}

describe("the assistant tools served over HTTP", { timeout: 90_000 }, () => {
  it("offer all eleven tools, and work on the one deck open", async () => {
    const app = new StandInApp();
    app.open_ = [await serverFor(join(project, "week-1"))];
    const { client } = await connect(app);
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["check_deck", "current_slide", "list_decks", "list_page_types", "open_deck", "presenting_action", "read_guide", "render_slide", "show_slide", "start_presenting", "stop_presenting"]);
    const report = textIn(await call(client, "check_deck"));
    // One deck open: the answer is the report alone, with no line naming the deck.
    expect(report.split("\n")[0]).toMatch(/^Spill tests, presentation layouts: 8 pages/);
    const picture = await call(client, "render_slide", { page: "1" });
    expect(picture.content.some((part) => part.type === "image")).toBe(true);
    expect(textIn(await call(client, "list_decks")).split("\n")).toEqual([`The decks in ${project}:`, '- week-1: "Spill tests" (the deck the tools are on)', '- week-2: "Spill tests"']);
  });

  it("with several decks open, work on the window used last and say which deck every answer is about", async () => {
    const app = new StandInApp();
    app.open_ = [await serverFor(join(project, "week-2")), await serverFor(join(project, "week-1"))];
    const { client } = await connect(app);
    const first = textIn(await call(client, "check_deck")).split("\n");
    expect(first[0]).toBe(`About "Spill tests" (${join(project, "week-2")}), the deck in the burfdeck window used last, of 2 open.`);
    expect(first[1]).toMatch(/^Spill tests, presentation layouts: 8 pages/);
    // The author turns to the other window.
    app.open_.reverse();
    const shown = textIn(await call(client, "current_slide"));
    expect(shown.split("\n")[0]).toBe(`About "Spill tests" (${join(project, "week-1")}), the deck in the burfdeck window used last, of 2 open.`);
    expect(textIn(await call(client, "list_decks")).split("\n")).toEqual([
      `The decks in ${project}:`,
      '- week-1: "Spill tests" (the deck the tools are on)',
      '- week-2: "Spill tests" (open in burfdeck)',
    ]);
  });

  it("with no deck open, say to open one, list the decks opened lately, and open one in the app", async () => {
    const app = new StandInApp();
    const { client } = await connect(app);
    const refused = await call(client, "check_deck");
    expect(refused.isError).toBe(true);
    expect(textIn(refused)).toContain("open it with open_deck");
    expect(textIn(await call(client, "list_decks")).split("\n")).toEqual([
      "burfdeck has no deck open. The decks opened lately, newest first (open_deck takes the folder):",
      `- ${join(project, "week-2")}: "Spill tests"`,
    ]);
    const unnamed = await call(client, "open_deck");
    expect(unnamed.isError).toBe(true);
    // A recent deck can be named by the end of its folder; it opens in the app, not in a new one.
    const opened = textIn(await call(client, "open_deck", { deck: "week-2" }));
    expect(opened).toBe(`Opened "Spill tests" (${join(project, "week-2")}), 8 pages. The tools now work on this deck.`);
    expect(app.opened).toEqual([join(project, "week-2")]);
    expect(textIn(await call(client, "check_deck")).split("\n")[0]).toMatch(/^Spill tests, presentation layouts: 8 pages/);
    // Another deck of the same project, by its folder as list_decks gives it.
    expect(textIn(await call(client, "open_deck", { deck: "week-1" }))).toContain(`Opened "Spill tests" (${join(project, "week-1")})`);
    expect(textIn(await call(client, "open_deck", { deck: "week-2" }))).toContain("Already open:");
    expect(app.decks()[0]?.folder).toBe(join(project, "week-2"));
  });

  it("with no deck open, still brief an assistant, and give the guides, their resources and the prompts", async () => {
    // Each request gets a fresh set of tools (http.ts), so the instructions, read_guide, the
    // resources and the prompts must come with every one of them, deck or no deck.
    const { client } = await connect(new StandInApp());
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    const guide = textIn(await call(client, "read_guide"));
    expect(guide.split("\n")[0]).toBe("# How do I write a deck that burfdeck can fit?");
    expect(textIn(await call(client, "read_guide", { section: "builds" })).split("\n")[0]).toBe("## Builds");
    const unknown = await call(client, "read_guide", { section: "colours" });
    expect(unknown.isError).toBe(true);
    const part = (await client.readResource({ uri: "burfdeck://guide/file-formats/6-deck-files-deck-toml" })).contents[0];
    expect(part && "text" in part ? part.text.split("\n")[0] : "").toBe("## 6. Deck files: `deck.toml`");
    expect((await client.listPrompts()).prompts.map((prompt) => prompt.name).sort()).toEqual(["new_deck", "review_deck"]);
    const review = await client.getPrompt({ name: "review_deck", arguments: {} });
    expect(review.messages[0]?.content.type === "text" ? review.messages[0].content.text.split("\n")[0] : "").toBe("Review this burfdeck deck, and fix what needs fixing by editing its files.");
  });

  it("refuse a request from a web page, or addressed to another name", async () => {
    const app = new StandInApp();
    const { port } = await connect(app);
    // As an assistant's own program sends it: no Origin, Host this computer.
    expect((await post(port, {})).status).toBe(200);
    expect((await post(port, { host: `localhost:${port}` })).status).toBe(200);
    expect((await post(port, { origin: `http://localhost:${port}` })).status).toBe(200);
    // A web page open in the browser.
    const fromPage = await post(port, { origin: "https://example.com" });
    expect(fromPage.status).toBe(403);
    expect(fromPage.body).toContain("not for web pages");
    expect((await post(port, { origin: "null" })).status).toBe(403);
    // A name pointed at this computer by someone else's site (DNS rebinding).
    expect((await post(port, { host: `rebound.example:${port}` })).status).toBe(403);
    expect((await post(port, { host: "127.0.0.1:1" })).status).toBe(403);
  });

  it("answer a single tools/call with no session before it, as a remote control on this computer sends one", async () => {
    // A program that presses a presenting key (a phone's dashboard, relayed by something on this
    // computer) sends one POST per press, with no initialize first: each request is answered on its
    // own (http.ts), so it needs none.
    const app = new StandInApp();
    app.open_ = [await serverFor(join(project, "week-1"))];
    const { port } = await connect(app);
    const answer = await post(port, {}, { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "presenting_action", arguments: { action: "blank" } } });
    expect(answer.status).toBe(200);
    expect(answer.body).toContain('"id":7');
    expect(answer.body).toContain('"isError":true');
    expect(answer.body).toContain("The deck is not being presented: start_presenting first.");
  });

  it("say when their port is taken, so the app can", async () => {
    const holder = createServer();
    await new Promise<void>((done) => holder.listen(0, "127.0.0.1", done));
    const address = holder.address();
    if (address === null || typeof address === "string") throw new Error("No port.");
    try {
      await expect(serveTools({ port: address.port, app: new StandInApp() })).rejects.toMatchObject({ code: "EADDRINUSE" });
    } finally {
      await new Promise<void>((done) => holder.close(() => done()));
    }
  });
});

describe("who may call the tools", () => {
  const headers = (given: Record<string, string>): { headers: Record<string, string> } => ({ headers: given });
  it("takes this computer's address in Host, and no Origin or this same address", () => {
    expect(allowed(headers({ host: "127.0.0.1:7331" }), 7331).ok).toBe(true);
    expect(allowed(headers({ host: "LOCALHOST:7331" }), 7331).ok).toBe(true);
    expect(allowed(headers({ host: "127.0.0.1:7331", origin: "http://127.0.0.1:7331" }), 7331).ok).toBe(true);
    expect(allowed(headers({}), 7331).ok).toBe(false);
    expect(allowed(headers({ host: "127.0.0.1" }), 7331).ok).toBe(false);
    expect(allowed(headers({ host: "127.0.0.1:7331", origin: "http://127.0.0.1:7330" }), 7331).ok).toBe(false);
    expect(allowed(headers({ host: "127.0.0.1:7331", origin: "https://127.0.0.1:7331" }), 7331).ok).toBe(false);
  });
});
