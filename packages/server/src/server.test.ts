// The server, with the real measurer (Electron with no display) and real WebSocket connections,
// on a copy of the spill-test deck that the tests are free to change. A connection here plays the
// part of nvim or the window.
import { startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { ServerMessage } from "@burfdeck/desktop/protocol";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client, isFocus, isPage } from "./test-client.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");

let measurer: Measurer | undefined;
beforeAll(async () => {
  measurer = await startMeasurer();
}, 60_000);
afterAll(async () => {
  await measurer?.close();
});

let deck = "";
let server: Server | undefined;
const open: Client[] = [];
/** A connection to the server, closed after the test. */
const connect = async (options: { origin?: string } = {}): Promise<Client> => {
  if (server === undefined) throw new Error("No server.");
  const client = await Client.connect(server.url, options);
  open.push(client);
  return client;
};
beforeEach(async () => {
  deck = await mkdtemp(join(tmpdir(), "burfdeck-server-"));
  await cp(SPILL_TESTS, deck, { recursive: true });
  server = await startServer({ deck, port: 0, ...(measurer === undefined ? {} : { measurer }) });
});
afterEach(async () => {
  for (const client of open.splice(0)) client.close();
  await server?.close();
  await rm(deck, { recursive: true, force: true });
});

const fileOf = (page: string): string => join(deck, "pages", `${page}.md`);
// Where a test checks that nothing new is sent, it leaves out the deck message: the server sends
// that whenever a page's number of screens changes, including as it fits every page in the
// background after starting, which is no part of what those tests are about.

