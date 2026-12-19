// The phone remote against a real deck server and real presenting windows (issue 230): a stand-in
// phone, over the stand-in transport, drives the deck through the remote's service and its link to
// the server, as a phone over Bluetooth would. What it checks is what only the server and the
// windows can show: that each command does what the same key does, and that every change reaches
// the phone without it asking. The service's own rules (allowing a phone, framing, the pointer's
// sequence) are tested without a server in apps/desktop/src/remote/.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { ServerMessage } from "@burfdeck/desktop/protocol";
import { DeckLink, PhoneFile, RemoteService, StandInTransport, type StandInPhone } from "@burfdeck/desktop/remote";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client } from "./test-client.js";

const PHONE = "4C:2E:5E:11:A0:3B";
const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let folder = "";
let deck = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let service: RemoteService | undefined;
let transport: StandInTransport | undefined;
let phone: StandInPhone | undefined;
let nvim: Client | undefined;
const windows: ElectronApplication[] = [];

const PAGES: Record<string, string> = {
  intro: `---
type: title-body
---
# Intro

- Why membranes matter

::: cues
- Ask who came by bus
:::

::: notes
Say **hello**.
:::
`,
  steps: `---
type: title-body
build: true
---
# Steps

- First
- Second
- Third
`,
  end: `---
type: title-body
---
# The end
`,
};

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "burfdeck-remote-"));
  deck = join(folder, "deck");
  await mkdir(join(deck, "pages"), { recursive: true });
  // Inside a copy of the sample project, whose burfdeck theme is changed to start the pointer amber
  // with a long trail, so a look the phone is sent from the theme cannot be burfdeck's defaults.
  await cp(join(EXAMPLES, "layouts"), join(folder, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(folder, "themes"), { recursive: true });
  const theme = join(folder, "themes", "burfdeck", "theme.toml");
  const themeText = await readFile(theme, "utf8");
  const amber = themeText.replace('pointer-colour = "red"', 'pointer-colour = "amber"').replace("pointer-trail = 500", "pointer-trail = 800");
  if (amber === themeText) throw new Error("The burfdeck theme's [marks] no longer read as this test expects.");
  await writeFile(theme, amber);
  await writeFile(
    join(deck, "deck.toml"),
    `title = "Cell biology 1"\ntheme = "burfdeck"\npages = ["intro", "steps", "end"]\n\n[timing]\n\n[[timing.section]]\nname = "Steps"\nfrom = "steps"\nminutes = 5\n`,
  );
  for (const [page, text] of Object.entries(PAGES)) await writeFile(join(deck, "pages", `${page}.md`), text);
  await mkdir(join(folder, "settings"));
  // The phone was allowed in an earlier session.
  await writeFile(join(folder, "settings", "remote-phones.json"), JSON.stringify([{ address: PHONE, name: "Pixel 10 Pro", allowed: "2026-12-18" }]));
  measurer = await startMeasurer();
  server = await startServer({
    deck,
    port: 0,
    measurer,
    // Presenting, as the app does it: the room's window and the presenter view, on one display.
    present: (page) => {
      const url = server?.url ?? "";
      void electron
        .launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${url}`, "--present", "--presenter", `--page=${page}`, "--from-screen=0,0,1920,1080"] })
        .then((app) => windows.push(app));
    },
  });
  nvim = await Client.connect(server.url);
  transport = new StandInTransport("jp-laptop");
  service = new RemoteService({ transport, phones: new PhoneFile(join(folder, "settings")), version: "0.3.0", link: (open) => new DeckLink(open, { retry: 200 }) });
  await service.use({ folder: deck, server: server.url });
  phone = transport.connect(PHONE, "Pixel 10 Pro");
  phone.write({ type: "hello", protocol: 1, app: "0.3.0", phone: "9f3c1a7e5b2d4c80" });
}, 120_000);

afterAll(async () => {
  await service?.close();
  for (const app of windows) await app.close().catch(() => undefined);
  nvim?.close();
  await server?.close();
  await measurer?.close();
  if (folder !== "") await rm(folder, { recursive: true, force: true });
});

const thePhone = (): StandInPhone => {
  if (phone === undefined) throw new Error("No phone connected.");
  return phone;
};

/** Waits until the phone's latest message of `type` passes `check`. */
async function until<T extends string>(type: T, check: (message: Record<string, unknown>) => boolean, timeout = 20_000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const latest = thePhone().read(type).at(-1);
    if (latest !== undefined && check(latest)) return latest;
    if (Date.now() > deadline) throw new Error(`The phone never got the ${type} it expected; it has: ${JSON.stringify(thePhone().read(type).slice(-3))}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

describe("the phone remote, against a deck's server", () => {
  it("is welcomed, and sent the deck, the slide on show with its cues and notes, and that it is not presented", async () => {
    await until("welcome", (message) => message.phone === "9f3c1a7e5b2d4c80" && message.computer === "jp-laptop");
    await until("deck", (message) => message.title === "Cell biology 1");
    const slide = await until("slide", (message) => message.page === "intro");
    expect(slide).toMatchObject({ slide: 1, slides: 3, number: 1, title: "Intro", screen: 1, screens: 1, cues: "- Ask who came by bus", notes: "Say **hello**.", demos: [], videos: 0 });
    await until("presenting", (message) => message.presenting === false);
    await until("timing", (message) => message.timing === null);
  });

  it("tells the phone the pointer's look the deck's theme starts it with", async () => {
    await until("pointer-style", (message) => message.colour === "amber" && message.trail === 800 && message.size === 0.5);
  });

  it("steps the author's window on with next, and goes to a slide by its number", async () => {
    thePhone().write({ type: "go", move: "next" });
    await until("slide", (message) => message.page === "steps" && message.slide === 2);
    thePhone().write({ type: "go", slide: 3 });
    await until("slide", (message) => message.page === "end");
    thePhone().write({ type: "go", slide: 1 });
    await until("slide", (message) => message.page === "intro");
  });

  it("says why a key did nothing when the deck is not being presented", async () => {
    const notes = thePhone().read("note").length;
    thePhone().write({ type: "press", action: "blank" });
    const note = await until("note", () => thePhone().read("note").length > notes);
    expect(note.text).toMatch(/not being presented/);
  });

  it("sends the notes again as the author types them, without being asked", async () => {
    nvim?.send({ type: "edit", file: join(deck, "pages", "intro.md"), text: PAGES.intro?.replace("Say **hello**.", "Say **good morning**.") ?? "" });
    await until("slide", (message) => message.notes === "Say **good morning**.");
  });

  describe("while presenting", () => {
    let pointing: Client | undefined;
    afterAll(() => {
      pointing?.close();
    });

    it("starts presenting, with the presenter view, and is told the timing plan has not started", async () => {
      thePhone().write({ type: "start-presenting", slide: 1 });
      await until("presenting", (message) => message.presenting === true && message.presenterView === true, 60_000);
      await until("timing", (message) => JSON.stringify(message.timing) === JSON.stringify({ sections: 1, section: null }), 30_000);
    }, 90_000);

    it("moves as → does, a bullet at a time on a page that builds, and reaches the plan's section", async () => {
      thePhone().write({ type: "go", move: "next" });
      await until("slide", (message) => message.page === "steps");
      await until("presenting", (message) => message.build === 0);
      const timing = await until("timing", (message) => (message.timing as { section?: string } | null)?.section === "Steps");
      expect(timing.timing).toMatchObject({ sections: 1, index: 1, late: 0 });
      thePhone().write({ type: "go", move: "next" });
      await until("presenting", (message) => message.build === 1);
      thePhone().write({ type: "go", move: "previous" });
      await until("presenting", (message) => message.build === 0);
    }, 30_000);

    it("presses the presenting windows' keys: blank, and back", async () => {
      thePhone().write({ type: "press", action: "blank" });
      await until("presenting", (message) => message.blank === true);
      thePhone().write({ type: "press", action: "blank" });
      await until("presenting", (message) => message.blank === false);
      const notes = thePhone().read("note").length;
      thePhone().write({ type: "press", action: "demo" });
      const note = await until("note", () => thePhone().read("note").length > notes);
      expect(note.text).toBe("This slide's page has no live demos.");
    }, 30_000);

    it("passes the pointer and its look on to the presenting windows", async () => {
      if (server === undefined) throw new Error("No server.");
      // A presenting window of the tests' own, to see what the windows are sent.
      pointing = await Client.connect(server.url);
      pointing.send({ type: "hello", client: "presenting", role: "audience" });
      await new Promise((done) => setTimeout(done, 200));
      const from = pointing.messages.length;
      thePhone().write({ type: "pointer-style", size: 0.8, trail: 500, colour: "green" });
      thePhone().point({ sequence: 1, kind: "point", stroke: 0, x: 0.25, y: 0.5 });
      const style = await pointing.next((message): message is Extract<ServerMessage, { type: "pointer-style" }> => message.type === "pointer-style", from);
      expect(style).toEqual({ type: "pointer-style", size: 0.8, trail: 500, colour: "green" });
      const at = await pointing.next((message): message is Extract<ServerMessage, { type: "pointer" }> => message.type === "pointer", from);
      expect(at).toMatchObject({ kind: "point", stroke: 0 });
      expect(at.x).toBeCloseTo(0.25, 4);
      // nvim, which is not presenting, is never sent the pointer.
      expect(nvim?.messages.some((message) => message.type === "pointer")).toBe(false);
    }, 30_000);

    it("stops presenting, and the phone hears it, the timing gone with the presenter view", async () => {
      pointing?.close();
      thePhone().write({ type: "stop-presenting" });
      await until("presenting", (message) => message.presenting === false, 30_000);
      await until("timing", (message) => message.timing === null, 30_000);
    }, 40_000);
  });
});
