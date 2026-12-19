// The tools started the way Claude Code starts them: the built command, over stdio. stdout must
// carry the MCP protocol and nothing else, or the assistant's connection breaks, so the client
// here records every line it could not read as the protocol, and there must be none.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { expect, it } from "vitest";

const CLI = join(import.meta.dirname, "..", "dist", "cli.js");
const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");

/** A port nothing listens on, so the tools start a server of their own. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise<void>((done) => probe.close(() => done()));
  if (address === null || typeof address === "string") throw new Error("No port.");
  return address.port;
}

it("speaks only the MCP protocol on stdout, checks the deck, and gives the guide", async () => {
  if (!existsSync(CLI)) throw new Error(`${CLI} is missing: build first (pnpm build).`);
  const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, SPILL_TESTS, "--port", String(await freePort())], stderr: "pipe" });
  const unreadable: Error[] = [];
  const client = new Client({ name: "test", version: "0" });
  client.onerror = (error) => unreadable.push(error);
  await client.connect(transport);
  try {
    const result = await client.callTool({ name: "check_deck", arguments: {} });
    const text = (result.content as { type: string; text?: string }[]).find((part) => part.type === "text")?.text ?? "";
    expect(text.split("\n")[0]).toMatch(/^Spill tests, presentation layouts: 8 pages/);
    // The briefing, and the guide read from the checkout's docs/ by the built tools.
    expect(client.getInstructions()).toContain("The working loop:");
    const guide = await client.callTool({ name: "read_guide", arguments: { section: "boxes" } });
    expect((guide.content as { type: string; text?: string }[])[0]?.text?.split("\n")[0]).toBe("## Boxes");
    expect(unreadable).toEqual([]);
  } finally {
    await client.close();
  }
}, 60_000);
