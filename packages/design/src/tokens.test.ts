// Reading the tokens exported from Penpot, and following their references.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTokens, Tokens, tokensOf, type TokenSets } from "./tokens.js";

const DESIGN_TOKENS = join(import.meta.dirname, "..", "..", "..", "design", "tokens");

describe("the exported tokens", () => {
  it("are read set by set, in Penpot's order, every token named by its groups", async () => {
    const sets = await readTokens(DESIGN_TOKENS);
    expect([...sets.keys()]).toEqual(["primitives", "app/light", "app/dark", "look/default", "look/dark", "look/accent", "type", "space & shape"]);
    expect([...sets.values()].reduce((sum, set) => sum + set.size, 0)).toBe(279);
    expect(sets.get("primitives")?.get("cobalt.500")).toEqual({ name: "cobalt.500", type: "color", value: "#2F5BFF" });
  });

  it("follow references, and say which token a value points at", async () => {
    const tokens = new Tokens(await readTokens(DESIGN_TOKENS), ["primitives", "type", "look/dark"]);
    expect(tokens.text("slide.bg")).toBe("#141114");
    expect(tokens.pointsAt("slide.bg")).toBe("neutral.950");
    // Inside a typography, too: its family and its size both point at other tokens.
    expect(tokens.value("type.slide.title")).toMatchObject({ fontFamily: ["Bricolage Grotesque"], fontSize: "64" });
  });

  it("take a name from the last switched-on set that has it, as Penpot does", async () => {
    const sets = await readTokens(DESIGN_TOKENS);
    expect(new Tokens(sets, ["primitives", "look/default", "look/dark"]).text("slide.bg")).toBe("#141114");
    expect(new Tokens(sets, ["primitives", "look/dark", "look/default"]).text("slide.bg")).toBe("#FFFDF8");
  });
});

describe("a mistake in the tokens", () => {
  const sets: TokenSets = new Map([
    ["one", new Map(tokensOf({ a: { $value: "{b}", $type: "color" }, b: { $value: "{a}", $type: "color" }, c: { $value: "{nowhere}", $type: "color" } }).map((token) => [token.name, token]))],
  ]);
  const tokens = new Tokens(sets, ["one"]);

  it("is reported by name: a missing token, a reference to nothing, tokens in a circle, a missing set", () => {
    expect(() => tokens.text("zzz")).toThrow('There is no token "zzz" in the sets read.');
    expect(() => tokens.text("c")).toThrow('There is no token "nowhere" in the sets read.');
    expect(() => tokens.text("a")).toThrow("The tokens a → b → a point at one another in a circle.");
    expect(() => new Tokens(sets, ["two"])).toThrow('There is no token set "two" in the export.');
  });
});
