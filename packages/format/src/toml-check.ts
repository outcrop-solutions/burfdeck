// What the file readers (files.ts) share: finding which line a TOML key is on, and checking a
// table's fields while collecting problems that name the file and the line.
//
// smol-toml turns a file into plain values with no record of where each came from, so a message
// such as "`sizes` must be largest first" could not say where to look. The Locator reads the text
// once more, line by line, and remembers the line every table header and key starts on.
//
// This runs in Node and in Chromium, so it must not use Node.

/** A mistake in one of burfdeck's files, with where to find it. */
export interface FileProblem {
  /** The file's path, as given to the reader, for the message. */
  file: string;
  /** The line to look at, counting from 1. */
  line: number;
  message: string;
}

/**
 * Remembers the line of every key and table header in a TOML file, by dotted path:
 * `box.body.flows`, `set.paper.role.body`, `fonts.2.weight` for the third `[[fonts]]`.
 *
 * It covers what burfdeck's files use: `[table]` and `[[array]]` headers, `key = value` lines
 * (dotted and quoted keys too), and multi-line strings, whose lines are skipped so text inside
 * `areas = """ … """` is never mistaken for a key. Keys inside an inline table
 * (`safe-area = { right = 560 }`) are not recorded; asking for one gives the line of the inline
 * table's own key, which is where the author would look anyway.
 */
export class Locator {
  private readonly lines = new Map<string, number>();

  constructor(text: string) {
    let table: string[] = [];
    const arrayCounts = new Map<string, number>();
    let inMultiline: string | undefined; // the quote marks of an open multi-line string
    text.split(/\r?\n/).forEach((raw, index) => {
      const lineNumber = index + 1;
      const line = raw.trim();
      if (inMultiline !== undefined) {
        if (line.includes(inMultiline)) inMultiline = undefined;
        return;
      }
      if (line === "" || line.startsWith("#")) return;

      const arrayHeader = /^\[\[\s*([^\]]+?)\s*\]\]/.exec(line);
      if (arrayHeader?.[1] !== undefined) {
        const base = splitKey(arrayHeader[1]);
        const key = base.join(".");
        const count = arrayCounts.get(key) ?? 0;
        arrayCounts.set(key, count + 1);
        table = [...base, String(count)];
        this.remember(table, lineNumber);
        return;
      }
      const header = /^\[\s*([^\]]+?)\s*\]/.exec(line);
      if (header?.[1] !== undefined) {
        table = splitKey(header[1]);
        this.remember(table, lineNumber);
        return;
      }
      const assignment = /^((?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*')(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*'))*)\s*=\s*(.*)$/.exec(line);
      if (assignment?.[1] !== undefined) {
        this.remember([...table, ...splitKey(assignment[1])], lineNumber);
        const value = assignment[2] ?? "";
        for (const quotes of ['"""', "'''"]) {
          // A multi-line string opened on this line and not closed on it.
          if (value.startsWith(quotes) && !value.slice(3).includes(quotes)) inMultiline = quotes;
        }
      }
    });
  }

  /** The line of the key or table at `path`, or of the nearest table above it, or 1. */
  line(path: readonly (string | number)[]): number {
    return this.find(path).line;
  }

  /**
   * The line of the key or table at `path`, or of the nearest table above it, with how much of the
   * path was found: all of it when the file writes that very key, 0 when the file has none of it.
   */
  find(path: readonly (string | number)[]): { line: number; depth: number } {
    for (let length = path.length; length > 0; length--) {
      const found = this.lines.get(path.slice(0, length).join("."));
      if (found !== undefined) return { line: found, depth: length };
    }
    return { line: 1, depth: 0 };
  }

  private remember(path: string[], line: number): void {
    const key = path.join(".");
    if (!this.lines.has(key)) this.lines.set(key, line);
  }
}

/** Splits a TOML key such as `set.paper."role".body` into its parts, without quotes. */
function splitKey(key: string): string[] {
  const parts: string[] = [];
  for (const match of key.matchAll(/"([^"]*)"|'([^']*)'|([A-Za-z0-9_-]+)/g)) {
    parts.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return parts;
}

export type Table = Record<string, unknown>;