describe("the server", () => {
  it("sends the deck and the page on show to whoever connects", async () => {
    const client = await connect();
    expect(await client.next((message): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck")).toMatchObject({
      title: "Spill tests",
      pages: expect.arrayContaining(["one-long-list", "table-too-long"]) as unknown,
    });
    const page = await client.next(isPage("one-long-list"));
    expect(page.source).toBe("shown");
    expect(page.fit.screens).toHaveLength(2);
    expect(page.file).toBe(fileOf("one-long-list"));
  });

  it("sends each page with its fit report, as check_deck gives it, and how long the fit took", async () => {
    const client = await connect();
    const page = await client.next(isPage("one-long-list"));
    expect(page.report).toMatchObject({ page: "one-long-list", number: 1, screens: 2, verdict: "spilled" });
    expect(page.report.boxes.map((box) => box.box)).toEqual(["title", "body"]);
    expect(page.took).toBeGreaterThanOrEqual(0);
  });

  it("sends the deck's theme and each page's problems, and its status on connecting", async () => {
    const client = await connect();
    const deck = await client.next((message): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck");
    expect(deck.themeName).toBe("burfdeck");
    expect(deck.problems).toHaveLength(deck.pages.length);
    // The test's deck is a copy outside any repository: no git state.
    expect(await client.next((message): message is Extract<ServerMessage, { type: "status" }> => message.type === "status")).toEqual({ type: "status", assistants: 0 });
  });

  it("counts the assistants connected, and stops counting one that leaves", async () => {
    const window = await connect();
    const assistant = await connect();
    const isStatus = (count: number) => (message: ServerMessage): message is Extract<ServerMessage, { type: "status" }> => message.type === "status" && message.assistants === count;
    await window.next(isStatus(0));
    const from = window.messages.length;
    assistant.send({ type: "hello", client: "assistant" });
    await window.next(isStatus(1), from);
    const later = window.messages.length;
    assistant.close();
    await window.next(isStatus(0), later);
  });

  it("says a taken port is in use, rather than crashing, so the app can move to a free one (issue 195)", async () => {
    // A second deck asks for the port this test's server already holds, as opening a second deck
    // in the app does while the first holds 7330. The WebSocket library used to raise the error
    // again where nothing caught it, so the process died before saying "is in use".
    if (server === undefined) throw new Error("No server.");
    const second = startServer({ deck, port: server.port, ...(measurer === undefined ? {} : { measurer }) });
    await expect(second).rejects.toThrow(`Port ${server.port} is in use`);
    // The first server is untouched.
    const client = await connect();
    expect((await client.next(isPage("one-long-list"))).source).toBe("shown");
  });

  it("passes a click on a problem to nvim, as the file and the line to go to", async () => {
    const window = await connect();
    const nvim = await connect();
    await window.next(isPage());
    const from = nvim.messages.length;
    window.send({ type: "goto", page: "forced-break", line: 7 });
    expect(await nvim.next((message): message is Extract<ServerMessage, { type: "goto" }> => message.type === "goto", from)).toEqual({ type: "goto", file: fileOf("forced-break"), line: 7 });
  });

  it("takes nvim to the page a window shows, at its title, and not the window itself (issue 156)", async () => {
    const window = await connect();
    const nvim = await connect();
    await window.next(isPage());
    const isGoto = (message: ServerMessage): message is Extract<ServerMessage, { type: "goto" }> => message.type === "goto";
    // The window's arrow keys ask for the next page: nvim opens it, at its title.
    let from = nvim.messages.length;
    const windowFrom = window.messages.length;
    window.send({ type: "show", page: "forced-break" });
    expect(await nvim.next(isGoto, from)).toEqual({ type: "goto", file: fileOf("forced-break"), line: 1 });
    // A page whose title is below its front matter, as typed in nvim: its title's line.
    nvim.send({ type: "edit", file: fileOf("lead-ins"), text: "---\ntype: title-body\n---\n# Typed, not saved\n\n- One point\n" });
    await window.next(isPage("lead-ins"), windowFrom);
    from = nvim.messages.length;
    window.send({ type: "show", page: "lead-ins" });
    expect(await nvim.next(isGoto, from)).toEqual({ type: "goto", file: fileOf("lead-ins"), line: 4 });
    // Stepping back into a page's last screen: nvim goes to that screen's first line, so the
    // window, which follows nvim's cursor, stays on it. The page has two screens.
    from = nvim.messages.length;
    window.send({ type: "show", page: "parent-with-many-sub-bullets", screen: "last" });
    const last = await nvim.next(isGoto, from);
    expect(last.file).toBe(fileOf("parent-with-many-sub-bullets"));
    let at = window.messages.length;
    nvim.send({ type: "cursor", file: last.file, line: last.line });
    expect(await window.next(isFocus("parent-with-many-sub-bullets", 1), at)).toBeDefined();
    // It is that screen's first line: the line above is on the first screen.
    at = window.messages.length;
    nvim.send({ type: "cursor", file: last.file, line: last.line - 1 });
    expect(await window.next(isFocus("parent-with-many-sub-bullets", 0), at)).toBeDefined();
    // Moving on before a last screen's line is known: nvim ends on the page moved to.
    from = nvim.messages.length;
    window.send({ type: "show", page: "code-too-big", screen: "last" });
    window.send({ type: "show", page: "forced-break" });
    await nvim.next(isGoto, from);
    await new Promise((done) => setTimeout(done, 500));
    expect(nvim.messages.slice(from).filter(isGoto).at(-1)).toEqual({ type: "goto", file: fileOf("forced-break"), line: 1 });
    // The window that asked is never sent one: it already shows the page.
    expect(window.messages.slice(windowFrom).filter(isGoto)).toEqual([]);
  });

  it("leaves nvim on the line a window asks for straight after showing a page, as a thumbnail does", async () => {
    const window = await connect();
    const nvim = await connect();
    await window.next(isPage());
    const isGoto = (message: ServerMessage): message is Extract<ServerMessage, { type: "goto" }> => message.type === "goto";
    const settled = async (from: number): Promise<Extract<ServerMessage, { type: "goto" }> | undefined> => {
      await nvim.next(isGoto, from);
      await new Promise((done) => setTimeout(done, 500));
      return nvim.messages.slice(from).filter(isGoto).at(-1);
    };
    // Sent together, so the server may read both at once: the thumbnail's line wins over the title.
    let from = nvim.messages.length;
    window.send({ type: "show", page: "forced-break" });
    window.send({ type: "goto", page: "forced-break", line: 7 });
    expect(await settled(from)).toEqual({ type: "goto", file: fileOf("forced-break"), line: 7 });
    // And over a last screen's line, which waits for the page's fit.
    from = nvim.messages.length;
    window.send({ type: "show", page: "parent-with-many-sub-bullets", screen: "last" });
    window.send({ type: "goto", page: "parent-with-many-sub-bullets", line: 3 });
    expect(await settled(from)).toEqual({ type: "goto", file: fileOf("parent-with-many-sub-bullets"), line: 3 });
  });

  it("refits a page as it is typed, without it being saved", async () => {
    const client = await connect();
    await client.next(isPage());
    const text = "# Typed, not saved\n\n- One point\n";
    const from = client.messages.length;
    client.send({ type: "edit", file: fileOf("lead-ins"), text });
    const page = await client.next(isPage("lead-ins", text), from);
    expect(page).toMatchObject({ source: "typed", fit: { screens: [{ items: [0] }], bodySize: 35, titleSize: 64 } });
    // Nothing is written: the file is as it was.
    expect(await readFile(fileOf("lead-ins"), "utf8")).not.toBe(text);
  });

  it("sends nothing new when typed text is saved, and keeps the saved text", async () => {
    const client = await connect();
    await client.next(isPage());
    const text = "# Saved\n\n- Typed, then saved\n";
    client.send({ type: "edit", file: fileOf("lead-ins"), text });
    await client.next(isPage("lead-ins", text));
    const before = client.messages.length;
    await writeFile(fileOf("lead-ins"), text);
    await new Promise((done) => setTimeout(done, 300));
    expect(client.messages.slice(before).filter((message) => message.type !== "deck")).toEqual([]);
    // Throwing the typing away now changes nothing, so nothing is sent: the file holds the same text.
    client.send({ type: "revert", file: fileOf("lead-ins") });
    await new Promise((done) => setTimeout(done, 300));
    expect(client.messages.slice(before).filter((message) => message.type !== "deck")).toEqual([]);
    client.send({ type: "show", page: "lead-ins" });
    expect((await client.next(isPage("lead-ins"), before)).text).toBe(text);
  });

  it("refits and shows a page another program changes on disk", async () => {
    const client = await connect();
    await client.next(isPage("one-long-list"));
    const text = "# Changed by an assistant\n\n- Rewritten\n";
    const from = client.messages.length;
    await writeFile(fileOf("forced-break"), text);
    const page = await client.next(isPage("forced-break", text), from);
    expect(page.source).toBe("disk");
    expect(page.fit.screens).toHaveLength(1);
  });

  it("lets a change on disk replace unsaved typing in the same page", async () => {
    const client = await connect();
    await client.next(isPage());
    client.send({ type: "edit", file: fileOf("lead-ins"), text: "# Typed\n" });
    await client.next(isPage("lead-ins", "# Typed\n"));
    await writeFile(fileOf("lead-ins"), "# From disk\n");
    expect((await client.next(isPage("lead-ins", "# From disk\n"))).source).toBe("disk");
  });

  it("keeps unsaved typing when a file is rewritten with the same text", async () => {
    // Some programs rewrite a file without changing it. The file did not change, so the typing,
    // which is newer, stays.
    const client = await connect();
    await client.next(isPage());
    const saved = await readFile(fileOf("lead-ins"), "utf8");
    client.send({ type: "edit", file: fileOf("lead-ins"), text: "# Typed\n" });
    await client.next(isPage("lead-ins", "# Typed\n"));
    await writeFile(fileOf("lead-ins"), saved);
    await new Promise((done) => setTimeout(done, 300));
    client.send({ type: "show", page: "lead-ins" });
    const shown = client.messages.length;
    expect((await client.next(isPage("lead-ins"), shown)).text).toBe("# Typed\n");
  });

  it("goes back to the file when the nvim that typed a page disconnects", async () => {
    // nvim quit without saving: its typing exists nowhere any more, so the window must not keep
    // showing it.
    const window = await connect();
    await window.next(isPage());
    const editor = await connect();
    const saved = await readFile(fileOf("lead-ins"), "utf8");
    editor.send({ type: "edit", file: fileOf("lead-ins"), text: "# Typed, never saved\n" });
    await window.next(isPage("lead-ins", "# Typed, never saved\n"));
    editor.close();
    expect((await window.next(isPage("lead-ins", saved))).source).toBe("disk");
  });

  it("goes back to the file when typing is thrown away", async () => {
    const client = await connect();
    await client.next(isPage());
    const saved = await readFile(fileOf("lead-ins"), "utf8");
    client.send({ type: "edit", file: fileOf("lead-ins"), text: "# Typed\n" });
    await client.next(isPage("lead-ins", "# Typed\n"));
    client.send({ type: "revert", file: fileOf("lead-ins") });
    expect((await client.next(isPage("lead-ins", saved))).source).toBe("disk");
  });

  it("sends only the last text of a burst of typing", async () => {
    const client = await connect();
    await client.next(isPage());
    const from = client.messages.length;
    const texts = Array.from({ length: 8 }, (_, i) => `# Burst\n\n${Array.from({ length: i + 1 }, (_, j) => `- Point ${j}`).join("\n")}\n`);
    for (const text of texts) client.send({ type: "edit", file: fileOf("lead-ins"), text });
    await client.next(isPage("lead-ins", texts.at(-1)));
    await new Promise((done) => setTimeout(done, 200));
    const sent = client.messages.slice(from).filter(isPage("lead-ins")).map((message) => texts.indexOf(message.text));
    // Only the last: the eight edits arrive together, so the first fit is of the first text and
    // the rest wait; when that fit finishes the text has moved on, so it is not sent, and the next
    // fit is of the last text. Nothing in between is fitted or sent.
    expect(sent).toEqual([texts.length - 1]);
  });

  it("shows the page the window asks for", async () => {
    const client = await connect();
    await client.next(isPage("one-long-list"));
    client.send({ type: "show", page: "table-too-long" });
    expect((await client.next(isPage("table-too-long"))).source).toBe("shown");
  });

  it("sends the deck again when deck.toml changes", async () => {
    const client = await connect();
    await client.next(isPage());
    const from = client.messages.length;
    const toml = await readFile(join(deck, "deck.toml"), "utf8");
    await writeFile(join(deck, "deck.toml"), toml.replace(/title = ".*"/, 'title = "Renamed"'));
    // The deck is also sent again whenever a page's screen count changes, which can come first
    // and still carry the old title; so the test waits for the one with the new title.
    expect(await client.next((message): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck" && message.title === "Renamed", from)).toMatchObject({
      title: "Renamed",
    });
  });

  it("sends the deck's timing plan, naming a section without a name by its page's title", async () => {
    const client = await connect();
    await client.next(isPage());
    const from = client.messages.length;
    const toml = await readFile(join(deck, "deck.toml"), "utf8");
    const plan = ["", "[timing]", 'start = "19:00"', "[[timing.section]]", 'name = "Lists"', 'from = "one-long-list"', "minutes = 5", "[[timing.section]]", 'from = "sub-bullets-split"', "minutes = 7.5", ""];
    await writeFile(join(deck, "deck.toml"), toml + plan.join("\n"));
    const sent = await client.next((message): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck" && message.timing !== undefined, from);
    expect(sent.timing).toEqual({
      start: "19:00",
      sections: [
        { name: "Lists", from: "one-long-list", minutes: 5 },
        { name: "Spill test: sub-bullets that a split falls between", from: "sub-bullets-split", minutes: 7.5 },
      ],
    });
    expect(sent.timingProblems).toBeUndefined();
    expect(sent.deckProblems).toBeUndefined();
  });

  it("sends with the timing plan the pages that run a demo, and sends them again when a page's demo box changes", async () => {
    const client = await connect();
    await client.next(isPage());
    const from = client.messages.length;
    const toml = await readFile(join(deck, "deck.toml"), "utf8");
    const page = join(deck, "pages", "lead-ins.md");
    const text = await readFile(page, "utf8");
    const isDeckWith = (marks: number) => (message: ServerMessage): message is Extract<ServerMessage, { type: "deck" }> =>
      message.type === "deck" && message.timing !== undefined && (message.timing.marks?.length ?? 0) === marks;
    try {
      await writeFile(page, `${text}\n::: demo\nsim\n:::\n`);
      await writeFile(join(deck, "deck.toml"), toml + ["", "[[timing.section]]", 'from = "one-long-list"', "minutes = 5", ""].join("\n"));
      expect((await client.next(isDeckWith(1), from)).timing?.marks).toEqual([{ page: "lead-ins", kind: "demo", name: "sim" }]);
      // Taken out of the page while presenting: the marks follow, though the page's screens did not change.
      const later = client.messages.length;
      client.send({ type: "edit", file: page, text });
      expect((await client.next(isDeckWith(0), later)).timing?.marks).toBeUndefined();
    } finally {
      await writeFile(page, text);
      await writeFile(join(deck, "deck.toml"), toml);
    }
  });

  it("says what is wrong with a timing plan in the deck message and the report, and sends no plan", async () => {
    const client = await connect();
    await client.next(isPage());
    const from = client.messages.length;
    const toml = await readFile(join(deck, "deck.toml"), "utf8");
    const lines = toml.split("\n").length;
    await writeFile(join(deck, "deck.toml"), toml + ["[[timing.section]]", 'from = "no-such-page"', "minutes = 5", ""].join("\n"));
    const said = `deck.toml, line ${lines + 1}: Section 1 starts at page "no-such-page", which is not in \`pages\`.`;
    const sent = await client.next((message): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck" && message.deckProblems !== undefined, from);
    expect(sent.timing).toBeUndefined();
    expect(sent.timingProblems).toEqual([said]);
    expect(sent.deckProblems).toEqual([said]);
    client.send({ type: "report", id: 9 });
    const report = await client.next((message): message is Extract<ServerMessage, { type: "report" }> => message.type === "report" && message.id === 9, 0, 30_000);
    expect(report.problems).toEqual([said]);
  });

  it("answers a file that is not a page of the deck with an error", async () => {
    const client = await connect();
    client.send({ type: "edit", file: join(deck, "notes.md"), text: "# Not a page\n" });
    const error = await client.next((message): message is Extract<ServerMessage, { type: "error" }> => message.type === "error");
    expect(error.message).toMatch(/is not a page of this deck/);
  });

  it("refuses connections from web pages", async () => {
    await expect(connect({ origin: "https://example.com" })).rejects.toThrow(/401|Unexpected server response/);
  });

  it("shows the page the nvim cursor moves into, and the screen it is on", async () => {
    // The page with one point and too many sub-points: two screens. Its last line is on the second.
    const client = await connect();
    await client.next(isPage("one-long-list"));
    const lines = (await readFile(fileOf("parent-with-many-sub-bullets"), "utf8")).trimEnd().split("\n").length;
    const from = client.messages.length;
    client.send({ type: "cursor", file: fileOf("parent-with-many-sub-bullets"), line: lines });
    const page = await client.next(isPage("parent-with-many-sub-bullets"), from);
    expect(page.fit.screens).toHaveLength(2);
    expect(await client.next(isFocus("parent-with-many-sub-bullets", 1), from)).toBeDefined();
    // Up to the title: the first screen.
    const before = client.messages.length;
    client.send({ type: "cursor", file: fileOf("parent-with-many-sub-bullets"), line: 1 });
    expect(await client.next(isFocus("parent-with-many-sub-bullets", 0), before)).toBeDefined();
    // Moving within the same screen sends nothing.
    const still = client.messages.length;
    client.send({ type: "cursor", file: fileOf("parent-with-many-sub-bullets"), line: 2 });
    await new Promise((done) => setTimeout(done, 200));
    expect(client.messages.slice(still).filter((message) => message.type !== "deck")).toEqual([]);
  });

  it("moves to another screen when typing pushes the cursor's line onto it", async () => {
    // Twenty-four points split twelve and twelve; the cursor on line 20 (point 18) is on the
    // second screen. Emptying the lines above it, without the cursor's line changing, leaves a page
    // that fits one screen, so the cursor is then on the first.
    const client = await connect();
    await client.next(isPage());
    const long = `# Typing\n\n${Array.from({ length: 24 }, (_, i) => `- Point ${i + 1}`).join("\n")}\n`;
    client.send({ type: "edit", file: fileOf("lead-ins"), text: long });
    client.send({ type: "cursor", file: fileOf("lead-ins"), line: 20 });
    const from = client.messages.length;
    expect(await client.next(isFocus("lead-ins", 1), 0)).toBeDefined();
    const short = `# Typing\n\n${Array.from({ length: 24 }, (_, i) => (i < 18 ? "" : `- Point ${i + 1}`)).join("\n")}\n`;
    client.send({ type: "edit", file: fileOf("lead-ins"), text: short });
    expect(await client.next(isFocus("lead-ins", 0), from)).toBeDefined();
  });

  it("tells a window that connects later which screen the cursor is on", async () => {
    const editor = await connect();
    await editor.next(isPage());
    const lines = (await readFile(fileOf("parent-with-many-sub-bullets"), "utf8")).trimEnd().split("\n").length;
    editor.send({ type: "cursor", file: fileOf("parent-with-many-sub-bullets"), line: lines });
    await editor.next(isFocus("parent-with-many-sub-bullets", 1));
    const window = await connect();
    expect((await window.next(isPage())).page).toBe("parent-with-many-sub-bullets");
    expect(await window.next(isFocus("parent-with-many-sub-bullets", 1))).toBeDefined();
  });

  it("sends a page's mistakes with it, each on its line", async () => {
    const client = await connect();
    await client.next(isPage());
    const text = "# The title\n\n- A point\n\n# A second title\n";
    client.send({ type: "edit", file: fileOf("lead-ins"), text });
    const page = await client.next(isPage("lead-ins", text));
    expect(page.checks).toMatchObject([{ code: "second-title", line: 5 }]);
  });

  it("sends every page's number of screens, so the footer can count screens across the deck", async () => {
    const client = await connect();
    type DeckMessage = Extract<ServerMessage, { type: "deck" }>;
    const counted = (message: ServerMessage): message is DeckMessage => message.type === "deck" && message.screens.every((count) => count > 0);
    const deckMessage = await client.next(counted, 0, 15_000);
    expect(deckMessage.screens).toHaveLength(deckMessage.pages.length);
    // The long list is two screens; the forced break is two.
    expect(deckMessage.screens[deckMessage.pages.indexOf("one-long-list")]).toBe(2);
    expect(deckMessage.screens[deckMessage.pages.indexOf("forced-break")]).toBe(2);
    // A page that gains a screen: the deck is sent again with its new count.
    const from = client.messages.length;
    const lead = deckMessage.pages.indexOf("lead-ins");
    const before = deckMessage.screens[lead] ?? 0;
    client.send({ type: "edit", file: fileOf("lead-ins"), text: `# Longer\n\n${Array.from({ length: 40 }, (_, i) => `- Point ${i + 1}`).join("\n")}\n` });
    const again = await client.next((message): message is DeckMessage => message.type === "deck" && (message.screens[lead] ?? 0) > before, from);
    expect(again.screens[lead]).toBeGreaterThan(before);
  });

  it("reports how every page of the deck fitted", async () => {
    const client = await connect();
    client.send({ type: "report", id: 7 });
    const report = await client.next((message): message is Extract<ServerMessage, { type: "report" }> => message.type === "report" && message.id === 7, 0, 30_000);
    expect(report.pages.map((page) => page.number)).toEqual(report.pages.map((_, index) => index + 1));
    const of = (name: string) => report.pages.find((page) => page.page === name);
    // Spilled onto a second screen; made two screens by a --- break, which is not spilling.
    expect(of("one-long-list")).toMatchObject({ screens: 2, breaks: 0, verdict: "spilled" });
    expect(of("forced-break")).toMatchObject({ screens: 2, breaks: 1 });
    expect(of("forced-break")?.verdict).not.toMatch(/spilled|too-long/);
    for (const page of report.pages) for (const full of page.fullness) expect(full).toBeLessThanOrEqual(1);
  });

  it("answers a report for a layout set the project does not have with an error", async () => {
    const client = await connect();
    client.send({ type: "report", id: 8, layoutSet: "paper" });
    const error = await client.next((message): message is Extract<ServerMessage, { type: "error" }> => message.type === "error");
    // This copy of the deck has no project folders around it, so no paper set either.
    expect(error.message).toBe("The project has no paper layout set: there is no layouts/paper/ folder with a set.toml in it.");
  });

  it("refits a typed change and sends it back within a tenth of a second", async () => {
    // The speed the live loop needs (issue 19): from a keystroke reaching the server to the new
    // screens leaving it. Twenty edits of a page that spills; the median must be under 100 ms.
    const client = await connect();
    await client.next(isPage());
    const base = await readFile(fileOf("one-long-list"), "utf8");
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const text = `${base}- Typed point ${"x".repeat(i)}\n`;
      const from = client.messages.length;
      const start = performance.now();
      client.send({ type: "edit", file: fileOf("one-long-list"), text });
      await client.next(isPage("one-long-list", text), from);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? Infinity;
    expect(median, `times: ${times.map((time) => time.toFixed(0)).join(", ")} ms`).toBeLessThan(100);
  });
});

describe("a deck inside a project with layouts", () => {
  // The sample project's layouts above a copy of the deck, as examples/ has them: the page checks
  // then know each page's layout (its type, until the theme exists).
  let project = "";
  let projectServer: Server | undefined;
  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), "burfdeck-project-"));
    await cp(join(SPILL_TESTS, "..", "layouts"), join(project, "layouts"), { recursive: true });
    await cp(SPILL_TESTS, join(project, "deck"), { recursive: true });
    projectServer = await startServer({ deck: join(project, "deck"), port: 0, ...(measurer === undefined ? {} : { measurer }) });
  }, 60_000);
  afterAll(async () => {
    await projectServer?.close();
    await rm(project, { recursive: true, force: true });
  });

  it("warns about a box the page's layout does not have, on its line", async () => {
    if (projectServer === undefined) throw new Error("No server.");
    const client = await Client.connect(projectServer.url);
    open.push(client);
    await client.next(isPage());
    const file = join(project, "deck", "pages", "lead-ins.md");
    const text = "---\ntype: text-image\n---\n# A title\n\n- A point\n\n::: figure\n![x](x.png)\n:::\n\n::: callout\nRead this\n:::\n";
    client.send({ type: "edit", file, text });
    const page = await client.next(isPage("lead-ins", text));
    expect(page.checks).toMatchObject([{ code: "unknown-box", line: 12 }]);
  });
});

