// Video while presenting: the room's window and the presenter view, on a deck of four pages inside a copy of the sample
// project, the first with a bullet and a three-second test clip (src/test-media/clip.webm, made
// with ffmpeg's test pattern, 320 by 180, with a tone). WebM, because every Chromium plays it.
// Everything runs with no display, as in window.test.ts; Electron plays video and sound without
// one.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerMessage } from "@burfdeck/desktop/protocol";
import { startServer, type Server } from "./server.js";
import { Client, isPage } from "./test-client.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");
const CLIP = join(import.meta.dirname, "test-media", "clip.webm");

let project = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let room: Page | undefined;
let presenter: Page | undefined;

const view = (): Page => {
  if (room === undefined) throw new Error("The presenting window did not open.");
  return room;
};

/** Waits until `expression`, run in the window, is true (see window.test.ts for why it polls). */
async function until(expression: string, timeout = 10_000, window = view()): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await window.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The presenting window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "burfdeck-video-"));
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  const deck = join(project, "deck");
  await mkdir(join(deck, "pages"), { recursive: true });
  await mkdir(join(deck, "media"));
  await cp(CLIP, join(deck, "media", "clip.webm"));
  await writeFile(join(deck, "deck.toml"), 'title = "Video"\ntheme = "burfdeck"\npages = ["clip", "after", "long", "web"]\n');
  await writeFile(join(deck, "pages", "clip.md"), "# A clip\n\n- What to look for\n\n![The test pattern](../media/clip.webm)\n");
  await writeFile(join(deck, "pages", "after.md"), "# After the clip\n\n- Nothing moves here\n");
  // A list too long for one screen, with the clip after it: the page spills, and the clip falls on
  // its second screen, the one V plays it from.
  const bullets = Array.from({ length: 24 }, (_, index) => `- Point ${index + 1}, which needs a line of its own to say`).join("\n");
  await writeFile(join(deck, "pages", "long.md"), `# A long list\n\n${bullets}\n\n![The test pattern](../media/clip.webm)\n`);
  // A YouTube link, in a deck that does not allow streaming: nothing here may reach the network.
  await writeFile(join(deck, "pages", "web.md"), "# On the web\n\n![Big Buck Bunny](https://youtu.be/aqz-KE-bpKQ)\n");
  measurer = await startMeasurer();
  server = await startServer({ deck, port: 0, measurer });
  // With the presenter view, as when rehearsing on one display (present.test.ts says more).
  app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter", "--from-screen=0,0,1920,1080"] });
  const deadline = Date.now() + 15_000;
  while (room === undefined || presenter === undefined) {
    const windows = app.windows();
    room = windows.find((window) => window.url().includes("mode=present&") || window.url().endsWith("mode=present"));
    presenter = windows.find((window) => window.url().includes("mode=presenter"));
    if (Date.now() > deadline) throw new Error("The two presenting windows did not open.");
    await new Promise((done) => setTimeout(done, 50));
  }
  await until(`document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "clip"`);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (project !== "") await rm(project, { recursive: true, force: true });
});

