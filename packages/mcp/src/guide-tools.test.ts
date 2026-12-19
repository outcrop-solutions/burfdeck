// What the tools teach an assistant about writing a deck (issue 256): the instructions sent when it
// connects, read_guide, the guides as resources, and the new_deck and review_deck prompts. None of
// them needs a deck, so these tests connect an MCP client (the SDK's own) to tools whose deck is
// never asked: no burfdeck server or measurer is started. The same things served over HTTP, by the
// real app and over standard input, are tested in http.test.ts, app.test.ts and cli.test.ts.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeckConnection } from "./connection.js";
import { findSection, guideText, sectionName, splitGuide } from "./guides.js";
import { INSTRUCTIONS } from "./instructions.js";
import { createTools } from "./tools.js";

const DOCS = join(import.meta.dirname, "..", "..", "..", "docs");
const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");

let client: Client | undefined;
let connection: DeckConnection | undefined;
const connected = (): Client => {
  if (client === undefined) throw new Error("Not connected.");
  return client;
};

beforeAll(async () => {
  // A deck the guides never ask about: starting a server for it would be a mistake, so it fails.
  connection = new DeckConnection({ deck: SPILL_TESTS, port: 1, start: () => Promise.reject(new Error("The guides needed a deck.")) });
  const tools = createTools(connection);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await tools.connect(serverSide);
  client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
});
afterAll(async () => {
  await client?.close();
  await connection?.close();
});

const read = async (args: Record<string, unknown> = {}): Promise<CallToolResult> => (await connected().callTool({ name: "read_guide", arguments: args })) as CallToolResult;
const textIn = (result: CallToolResult): string =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");

describe("a guide split into sections", () => {
  it("starts a section at each ## heading, but not at one inside a code example", () => {
    const guide = splitGuide(["# Why?", "", "The opening.", "", "## First part", "One.", "", "```markdown", "## Not a heading", "```", "", "## The deck.toml file", "Two."].join("\n"));
    expect(guide.title).toBe("Why?");
    expect(guide.opening).toBe("The opening.");
    expect(guide.sections.map((section) => section.name)).toEqual(["first-part", "the-deck-toml-file"]);
    expect(guide.sections[0]?.text).toBe("## First part\nOne.\n\n```markdown\n## Not a heading\n```");
  });

  it("finds a section by its name, its heading in any case, or the unique start of its name", () => {
    const guide = splitGuide(guideText("authoring"));
    const named = (asked: string): string | undefined => {
      const found = findSection(guide, asked);
      return "name" in found ? found.name : undefined;
    };
    expect(named("when-a-page-spills")).toBe("when-a-page-spills");
    expect(named("When a Page Spills")).toBe("when-a-page-spills");
    expect(named("when a page")).toBe("when-a-page-spills");
    expect(named("boxes")).toBe("boxes");
    expect(named("nothing like it")).toBeUndefined();
    // file-formats.md numbers its sections, so a number finds one.
    const formats = splitGuide(guideText("file-formats"));
    const six = findSection(formats, "6");
    expect("name" in six ? six.heading : "").toBe("6. Deck files: `deck.toml`");
  });

  it("gives the authoring guide's sections, one for each subject it promises", () => {
    expect(splitGuide(guideText("authoring")).sections.map((section) => section.name)).toEqual([
      "from-nothing-to-a-deck",
      "the-deck-folder-and-deck-toml",
      "pages-and-page-types",
      "boxes",
      "cues-and-notes",
      "builds",
      "pictures-and-video",
      "live-demos",
      "the-timing-plan",
      "layout-sets",
      "reading-check-deck",
      "when-a-page-spills",
      "the-rules-that-are-never-broken",
    ]);
  });

  it("reads the guides from docs/ outside the app, word for word", () => {
    expect(guideText("authoring")).toBe(readFileSync(join(DOCS, "authoring.md"), "utf8"));
    expect(guideText("file-formats")).toBe(readFileSync(join(DOCS, "file-formats.md"), "utf8"));
  });

  it("names sections as read_guide takes them", () => {
    expect(sectionName("6. Deck files: `deck.toml`")).toBe("6-deck-files-deck-toml");
    expect(sectionName("Reading check_deck")).toBe("reading-check-deck");
  });
});

