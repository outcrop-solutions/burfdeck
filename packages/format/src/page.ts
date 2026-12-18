// Reads one page: a markdown file in a deck's `pages/` folder.
//
// The page format is in docs/file-formats.md, section 7, and its five rules in
// docs/project-summary.md, section 9: the first `#` heading is the title; `::: name` to `:::`
// puts content in the box with that name; everything else goes to the box that flows; `---` on a
// line of its own forces a new screen; `::: notes` is speaker notes.
//
// What comes out is what the engine needs to split a page into screens: the body as a list of
// items, each a unit that is never cut in half, with enough about each one (its depth in a list,
// its parent bullet, whether it must stay with what follows) for the keep-together rules. Every
// item keeps the line it came from in the file, so a warning or the cursor in nvim can point at it.
//
// This runs in Node (the server) and in Chromium (the engine), so it must not use Node.
import type { Definition, Heading, Image, Link, List, ListItem, Nodes, Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { parse as parseYaml, YAMLParseError } from "yaml";

/** What a body or box item is. The engine draws each kind differently and never splits one. */
export type ItemKind =
  | "bullet" // one point in a list, without its sub-points (they are items of their own)
  | "paragraph"
  | "heading" // a heading other than the page's title
  | "table"
  | "code" // a fenced code block
  | "picture" // a paragraph holding nothing but one picture
  | "quote" // a `>` block quote
  | "break"; // `---` on a line of its own: start a new screen here

export interface Item {
  kind: ItemKind;
  /** The item's first and last line in the page file, counting from 1. */
  line: number;
  endLine: number;
  /** The markdown to draw. For a bullet, its own text only; its sub-bullets are separate items. */
  content: RootContent[];
  /** How deep in a list: 0 outside a list, 1 for a top-level bullet, 2 for a sub-bullet, … */
  depth: number;
  /** For a sub-bullet, the index (in the same list of items) of the bullet it sits under. */
  parent?: number;
  /** For a bullet in a numbered list, its number. */
  number?: number;
  /**
   * True when this item must not be the last thing on a screen: a heading, or a line that leads
   * straight into a list ("Three reasons:"). The split moves it to the next screen with what
   * follows, rather than leave it stranded at the bottom (keep-together rules, summary section 4).
   */
  keepWithNext: boolean;
}

export interface Box {
  name: string;
  /** The line of the box's first `::: name`. */
  line: number;
  /** The box's items. A box named twice in one page keeps both blocks' items, in order. */
  items: Item[];
}

export interface Title {
  /**
   * The title as plain text on one line, for the app, the search and the assistant. A title
   * written over two lines (a `#` line ending in `\`) has a space where it breaks.
   */
  text: string;
  /**
   * The title's markdown, which may have emphasis or code in it, and a line break (`break`) where
   * a title written over two lines breaks.
   */
  content: PhrasingContent[];
  /** The `#` line, also for a title written over two lines. */
  line: number;
}

/**
 * Something that stops the page being read the way the author wrote it. Only these two: every
 * other mistake (an unknown box, a second title, settings a page may not have) still leaves a
 * readable page, and is the checks' job (issue 31).
 */
export interface Problem {
  code: "front-matter-invalid" | "box-not-closed";
  message: string;
  line: number;
}

export interface Page {
  /** The page type named in the front matter, if there is one and it is text. */
  type?: string;
  /**
   * Whether the page's bullets come in one at a time while presenting (`build: true` in the front
   * matter), each top-level bullet with its sub-bullets. Only presenting uses it: the page is
   * fitted and split with every bullet showing, and every other view shows them all.
   */
  build?: boolean;
  /** Everything in the front matter, as read, so the checks can warn about fields that are not `type`. */
  frontMatter: Record<string, unknown>;
  /** The line in the file each front matter field starts on, so a warning about one points at it. */
  frontMatterLines: Record<string, number>;
  /** The first `#` heading outside a box. A page may have none; the checks warn about that. */
  title?: Title;
  /** Everything outside a box, apart from the title: the content of the box that flows. */
  body: Item[];
  /** Each named box's content. Speaker notes are the box named `notes`. */
  boxes: Record<string, Box>;
  problems: Problem[];
}

// A box opens with three or more colons and a name, on a line of its own; Pandoc and Quarto write
// a space before the name and so does burfdeck, but the space is optional. It closes with colons
// alone. Boxes do not nest. remark-directive was the plan, but it does not accept the space
// (checked 4 December 2026, version 4), so boxes are found here, line by line, and only the
// markdown inside each part goes to remark.
const BOX_OPEN = /^:{3,}\s*([A-Za-z][A-Za-z0-9-]*)\s*$/;
const BOX_CLOSE = /^:{3,}\s*$/;
// A fenced code block opens with three or more backticks or tildes. Inside one, `:::` and `---`
// are code, not boxes or breaks.
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

const markdown = unified().use(remarkParse).use(remarkGfm);

/**
 * A box's markdown exactly as the author wrote it, for a program that shows the box somewhere
 * burfdeck does not draw: a phone used as a remote shows the page's `::: cues` and `::: notes`
 * this way. Empty when the page has no such box, or nothing in it.
 *
 * Why the written lines and not the parsed items turned back into markdown: turning markdown back
 * into text needs a second library that would write it its own way (a `*` bullet comes back as
 * `-`, a numbered list renumbered), so the author would see notes that are not quite theirs. Every
 * item already keeps its first and last line in the file, so the lines themselves are taken
 * instead. `text` must be the same text `page` was read from, or the lines will be the wrong ones.
 *
 * Items on lines next to each other stay together (a list's bullets and sub-bullets, a long
 * paragraph); anything further apart is separated by one blank line, which is how markdown tells
 * two paragraphs apart. A box named twice in a page gives both blocks, in order, the same way.
 */
export function boxMarkdown(page: Page, text: string, box: string): string {
  const items = page.boxes[box]?.items ?? [];
  if (items.length === 0) return "";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // Each item's lines, as stretches of the file, in order, with stretches that touch or overlap
  // joined into one. A bullet ends before its sub-bullets begin, so they touch rather than overlap.
  const stretches: { from: number; to: number }[] = [];
  for (const item of [...items].sort((a, b) => a.line - b.line)) {
    const last = stretches.at(-1);
    if (last !== undefined && item.line <= last.to + 1) last.to = Math.max(last.to, item.endLine);
    else stretches.push({ from: item.line, to: item.endLine });
  }
  return stretches.map(({ from, to }) => lines.slice(from - 1, to).join("\n")).join("\n\n");
}

/** A stretch of the page that is all outside a box, or all inside one. */
interface Part {
  box?: string;
  /** The file line of the part's first line, counting from 1. */
  startLine: number;
  lines: string[];
}

export function readPage(text: string): Page {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const problems: Problem[] = [];

  // ── The front matter: YAML between a `---` on the first line and the next `---`. ──
  let frontMatter: Record<string, unknown> = {};
  const frontMatterLines: Record<string, number> = {};
  let first = 0; // index of the first line after the front matter
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      first = end + 1;
      const yaml = lines.slice(1, end).join("\n");
      // A top-level field starts at the line's first character: `type: title-body`.
      lines.slice(1, end).forEach((line, index) => {
        const key = /^([^\s#:][^:]*?)\s*:/.exec(line)?.[1];
        if (key !== undefined && frontMatterLines[key] === undefined) frontMatterLines[key] = index + 2;
      });
      try {
        const parsed: unknown = parseYaml(yaml);
        if (parsed === null || parsed === undefined) {
          frontMatter = {};
        } else if (typeof parsed === "object" && !Array.isArray(parsed)) {
          frontMatter = parsed as Record<string, unknown>;
        } else {
          problems.push({
            code: "front-matter-invalid",
            message: "The front matter must be fields such as `type: title-body`.",
            line: 2,
          });
        }
      } catch (error) {
        // The YAML library counts lines from the start of the YAML; the YAML starts on line 2.
        const at = error instanceof YAMLParseError ? (error.linePos?.[0].line ?? 1) : 1;
        problems.push({
          code: "front-matter-invalid",
          message: `The front matter is not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : "unknown error"}`,
          line: at + 1,
        });
      }
    }
  }

  // ── Split the rest into parts: outside boxes, and inside each box. ──
  const parts: Part[] = [];
  let current: Part = { startLine: first + 1, lines: [] };
  let openedAt = 0; // the line of the open box's `::: name`
  let fence: string | undefined; // the open code fence's marker, while inside one
  for (let i = first; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fenceMatch = FENCE.exec(line);
    if (fence !== undefined) {
      // A fence closes with at least as many of the same character that opened it.
      if (fenceMatch?.[1] !== undefined && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = undefined;
      }
      current.lines.push(line);
      continue;
    }
    if (fenceMatch?.[1] !== undefined) {
      fence = fenceMatch[1];
      current.lines.push(line);
      continue;
    }
    const open = BOX_OPEN.exec(line);
    if (open?.[1] !== undefined) {
      if (current.box !== undefined) {
        // A box opening inside a box means the first was never closed: boxes do not nest.
        problems.push(notClosed(current.box, openedAt));
      }
      parts.push(current);
      current = { box: open[1], startLine: i + 2, lines: [] };
      openedAt = i + 1;
      continue;
    }
    if (BOX_CLOSE.test(line) && current.box !== undefined) {
      parts.push(current);
      current = { startLine: i + 2, lines: [] };
      continue;
    }
    current.lines.push(line);
  }
  if (current.box !== undefined) problems.push(notClosed(current.box, openedAt));
  parts.push(current);

  // ── Read each part's markdown into items. ──
  const page: Page = { frontMatter, frontMatterLines, body: [], boxes: {}, problems };
  if (typeof frontMatter.type === "string") page.type = frontMatter.type;
  if (frontMatter.build === true) page.build = true;

  for (const part of parts) {
    if (part.lines.every((line) => line.trim() === "")) {
      // An empty box is still a box the page wrote, so a warning about it can point at its line.
      if (part.box !== undefined) page.boxes[part.box] ??= { name: part.box, line: part.startLine - 1, items: [] };
      continue;
    }
    let root = parsePart(part.lines, part.startLine);

    if (part.box === undefined) {
      // Rule 1: the first `#` heading outside a box is the title, not part of the body.
      if (page.title === undefined) {
        const index = root.children.findIndex((node) => node.type === "heading" && node.depth === 1);
        const heading = root.children[index] as Heading | undefined;
        const broken = heading === undefined ? undefined : titleOverLines(heading, part);
        if (broken !== undefined) {
          page.title = broken.title;
          // The title's lines are read again as blank lines, so the line that carries the title
          // on is not also read as the body's first paragraph. Blank rather than removed, so
          // every item below keeps its own line in the file.
          root = parsePart(
            part.lines.map((line, at) => (at >= broken.from && at <= broken.to ? "" : line)),
            part.startLine,
          );
        } else if (heading !== undefined) {
          page.title = { text: plainText(heading.children), content: heading.children, line: startOf(heading) };
          root.children.splice(index, 1);
        }
      }
      // Rule 3: everything outside a box goes to the body, the box that flows.
      addItems(page.body, root.children);
    } else {
      // Rule 2: a box's content goes to the box with that name. Rule 5: notes are a box too.
      const box = (page.boxes[part.box] ??= { name: part.box, line: part.startLine - 1, items: [] });
      addItems(box.items, root.children);
    }
  }
  return page;
}

/** One part's markdown, read with every position counted in the file's own lines. */
function parsePart(lines: string[], startLine: number): Root {
  const root = markdown.parse(lines.join("\n"));
  shiftLines(root, startLine - 1);
  resolveReferences(root);
  return root;
}

// A level-1 `#` heading line, giving what follows the `#`.
const ATX_TITLE = /^ {0,3}#(?=[ \t]|$)[ \t]*(.*)$/;
// A line ending in a backslash that is not itself escaped: an odd number of them at the end,
// since `\\` is one backslash written as text.
const ENDS_IN_BREAK = /(?<!\\)(?:\\\\)*\\$/;

/**
 * A title written over more than one line: a `#` line ending in `\` carries the title on to the
 * next line, and the title breaks there. An author can then choose where a long title wraps
 * ("Breaking Down / the Work") instead of the browser choosing, which can leave one word on a line
 * of its own ("Breaking Down the / Work").
 *
 * Markdown cannot do this by itself. A `#` heading is one line, so its trailing backslash is drawn
 * as a backslash and the next line becomes the body's first paragraph. `<br>` would work in
 * markdown, but raw HTML in a page is never drawn (draw.ts, toFragment, says why), and letting one
 * tag through would be the first hole in that rule. So the title's lines are taken here: the `#`
 * line and each line after it, up to and including the first that does not end in `\`, stopping
 * at a blank line. Joined, they are read as a paragraph is, where a line ending in `\` is a line
 * break, so the title gets markdown's own line break, and its emphasis and code as usual.
 *
 * Only when the joined lines read as one paragraph. A next line that starts a list, a code block
 * or a table means the author did not write a title over two lines, and the page reads as it
 * always did: the backslash drawn, the next line in the body.
 *
 * Returns the title, and the first and last of the part's lines it takes (counting from 0 in the
 * part), or undefined for an ordinary one-line title. The title's `line` is still its `#` line,
 * which is where a warning about it points and where nvim is taken to show it.
 */
function titleOverLines(heading: Heading, part: Part): { title: Title; from: number; to: number } | undefined {
  const line = startOf(heading);
  const from = line - part.startLine;
  const first = ATX_TITLE.exec(part.lines[from] ?? "")?.[1]?.trimEnd();
  if (first === undefined || !ENDS_IN_BREAK.test(first)) return undefined;
  const lines = [first];
  let to = from;
  for (let at = from + 1; at < part.lines.length; at++) {
    const next = (part.lines[at] ?? "").trim();
    if (next === "") break;
    lines.push(next);
    to = at;
    if (!ENDS_IN_BREAK.test(next)) break;
  }
  if (to === from) return undefined;
  const read = markdown.parse(lines.join("\n"));
  const paragraph = read.children[0];
  if (read.children.length !== 1 || paragraph?.type !== "paragraph") return undefined;
  shiftLines(read, line - 1);
  return { title: { text: plainText(paragraph.children), content: paragraph.children, line }, from, to };
}

function notClosed(box: string, line: number): Problem {
  return { code: "box-not-closed", message: `The \`::: ${box}\` box is never closed with \`:::\`.`, line };
}

/** Turns a part's top-level markdown into items, appended to `items`. */
function addItems(items: Item[], nodes: RootContent[]): void {
  nodes.forEach((node, index) => {
    const next = nodes[index + 1];
    switch (node.type) {
      case "list":
        addBullets(items, node, 1, undefined);
        return;
      case "thematicBreak":
        // Rule 4: `---` on its own line starts a new screen.
        items.push(item("break", node, [], false));
        return;
      case "heading":
        if (isSetextBreak(node)) {
          // "Some text" directly above `---` is, in markdown, a heading. Authors writing burfdeck
          // pages mean a line of text and then a new screen, so it is read that way.
          items.push(item("paragraph", node, [{ type: "paragraph", children: node.children }], false));
          items.push({ ...item("break", node, [], false), line: node.position?.end.line ?? 0 });
          return;
        }
        // A heading must stay with what follows it, never end a screen alone.
        items.push(item("heading", node, [node], true));
        return;
      case "paragraph":
        if (isPicture(node)) {
          items.push(item("picture", node, [node], false));
          return;
        }
        // A paragraph that leads straight into a list stays with the list.
        items.push(item("paragraph", node, [node], next?.type === "list"));
        return;
      case "table":
        items.push(item("table", node, [node], false));
        return;
      case "code":
        items.push(item("code", node, [node], false));
        return;
      case "blockquote":
        items.push(item("quote", node, [node], false));
        return;
      case "definition":
      case "footnoteDefinition":
        // Link and footnote definitions draw nothing by themselves.
        return;
      default:
        items.push(item("paragraph", node, [node], false));
    }
  });
}

/**
 * Turns a list into one item per bullet, sub-bullets after their parent and pointing back at it.
 * A bullet's own content is everything in it but its nested lists, which become items of their
 * own, so the split can move a sub-bullet to the next screen while keeping its parent with it.
 */
function addBullets(items: Item[], list: List, depth: number, parent: number | undefined): void {
  list.children.forEach((listItem: ListItem, index) => {
    const own = listItem.children.filter((child) => child.type !== "list");
    const bullet = item("bullet", listItem, own, false);
    bullet.depth = depth;
    if (parent !== undefined) bullet.parent = parent;
    if (list.ordered === true) bullet.number = (list.start ?? 1) + index;
    const last = own.at(-1);
    if (last?.position !== undefined) bullet.endLine = last.position.end.line;
    items.push(bullet);
    const self = items.length - 1;
    for (const child of listItem.children) {
      if (child.type === "list") addBullets(items, child, depth + 1, self);
    }
  });
}

function item(kind: ItemKind, node: RootContent, content: RootContent[], keepWithNext: boolean): Item {
  return { kind, line: startOf(node), endLine: node.position?.end.line ?? startOf(node), content, depth: 0, keepWithNext };
}

function startOf(node: RootContent): number {
  return node.position?.start.line ?? 0;
}

/**
 * Turns every picture and link written by reference in one part of a page into an ordinary
 * picture or link (issue 107). `![chart][1]`, with `[1]: images/chart.png` elsewhere in the part,
 * becomes `![chart](images/chart.png)`, keeping its own alt text or words and its own line.
 *
 * The parser pairs a reference with its definition itself, but the pairing was then lost: the
 * definitions draw nothing, so they were dropped, and everything after the reader knows only
 * ordinary pictures and links. The engine drew the reference as its own text, the reader did not
 * see that a paragraph holding only such a picture is a picture, and the web-picture warning could
 * not see where it pointed. Resolving here, once, gives all three an ordinary picture.
 *
 * Definitions count only within the part they are in (the body, or one `:::` box), because each
 * part is parsed on its own. A reference whose definition is in another part is never read as a
 * reference at all, so it stays plain text, as markdown has it.
 */
function resolveReferences(root: Root): void {
  const definitions = new Map<string, Definition>();
  const collect = (node: Nodes): void => {
    // The first definition of a name wins, as in markdown.
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if ("children" in node) for (const child of node.children) collect(child);
  };
  collect(root);
  if (definitions.size === 0) return;
  const replace = (node: Nodes): void => {
    if (!("children" in node)) return;
    const children = node.children as Nodes[];
    children.forEach((child, index) => {
      if (child.type === "imageReference" || child.type === "linkReference") {
        const definition = definitions.get(child.identifier);
        if (definition === undefined) return;
        const common = { url: definition.url, ...(definition.title == null ? {} : { title: definition.title }), ...(child.position === undefined ? {} : { position: child.position }) };
        children[index] = child.type === "imageReference" ? ({ type: "image", alt: child.alt ?? "", ...common } satisfies Image) : ({ type: "link", children: child.children, ...common } satisfies Link);
      }
      replace(children[index] as Nodes);
    });
  };
  replace(root);
}

/** A paragraph holding one picture and nothing else but spaces. */
function isPicture(paragraph: Paragraph): boolean {
  const meaningful = paragraph.children.filter((child) => !(child.type === "text" && child.value.trim() === ""));
  return meaningful.length === 1 && meaningful[0]?.type === "image";
}

/** A level-2 heading written as text with `---` underneath, rather than with `##`. */
function isSetextBreak(heading: Heading): boolean {
  const { position } = heading;
  return heading.depth === 2 && position !== undefined && position.end.line > position.start.line;
}

/**
 * The plain text of some markdown, ignoring emphasis, links and the like, as one line. A line
 * break (in a title over two lines) is a space, and so is the end of a line inside the text, so a
 * title reads as one line wherever it is shown as text: the window's crumbs, the filmstrip, the
 * search, the presenter view, the assistant's answers. Without this, "Breaking Down" and "the
 * Work" would run together as "Breaking Downthe Work".
 */
function plainText(nodes: PhrasingContent[]): string {
  return phrasing(nodes).replace(/\s+/g, " ").trim();
}

function phrasing(nodes: PhrasingContent[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "inlineCode") return node.value;
      if (node.type === "break") return " ";
      if ("children" in node) return phrasing(node.children);
      return "";
    })
    .join("");
}

/**
 * Moves every position in a parsed part down by `offset` lines. Each part is parsed on its own, so
 * remark counts from the part's first line; shifting makes every line number the file's own,
 * which is what nvim shows and what a warning must point at.
 */
function shiftLines(root: Root, offset: number): void {
  const visit = (node: { position?: { start: { line: number }; end: { line: number } }; children?: unknown[] }): void => {
    if (node.position !== undefined) {
      node.position.start.line += offset;
      node.position.end.line += offset;
    }
    for (const child of node.children ?? []) visit(child as Parameters<typeof visit>[0]);
  };
  visit(root);
}