describe("a video, while presenting", () => {
  it("is fitted from a still of its first frame, with no warnings", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const nvim = await Client.connect(server.url);
    try {
      nvim.send({ type: "get", page: "clip" });
      const page = await nvim.next(isPage("clip"));
      expect(page.report.problems).toEqual([]);
      expect(page.fit.screens).toHaveLength(1);
    } finally {
      nvim.close();
    }
  });

  it("shows as its still on the slide, with no player, and V in the presenter view's hints", async () => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    await until(`document.querySelector("#stage img[data-video]")?.naturalWidth === 320`);
    expect(await view().evaluate<number>(`document.querySelectorAll("#stage video").length`)).toBe(0);
    await until(`[...document.querySelectorAll("#presenter .hints kbd")].some((key) => key.textContent === "V")`, 10_000, presenter);
  });

  it("is not a step: → moves on from its page", async () => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    const vHint = `[...document.querySelectorAll("#presenter .hints kbd")].some((key) => key.textContent === "V")`;
    await presenter.keyboard.press("ArrowRight");
    await until(`document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "after"`);
    await until(`!${vHint}`, 10_000, presenter);
    await presenter.keyboard.press("ArrowLeft");
    await until(`document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "clip"`);
    // The presenter view knows the slide's videos once it has drawn the slide, and says so with V
    // in its hints. Pressed before then, under the load of the whole test run, V did nothing.
    await until(vHint, 10_000, presenter);
  });

  it("plays full screen in place of the slide on V, pressed in the presenter view, with its sound in the room's window", async () => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    await presenter.keyboard.press("v");
    // The room's window was not pressed itself, yet plays with sound (main.ts, autoplayPolicy).
    await until(`document.querySelector("#stage > .video-stage video")?.paused === false`);
    await until(`document.querySelector("#stage > .video-stage video")?.currentTime > 0.3`);
    expect(await view().evaluate<boolean>(`document.querySelector("#stage video").muted`)).toBe(false);
    expect(await view().evaluate<number>(`document.querySelectorAll("#stage [data-burfdeck='canvas']").length`)).toBe(0);
    const size = await view().evaluate<{ width: number; height: number }>(`(() => { const box = document.querySelector("#stage > .video-stage").getBoundingClientRect(); return { width: box.width, height: box.height }; })()`);
    expect(size).toEqual({ width: 1920, height: 1080 });
  });

  it("plays in the presenter view too, silently, in the slide's pane, with how far through it is", async () => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    await until(`document.querySelector("#presenter .current .video-stage video")?.paused === false`, 10_000, presenter);
    expect(await presenter.evaluate<boolean>(`document.querySelector("#presenter .current video").muted`)).toBe(true);
    await until(`/^0:0\\d of 0:03$/.test(document.querySelector("#presenter .clip-time")?.textContent ?? "")`, 5000, presenter);
  });

  it("pauses on K and plays on from where it was on K again, the same video all along", async () => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    await view().evaluate(`window.playingVideo = document.querySelector("#stage video")`);
    await presenter.keyboard.press("k");
    await until(`document.querySelector("#stage video")?.paused === true`);
    await until(`document.querySelector("#presenter .current video")?.paused === true`, 5000, presenter);
    const at = await view().evaluate<number>(`document.querySelector("#stage video").currentTime`);
    await new Promise((done) => setTimeout(done, 300));
    expect(await view().evaluate<number>(`document.querySelector("#stage video").currentTime`)).toBe(at);
    await presenter.keyboard.press("k");
    await until(`document.querySelector("#stage video")?.paused === false`);
    expect(await view().evaluate<boolean>(`window.playingVideo === document.querySelector("#stage video")`)).toBe(true);
  });

  it("goes back to the slide on Ctrl ], stopping the video, in both windows", async () => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    await presenter.keyboard.press("Control+BracketRight");
    await until(`document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "clip"`);
    expect(await view().evaluate<boolean>(`window.playingVideo.paused`)).toBe(true);
    expect(await view().evaluate<number>(`document.querySelectorAll("#stage video").length`)).toBe(0);
    await until(`document.querySelector("#presenter .current [data-burfdeck='canvas']") !== null`, 5000, presenter);
  });
});