export function isTable(value: unknown): value is Table {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

/** Where a value sits in a file: the dotted path, for messages and for finding the line. */
export type Path = readonly (string | number)[];

/** How a path is shown in a message: `[box.body]` for a table, `columns in [box.body]` for a key. */
export function describe(path: Path): string {
  if (path.length === 0) return "the top of the file";
  const parts = path.map(String);
  return parts.length === 1 ? `\`${parts[0]}\`` : `\`${parts.at(-1)}\` in [${parts.slice(0, -1).join(".")}]`;
}

/**
 * Collects the problems in one file. Each check reads one field, adds a problem naming the file
 * and line if it is missing or wrong, and returns the value only if it is right, so the reader can
 * build its result from whatever is valid.
 */
export class Checker {
  readonly problems: FileProblem[] = [];
  private readonly locator: Locator;
  /** The other files the values being checked came from, for a theme built on another. */
  private readonly others: { file: string; locator: Locator }[];

  /**
   * `others` are the files of the themes this one builds on, nearest first (issue 139). Their
   * values are laid under this file's, so a problem is reported in whichever file writes the
   * field: a size the parent theme got wrong is the parent's to fix, not its sibling's.
   */
  constructor(
    readonly file: string,
    text: string,
    others: { file: string; text: string }[] = [],
  ) {
    this.locator = new Locator(text);
    this.others = others.map((other) => ({ file: other.file, locator: new Locator(other.text) }));
  }

  /** The line of `path` in `file`, this checker's own file or one of the others. */
  lineIn(file: string, path: Path): number {
    if (file === this.file) return this.locator.line(path);
    return this.others.find((other) => other.file === file)?.locator.line(path) ?? 1;
  }

  problem(path: Path, message: string): void {
    // The file that writes the most of the path, this one first when two write as much: a field
    // the theme itself writes is its own, even when its parent writes it too.
    let best = { file: this.file, ...this.locator.find(path) };
    for (const other of this.others) {
      const found = other.locator.find(path);
      if (found.depth > best.depth) best = { file: other.file, ...found };
    }
    this.problems.push({ file: best.file, line: best.line, message });
  }

  /**
   * Reports every key in `table` that is not one of `allowed`, suggesting the nearest allowed name,
   * since a misspelt field is otherwise silently ignored and its setting never takes effect.
   */
  onlyKnown(table: Table, allowed: readonly string[], path: Path): void {
    for (const key of Object.keys(table)) {
      if (allowed.includes(key)) continue;
      const near = nearest(key, allowed);
      const where = path.length === 0 ? "" : ` in [${path.map(String).join(".")}]`;
      this.problem([...path, key], `Unknown field \`${key}\`${where}.${near === undefined ? "" : ` Did you mean \`${near}\`?`}`);
    }
  }

  string(table: Table, key: string, path: Path, required = false): string | undefined {
    const value = table[key];
    if (value === undefined) {
      if (required) this.problem(path, `${describe([...path, key])} is required.`);
      return undefined;
    }
    if (typeof value === "string") return value;
    this.problem([...path, key], `${describe([...path, key])} must be text, in quotes.`);
    return undefined;
  }

  number(table: Table, key: string, path: Path, options: { required?: boolean; min?: number; max?: number; whole?: boolean } = {}): number | undefined {
    const value = table[key];
    const where = describe([...path, key]);
    if (value === undefined) {
      if (options.required === true) this.problem(path, `${where} is required.`);
      return undefined;
    }
    if (typeof value !== "number" || Number.isNaN(value)) {
      this.problem([...path, key], `${where} must be a number.`);
      return undefined;
    }
    if (options.whole === true && !Number.isInteger(value)) {
      this.problem([...path, key], `${where} must be a whole number.`);
      return undefined;
    }
    if ((options.min !== undefined && value < options.min) || (options.max !== undefined && value > options.max)) {
      const range =
        options.max === undefined ? `at least ${options.min}` : options.min === undefined ? `at most ${options.max}` : `from ${options.min} to ${options.max}`;
      this.problem([...path, key], `${where} must be ${range}.`);
      return undefined;
    }
    return value;
  }

  boolean(table: Table, key: string, path: Path): boolean | undefined {
    const value = table[key];
    if (value === undefined) return undefined;
    if (typeof value === "boolean") return value;
    this.problem([...path, key], `${describe([...path, key])} must be true or false.`);
    return undefined;
  }

  strings(table: Table, key: string, path: Path, required = false): string[] | undefined {
    const value = table[key];
    if (value === undefined) {
      if (required) this.problem(path, `${describe([...path, key])} is required.`);
      return undefined;
    }
    if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) return value;
    this.problem([...path, key], `${describe([...path, key])} must be a list of names in quotes, such as ["presentation", "paper"].`);
    return undefined;
  }

  table(table: Table, key: string, path: Path, required = false): Table | undefined {
    const value = table[key];
    if (value === undefined) {
      if (required) this.problem(path, `[${[...path, key].map(String).join(".")}] is required.`);
      return undefined;
    }
    if (isTable(value)) return value;
    this.problem([...path, key], `${describe([...path, key])} must be a table.`);
    return undefined;
  }

  /** One of a few allowed words. */
  oneOf<T extends string>(table: Table, key: string, path: Path, allowed: readonly T[]): T | undefined {
    const value = this.string(table, key, path);
    if (value === undefined) return undefined;
    if ((allowed as readonly string[]).includes(value)) return value as T;
    this.problem([...path, key], `${describe([...path, key])} must be one of ${allowed.map((word) => `"${word}"`).join(", ")}.`);
    return undefined;
  }
}

/** The allowed name closest to a misspelt one, if any is close enough to be a likely typo. */
function nearest(word: string, allowed: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of allowed) {
    const distance = editDistance(word, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  // Two edits, or a third of the word for long names, is about where typos end.
  return bestDistance <= Math.max(2, Math.floor(word.length / 3)) ? best : undefined;
}

/** How many single-letter changes turn one word into the other. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost));
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
