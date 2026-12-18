// The mistakes in a page that are shown on their lines while the author writes it (issue 31;
// docs/file-formats.md, section 8, "On the line"). None of them stops the page being drawn: each
// is a warning, and the page is drawn as well as it can be, so the author sees both the slide and
// what is wrong with it.
//
//   - anything in the front matter but `type` and `build`, or a
//     `build` that is not true or false                              (from resolvePage)
//   - a page type the theme does not have, or whose layout is
//     missing from the layout set in use: the page cannot be seen
//     in that set                                                    (from resolvePage)
//   - a page type that cannot be chosen, because its layout is
//     missing from another of the theme's sets (compatibility.ts)
//   - a box the page's layout does not have: its content is not shown
//   - a box the layout marks `required` that the page leaves empty
//   - a second title: only the first `#` heading is the title
//   - what stops the page being read as written: front matter that
//     is not valid, a `:::` box never closed                         (from readPage)
//   - a picture linked from the web, which is never shown, and a video
//     on the web in a deck that does not allow streaming
//   - a video or sound file of a kind that does not play, or (when
//     the server says which files there are) one that is missing
//   - a demo named in `::: demo` that the deck's demos/ folder does
//     not have, or a name that could not be a demo's folder
//
// The page's layout comes from its page type, through the theme. A deck whose project has no
// theme file has no page types to look up; the caller then passes no theme, and a page's `type` is
// taken to be the name of a layout, with `title-body` when it names none.
import type { RootContent } from "mdast";
import type { Layout, Theme } from "./files.js";
import { DEMO_NAME, demosOf } from "./demo.js";
import { mediaFile, mediaKind, onTheWeb, unplayable } from "./media.js";
import type { Page } from "./page.js";
import { pageSettingProblems, resolvePage } from "./resolve.js";

export interface PageWarning {
  code:
    | "front-matter-invalid"
    | "box-not-closed"
    | "page-setting"
    | "unknown-page-type"
    | "unknown-set"
    | "layout-not-in-set"
    | "page-type-not-compatible"
    | "no-safe-area"
    | "unknown-box"
    | "empty-box"
    | "second-title"
    | "web-picture"
    | "web-video"
    | "media-cannot-play"
    | "media-missing"
    | "unknown-demo";
  message: string;
  /** The line in the page file. */
  line: number;
}

export interface CheckContext {
  /** The deck's theme; undefined until it exists, when a page's type is read as a layout's name. */
  theme?: Theme;
  /** The layout set in use. */
  set: string;
  /** That set's layouts, by name. */
  layouts: Record<string, Layout>;
  /**
   * The page types that cannot be chosen, with why: those whose layout is missing from one of the
   * theme's other sets (`checkCompatibility`). Without it, none is ruled out.
   */
  cannotChoose?: Record<string, string>;
  /**
   * The demos the deck has: each folder in its `demos/` holding a demo.toml. Without it, the names
   * in a page's `::: demo` box are not checked against anything.
   */
  demos?: readonly string[];
  /**
   * Whether a video or sound file a page names is there, by its address as written (relative to
   * the page's folder). Only the server can look at files; without it, nothing is said about
   * missing files.
   */
  mediaExists?: (url: string) => boolean;
  /** The deck allows its videos to stream from the web (`stream-videos = true` in deck.toml). */
  streamVideos?: boolean;
}

/**
 * Boxes every page may write whatever its layout, which are never drawn on a slide: speaker notes,
 * the presenter's cues (prompts only the presenter sees, shown with the notes in the presenter
 * view), and the demos the page shows in place of its slide while presenting. A layout may still
 * draw notes (the paper set's handouts do); no layout may draw cues (readLayout refuses a `cues`
 * box), and none draws demos.
 */
const ON_EVERY_LAYOUT = ["notes", "cues", "demo"];

/** The layout a page uses when there is no theme to look its page type up in. */
const WITHOUT_A_THEME = "title-body";

