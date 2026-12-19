// What the tools offer an assistant about writing a deck, rather than about one deck (issue 256):
//
// - `read_guide`, a tool that gives the authoring guide (or the file-formats guide) whole or one
//   section at a time. It is a tool because every assistant can call tools, while not every one
//   reads resources; and a section at a time, because the authoring guide is about 600 lines and
//   an assistant fixing one spilled page needs only "when-a-page-spills".
// - The same guides as MCP resources, whole (`burfdeck://guide/authoring`) and by section
//   (`burfdeck://guide/authoring/boxes`), for an assistant or a person that browses them.
// - Two prompts, `new_deck` and `review_deck`, which start the two most common jobs with the
//   steps written out, so an author need not explain the working loop each time.
//
// None of it needs a deck, so all of it works on the app's no-project screen too. None of it
// changes a file. The guides come from guides.ts, which says where their text is found.
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { findSection, GUIDE_NAMES, GUIDES, guideText, splitGuide, type GuideName } from "./guides.js";

/** A guide's address as a resource; with a section's name, that section's. */
const address = (guide: GuideName, section?: string): string => `burfdeck://guide/${guide}${section === undefined ? "" : `/${section}`}`;

/** A guide's sections, one a line, as read_guide lists them. */
function sectionList(guide: GuideName): string[] {
  return splitGuide(guideText(guide)).sections.map((section) => `- ${section.name}: ${section.heading}`);
}

/** What read_guide answers: the guide's opening and its sections, or one section. */
export function readGuide(guide: GuideName, section: string | undefined): CallToolResult {
  const split = splitGuide(guideText(guide));
  if (section === undefined || section.trim() === "") {
    const text = [
      `# ${split.title}`,
      "",
      split.opening,
      "",
      `The sections of the ${guide} guide. Ask for one with read_guide, section set to its name:`,
      ...sectionList(guide),
    ].join("\n");
    return { content: [{ type: "text", text }] };
  }
  const found = findSection(split, section);
  if ("name" in found) return { content: [{ type: "text", text: found.text }] };
  const why = found.candidates.length > 1 ? `"${section}" could be ${found.candidates.length} sections of the ${guide} guide; give one name in full.` : `The ${guide} guide has no section "${section}".`;
  return { isError: true, content: [{ type: "text", text: [`${why} Its sections are:`, ...sectionList(guide)].join("\n") }] };
}

/** Rough pages for a talk of `minutes`: one to two minutes a page, as the authoring guide's example does. */
function pagesFor(minutes: string | undefined): string {
  const given = Number(minutes);
  if (minutes === undefined || !Number.isFinite(given) || given <= 0) return "";
  const fewest = Math.max(1, Math.round(given / 2));
  const most = Math.max(fewest, Math.round(given));
  return ` For ${given} minutes, that is about ${fewest} to ${most} pages, title and section pages included.`;
}

/** The steps the new_deck prompt gives, for its arguments. */
export function newDeckSteps(topic: string, audience?: string, minutes?: string): string {
  const who = audience === undefined || audience.trim() === "" ? "" : `, for ${audience.trim()}`;
  const long = minutes === undefined || minutes.trim() === "" ? "" : `, ${minutes.trim()} minutes long`;
  return [
    `Write a new burfdeck deck about ${topic.trim()}${who}${long}.`,
    "",
    '1. Read the authoring guide\'s first section, read_guide with section "from-nothing-to-a-deck", and read other sections as you come to them.',
    "2. Find the project with list_decks: the folder holding layouts/ and themes/. If it is not clear where the deck should go, ask me.",
    `3. Plan the talk as a list of pages before writing any: a title page, one idea a page, and a section page between parts. Allow one to two minutes a page.${pagesFor(minutes)} Show me the plan if anything about it is a guess.`,
    "4. Make the deck's folder, with deck.toml listing the pages in order and a pages/ folder. Write the title page, then open the deck with open_deck so I can watch it grow.",
    "5. Call list_page_types, and write each page to its amounts: a page type in the front matter and nothing else, the words in the page's boxes, and what a speaker would say in ::: notes.",
    "6. Call check_deck. Cut or split every page on three or more screens, cut a page that spilled unless it is meant to be long, and fix every problem it gives by line. Check again until it is clean.",
    "7. Look with render_slide only at the pages check_deck flags, and any you are unsure of.",
    ...(minutes === undefined || minutes.trim() === ""
      ? []
      : [`8. Add a timing plan to deck.toml ([timing], read_guide section "the-timing-plan") whose sections add up to ${minutes.trim()} minutes.`]),
    "",
    "Then tell me what you made: the pages, what you were unsure of, and what check_deck says. Do not commit; I will.",
  ].join("\n");
}

