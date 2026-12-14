// The design tokens exported from Penpot (design/tokens/), read so the theme can be made from them.
//
// The export is Penpot's own multi-file layout: one JSON file per token set, named after the set
// (`look/dark` is `look/dark.json`), in the W3C design-tokens shape, where a token is an object
// with `$value` and `$type` and every other object is a group whose key joins the name
// (`{ "neutral": { "0": { "$value": … } } }` is the token `neutral.0`). `$metadata.json` gives the
// sets in Penpot's order.
//
// A value can point at another token, as `{neutral.0}`. Each token is read together with the
// token its value points at, so the theme file can say where every colour came from: a palette
// slot that reads `"#FFFDF8"  # neutral.0` can be traced back to Penpot.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface Token {
  name: string;
  type: string;
  value: unknown;
}

/** Every token set, by name, each holding its tokens by name. */
export type TokenSets = Map<string, Map<string, Token>>;

/** The tokens in one set's file: every `$value` found, with its group names joined by dots. */
export function tokensOf(json: unknown, prefix: string[] = []): Token[] {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return [];
  const object = json as Record<string, unknown>;
  if ("$value" in object) return [{ name: prefix.join("."), type: String(object.$type), value: object.$value }];
  return Object.entries(object)
    .filter(([key]) => !key.startsWith("$"))
    .flatMap(([key, child]) => tokensOf(child, [...prefix, key]));
}

/** Reads every token set in an exported folder, in the order `$metadata.json` gives. */
export async function readTokens(folder: string): Promise<TokenSets> {
  const metadata = JSON.parse(await readFile(join(folder, "$metadata.json"), "utf8")) as { tokenSetOrder?: string[] };
  const sets: TokenSets = new Map();
  for (const set of metadata.tokenSetOrder ?? []) {
    const json: unknown = JSON.parse(await readFile(join(folder, `${set}.json`), "utf8"));
    sets.set(set, new Map(tokensOf(json).map((token) => [token.name, token])));
  }
  return sets;
}

const REFERENCE = /^\{([^{}]+)\}$/;

/**
 * Reads tokens as Penpot does with some sets switched on: a name is looked up in those sets, the
 * last one that has it winning, and references are followed to the value they end at.
 */
export class Tokens {
  private readonly active: Map<string, Token>[];

  constructor(sets: TokenSets, active: string[]) {
    this.active = active.map((name) => {
      const set = sets.get(name);
      if (set === undefined) throw new Error(`There is no token set "${name}" in the export.`);
      return set;
    });
  }

  /** The token called `name`, or an error naming it. */
  token(name: string): Token {
    for (const set of [...this.active].reverse()) {
      const token = set.get(name);
      if (token !== undefined) return token;
    }
    throw new Error(`There is no token "${name}" in the sets read.`);
  }

  /** The token `name`'s value points at, when it is a reference (`{neutral.0}` gives neutral.0). */
  pointsAt(name: string): string | undefined {
    const value = this.token(name).value;
    return typeof value === "string" ? REFERENCE.exec(value)?.[1] : undefined;
  }

  /** `name`'s value with every reference in it followed, however deep, inside lists and objects too. */
  value(name: string, seen: string[] = []): unknown {
    if (seen.includes(name)) throw new Error(`The tokens ${[...seen, name].join(" → ")} point at one another in a circle.`);
    return this.follow(this.token(name).value, [...seen, name]);
  }

  /** `name`'s value as a string, after following references. */
  text(name: string): string {
    const value = this.value(name);
    if (typeof value !== "string") throw new Error(`The token "${name}" is not a single value.`);
    return value;
  }

  /** `name`'s value as a number, after following references. */
  number(name: string): number {
    const value = Number(this.text(name));
    if (!Number.isFinite(value)) throw new Error(`The token "${name}" is not a number.`);
    return value;
  }

  private follow(value: unknown, seen: string[]): unknown {
    if (typeof value === "string") {
      const reference = REFERENCE.exec(value)?.[1];
      return reference === undefined ? value : this.value(reference, seen);
    }
    // A reference inside a list to a token that is itself a list joins that list, as Penpot reads
    // a typography's `fontFamily: ["{font.display}"]`: the families, not a list holding a list.
    if (Array.isArray(value)) {
      return value.flatMap((entry) => {
        const followed = this.follow(entry, seen);
        return Array.isArray(followed) ? (followed as unknown[]) : [followed];
      });
    }
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, this.follow(entry, seen)]));
    }
    return value;
  }
}