describe("a deck whose theme or layouts change while it is served", () => {
  // A whole project, copied fresh for each test: the sample layouts and theme, and the spill-test
  // deck, whose pages all use the theme's default page type, title-body.
  let project = "";
  let projectServer: Server | undefined;
  const themeFile = (): string => join(project, "themes", "burfdeck", "theme.toml");
  const plain = 'title-body = { layout = "title-body" }';
  const dark = 'title-body = { layout = "title-body", look = "dark" }';
  type Reloaded = Extract<ServerMessage, { type: "reloaded" }>;
  const isReloaded = (message: ServerMessage): message is Reloaded => message.type === "reloaded";
  const isDeck = (message: ServerMessage): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck";
  /** A connection that has had the page on show, so what it is sent next is from the change. */
  const connected = async (): Promise<Client> => {
    if (projectServer === undefined) throw new Error("No server.");
    const client = await Client.connect(projectServer.url);
    open.push(client);
    await client.next(isPage("one-long-list"));
    return client;
  };
  /** Rewrites the theme file with `from` replaced by `to`. */
  const editTheme = async (from: string, to: string, file = themeFile()): Promise<void> => {
    const text = await readFile(file, "utf8");
    if (!text.includes(from)) throw new Error(`The theme has no "${from}".`);
    await writeFile(file, text.replace(from, to));
  };
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "burfdeck-reload-"));
    await cp(join(SPILL_TESTS, "..", "layouts"), join(project, "layouts"), { recursive: true });
    await cp(join(SPILL_TESTS, "..", "themes"), join(project, "themes"), { recursive: true });
    await cp(SPILL_TESTS, join(project, "deck"), { recursive: true });
    projectServer = await startServer({ deck: join(project, "deck"), port: 0, ...(measurer === undefined ? {} : { measurer }) });
  }, 60_000);
  afterEach(async () => {
    for (const client of open.splice(0)) client.close();
    await projectServer?.close();
    await rm(project, { recursive: true, force: true });
  });

  describe("the layout set on view (the window's switcher)", () => {
    type DeckMessage = Extract<ServerMessage, { type: "deck" }>;
    const inSet = (set: string, page?: string) => (message: ServerMessage): message is Extract<ServerMessage, { type: "page" }> =>
      message.type === "page" && message.report.layoutSet === set && (page === undefined || message.page === page);

    it("lists the sets the theme supports, and fits, counts and sends every page in the one chosen, and back", async () => {
      const client = await connected();
      const first = await client.next(isDeck);
      expect(first.sets).toEqual(["presentation", "paper", "phone"]);
      expect(first.set).toEqual({ name: "presentation", canvas: { width: 1920, height: 1080 } });
      const slideLayouts = first.layouts["title-body"];
      const onSlides = await client.next((message): message is DeckMessage => isDeck(message) && message.screens.every((count) => count > 0), 0, 30_000);

      let from = client.messages.length;
      client.send({ type: "view", layoutSet: "paper" });
      // The deck first, with the paper set's canvas and its layouts, then the page on show, then
      // every other page, each fitted on paper.
      const paperDeck = await client.next((message): message is DeckMessage => isDeck(message) && message.set.name === "paper", from);
      expect(paperDeck.set.canvas).toEqual({ width: 794, height: 1123 });
      expect(paperDeck.layouts["title-body"]).not.toBe(slideLayouts);
      expect(paperDeck.layouts["title-body"]).toContain("notes");
      const shown = await client.next(inSet("paper", "one-long-list"), from, 30_000);
      expect(shown.source).toBe("shown");
      for (const page of paperDeck.pages) {
        if (page !== "one-long-list") expect((await client.next(inSet("paper", page), from, 30_000)).source).toBe("fetched");
      }
      // The screen counts behind the footer's numbers are paper's, each page's as it fitted there.
      const counted = await client.next((message): message is DeckMessage => isDeck(message) && message.set.name === "paper" && message.screens.every((count) => count > 0), from, 30_000);
      const fetched = (page: string) => client.messages.slice(from).filter(inSet("paper", page)).at(-1);
      expect(counted.screens).toEqual(counted.pages.map((page) => fetched(page)?.fit.screens.length));
      // Nothing more is sent fitted on slides.
      expect(client.messages.slice(client.messages.indexOf(paperDeck)).filter(inSet("presentation"))).toEqual([]);

      // Typing follows the set too.
      from = client.messages.length;
      client.send({ type: "edit", file: join(project, "deck", "pages", "one-long-list.md"), text: "# Typed on paper\n\nOne line.\n" });
      expect((await client.next(inSet("paper", "one-long-list"), from)).source).toBe("typed");

      from = client.messages.length;
      client.send({ type: "view", layoutSet: "presentation" });
      expect((await client.next((message): message is DeckMessage => isDeck(message) && message.set.name === "presentation", from)).set.canvas).toEqual({ width: 1920, height: 1080 });
      expect((await client.next(inSet("presentation", "one-long-list"), from)).text).toBe("# Typed on paper\n\nOne line.\n");
      // Every page but the typed one was fitted on slides before, and is not measured again; its
      // screens are still counted, so the footer's numbers are right on switching back.
      const recounted = await client.next((message): message is DeckMessage => isDeck(message) && message.set.name === "presentation" && message.screens.every((count) => count > 0), from, 30_000);
      expect(recounted.screens).toEqual(onSlides.screens.map((count, index) => (onSlides.pages[index] === "one-long-list" ? 1 : count)));
    }, 60_000);

    it("on a set that stacks, measures each screen as a block, reports its share of a sheet, and numbers the slides; on no other", async () => {
      // The sample's paper set stacks (layouts/paper/set.toml).
      const client = await connected();
      const onSlides = await client.next((message): message is DeckMessage => isDeck(message) && message.screens.every((count) => count > 0), 0, 30_000);
      expect(onSlides.slides).toBeUndefined();
      let from = client.messages.length;
      client.send({ type: "view", layoutSet: "paper" });
      const paper = await client.next(inSet("paper", "one-long-list"), from, 30_000);
      expect(paper.fit.heights).toHaveLength(paper.fit.screens.length);
      for (const height of paper.fit.heights ?? []) expect(height).toBeGreaterThan(0);
      for (const height of paper.fit.heights ?? []) expect(height).toBeLessThanOrEqual(1123);
      // The share of a sheet: each block's height over the room inside the sheet's safe area
      // (1123 less 72 at the top and 96 at the foot).
      expect(paper.fit.sheetRoom).toBe(955);
      expect(paper.report.sheet).toEqual((paper.fit.heights ?? []).map((height) => Math.round(Math.min(height / 955, 1) * 100) / 100));
      // Every page's summary says how much of a sheet it takes, or that it is taller than a sheet.
      const verdicts = new Set<string>();
      for (const page of onSlides.pages) {
        const report = page === "one-long-list" ? paper.report : (await client.next(inSet("paper", page), from, 30_000)).report;
        verdicts.add(report.verdict);
        if (report.verdict === "fits") expect(report.summary).toMatch(/^Takes \d+%( and \d+%)* of a sheet\.$/);
        else if (report.verdict === "shrank") expect(report.summary).toMatch(/^Takes \d+%( and \d+%)* of a sheet, smaller: /);
        else expect(report.summary).toMatch(/^Taller than a whole sheet/);
      }
      expect(verdicts).toContain("fits");
      // The deck on paper carries each page's first slide number, counted from the slides' screens,
      // for the label above its block.
      const counted = await client.next((message): message is DeckMessage => isDeck(message) && message.set.name === "paper" && message.slides !== undefined, from, 30_000);
      const firsts = onSlides.screens.map((_, index) => 1 + onSlides.screens.slice(0, index).reduce((sum, count) => sum + count, 0));
      expect(counted.slides).toEqual(firsts);
      from = client.messages.length;
      client.send({ type: "view", layoutSet: "presentation" });
      const slide = await client.next(inSet("presentation", "one-long-list"), from, 30_000);
      expect(slide.fit.heights).toBeUndefined();
      expect(slide.report.sheet).toBeUndefined();
      expect(slide.report.summary).not.toContain("of a sheet");
      expect((await client.next((message): message is DeckMessage => isDeck(message) && message.set.name === "presentation", from)).slides).toBeUndefined();
    }, 60_000);

    it("refuses a set the theme does not support, and stays on the one on view", async () => {
      const client = await connected();
      client.send({ type: "view", layoutSet: "tablet" });
      const error = await client.next((message): message is Extract<ServerMessage, { type: "error" }> => message.type === "error");
      expect(error.message).toBe('The theme "burfdeck" does not support the tablet layout set; it supports presentation, paper, phone.');
      client.send({ type: "show", page: "forced-break" });
      expect((await client.next(isPage("forced-break"))).report.layoutSet).toBe("presentation");
    });

    it("offers only the sets the theme lists, and goes back to slides when the set on view is taken away", async () => {
      const client = await connected();
      await editTheme('sets = ["presentation", "paper", "phone"]', 'sets = ["presentation", "phone"]');
      await client.next((message): message is DeckMessage => isDeck(message) && message.sets.join() === "presentation,phone", 0, 15_000);
      let from = client.messages.length;
      client.send({ type: "view", layoutSet: "phone" });
      await client.next(inSet("phone", "one-long-list"), from, 30_000);
      from = client.messages.length;
      await editTheme('sets = ["presentation", "phone"]', 'sets = ["presentation"]');
      const back = await client.next((message): message is DeckMessage => isDeck(message) && message.sets.join() === "presentation", from, 15_000);
      expect(back.set.name).toBe("presentation");
      await client.next(inSet("presentation", "one-long-list"), from, 30_000);
    }, 60_000);
  });

  describe("exporting, for the window's Export dialog", () => {
    type Exported = Extract<ServerMessage, { type: "exported" }>;
    type ErrorMessage = Extract<ServerMessage, { type: "error" }>;
    const exported = (id: number) => (message: ServerMessage): message is Exported => message.type === "exported" && message.id === id;
    const failed = (id: number) => (message: ServerMessage): message is ErrorMessage => message.type === "error" && message.id === id;

    it("exports the saved pages as a PDF and pictures, and keeps its exports folder out of git without touching the author's files", async () => {
      const client = await connected();
      const exports = join(project, "deck", "exports");
      const pdf = join(exports, "spill-tests-paper.pdf");
      const png = join(exports, "spill-tests-paper");
      client.send({ type: "export", id: 1, layoutSet: "paper", pdf, png });
      const done = await client.next(exported(1), 0, 120_000);
      // The sample's paper set stacks, so the count is of sheets; one picture each, and the PDF.
      expect(done.sheets).toBeGreaterThan(0);
      expect(done.files).toHaveLength((done.sheets ?? 0) + 1);
      expect(done.files).toContain(pdf);
      expect((await readFile(pdf)).subarray(0, 5).toString()).toBe("%PDF-");
      expect((await readdir(png)).sort()[0]).toBe("sheet-01.png");
      // The folder hides itself and everything in it from git; nothing outside it was written.
      const ignore = join(exports, ".gitignore");
      expect((await readFile(ignore, "utf8")).split("\n")).toContain("*");
      expect(existsSync(join(project, ".gitignore"))).toBe(false);
      expect(existsSync(join(project, "deck", ".gitignore"))).toBe(false);
      // Written once: an author who changed it keeps their change.
      await writeFile(ignore, "*\n!keep.pdf\n");
      client.send({ type: "export", id: 2, layoutSet: "presentation", pdf: join(exports, "slides.pdf") });
      expect((await client.next(exported(2), 0, 120_000)).sheets).toBeUndefined();
      expect(await readFile(ignore, "utf8")).toBe("*\n!keep.pdf\n");
    }, 240_000);

    it("leaves a path outside the exports folder alone, and refuses what it cannot do, with the request's id", async () => {
      const client = await connected();
      const elsewhere = join(project, "handout");
      client.send({ type: "export", id: 3, layoutSet: "presentation", png: elsewhere });
      await client.next(exported(3), 0, 120_000);
      expect(existsSync(join(elsewhere, ".gitignore"))).toBe(false);
      expect(existsSync(join(project, "deck", "exports"))).toBe(false);
      client.send({ type: "export", id: 4, layoutSet: "tablet", pdf: join(project, "x.pdf") });
      expect((await client.next(failed(4))).message).toMatch(/does not support the tablet layout set/);
      client.send({ type: "export", id: 5, layoutSet: "presentation" });
      expect((await client.next(failed(5))).message).toBe("Nothing to export: choose a PDF, pictures, or both.");
      client.send({ type: "export", id: 6, layoutSet: "presentation", pdf: "handout.pdf" });
      expect((await client.next(failed(6))).message).toBe("handout.pdf is not a full path.");
    }, 180_000);

    it("says in the report which pages have changes typed in nvim and not saved, since an export leaves them out", async () => {
      const client = await connected();
      client.send({ type: "edit", file: join(project, "deck", "pages", "lead-ins.md"), text: "# Typed, not saved\n" });
      await client.next(isPage("lead-ins"));
      client.send({ type: "report", id: 7 });
      const report = await client.next((message): message is Extract<ServerMessage, { type: "report" }> => message.type === "report" && message.id === 7, 0, 60_000);
      expect(report.unsaved).toEqual(["lead-ins"]);
    }, 60_000);
  });

  it("refits every page when the theme is saved, without moving off the page on show", async () => {
    const client = await connected();
    const from = client.messages.length;
    await editTheme(plain, dark);
    const reloaded = await client.next(isReloaded, from, 20_000);
    expect(reloaded).toMatchObject({ pages: 8, layouts: 24, problems: [] });
    // The page on show is sent as shown, so the window redraws it where it is; the others as
    // fetched, for the filmstrip, without the window moving to them. All are in the dark look now.
    const after = client.messages.slice(from);
    const pages = after.filter((message) => message.type === "page");
    expect(pages.find((page) => page.page === "one-long-list")).toMatchObject({ source: "shown", fit: { look: "dark" } });
    expect(pages.filter((page) => page.page !== "one-long-list").map((page) => [page.source, page.fit.look])).toEqual(Array(7).fill(["fetched", "dark"]));
    // The window draws with the theme the deck message carries: the new one.
    expect(after.filter(isDeck).at(-1)?.theme?.text).toContain(dark);
  }, 30_000);

  it("keeps the last good theme while the theme file has a mistake in it, and says why", async () => {
    const client = await connected();
    let from = client.messages.length;
    await editTheme(plain, dark);
    await client.next(isReloaded, from, 20_000);
    // Half typed: the file no longer reads.
    from = client.messages.length;
    await editTheme(dark, 'title-body = { layout = "title-body", look = ');
    const broken = await client.next(isReloaded, from, 20_000);
    expect(broken.problems).toHaveLength(1);
    expect(broken.problems[0]).toContain("themes/burfdeck/theme.toml could not be read");
    // Still drawn, and checked, in the theme as it last read: the dark look, no unknown page type.
    const shown = await client.next(isPage("one-long-list"), from);
    expect(shown.fit.look).toBe("dark");
    expect(shown.checks).toEqual([]);
    expect(client.messages.slice(from).filter(isDeck).at(-1)?.theme?.text).toContain(dark);
    // Fixed: read again, and nothing to say.
    from = client.messages.length;
    await editTheme('title-body = { layout = "title-body", look = ', plain);
    expect((await client.next(isReloaded, from, 20_000)).problems).toEqual([]);
    expect((await client.next(isPage("one-long-list"), from)).fit.look).toBeUndefined();
  }, 60_000);

  it("draws in the other theme when deck.toml names another", async () => {
    // Another theme, the same as burfdeck's but with title-body in the dark look.
    await cp(join(project, "themes", "burfdeck"), join(project, "themes", "night"), { recursive: true });
    await editTheme('name = "burfdeck"', 'name = "night"', join(project, "themes", "night", "theme.toml"));
    await editTheme(plain, dark, join(project, "themes", "night", "theme.toml"));
    const client = await connected();
    const from = client.messages.length;
    const deckFile = join(project, "deck", "deck.toml");
    await writeFile(deckFile, (await readFile(deckFile, "utf8")).replace('theme = "burfdeck"', 'theme = "night"'));
    await client.next(isReloaded, from, 20_000);
    expect((await client.next(isPage("one-long-list"), from)).fit.look).toBe("dark");
    expect(client.messages.slice(from).filter(isDeck).at(-1)).toMatchObject({ themeName: "night", theme: { text: expect.stringContaining(dark) as unknown } });
    // From now on, a change to the theme it named before is not this deck's business.
    const later = client.messages.length;
    await editTheme(plain, dark);
    await new Promise((done) => setTimeout(done, 1000));
    expect(client.messages.slice(later).filter(isReloaded)).toEqual([]);
  }, 60_000);

  it("draws a deck in a theme built on another, and refits it when the parent theme is saved (issue 139)", async () => {
    // A sibling of burfdeck in a folder that holds nothing but its theme file: the same fonts,
    // drawings and sizes, a lime accent, and title-body in the dark look.
    const sibling = join(project, "themes", "lime");
    await mkdir(sibling);
    const siblingText = ['name = "lime"', 'extends = "burfdeck"', "", "[colours]", 'accent = "#A4D600"', "", "[page-types]", dark, ""].join("\n");
    await writeFile(join(sibling, "theme.toml"), siblingText);
    const client = await connected();
    let from = client.messages.length;
    const deckFile = join(project, "deck", "deck.toml");
    await writeFile(deckFile, (await readFile(deckFile, "utf8")).replace('theme = "burfdeck"', 'theme = "lime"'));
    expect((await client.next(isReloaded, from, 20_000)).problems).toEqual([]);
    expect((await client.next(isPage("one-long-list"), from)).fit.look).toBe("dark");
    const deckMessage = client.messages.slice(from).filter(isDeck).at(-1);
    expect(deckMessage).toMatchObject({ themeName: "lime", theme: { name: "lime", text: siblingText, parents: [{ name: "burfdeck", file: "themes/burfdeck/theme.toml" }] } });
    // Its fonts and drawings are the parent's files, found in the parent's folder. The measurer
    // fitted every page above, which it cannot do until every font the theme names has loaded, so
    // the fonts were loaded from there.
    const files = deckMessage?.theme?.files ?? {};
    expect(Object.keys(files).filter((path) => path.startsWith("fonts/")).length).toBeGreaterThan(0);
    // Every file but the sibling's own theme file, which is the one thing in its folder.
    expect(Object.entries(files).filter(([, url]) => !url.includes("/themes/burfdeck/"))).toEqual([["theme.toml", expect.stringContaining("/themes/lime/theme.toml") as unknown]]);
    expect(Object.keys(deckMessage?.theme?.svgs ?? {})).toContain("backgrounds/deck-mark.svg");
    // Ctrl K offers the parent's theme file after the sibling's.
    expect(deckMessage?.files?.filter((file) => file.kind === "theme").map((file) => file.path)).toEqual(["themes/lime/theme.toml", "themes/burfdeck/theme.toml"]);

    // Saving the parent refits the sibling's pages, with the parent's change in them.
    from = client.messages.length;
    await editTheme("sizes = [35, 30, 25]", "sizes = [36, 30, 25]");
    expect((await client.next(isReloaded, from, 20_000)).problems).toEqual([]);
    expect(client.messages.slice(from).filter(isDeck).at(-1)?.theme?.parents?.[0]?.text).toContain("sizes = [36, 30, 25]");

    // A parent the project does not have is said, on the sibling's extends line, and the last good
    // copy is drawn meanwhile.
    from = client.messages.length;
    await writeFile(join(sibling, "theme.toml"), siblingText.replace('extends = "burfdeck"', 'extends = "burfdek"'));
    const broken = await client.next(isReloaded, from, 20_000);
    expect(broken.problems).toEqual([expect.stringContaining('This theme builds on "burfdek", but the project has no theme "burfdek"') as unknown]);
    expect((await client.next(isPage("one-long-list"), from)).fit.look).toBe("dark");
  }, 60_000);

  it("reads a layout again when it is saved, keeping the last good copy of one with a mistake", async () => {
    const client = await connected();
    let from = client.messages.length;
    const layout = join(project, "layouts", "presentation", "title-body.toml");
    const saved = await readFile(layout, "utf8");
    await writeFile(layout, saved + "\n[[[\n");
    const broken = await client.next(isReloaded, from, 20_000);
    expect(broken).toMatchObject({ layouts: 24 });
    expect(broken.problems).toEqual([expect.stringContaining("layouts/presentation/title-body.toml could not be read") as unknown]);
    // The page is still drawn in title-body, as it last read.
    expect((await client.next(isPage("one-long-list"), from)).fit.layout).toBe("title-body");
    from = client.messages.length;
    await writeFile(layout, saved);
    expect((await client.next(isReloaded, from, 20_000)).problems).toEqual([]);
  }, 60_000);
});

