// The part of the burfdeck theme file that comes from the Penpot tokens, as `pnpm theme` writes it
// (issue 34).
//
// Why only a part: much of a theme is not in the tokens. Its page types, its font files, and which
// background goes on which layout are decisions written in the theme file itself, where an author
// edits them. So this writes the tokens' share between two marker lines and leaves the rest of the
// file as it is. Anything between the markers is replaced on every run, which is what keeps the
// theme from drifting away from the design: a colour changed in Penpot, exported again, reaches
// the theme by running one command, and a test fails if the two ever differ.
//
// What comes from where:
//
// - The three looks' palettes, from the `look/default`, `look/dark` and `look/accent` sets. Each
//   colour keeps its token's name in a comment, so a colour in the theme can be traced back to
//   Penpot.
// - Each role's font, weight, sizes, line height and tracking, from the `type.slide.<role>`
//   typography tokens and their `size.slide.<role>.<step>` sizes.
// - The title and section layouts' bigger titles and their kickers, from the
//   `type.slide.override.<layout>.<box>` tokens.
// - The footer, and the presentation set's safe area and gap, from `type.slide.footer` and the
//   `slide.*` spacing tokens.
// - The rounding of a code block's panel, for each layout set, from its `<set>.radius.code` token.
//   The room inside that panel has no token yet, so it is set here (CODE_PADDING).
// - For each other layout set the theme supports (paper and phone), its own sizes and spacing, under
//   `[set.<set>]`: the safe area and gap from the `<set>.*` tokens, and every role's, the footer's
//   and the bigger titles' sizes from the `size.<set>.*` tokens, with the code panel's own
//   rounding and padding. Only sizes and spacing change between sets. The font, weight, line height and tracking stay as the slides have them: tracking is a
//   fraction of the size, so it is right at every size, and a handout should look like the slides
//   it was printed from.
//
// Which palette slot each role is painted in is burfdeck's own decision, written once here
// (ROLE_SLOTS): the tokens name colours by slot (`slide.title`) but do not say that a quote is
// drawn in the title's colour.
import { Tokens, type TokenSets } from "./tokens.js";

export const BEGIN = "# ── Made from the Penpot design by `pnpm theme` ──";
export const END = "# ── End of what `pnpm theme` writes ──";

/** The palette slots, and the token each comes from in a `look/*` set. */
const SLOTS: [slot: string, token: string][] = [
  ["bg", "slide.bg"],
  ["title", "slide.title"],
  ["body", "slide.body"],
  ["muted", "slide.muted"],
  ["accent", "slide.accent"],
  ["code-bg", "slide.code.bg"],
  ["code-text", "slide.code.text"],
  ["rule", "slide.rule"],
];

/** The looks: the default one is the theme's own `[colours]`, the others `[look.<look>.colours]`. */
const LOOKS = ["default", "dark", "accent"];

/**
 * Each role's palette slots and the settings the tokens have no place for. A title holds to two
 * lines; body text has square bullets in the accent colour (marks, never text, may use the accent
 * on every look); code sits on its own panel.
 */
const ROLE_SLOTS: Record<string, string[]> = {
  title: ['colour = "title"', "max-lines = 2"],
  body: ['colour = "body"', 'bullet = { shape = "square", colour = "accent" }'],
  caption: ['colour = "muted"'],
  quote: ['colour = "title"'],
  code: ['colour = "code-text"', 'background = "code-bg"'],
};

/** The colour of a box the tokens give a typography for on one layout, such as a kicker. */
const BOX_SLOTS: Record<string, string> = { kicker: "accent", title: "title" };

/** The tokens the theme file has no field for yet, so they are not carried over (listed in the file). */
const NOT_CARRIED = ["title-gap", "footer.bottom", "bullet.indent", "paragraph", "radius.figure"];

/**
 * The room inside each code block's panel, on all four sides, in pixels, for each layout set
 * (`slide` is the presentation set, as in the tokens). Without it the code started on the panel's
 * left edge and ran to its top and bottom, which looked cramped (issue 199).
 *
 * This is burfdeck's own decision, written here rather than taken from a token, because the design
 * has no padding token yet. It cannot be written by hand in the theme file instead: the code
 * role's table, `[role.code]`, is in the part this writes, and TOML does not let a table be begun
 * in one place and added to in another. When the design gains a `<set>.padding.code` token, read it
 * here as the radius is read, and drop this.
 *
 * Each is about one line of the set's largest code size, less on the phone, whose screen is narrow
 * enough that every pixel taken from the code's width makes long lines wrap.
 */
const CODE_PADDING: Record<string, number> = { slide: 28, paper: 12, phone: 12 };

/**
 * The code role's panel: its corners from the set's `<set>.radius.code` token, and its padding
 * (CODE_PADDING).
 */
function codePanel(tokens: Tokens, prefix: string): string[] {
  const padding = CODE_PADDING[prefix];
  if (padding === undefined) throw new Error(`There is no code padding for the ${prefix} set.`);
  return [`padding = ${padding}`, `radius = ${tokens.number(`${prefix}.radius.code`)}  # ${prefix}.radius.code`];
}

