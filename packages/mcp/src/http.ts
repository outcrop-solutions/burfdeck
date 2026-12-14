// The assistant tools served over HTTP, from inside the burfdeck app, at
// http://127.0.0.1:7331/mcp while it is open (issue 193). apps/desktop/src/assistant.ts says why
// the app serves them this way; this file is how. The build bundles it into the app as
// dist/app/assistant.js, and the app's main process loads it (apps/desktop/src/build.ts).
//
// It uses the MCP SDK's Streamable HTTP transport, the MCP standard's way to reach a server over
// HTTP, which Claude Code connects to with `"type": "http"` in its `.mcp.json`.
//
// Each request is answered on its own ("stateless", in the SDK's words): a fresh set of tools is
// made for it, answers it and is let go. Nothing the tools need is kept per assistant: which deck a
// call is about comes from the app's windows (which-deck.ts), and the connections to the decks'
// servers are kept here, shared by every request. So an assistant can connect before the app
// opens, after the app restarts, or alongside another assistant, with no session to lose.
//
// Who may reach it. The tools drive the author's windows and nvim and read their decks, so they
// are for programs on this computer working with the person at it, never for anything remote.
// Three things keep it so, and each closes a different way in:
//
// - It listens on 127.0.0.1 only. Listening on every address would let anyone on the same network
//   (a café's Wi-Fi) call the tools.
// - It refuses a request whose Host is not 127.0.0.1:<port> or localhost:<port>. A web page can
//   point a name it controls at 127.0.0.1 ("DNS rebinding") and then talk to this port as if it
//   were its own site; its requests then carry its own name in Host, and are refused.
// - It refuses a request with an Origin header that is not this same address. A browser adds
//   Origin to a page's requests to other sites; an assistant's own program sends none. Without
//   this, any web page open in the author's browser could call the tools in the background.
//
// The MCP standard asks exactly this of a local server. The SDK's transport can make the Host and
// Origin checks itself, and is told to, but they are also made here, first, so that the rule is
// in one place a reader can see, and a change to the SDK's defaults cannot quietly drop it. There
// is no sign-in or token: only programs on this computer can reach the port at all.
import type { AssistantEndpoint, AssistantEndpointOptions } from "@burfdeck/desktop/assistant";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createTools } from "./tools.js";
import { AppDecks } from "./which-deck.js";

/** The one path the tools answer on. */
const PATH = "/mcp";

/** An answer that is not the tools': a refusal, or a path or method that is not served. */
function refuse(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

/**
 * Whether a request may reach the tools: its Host names this port on this computer, and it has no
 * Origin, or one that is this same address. See the top of this file for what each check stops.
 */
export function allowed(request: Pick<IncomingMessage, "headers">, port: number): { ok: true } | { ok: false; why: string } {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const host = request.headers.host;
  if (host === undefined || !hosts.includes(host.toLowerCase())) return { ok: false, why: `Refused: the Host header must be ${hosts.join(" or ")}, not ${host ?? "missing"}.` };
  const origin = request.headers.origin;
  if (origin !== undefined && !hosts.some((each) => origin.toLowerCase() === `http://${each}`)) {
    return { ok: false, why: `Refused: burfdeck's assistant tools are for programs on this computer, not for web pages (Origin ${origin}).` };
  }
  return { ok: true };
}

/**
 * Serves the tools on `port` (0 for any free one), on 127.0.0.1 only, for the decks `app` has open.
 * Rejects with the system's error, code EADDRINUSE, when the port is taken, so the app can say so.
 */
export async function serveTools(options: AssistantEndpointOptions): Promise<AssistantEndpoint> {
  const decks = new AppDecks(options.app);
  let port = options.port;

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const check = allowed(request, port);
    if (!check.ok) {
      refuse(response, 403, check.why);
      return;
    }
    if (new URL(request.url ?? "/", "http://localhost").pathname !== PATH) {
      refuse(response, 404, `burfdeck's assistant tools are at http://127.0.0.1:${port}${PATH}.`);
      return;
    }
    // Only POST carries calls. With nothing kept between requests there is no stream of messages
    // from the tools to listen to (GET) and no session to end (DELETE); the standard has a server
    // like this answer 405 to both, and an assistant then simply does without.
    if (request.method !== "POST") {
      response.setHeader("allow", "POST");
      refuse(response, 405, "Only POST: burfdeck's assistant tools keep no session and send nothing unasked.");
      return;
    }
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      // One JSON answer rather than a stream: every tool answers once, and an answer is easier to
      // read in a log or a test.
      enableJsonResponse: true,
      enableDnsRebindingProtection: true,
      allowedHosts: hosts,
      allowedOrigins: hosts.map((each) => `http://${each}`),
    });
    const tools = createTools(decks, options.version);
    response.on("close", () => {
      void transport.close();
      void tools.close();
    });
    await tools.connect(transport);
    await transport.handleRequest(request, response);
  };

  const http = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      if (!response.headersSent) refuse(response, 500, error instanceof Error ? error.message : String(error));
      else response.end();
    });
  });
  await new Promise<void>((started, failed) => {
    http.once("error", failed);
    http.listen(options.port, "127.0.0.1", () => {
      http.off("error", failed);
      started();
    });
  });
  port = (http.address() as AddressInfo).port;
  return {
    port,
    close: async () => {
      await decks.close();
      http.closeAllConnections();
      await new Promise<void>((closed) => http.close(() => closed()));
    },
  };
}
