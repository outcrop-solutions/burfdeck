// The app's colours are the design's (issue 61). view/view.css holds one variable for each token
// of the Penpot token sets app/light and app/dark, each with its light and its dark value. This
// reads both from their files and compares them, so a colour changed in Penpot and exported again
// (design/README.md) fails here until view.css follows, and the app never quietly drifts from the
// design.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DESIGN = join(import.meta.dirname, "..", "..", "..", "design", "tokens");

type Tokens = { [name: string]: Tokens | { $value: string } };

/** Every token in a token file, by its dotted name, with its value as written. */
function flatten(tokens: Tokens, prefix = ""): Map<string, string> {
  const found = new Map<string, string>();
  for (const [name, value] of Object.entries(tokens)) {
    if ("$value" in value && typeof value.$value === "string") found.set(prefix + name, value.$value);
    else for (const [inner, innerValue] of flatten(value as Tokens, `${prefix}${name}.`)) found.set(inner, innerValue);
  }
  return found;
}

async function tokenFile(name: string): Promise<Map<string, string>> {
  return flatten(JSON.parse(await readFile(join(DESIGN, name), "utf8")) as Tokens);
}

describe("the app's colours", () => {
  it("are the design's app/light and app/dark tokens, every one of them", async () => {
    const primitives = await tokenFile("primitives.json");
    // A token is usually a reference to a primitive colour, such as {neutral.50}.
    const resolve = (value: string): string => {
      const reference = /^\{(.+)\}$/.exec(value);
      if (reference === null) return value.toLowerCase();
      const primitive = primitives.get(reference[1] ?? "");
      if (primitive === undefined) throw new Error(`No primitive colour ${value}`);
      return resolve(primitive);
    };
    const light = await tokenFile(join("app", "light.json"));
    const dark = await tokenFile(join("app", "dark.json"));
    const designed = [...dark.keys()].map((name) => `--${name.replaceAll(".", "-")}: light-dark(${resolve(light.get(name) ?? "")}, ${resolve(dark.get(name) ?? "")})`);

    const css = await readFile(join(import.meta.dirname, "view", "view.css"), "utf8");
    const root = /:root \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const written = root
      .split(";")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("--"));
    expect(written).toEqual(designed);
  });
});