/** The steps the review_deck prompt gives, in a layout set when one is named. */
export function reviewDeckSteps(layoutSet?: string): string {
  const set = layoutSet === undefined || layoutSet.trim() === "" ? undefined : layoutSet.trim();
  const inSet = set === undefined ? "" : ` in the ${set} layout set`;
  const argument = set === undefined ? "" : ` with layout_set "${set}"`;
  return [
    `Review this burfdeck deck${inSet}, and fix what needs fixing by editing its files.`,
    "",
    `1. Call check_deck${argument}.`,
    "2. Fix every problem it gives, by line.",
    '3. Every page on three or more screens (TOO LONG): cut it to its point, move the detail into ::: notes, or split it into two pages, each with its own file and its line in pages in deck.toml. A page that spilled onto two screens: the same, unless it is meant to be long. read_guide section "when-a-page-spills" says how.',
    '4. Pages at their smallest size ("size 3 of 3", the text box nearly full) are crowded: cut them too. Pages whose text box is under a third full may look empty: say so rather than padding them.',
    "5. Read every page's file, and write ::: notes for each page that has none: what a speaker would say, in sentences, since notes are printed on handouts.",
    `6. Call check_deck${argument} again. Look with render_slide only at the pages you changed or it still flags.`,
    "",
    "Then tell me what you changed, page by page, and what you left and why. Do not commit; I will.",
  ].join("\n");
}

/** Adds read_guide, the guides as resources, and the new_deck and review_deck prompts to `server`. */
export function addGuides(server: McpServer): void {
  server.registerTool(
    "read_guide",
    {
      title: "Read burfdeck's guide to writing a deck",
      description: [
        "The authoring guide: how to write a burfdeck deck that fits, a section at a time, so you read only what you need. Without `section`, the guide's opening and the list of its sections, from a deck made from nothing to boxes, notes and cues, builds, pictures and video, live demos and their mark steps, the timing plan, layout sets, reading check_deck, what to do when a page spills, and the rules.",
        'With `section`, that section. `guide: "file-formats"` reads the reference to every field of every file instead, in the same way.',
      ].join(" "),
      inputSchema: {
        section: z.string().optional().describe('A section\'s name, as the list gives it ("when-a-page-spills"), or its heading. Without it, the list.'),
        guide: z.enum(GUIDE_NAMES as [GuideName, ...GuideName[]]).optional().describe('"authoring" (how to write a deck) unless given, or "file-formats" (every field of every file).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ section, guide }) => {
      try {
        return readGuide(guide ?? "authoring", section);
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
      }
    },
  );

  for (const guide of GUIDE_NAMES) {
    server.registerResource(
      `${guide}-guide`,
      address(guide),
      { title: GUIDES[guide].title, description: GUIDES[guide].description, mimeType: "text/markdown" },
      (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: guideText(guide) }] }),
    );
  }

  server.registerResource(
    "guide-section",
    new ResourceTemplate("burfdeck://guide/{guide}/{section}", {
      list: () => ({
        resources: GUIDE_NAMES.flatMap((guide) =>
          splitGuide(guideText(guide)).sections.map((section) => ({ uri: address(guide, section.name), name: `${guide}/${section.name}`, title: section.heading, mimeType: "text/markdown" })),
        ),
      }),
      complete: {
        guide: () => GUIDE_NAMES,
        section: (_value, context) => {
          const guide = context?.arguments?.guide;
          const names = GUIDE_NAMES.includes(guide as GuideName) ? [guide as GuideName] : GUIDE_NAMES;
          return names.flatMap((each) => splitGuide(guideText(each)).sections.map((section) => section.name));
        },
      },
    }),
    { title: "One section of a burfdeck guide", description: "A section of the authoring or file-formats guide, by the name read_guide lists it under.", mimeType: "text/markdown" },
    (uri, variables) => {
      const guide = String(variables.guide);
      const name = String(variables.section);
      if (!GUIDE_NAMES.includes(guide as GuideName)) throw new Error(`There is no "${guide}" guide. The guides are ${GUIDE_NAMES.join(" and ")}.`);
      const section = splitGuide(guideText(guide as GuideName)).sections.find((each) => each.name === name);
      if (section === undefined) throw new Error(`The ${guide} guide has no section "${name}". read_guide lists them.`);
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: section.text }] };
    },
  );

  server.registerPrompt(
    "new_deck",
    {
      title: "Start a new deck",
      description: "Write a new burfdeck deck on a topic, from nothing to a deck that fits, step by step: plan the pages, write them to the theme's page types, check them, and stop before committing.",
      argsSchema: {
        topic: z.string().describe("What the talk is about."),
        audience: z.string().optional().describe("Who it is for, such as first-year students."),
        minutes: z.string().optional().describe("How long the talk is, in minutes."),
      },
    },
    ({ topic, audience, minutes }) => ({
      messages: [{ role: "user", content: { type: "text", text: newDeckSteps(topic, audience, minutes) } }],
    }),
  );

  server.registerPrompt(
    "review_deck",
    {
      title: "Review a deck",
      description: "Check every page of the deck the tools are on, and fix by editing its files: pages that spilled or are too full, every problem by line, and pages with no speaker notes.",
      argsSchema: {
        layout_set: z.string().optional().describe('The layout set to review in: "presentation" (slides) unless given, or another the theme supports, such as "paper".'),
      },
    },
    ({ layout_set }) => ({
      messages: [{ role: "user", content: { type: "text", text: reviewDeckSteps(layout_set) } }],
    }),
  );
}