describe("the sample lecture on paper and on a phone", () => {
  // The sample project as it is, around a copy of the lecture: the theme supports presentation,
  // paper and phone, and the project has all three sets, so every page can be checked and drawn as
  // an A4 sheet and as a phone's screen.
  let project = "";
  let projectServer: Server | undefined;
  const replyOf = <T extends ServerMessage["type"]>(type: T, id: number) => (message: ServerMessage): message is Extract<ServerMessage, { type: T }> =>
    message.type === type && "id" in message && message.id === id;
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "burfdeck-paper-"));
    await cp(join(SPILL_TESTS, "..", "layouts"), join(project, "layouts"), { recursive: true });
    await cp(join(SPILL_TESTS, "..", "themes"), join(project, "themes"), { recursive: true });
    await cp(join(SPILL_TESTS, "..", "mcp-lecture"), join(project, "deck"), { recursive: true });
    projectServer = await startServer({ deck: join(project, "deck"), port: 0, ...(measurer === undefined ? {} : { measurer }) });
  }, 60_000);
  afterEach(async () => {
    for (const client of open.splice(0)) client.close();
    await projectServer?.close();
    await rm(project, { recursive: true, force: true });
  });

  for (const [set, id] of [["paper", 1], ["phone", 4]] as const) {
    it(`shows every page in the ${set} set, with nothing it cannot show`, async () => {
      if (projectServer === undefined) throw new Error("No server.");
      const client = await Client.connect(projectServer.url);
      open.push(client);
      client.send({ type: "report", id, layoutSet: set });
      const report = await client.next(replyOf("report", id), 0, 120_000);
      // The project is compatible: the set has every layout the theme lists.
      expect(report.problems ?? []).toEqual([]);
      expect(report.pages).toHaveLength(35);
      expect(report.pages.every((page) => page.layoutSet === set)).toBe(true);
      // No page has a problem in this set that it does not have on slides: the same kind, on the
      // same line. (The words can differ: a box the layout lacks is reported with the layout's
      // other boxes, and paper's include notes.) The one exception is on the phone: the lecture's
      // JSON examples are too wide for a phone's column even at its smallest code size, so their
      // long lines wrap, and the author is told (issue 151). Before, they were cut off unreported.
      client.send({ type: "report", id: id + 1 });
      const slides = await client.next(replyOf("report", id + 1), 0, 120_000);
      const problemsOf = (pages: typeof report.pages) => pages.flatMap((page) => page.problems.map((problem) => `${page.page}:${problem.line} ${problem.code}`));
      const wrapped = ["conversation-1-what-can-you-do:3", "conversation-2-do-this-one:3", "the-answer-and-the-refusal:5", "the-answer-and-the-refusal:11"].map((at) => `${at} code-wrapped`);
      expect(problemsOf(report.pages).filter((problem) => !problemsOf(slides.pages).includes(problem))).toEqual(set === "phone" ? wrapped : []);
    }, 180_000);
  }

  it("draws a page with speaker notes as an A4 sheet", async () => {
    if (projectServer === undefined) throw new Error("No server.");
    const client = await Client.connect(projectServer.url);
    open.push(client);
    client.send({ type: "picture", id: 3, page: "demo", screen: 0, layoutSet: "paper" });
    const picture = await client.next(replyOf("picture", 3), 0, 60_000);
    const png = Buffer.from(picture.png, "base64");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([794, 1123]);
  }, 60_000);

  it("draws a page as a phone's screen", async () => {
    if (projectServer === undefined) throw new Error("No server.");
    const client = await Client.connect(projectServer.url);
    open.push(client);
    client.send({ type: "picture", id: 6, page: "demo", screen: 0, layoutSet: "phone" });
    const picture = await client.next(replyOf("picture", 6), 0, 60_000);
    const png = Buffer.from(picture.png, "base64");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844]);
  }, 60_000);
});

