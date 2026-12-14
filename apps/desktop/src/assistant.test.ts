// The port the app serves the assistant tools on (assistant.ts). The tools served by the real app
// are tested with the tools, in packages/mcp/src/app.test.ts.
import { describe, expect, it } from "vitest";
import { ASSISTANT_PORT, assistantPort } from "./assistant.js";

describe("the assistant tools' port", () => {
  it("is 7331 unless BURFDECK_MCP_PORT gives another, 0 for any free one", () => {
    expect(ASSISTANT_PORT).toBe(7331);
    expect(assistantPort({})).toBe(7331);
    expect(assistantPort({ BURFDECK_MCP_PORT: "" })).toBe(7331);
    expect(assistantPort({ BURFDECK_MCP_PORT: "7400" })).toBe(7400);
    expect(assistantPort({ BURFDECK_MCP_PORT: "0" })).toBe(0);
  });

  it("says a BURFDECK_MCP_PORT that is not a port, rather than quietly using 7331", () => {
    expect(assistantPort({ BURFDECK_MCP_PORT: "seven" })).toEqual({ problem: 'BURFDECK_MCP_PORT is "seven", which is not a port number' });
    expect(assistantPort({ BURFDECK_MCP_PORT: "70000" })).toHaveProperty("problem");
  });
});