describe("the count of videos a phone remote is told, for its Video key", () => {
  let remote: Client | undefined;
  let asked = 1000;
  afterAll(() => {
    remote?.close();
  });

  /** Asks what is on show, moving the presentation to `screen` (from 0) of `page` when given. */
  async function shown(to?: { page: string; screen: number }): Promise<Extract<ServerMessage, { type: "shown" }>> {
    if (remote === undefined) throw new Error("The remote's connection did not open.");
    const id = ++asked;
    const from = remote.messages.length;
    remote.send({ type: "navigate", id, ...(to ?? {}) });
    return remote.next((message): message is Extract<ServerMessage, { type: "shown" }> => message.type === "shown" && message.id === id, from, 10_000);
  }

  /**
   * Moves the presentation to `screen` of `page`, waits until the room's window has drawn it, and
   * gives the count of videos the server then says the screen has, once the windows have told it.
   * `counted`, when given, is a count the windows are first heard telling the server for this
   * screen: for a count of 0, which is also what the server says before any window has drawn the
   * screen, that is what shows the windows counted it rather than that the server did not know.
   */
  async function videosOn(page: string, screen: number, counted?: number): Promise<number | undefined> {
    if (remote === undefined) throw new Error("The remote's connection did not open.");
    const from = remote.messages.length;
    await shown({ page, screen });
    await until(`(() => { const canvas = document.querySelector("#stage [data-burfdeck='canvas']"); return canvas?.dataset.page === "${page}" && canvas?.dataset.screen === "${screen}"; })()`);
    if (counted !== undefined) {
      const said = await remote.next(
        (message): message is Extract<ServerMessage, { type: "screen-videos" }> => message.type === "screen-videos" && message.page === page && message.screen === screen,
        from,
        10_000,
      );
      expect(said.videos).toBe(counted);
    }
    // Asked again until the answer settles: the windows say the count just after drawing.
    const deadline = Date.now() + 5000;
    let answer = await shown();
    while (Date.now() < deadline) {
      const again = await shown();
      if (again.videos === answer.videos && again.page === page) return again.videos;
      answer = again;
      await new Promise((done) => setTimeout(done, 100));
    }
    return answer.videos;
  }

  beforeAll(async () => {
    if (server === undefined) throw new Error("The server did not start.");
    remote = await Client.connect(server.url);
    remote.send({ type: "hello", client: "remote" });
  });

  it("is 1 on a slide with a video, and 0 on one without", async () => {
    expect(await videosOn("clip", 0)).toBe(1);
    expect(await videosOn("after", 0)).toBe(0);
  });

  it("counts the screen on show, not the page: a page that spilled has its video on its second screen only", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const nvim = await Client.connect(server.url);
    try {
      nvim.send({ type: "get", page: "long" });
      const page = await nvim.next(isPage("long"), 0, 15_000);
      expect(page.fit.screens).toHaveLength(2);
    } finally {
      nvim.close();
    }
    expect(await videosOn("long", 0, 0)).toBe(0);
    expect(await videosOn("long", 1, 1)).toBe(1);
  });

  it("leaves out a video on the web in a deck that does not stream, as V does", async () => {
    expect(await videosOn("web", 0, 0)).toBe(0);
    expect(await view().evaluate<number>(`document.querySelectorAll("#stage img[data-video]").length`)).toBe(1);
    await videosOn("clip", 0);
  });
});

describe("a video on the web, in a deck that does not allow streaming", () => {
  it("is warned about, saying how to allow it, and fitted from a placeholder without the network", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const nvim = await Client.connect(server.url);
    try {
      nvim.send({ type: "get", page: "web" });
      const page = await nvim.next(isPage("web"), 0, 15_000);
      expect(page.report.problems.map((problem) => [problem.code, problem.line])).toEqual([["web-video", 3]]);
      expect(page.fit.screens).toHaveLength(1);
    } finally {
      nvim.close();
    }
  });

  it("stays its placeholder while presenting, and V does not play it", async () => {
    await view().keyboard.press("End");
    await until(`document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "web"`);
    expect(await view().evaluate<number>(`document.querySelectorAll("#stage img[data-video]").length`)).toBe(1);
    // Not something V plays, in a deck that does not stream.
    await view().keyboard.press("v");
    await new Promise((done) => setTimeout(done, 300));
    expect(await view().evaluate<number>(`document.querySelectorAll("#stage .video-stage").length`)).toBe(0);
    // The placeholder is a widescreen box, drawn in place of the video.
    expect(await view().evaluate<number>(`(() => { const still = document.querySelector("#stage img[data-video]"); return still.naturalWidth / still.naturalHeight; })()`)).toBeCloseTo(16 / 9, 2);
  });
});

describe("a video file that will not play", () => {
  it("is warned about, on its line: a missing file, and a kind Electron does not play", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const nvim = await Client.connect(server.url);
    try {
      const text = "# After the clip\n\n![gone](../media/gone.mp4)\n\n![old](../media/old.mov)\n";
      nvim.send({ type: "edit", file: join(project, "deck", "pages", "after.md"), text });
      const page = await nvim.next(isPage("after", text), 0, 15_000);
      expect(page.report.problems.map((problem) => [problem.code, problem.line])).toEqual([
        ["media-missing", 3],
        ["media-cannot-play", 5],
      ]);
    } finally {
      nvim.close();
    }
  });
});