describe("a theme with a second layout set, paper, that lacks one of its layouts", () => {
  // A whole project, copied fresh for each test, as above: the sample's theme supports
  // presentation and paper, and its paper set is taken one layout short, full-image. So the project
  // is not compatible: full-image, and the page type built on it, cannot be used. One page,
  // forced-break, is changed to that page type, as a page written before the layout went missing
  // would be.
  let project = "";
  let projectServer: Server | undefined;
  type ErrorMessage = Extract<ServerMessage, { type: "error" }>;
  const isDeck = (message: ServerMessage): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck";
  const isError = (id: number) => (message: ServerMessage): message is ErrorMessage => message.type === "error" && message.id === id;
  const replyOf = <T extends ServerMessage["type"]>(type: T, id: number) => (message: ServerMessage): message is Extract<ServerMessage, { type: T }> =>
    message.type === type && "id" in message && message.id === id;
  const missing = "Not compatible: paper is missing full-image.";
  const connected = async (): Promise<Client> => {
    if (projectServer === undefined) throw new Error("No server.");
    const client = await Client.connect(projectServer.url);
    open.push(client);
    await client.next(isPage("one-long-list"));
    return client;
  };
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "burfdeck-sets-"));
    await cp(join(SPILL_TESTS, "..", "layouts"), join(project, "layouts"), { recursive: true });
    await cp(join(SPILL_TESTS, "..", "themes"), join(project, "themes"), { recursive: true });
    await cp(SPILL_TESTS, join(project, "deck"), { recursive: true });
    await rm(join(project, "layouts", "paper", "full-image.toml"));
    const page = join(project, "deck", "pages", "forced-break.md");
    await writeFile(page, "---\ntype: full-image\n---\n" + (await readFile(page, "utf8")));
    projectServer = await startServer({ deck: join(project, "deck"), port: 0, ...(measurer === undefined ? {} : { measurer }) });
  }, 60_000);
  afterEach(async () => {
    for (const client of open.splice(0)) client.close();
    await projectServer?.close();
    await rm(project, { recursive: true, force: true });
  });

  it("says the project is not compatible, in the deck message and the report", async () => {
    const client = await connected();
    const deck = await client.next(isDeck);
    expect(deck.projectProblems).toEqual([expect.stringContaining(missing) as unknown]);
    client.send({ type: "report", id: 1 });
    const report = await client.next(replyOf("report", 1), 0, 30_000);
    expect(report.problems).toEqual(deck.projectProblems);
    // The paper set's files are listed for Ctrl K as well, after the presentation set's.
    expect(deck.files.map((file) => file.path)).toContain("layouts/paper/title-body.toml");
    expect(deck.files.map((file) => file.path)).not.toContain("layouts/paper/full-image.toml");
  });

  it("leaves the page types built on the missing layout out of those that can be chosen, saying why", async () => {
    const client = await connected();
    client.send({ type: "page-types", id: 2 });
    const reply = await client.next(replyOf("page-types", 2), 0, 30_000);
    expect(reply.pageTypes.map((pageType) => pageType.name)).not.toContain("full-image");
    expect(reply.pageTypes.map((pageType) => pageType.name)).toContain("title-body");
    expect(reply.cannotChoose).toEqual([{ name: "full-image", reason: expect.stringContaining("missing from the paper layout set") as unknown }]);
  });

  it("warns on a page that still uses one, on its type line", async () => {
    const client = await connected();
    client.send({ type: "get", page: "forced-break" });
    const page = await client.next(isPage("forced-break"), 0, 30_000);
    expect(page.checks).toContainEqual(expect.objectContaining({ code: "page-type-not-compatible", line: 2 }));
  });

  it("fits and draws a page on the paper set's own canvas, and says a page that cannot be seen there cannot", async () => {
    const client = await connected();
    client.send({ type: "report", id: 3, layoutSet: "paper" });
    const report = await client.next(replyOf("report", 3), 0, 60_000);
    expect(report.pages).toHaveLength(8);
    const unseen = report.pages.find((page) => page.page === "forced-break");
    expect(JSON.stringify(unseen)).toContain("cannot be seen in the paper layout set");
    client.send({ type: "picture", id: 4, page: "one-long-list", screen: 0, layoutSet: "paper" });
    const picture = await client.next(replyOf("picture", 4), 0, 30_000);
    const png = Buffer.from(picture.png, "base64");
    // A PNG's width and height are the two numbers after its header's "IHDR".
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([794, 1123]);
    // Fitted for paper, not for slides: the same text is narrower on A4 and, since paper stacks
    // its pages, kept at its first size, so pages split in different places. A fit kept for one set
    // and handed out for another would give the slides' counts here.
    client.send({ type: "report", id: 6 });
    const slides = await client.next(replyOf("report", 6), 0, 60_000);
    const counts = (pages: { page: string; screens: number }[]): number[] => pages.map((page) => page.screens);
    expect(counts(report.pages)).not.toEqual(counts(slides.pages));
    // Split for paper, not for slides: as many sheets as the paper report says.
    expect(picture.screens).toBe(report.pages.find((page) => page.page === "one-long-list")?.screens);
  }, 60_000);

  it("refuses a set the project has no folder for, saying so", async () => {
    const themeFile = join(project, "themes", "burfdeck", "theme.toml");
    // The theme now names a tablet set too, which the project has no folder for.
    await writeFile(themeFile, (await readFile(themeFile, "utf8")).replace('sets = ["presentation", "paper", "phone"]', 'sets = ["presentation", "paper", "phone", "tablet"]') + "\n[set.tablet]\nsafe-area = { top = 24, right = 24, bottom = 24, left = 24 }\n");
    const client = await connected();
    await client.next((message): message is Extract<ServerMessage, { type: "reloaded" }> => message.type === "reloaded", 0, 20_000);
    client.send({ type: "report", id: 5, layoutSet: "tablet" });
    expect((await client.next(isError(5), 0, 30_000)).message).toBe("The project has no tablet layout set: there is no layouts/tablet/ folder with a set.toml in it.");
  }, 60_000);
});

