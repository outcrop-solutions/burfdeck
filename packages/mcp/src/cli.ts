// Runs the assistant tools for one deck, as an MCP server over stdio, the way Claude Code starts
// them (docs/assistant.md):
//
//   node packages/mcp/dist/cli.js <deck folder> [--port <port>]
//
// stdout carries the MCP protocol and nothing else: a stray line there (a log, a build's output)
// breaks the assistant's connection. So anything said for a person goes to stderr, and
// scripts/mcp.sh, which builds before starting this, sends the build's output there too.
import { startServer } from "@burfdeck/server";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DeckConnection } from "./connection.js";
import { createTools } from "./tools.js";

const args = process.argv.slice(2);
const at = args.indexOf("--port");
const port = at === -1 ? undefined : Number(args[at + 1]);
const deck = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--port");
if (deck === undefined || !existsSync(join(deck, "deck.toml"))) {
  console.error(deck === undefined ? "Name a deck folder: burfdeck-mcp <deck folder> [--port <port>]" : `There is no deck.toml in ${resolve(deck)}.`);
  process.exit(1);
}

// With no burfdeck open on the deck, the tools start a server of their own, on any free port.
const connection = new DeckConnection({ deck, start: (folder) => startServer({ deck: folder, port: 0 }), ...(port === undefined ? {} : { port }) });
const server = createTools(connection);
await server.connect(new StdioServerTransport());
console.error(`burfdeck's assistant tools are ready for ${resolve(deck)}.`);

// Stops when the assistant closes the connection, or is stopped, taking the tools' own burfdeck
// server (and its measurer) with it, so no Electron is left running.
let stopping = false;
const stop = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  await server.close();
  await connection.close();
  process.exit(0);
};
process.stdin.on("close", () => void stop());
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