describe("the tools' guidance for an assistant", () => {
  it("tells an assistant the rules and the working loop when it connects", () => {
    const told = connected().getInstructions() ?? "";
    expect(told).toBe(INSTRUCTIONS);
    for (const said of ["only source of truth", "never write them into the markdown", "font, size, colour, position", "never from the web", "list_page_types", "check_deck", "render_slide", "read_guide"]) {
      expect(told).toContain(said);
    }
    // Short enough to read on every connection.
    expect(told.split(/\s+/).length).toBeLessThan(360);
  });

  it("offers read_guide beside the ten tools on a deck, read-only", async () => {
    const tools = (await connected().listTools()).tools;
    expect(tools).toHaveLength(11);
    expect(tools.find((tool) => tool.name === "read_guide")?.annotations?.readOnlyHint).toBe(true);
  });

  it("read_guide with no section gives the guide's opening and the list of its sections", async () => {
    const result = await read();
    expect(result.isError).toBeFalsy();
    const text = textIn(result);
    expect(text.split("\n")[0]).toBe("# How do I write a deck that burfdeck can fit?");
    expect(text).toContain("Three ideas carry everything else");
    expect(text).toContain("- when-a-page-spills: When a page spills");
    expect(text).toContain("- reading-check-deck: Reading check_deck");
    // The opening, not the whole guide.
    expect(text).not.toContain("## Boxes");
  });

  it("read_guide with a section gives that section alone", async () => {
    const text = textIn(await read({ section: "when-a-page-spills" }));
    expect(text.split("\n")[0]).toBe("## When a page spills");
    expect(text).toContain("Never write them into the markdown");
    expect(text).not.toContain("## The rules that are never broken");
  });

  it("read_guide reads the file-formats guide when asked, by a section's number", async () => {
    const text = textIn(await read({ guide: "file-formats", section: "9" }));
    expect(text.split("\n")[0]).toBe("## 9. Demos: `demo.toml`");
  });

  it("read_guide says which sections there are when asked for one the guide does not have", async () => {
    const result = await read({ section: "colours" });
    expect(result.isError).toBe(true);
    const text = textIn(result);
    expect(text.split("\n")[0]).toBe('The authoring guide has no section "colours". Its sections are:');
    expect(text).toContain("- boxes: Boxes");
  });

  it("offers each guide as a resource, whole, and each section by its name", async () => {
    const listed = (await connected().listResources()).resources.map((resource) => resource.uri);
    expect(listed).toContain("burfdeck://guide/authoring");
    expect(listed).toContain("burfdeck://guide/file-formats");
    expect(listed).toContain("burfdeck://guide/authoring/live-demos");
    expect(listed).toContain("burfdeck://guide/file-formats/7-pages");
    const whole = (await connected().readResource({ uri: "burfdeck://guide/authoring" })).contents[0];
    expect(whole?.mimeType).toBe("text/markdown");
    expect(whole && "text" in whole ? whole.text : "").toBe(guideText("authoring"));
    const part = (await connected().readResource({ uri: "burfdeck://guide/authoring/live-demos" })).contents[0];
    expect(part && "text" in part ? part.text.split("\n")[0] : "").toBe("## Live demos");
    await expect(connected().readResource({ uri: "burfdeck://guide/authoring/colours" })).rejects.toThrow(/no section "colours"/);
  });

  it("offers a prompt to start a new deck, with the steps for its topic, audience and length", async () => {
    const prompts = (await connected().listPrompts()).prompts;
    expect(prompts.map((prompt) => prompt.name).sort()).toEqual(["new_deck", "review_deck"]);
    const newDeck = prompts.find((prompt) => prompt.name === "new_deck");
    expect(newDeck?.arguments?.map((argument) => [argument.name, argument.required ?? false])).toEqual([
      ["topic", true],
      ["audience", false],
      ["minutes", false],
    ]);
    const got = await connected().getPrompt({ name: "new_deck", arguments: { topic: "life in a pond", audience: "first-year students", minutes: "20" } });
    const text = got.messages[0]?.content.type === "text" ? got.messages[0].content.text : "";
    expect(text.split("\n")[0]).toBe("Write a new burfdeck deck about life in a pond, for first-year students, 20 minutes long.");
    expect(text).toContain("about 10 to 20 pages");
    expect(text).toContain("list_page_types");
    expect(text).toContain("check_deck");
    expect(text).toContain("timing plan");
    expect(text).toContain("Do not commit");
    // Without a length, no pages are counted and no timing plan asked for.
    const short = await connected().getPrompt({ name: "new_deck", arguments: { topic: "ponds" } });
    const shortText = short.messages[0]?.content.type === "text" ? short.messages[0].content.text : "";
    expect(shortText.split("\n")[0]).toBe("Write a new burfdeck deck about ponds.");
    expect(shortText).not.toContain("timing plan");
  });

  it("offers a prompt to review the deck: spills, crowded pages, problems and missing notes", async () => {
    const got = await connected().getPrompt({ name: "review_deck", arguments: { layout_set: "paper" } });
    const text = got.messages[0]?.content.type === "text" ? got.messages[0].content.text : "";
    expect(text.split("\n")[0]).toBe("Review this burfdeck deck in the paper layout set, and fix what needs fixing by editing its files.");
    expect(text).toContain('Call check_deck with layout_set "paper".');
    expect(text).toContain("three or more screens");
    expect(text).toContain("::: notes");
    expect(text).toContain("when-a-page-spills");
  });
});