describe("Ctrl K: the deck's files, opened in nvim, and a new page", () => {
  // A whole project, copied fresh for each test, as in the tests above. One connection plays the
  // window, which asks; the other plays nvim, which is told where to go.
  let project = "";
  let projectServer: Server | undefined;
  type ErrorMessage = Extract<ServerMessage, { type: "error" }>;
  const isError = (id?: number) => (message: ServerMessage): message is ErrorMessage => message.type === "error" && (id === undefined || message.id === id);
  const isGoto = (message: ServerMessage): message is Extract<ServerMessage, { type: "goto" }> => message.type === "goto";
  const isDeck = (message: ServerMessage): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck";
  const deckFile = (): string => join(project, "deck", "deck.toml");
  const pageFile = (page: string): string => join(project, "deck", "pages", `${page}.md`);
  const both = async (): Promise<{ window: Client; nvim: Client }> => {
    if (projectServer === undefined) throw new Error("No server.");
    const window = await Client.connect(projectServer.url);
    const nvim = await Client.connect(projectServer.url);
    open.push(window, nvim);
    await window.next(isPage("one-long-list"));
    await nvim.next(isPage("one-long-list"));
    return { window, nvim };
  };
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "burfdeck-ctrl-k-"));
    await cp(join(SPILL_TESTS, "..", "layouts"), join(project, "layouts"), { recursive: true });
    await cp(join(SPILL_TESTS, "..", "themes"), join(project, "themes"), { recursive: true });
    await cp(SPILL_TESTS, join(project, "deck"), { recursive: true });
    projectServer = await startServer({ deck: join(project, "deck"), port: 0, ...(measurer === undefined ? {} : { measurer }) });
  }, 60_000);
  afterEach(async () => {
    for (const client of open.splice(0)) client.close();
    await projectServer?.close();
    await rm(project, { recursive: true, force: true });
  });

  it("lists each page's title, and the deck file, the theme and the layouts, each by its path", async () => {
    const { window } = await both();
    const deck = await window.next(isDeck);
    expect(deck.titles[0]).toBe("Spill test: one long list");
    expect(deck.titles).toHaveLength(8);
    expect(deck.files.slice(0, 3)).toEqual([
      { path: "deck.toml", kind: "deck" },
      { path: "themes/burfdeck/theme.toml", kind: "theme" },
      { path: "layouts/presentation/code.toml", kind: "layout" },
    ]);
    // The eight layouts of each set: presentation, paper and phone.
    expect(deck.files).toHaveLength(26);
  });

  it("opens one of those files in nvim, the deck file on the page on show's line, and nothing else", async () => {
    const { window, nvim } = await both();
    let from = nvim.messages.length;
    window.send({ type: "open", path: "themes/burfdeck/theme.toml" });
    expect(await nvim.next(isGoto, from)).toEqual({ type: "goto", file: join(project, "themes", "burfdeck", "theme.toml"), line: 1 });
    from = nvim.messages.length;
    window.send({ type: "open", path: "deck.toml" });
    const onDeck = await nvim.next(isGoto, from);
    expect(onDeck.file).toBe(deckFile());
    expect((await readFile(deckFile(), "utf8")).split("\n")[onDeck.line - 1]).toContain('"one-long-list"');
    // A path not on the list is refused, and nvim is told nothing.
    from = nvim.messages.length;
    const asked = window.messages.length;
    window.send({ type: "open", path: "../../../etc/passwd" });
    expect((await window.next(isError(), asked)).message).toContain("is not one of this deck's files");
    expect(nvim.messages.slice(from).filter(isGoto)).toEqual([]);
  });

  it("adds a page after the page on show: its file, one line in deck.toml, shown, and nvim on its title", async () => {
    const { window, nvim } = await both();
    const deckBefore = await readFile(deckFile(), "utf8");
    const from = nvim.messages.length;
    window.send({ type: "new-page", id: 7, name: "osmosis", after: "lead-ins" });
    expect(await window.next((message): message is Extract<ServerMessage, { type: "created" }> => message.type === "created")).toEqual({ type: "created", id: 7, page: "osmosis" });
    expect(await readFile(pageFile("osmosis"), "utf8")).toBe("---\ntype: title-body\n---\n# Osmosis\n");
    const deckAfter = await readFile(deckFile(), "utf8");
    expect(deckAfter.split("\n").filter((line) => !deckBefore.split("\n").includes(line))).toEqual(['  "osmosis",']);
    expect(deckAfter).toContain('  "lead-ins",\n  "osmosis",\n');
    expect(window.messages.filter(isDeck).at(-1)?.pages.slice(4, 6)).toEqual(["lead-ins", "osmosis"]);
    expect((await window.next(isPage("osmosis"))).source).toBe("shown");
    expect(await nvim.next(isGoto, from)).toEqual({ type: "goto", file: pageFile("osmosis"), line: 4 });
  });

  it("refuses a name that cannot be a page's, or a page already listed, and writes nothing", async () => {
    const { window } = await both();
    const deckBefore = await readFile(deckFile(), "utf8");
    window.send({ type: "new-page", id: 1, name: "Cell membranes", after: "lead-ins" });
    window.send({ type: "new-page", id: 2, name: "lead-ins", after: "lead-ins" });
    expect((await window.next(isError(1))).message).toContain("lower case letters and digits");
    expect((await window.next(isError(2))).message).toBe('"lead-ins" is already a page of this deck.');
    expect(await readFile(deckFile(), "utf8")).toBe(deckBefore);
    await expect(readFile(pageFile("Cell membranes"), "utf8")).rejects.toThrow();
  });

  it("lists a draft that already has a file, without changing it", async () => {
    const { window, nvim } = await both();
    await writeFile(pageFile("draft"), "# My draft\n\n- Half an idea\n");
    const from = nvim.messages.length;
    window.send({ type: "new-page", id: 3, name: "draft" });
    await window.next((message): message is Extract<ServerMessage, { type: "created" }> => message.type === "created");
    expect(await readFile(pageFile("draft"), "utf8")).toBe("# My draft\n\n- Half an idea\n");
    expect(await readFile(deckFile(), "utf8")).toContain('  "table-too-long",\n  "draft",\n]');
    expect(await nvim.next(isGoto, from)).toEqual({ type: "goto", file: pageFile("draft"), line: 1 });
  });

  it("tells everyone which file nvim has entered: a page from the deck, the theme from the project", async () => {
    const { window, nvim } = await both();
    const isEditing = (message: ServerMessage): message is Extract<ServerMessage, { type: "editing" }> => message.type === "editing";
    nvim.send({ type: "buffer", file: join(project, "themes", "burfdeck", "theme.toml") });
    expect(await window.next(isEditing)).toEqual({ type: "editing", file: join(project, "themes", "burfdeck", "theme.toml"), path: "themes/burfdeck/theme.toml" });
    const from = window.messages.length;
    nvim.send({ type: "buffer", file: pageFile("lead-ins") });
    expect((await window.next(isEditing, from)).path).toBe("pages/lead-ins.md");
  });
});