/**
 * The layout sets besides presentation that the tokens give sizes for, each with the theme's name
 * for it. A set's tokens are `<set>.safe.*`, `<set>.gap` and `size.<set>.*`; presentation's alone
 * are named `slide`, because they came first. A set goes on this list only once the sample project
 * has its layouts: a theme naming a set the project lacks is reported as not compatible.
 */
export const OTHER_SETS = ["paper", "phone"];

/** A number as TOML writes it: no needless decimals. */
const num = (value: number): string => String(Math.round(value * 1000) / 1000);

/** One style property per line, in the theme file's names, from a typography token. */
function typography(tokens: Tokens, name: string, sizesOf: string): string[] {
  const typo = tokens.value(name) as { fontFamily?: string[]; fontSize?: string; fontWeight?: string; letterSpacing?: string; lineHeight?: string; textCase?: string };
  const sizes = sizesOfSteps(tokens, sizesOf);
  if (sizes.length === 0) throw new Error(`There are no size tokens for ${name} (${sizesOf}.1 and on).`);
  const lines = [`font = "${typo.fontFamily?.[0] ?? ""}"`];
  const weight = Number(typo.fontWeight);
  if (Number.isFinite(weight) && weight !== 400) lines.push(`weight = ${weight}`);
  lines.push(`sizes = [${sizes.join(", ")}]`);
  lines.push(`line-height = ${num(Number(typo.lineHeight))}`);
  // Penpot's letter spacing is pixels at the largest size; the theme's tracking is a fraction of
  // the size, so it stays right at every step.
  const spacing = Number(typo.letterSpacing ?? 0);
  if (spacing !== 0) lines.push(`tracking = ${num(spacing / (sizes[0] ?? 1))}  # ${spacing}px at ${sizes[0]}px in Penpot`);
  if (typo.textCase === "uppercase") lines.push('case = "upper"');
  return lines;
}

/** The size steps `size.<prefix>.1`, `.2`, ... as the theme writes them; empty when there are none. */
function sizesOfSteps(tokens: Tokens, prefix: string): number[] {
  const sizes: number[] = [];
  for (let step = 1; ; step++) {
    try {
      sizes.push(tokens.number(`${prefix}.${step}`));
    } catch {
      return sizes;
    }
  }
}

/**
 * One other layout set's part: its safe area and gap, then only the sizes of each role, the
 * footer and the layouts' own boxes, which is all that differs from the slides.
 */
function setBlock(sets: TokenSets, tokens: Tokens, set: string): string[] {
  const x = tokens.number(`${set}.safe.x`);
  const out = [
    "",
    `[set.${set}]  # ${set}.safe.*, ${set}.gap`,
    `safe-area = { top = ${tokens.number(`${set}.safe.top`)}, right = ${x}, bottom = ${tokens.number(`${set}.safe.bottom`)}, left = ${x} }`,
    `gap = ${tokens.number(`${set}.gap`)}`,
  ];
  const sized = (table: string, prefix: string, ...more: string[]): void => {
    const sizes = sizesOfSteps(tokens, prefix);
    if (sizes.length === 0) throw new Error(`There are no size tokens for the ${set} set's ${table} (${prefix}.1 and on).`);
    out.push("", `[set.${set}.${table}]  # ${prefix}.*`, `sizes = [${sizes.join(", ")}]`, ...more);
  };
  for (const role of Object.keys(ROLE_SLOTS)) sized(`role.${role}`, `size.${set}.${role}`, ...(role === "code" ? codePanel(tokens, set) : []));
  out.push("", `[set.${set}.footer]  # size.${set}.footer.1`, `size = ${tokens.number(`size.${set}.footer.1`)}`);
  if (sets.get("type")?.has(`type.${set}.block-label`)) out.push(...blockLabel(tokens, set));
  for (const name of [...(sets.get("type")?.keys() ?? [])].filter((token) => token.startsWith("type.slide.override."))) {
    const [layout, box] = name.slice("type.slide.override.".length).split(".");
    if (layout === undefined || box === undefined) continue;
    sized(`layout.${layout}.box.${box}`, `size.${set}.override.${layout}.${box}`);
  }
  return out;
}

/**
 * The line above each block when a set stacks its pages down a sheet: the label's type from
 * `type.<set>.block-label`, the rule's thickness from `<set>.block.rule`. The label is painted in
 * the muted colour and the rule in the rule colour, as the Penpot board paints them (the tokens
 * hold no slot names, as for the footer). Written only for a set that has the label's token: a set
 * that does not stack has no labels.
 */