/** Every warning for a page, in the order of their lines. */
export function checkPage(page: Page, context: CheckContext): PageWarning[] {
  const warnings: PageWarning[] = [...page.problems];

  // The page type, and through it the layout.
  let layout: Layout | undefined;
  if (context.theme !== undefined) {
    const resolved = resolvePage(context.theme, context.set, page, context.layouts);
    warnings.push(...resolved.problems.map((problem) => ({ ...problem, line: problem.line ?? 1 })));
    if (resolved.value !== undefined) layout = context.layouts[resolved.value.layout];
    // A page type built on a layout another set lacks: the page shows in this set, but would be
    // missing from that one, so it is warned here too, where the author is looking. In the set
    // that lacks it, "cannot be seen in this set" above already says so.
    const reason = context.cannotChoose?.[resolved.value?.pageType ?? ""];
    if (reason !== undefined) {
      warnings.push({ code: "page-type-not-compatible", message: `${reason} Choose another page type until the layout is added.`, line: page.frontMatterLines.type ?? 1 });
    }
  } else {
    warnings.push(...pageSettingProblems(page));
    const name = page.type ?? WITHOUT_A_THEME;
    layout = context.layouts[name];
    // With no layouts at all (a deck outside a project), there is nothing to check a type against.
    if (layout === undefined && Object.keys(context.layouts).length > 0) {
      const known = Object.keys(context.layouts).sort().join(", ");
      warnings.push({
        code: "unknown-page-type",
        message: `There is no "${name}" layout, and the deck's theme does not exist yet to name page types. The layouts are ${known}.`,
        line: page.frontMatterLines.type ?? 1,
      });
    }
  }

  // A second title: only the first `#` heading is the title; any other is drawn as a heading.
  for (const item of page.body) {
    const node = item.content[0];
    if (item.kind === "heading" && node?.type === "heading" && node.depth === 1) {
      warnings.push({
        code: "second-title",
        message: "A page has one title, its first `#` heading. This one is drawn as a heading in the text; use `##` for that, or start a new page.",
        line: item.line,
      });
    }
  }

  if (layout !== undefined) {
    const boxes = Object.values(layout.boxes);
    const names = boxes.map((box) => box.name);
    // Boxes the page writes that its layout does not have. Notes, cues and demos are on every layout.
    for (const box of Object.values(page.boxes)) {
      if (ON_EVERY_LAYOUT.includes(box.name) || names.includes(box.name)) continue;
      const others = names.filter((name) => name !== "title" && !boxes.find((each) => each.name === name)?.flows);
      warnings.push({
        code: "unknown-box",
        message:
          `The ${layout.name} layout has no \`${box.name}\` box, so what is in it is not shown.` +
          (others.length === 0 ? " Its only boxes are the title and the text." : ` Its other boxes are ${others.map((name) => `\`${name}\``).join(", ")}.`),
        line: box.line,
      });
    }
    // Boxes the layout says must be filled.
    for (const box of boxes) {
      if (!box.required) continue;
      const empty =
        box.role === "title" && !box.flows
          ? page.title === undefined
          : box.flows
            ? page.body.every((item) => item.kind === "break")
            : (page.boxes[box.name]?.items.length ?? 0) === 0;
      if (!empty) continue;
      const how = box.role === "title" && !box.flows ? "a `#` heading" : box.flows ? "some text" : `a \`::: ${box.name}\` box`;
      warnings.push({
        code: "empty-box",
        message: `The ${layout.name} layout needs its \`${box.name}\` filled: give the page ${how}.`,
        line: page.boxes[box.name]?.line ?? 1,
      });
    }
  }

  warnings.push(...webPictures(page, context.streamVideos === true));
  warnings.push(...mediaProblems(page, context.mediaExists));
  warnings.push(...unknownDemos(page, context.demos));
  return warnings.sort((a, b) => a.line - b.line);
}

/** Every markdown node the page draws on its slide, nested ones included: not its notes, cues or demos. */
function drawnNodes(page: Page): RootContent[] {
  const items = [...page.body, ...Object.values(page.boxes).filter((box) => !ON_EVERY_LAYOUT.includes(box.name)).flatMap((box) => box.items)];
  const nodes: RootContent[] = [];
  const gather = (node: RootContent): void => {
    nodes.push(node);
    if ("children" in node) for (const child of node.children as RootContent[]) gather(child);
  };
  for (const node of [...(page.title?.content ?? []), ...items.flatMap((item) => item.content)]) gather(node);
  return nodes;
}

/**
 * Every picture the page links from the web (an `http`, `https` or `//` address), each on its
 * line. Such a picture is never shown: presenting must not need the network, so burfdeck never
 * fetches anything (CLAUDE.md, the four rules), and a picture that loaded at a desk would be a
 * blank space in a lecture hall with no network. Warning while the page is written is what turns
 * that surprise into a file saved in the deck's folder.
 *
 * Speaker notes are left alone: nothing in them is drawn on a slide. A picture written by
 * reference (`![chart][1]`, with `[1]: …` elsewhere in its part) is covered too: the page reader
 * has already turned it into an ordinary picture with its definition's address (issue 107).
 */
function webPictures(page: Page, streamVideos: boolean): PageWarning[] {
  const warnings: PageWarning[] = [];
  for (const node of drawnNodes(page)) {
    if (node.type !== "image" || !onTheWeb(node.url)) continue;
    const { url } = node;
    if (mediaKind(url) === "video") {
      // A video on the web plays in a deck that says its videos may stream; it is the author's
      // choice to need the network in the room, as a demo's is (summary, section 11).
      if (!streamVideos) {
        warnings.push({
          code: "web-video",
          message: `This video is on the web (${url}), so it plays only in a deck that allows streaming. Add \`stream-videos = true\` to deck.toml to play it from the web while presenting, which needs the network in the room; or save the video in the deck's folder and link that file.`,
          line: node.position?.start.line ?? 1,
        });
      }
      continue;
    }
    warnings.push({
      code: "web-picture",
      message: `This picture is linked from the web (${url}), so it is never shown: burfdeck never uses the network, so that a deck looks the same with it off. Save the picture in the deck's folder and link that file.`,
      line: node.position?.start.line ?? 1,
    });
  }
  return warnings;
}

/**
 * Each video or sound file the page names that will not play: a kind Electron's Chromium does not
 * play (a QuickTime .mov, say), or a file that is not there. Either would be a still, blank box in
 * front of the room, found out only when → did nothing. A file from the web is the web-picture
 * warning's, said once.
 */
function mediaProblems(page: Page, exists: ((url: string) => boolean) | undefined): PageWarning[] {
  const warnings: PageWarning[] = [];
  for (const node of drawnNodes(page)) {
    if (node.type !== "image" || onTheWeb(node.url)) continue;
    const line = node.position?.start.line ?? 1;
    const kind = unplayable(node.url);
    if (kind !== undefined) {
      warnings.push({
        code: "media-cannot-play",
        message: `burfdeck cannot play ${mediaFile(node.url)}, a ${kind}: it plays MP4 and WebM video, and MP3, M4A, Ogg, Opus, WAV and FLAC sound. Convert it, such as with \`ffmpeg -i ${mediaFile(node.url)} ${mediaFile(node.url).replace(/\.[^.]+$/, ".mp4")}\`.`,
        line,
      });
      continue;
    }
    const media = mediaKind(node.url);
    if (media !== undefined && exists !== undefined && !exists(node.url)) {
      warnings.push({
        code: "media-missing",
        message: `There is no ${media === "video" ? "video" : "sound"} file ${mediaFile(node.url)}: its address is from the page's own folder, so a file in the deck's media/ folder is \`../media/…\`.`,
        line,
      });
    }
  }
  return warnings;
}

/**
 * Each name in the page's `::: demo` box that is not one of the deck's demos, on its line. Without
 * the warning, D on that slide while presenting would do nothing, and the author would find out in
 * front of the room. A name that could not be a folder's (spaces, capitals) is said to be so,
 * rather than looked for.
 */
function unknownDemos(page: Page, demos: readonly string[] | undefined): PageWarning[] {
  const warnings: PageWarning[] = [];
  for (const { name, line } of demosOf(page)) {
    if (!DEMO_NAME.test(name)) {
      warnings.push({ code: "unknown-demo", message: `"${name}" cannot be a demo: a demo is named after its folder in demos/, lower case, with words joined by hyphens, such as "osmosis-sim". Write one name a line.`, line });
    } else if (demos !== undefined && !demos.includes(name)) {
      const known = demos.length === 0 ? "The deck has no demos yet." : `Its demos are ${[...demos].sort().join(", ")}.`;
      warnings.push({ code: "unknown-demo", message: `The deck has no demo "${name}": make a folder demos/${name}/ with a Dockerfile and a demo.toml. ${known}`, line });
    }
  }
  return warnings;
}