function blockLabel(tokens: Tokens, set: string): string[] {
  const name = `type.${set}.block-label`;
  const typo = tokens.value(name) as { fontFamily?: string[]; fontWeight?: string; letterSpacing?: string; textCase?: string };
  const size = tokens.number(`size.${set}.block-label.1`);
  const lines = ["", `[set.${set}.block-label]  # ${name}, ${set}.block.rule`, `font = "${typo.fontFamily?.[0] ?? ""}"`];
  const weight = Number(typo.fontWeight);
  if (Number.isFinite(weight) && weight !== 400) lines.push(`weight = ${weight}`);
  lines.push(`size = ${size}`);
  const spacing = Number(typo.letterSpacing ?? 0);
  if (spacing !== 0) lines.push(`tracking = ${num(spacing / size)}  # ${spacing}px at ${size}px in Penpot`);
  if (typo.textCase === "uppercase") lines.push('case = "upper"');
  lines.push('colour = "muted"', 'rule = "rule"', `rule-width = ${tokens.number(`${set}.block.rule`)}`);
  return lines;
}

/** A look's palette, each colour with the token it points at. */
function palette(sets: TokenSets, look: string): string[] {
  const tokens = new Tokens(sets, ["primitives", `look/${look}`]);
  return SLOTS.map(([slot, token]) => {
    const colour = tokens.text(token).toUpperCase();
    const from = tokens.pointsAt(token);
    return `${slot} = "${colour}"${from === undefined ? "" : `  # ${from}`}`;
  });
}

/** The generated part of the theme file, marker lines included. */
export function themeBlock(sets: TokenSets): string {
  const tokens = new Tokens(sets, ["primitives", "type", "space & shape", "look/default"]);
  const out: string[] = [
    BEGIN,
    "# Everything down to the closing marker comes from design/tokens/, the token sets exported from",
    "# Penpot. To change it, change the tokens in Penpot, export them again and run `pnpm theme`:",
    "# lines edited here by hand are replaced on the next run. Not carried over yet, because the",
    "# theme file has no field for them:",
    `# ${["slide", ...OTHER_SETS].map((prefix) => NOT_CARRIED.map((name) => `${prefix}.${name}`).join(", ")).join(",\n# ")}.`,
    "",
    "# The default look's palette (look/default).",
    "[colours]",
    ...palette(sets, "default"),
  ];
  for (const look of LOOKS.filter((name) => name !== "default")) {
    out.push("", `[look.${look}.colours]  # look/${look}`, ...palette(sets, look));
  }
  for (const [role, slots] of Object.entries(ROLE_SLOTS)) {
    out.push("", `[role.${role}]  # type.slide.${role}`, ...typography(tokens, `type.slide.${role}`, `size.slide.${role}`), ...slots, ...(role === "code" ? codePanel(tokens, "slide") : []));
  }

  const footer = tokens.value("type.slide.footer") as { fontFamily?: string[]; fontWeight?: string };
  out.push(
    "",
    "[footer]  # type.slide.footer",
    `font = "${footer.fontFamily?.[0] ?? ""}"`,
    `weight = ${Number(footer.fontWeight)}`,
    `size = ${tokens.number("size.slide.footer.1")}`,
    'colour = "muted"',
    'rule = "rule"',
    'mark = "backgrounds/deck-mark.svg"',
  );

  // The layouts' own boxes: every `type.slide.override.<layout>.<box>` token, in the order Penpot has them.
  const overrides = [...(sets.get("type")?.keys() ?? [])].filter((name) => name.startsWith("type.slide.override."));
  for (const name of overrides) {
    const [layout, box] = name.slice("type.slide.override.".length).split(".");
    if (layout === undefined || box === undefined) continue;
    const slot = BOX_SLOTS[box];
    out.push("", `[layout.${layout}.box.${box}]  # ${name}`, ...typography(tokens, name, `size.slide.override.${layout}.${box}`), ...(slot === undefined ? [] : [`colour = "${slot}"`]));
  }

  const x = tokens.number("slide.safe.x");
  out.push(
    "",
    "[set.presentation]  # slide.safe.*, slide.gap",
    `safe-area = { top = ${tokens.number("slide.safe.top")}, right = ${x}, bottom = ${tokens.number("slide.safe.bottom")}, left = ${x} }`,
    `gap = ${tokens.number("slide.gap")}`,
  );
  for (const set of OTHER_SETS) out.push(...setBlock(sets, tokens, set));
  out.push(END);
  return out.join("\n");
}

/**
 * The theme file's text with its generated part replaced by `block`. The file must already have
 * both marker lines, so that where the part goes is the author's choice: TOML wants its plain keys
 * before any table, so the part cannot simply go at the end.
 */
export function replaceBlock(file: string, block: string): string {
  const start = file.indexOf(BEGIN);
  const endAt = file.indexOf(END);
  if (start === -1 || endAt === -1 || endAt < start) {
    throw new Error(`The theme file needs the two marker lines, "${BEGIN}" and "${END}", around the part pnpm theme writes.`);
  }
  const lineEnd = file.indexOf("\n", endAt);
  return file.slice(0, start) + block + (lineEnd === -1 ? "" : file.slice(lineEnd));
}
