// The phone's pointer while presenting (issue 235), and the lines drawn with it (issue 242): the
// room's window and the presenter view, on a copy of the spill-test deck inside a copy of the
// sample project, sent the pointer over the server's WebSocket as the phone remote's service sends
// it (apps/desktop/src/remote/deck-link.ts).
// A test connection stands in for the service. Everything runs with no display, as in
// window.test.ts; the part over a demo's terminal needs Docker, as present-demo.test.ts does.
//
// The burfdeck theme is changed to start the pointer green and at its largest, so that the dot the
// windows draw before any phone has chosen a look can only have come from the theme.
//
// The dot and the lines are drawn on a canvas, which a test cannot look inside, so the layer writes
// where it drew them on the canvas's data attributes (pointer-layer.ts, `tell`). Two tests also read
// a pixel, at the dot's centre and halfway along a line, to check that they are really drawn there
// and not only said to be.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { DemoInfo, ServerMessage } from "@burfdeck/desktop/protocol";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client } from "./test-client.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");
const hasDocker = ((): boolean => {
  try {
    execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
if (!hasDocker) console.warn("Skipping the pointer over a demo's terminal: Docker is not installed or not running.");

const lines = (...text: string[]): string => text.join("\n") + "\n";

/** The theme's green, which the changed theme starts the pointer in. */
const GREEN = "#1F9D63";
/** The theme's amber, which the tests' phone chooses. */
const AMBER = "#D99A00";

let project = "";
let deck = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let audience: Page | undefined;
let presenter: Page | undefined;
/** Stands in for the phone remote's service: sends the pointer, and asks for the demos' Setup. */
let phone: Client | undefined;

const room = (): Page => {
  if (audience === undefined) throw new Error("The audience's window did not open.");
  return audience;
};
const view = (): Page => {
  if (presenter === undefined) throw new Error("The presenter view did not open.");
  return presenter;
};
const sender = (): Client => {
  if (phone === undefined) throw new Error("The stand-in phone did not connect.");
  return phone;
};

/** Waits until `expression`, run in the window, is true (see window.test.ts for why it polls). */
async function until(window: Page, expression: string, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await window.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The presenting window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/** Where a window says it drew the dot: "on" with its centre, width and colour, or "off". */
interface Dot {
  pointer: string;
  x: number;
  y: number;
  size: number;
  colour: string;
}
const dotIn = (window: Page): Promise<Dot> =>
  window.evaluate<Dot>(`(() => {
    const data = document.querySelector("canvas.pointer-layer")?.dataset ?? {};
    return { pointer: data.pointer ?? "", x: Number(data.x), y: Number(data.y), size: Number(data.size), colour: data.colour ?? "" };
  })()`);

/** The rectangle of the first element matching `selector`, in the window's CSS pixels. */
const rectOf = (window: Page, selector: string): Promise<{ x: number; y: number; width: number; height: number }> =>
  window.evaluate(`(() => {
    const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  })()`);

/** The slide on show: in the room, the frame on the stage; in the presenter view, the one in its current pane. */
const ROOM_SLIDE = "#stage > .frame:last-child";
const VIEW_SLIDE = "#presenter .current .screen > .frame";

/**
 * Waits until the window draws the dot at fractions `x`, `y` of what `selector` matches (within a
 * pixel, since it glides there), and says what it drew.
 */
async function dotAt(window: Page, selector: string, x: number, y: number): Promise<Dot> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const box = await rectOf(window, selector);
    const dot = await dotIn(window);
    const want = { x: box.x + x * box.width, y: box.y + y * box.height };
    if (dot.pointer === "on" && Math.abs(dot.x - want.x) <= 1 && Math.abs(dot.y - want.y) <= 1) return dot;
    if (Date.now() > deadline) throw new Error(`The dot was not drawn at ${JSON.stringify(want)} over ${selector}: ${JSON.stringify(dot)}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/** Waits until the window draws no dot. */
const noDot = (window: Page, timeout = 10_000): Promise<void> => until(window, `document.querySelector("canvas.pointer-layer")?.dataset.pointer === "off"`, timeout);

/** The width the theme's pixels at 1920 by 1080 are drawn at over a box this size, as the layer scales them. */
const scaled = (pixels: number, box: { width: number; height: number }): number => pixels * Math.min(box.width / 1920, box.height / 1080);

/**
 * Points at `x`, `y` as the phone does while its pointer is on: again every 50 ms even when still,
 * so the windows' half-second silence never hides the dot meanwhile. Returns the way to stop.
 */
function keepPointing(x: number, y: number): () => void {
  const send = (): void => sender().send({ type: "pointer", kind: "point", stroke: 0, x, y });
  send();
  const timer = setInterval(send, 50);
  return () => clearInterval(timer);
}

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "burfdeck-pointer-"));
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  deck = join(project, "deck");
  await cp(join(EXAMPLES, "spill-tests"), deck, { recursive: true });
  const theme = join(project, "themes", "burfdeck", "theme.toml");
  const text = await readFile(theme, "utf8");
  const changed = text.replace('pointer-colour = "red"', 'pointer-colour = "green"').replace("pointer-size = 0.5", "pointer-size = 1");
  if (changed === text) throw new Error("The burfdeck theme's [marks] no longer read as this test expects.");
  await writeFile(theme, changed);
  // The first page names a demo, for the dot over its terminal: a terminal and nothing run in it.
  await appendFile(join(deck, "pages", "one-long-list.md"), lines("", "::: demo", "pointing", ":::"));
  const demo = join(deck, "demos", "pointing");
  await mkdir(demo, { recursive: true });
  await writeFile(join(demo, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo"));
  await writeFile(join(demo, "demo.toml"), lines('title = "Pointing"', "", "[[step]]", 'run = "echo pointed at"'));

  measurer = await startMeasurer();
  server = await startServer({ deck, port: 0, measurer });
  phone = await Client.connect(server.url);
  // The room's window and the presenter view, as with a projector plugged in (see present.test.ts).
  app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter", "--from-screen=0,0,1920,1080"] });
  const deadline = Date.now() + 15_000;
  while (audience === undefined || presenter === undefined) {
    if (Date.now() > deadline) throw new Error("The two presenting windows did not open.");
    audience = app.windows().find((each) => /mode=present(&|$)/.test(each.url()));
    presenter = app.windows().find((each) => each.url().includes("mode=presenter"));
    await new Promise((done) => setTimeout(done, 50));
  }
  await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`, 30_000);
  await until(view(), `document.querySelector("${VIEW_SLIDE} [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`, 30_000);
}, 120_000);

afterAll(async () => {
  phone?.close();
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (hasDocker && deck !== "") {
    // The demo's image, which outlives the server on purpose (Setup is done ahead of time), is this
    // test's own: its name carries the throwaway deck's id.
    const deckId = createHash("sha256").update(deck).digest("hex").slice(0, 10);
    const images = execFileSync("docker", ["images", "--format", "{{.Repository}}", "--filter", "reference=burfdeck-demo-*-pointing"], { encoding: "utf8" }).split("\n");
    for (const image of images) if (image === `burfdeck-demo-${deckId}-pointing`) execFileSync("docker", ["image", "rm", "-f", image], { stdio: "ignore" });
  }
  if (project !== "") await rm(project, { recursive: true, force: true });
});

describe("the phone's pointer, while presenting", { timeout: 60_000 }, () => {
  it("draws no dot until the phone points", async () => {
    // Long enough for a frame or two to have been drawn, had anything been going to draw one.
    await new Promise((done) => setTimeout(done, 300));
    expect((await dotIn(room())).pointer).toBe("off");
    expect((await dotIn(view())).pointer).toBe("off");
  });

  it("puts the dot where the phone points on the slide, in both windows, in the theme's look before the phone has chosen one", async () => {
    const stop = keepPointing(0.25, 0.5);
    try {
      const inRoom = await dotAt(room(), ROOM_SLIDE, 0.25, 0.5);
      const inView = await dotAt(view(), VIEW_SLIDE, 0.25, 0.5);
      // The theme says green, at the largest size (64 pixels at 1920 by 1080), scaled with each slide.
      expect(inRoom.colour).toBe(GREEN);
      expect(inView.colour).toBe(GREEN);
      expect(inRoom.size).toBeCloseTo(scaled(64, await rectOf(room(), ROOM_SLIDE)), 0);
      expect(inView.size).toBeCloseTo(scaled(64, await rectOf(view(), VIEW_SLIDE)), 0);
      // The presenter view's copy of the slide is smaller than the room's, and so is its dot.
      expect(inView.size).toBeLessThan(inRoom.size);
      // And it really is drawn there: the canvas's pixel at the dot's centre is the theme's green.
      const pixel = await room().evaluate<number[]>(`(() => {
        const canvas = document.querySelector("canvas.pointer-layer");
        const ratio = canvas.width / innerWidth;
        return [...canvas.getContext("2d").getImageData(Math.round(${inRoom.x} * ratio), Math.round(${inRoom.y} * ratio), 1, 1).data];
      })()`);
      expect(pixel).toEqual([0x1f, 0x9d, 0x63, 255]);
    } finally {
      stop();
    }
  });

  it("glides the dot to where the phone points next", async () => {
    const stop = keepPointing(0.75, 0.2);
    try {
      await dotAt(room(), ROOM_SLIDE, 0.75, 0.2);
      await dotAt(view(), VIEW_SLIDE, 0.75, 0.2);
    } finally {
      stop();
    }
  });

  it("hides the dot half a second after the phone falls silent, in both windows", async () => {
    const stop = keepPointing(0.5, 0.5);
    await dotAt(room(), ROOM_SLIDE, 0.5, 0.5);
    await dotAt(view(), VIEW_SLIDE, 0.5, 0.5);
    stop();
    const silent = Date.now();
    await noDot(room(), 3000);
    await noDot(view(), 3000);
    // Not before the half second: a phone held still still sends, so a shorter wait would flicker.
    expect(Date.now() - silent).toBeGreaterThanOrEqual(400);
  });

  it("takes the dot off at once when the phone turns the pointer off", async () => {
    const stop = keepPointing(0.5, 0.5);
    await dotAt(room(), ROOM_SLIDE, 0.5, 0.5);
    stop();
    sender().send({ type: "pointer", kind: "off", stroke: 0, x: 0, y: 0 });
    const off = Date.now();
    await noDot(room(), 3000);
    await noDot(view(), 3000);
    expect(Date.now() - off).toBeLessThan(400);
  });

  it("hides the dot while the room's screen is blanked, and shows it again after", async () => {
    const stop = keepPointing(0.5, 0.5);
    try {
      await dotAt(room(), ROOM_SLIDE, 0.5, 0.5);
      await room().keyboard.press("b");
      await until(room(), `!document.getElementById("blank").hidden`);
      await noDot(room());
      await noDot(view());
      await room().keyboard.press("b");
      await dotAt(room(), ROOM_SLIDE, 0.5, 0.5);
      await dotAt(view(), VIEW_SLIDE, 0.5, 0.5);
    } finally {
      stop();
    }
  });

  it("takes the colour and size the phone chooses, in both windows", async () => {
    // The smallest size: 16 pixels at 1920 by 1080.
    sender().send({ type: "pointer-style", size: 0, trail: 0, colour: "amber" });
    const stop = keepPointing(0.4, 0.6);
    try {
      await until(room(), `document.querySelector("canvas.pointer-layer")?.dataset.colour === "${AMBER}"`);
      await until(view(), `document.querySelector("canvas.pointer-layer")?.dataset.colour === "${AMBER}"`);
      const inRoom = await dotAt(room(), ROOM_SLIDE, 0.4, 0.6);
      const inView = await dotAt(view(), VIEW_SLIDE, 0.4, 0.6);
      expect(inRoom.size).toBeCloseTo(scaled(16, await rectOf(room(), ROOM_SLIDE)), 0);
      expect(inView.size).toBeCloseTo(scaled(16, await rectOf(view(), VIEW_SLIDE)), 0);
    } finally {
      stop();
    }
  });

  it.skipIf(!hasDocker)("puts the dot on the same place of a demo's terminal in both windows", { timeout: 180_000 }, async () => {
    // Setup, as the presenter view's "Set up now" asks for it; then D shows the terminal.
    const from = sender().messages.length;
    sender().send({ type: "demos-setup" });
    await sender().next(
      (message): message is Extract<ServerMessage, { type: "demos" }> =>
        message.type === "demos" && message.demos.some((demo: DemoInfo) => demo.name === "pointing" && demo.state === "ready"),
      from,
      150_000,
    );
    await room().keyboard.press("d");
    const TERMINAL = ".demo-terminal .xterm-screen";
    await until(room(), `document.querySelector("${TERMINAL}")?.getBoundingClientRect().width > 0`, 15_000);
    await until(view(), `document.querySelector("#presenter .current ${TERMINAL}")?.getBoundingClientRect().width > 0`, 15_000);
    const stop = keepPointing(0.5, 0.5);
    try {
      await dotAt(room(), TERMINAL, 0.5, 0.5);
      await dotAt(view(), `#presenter .current ${TERMINAL}`, 0.5, 0.5);
      // The presenter view draws the terminal smaller than the room does, and the dot with it.
      expect((await dotIn(view())).size).toBeLessThan((await dotIn(room())).size);
    } finally {
      stop();
    }
    try {
      // A line drawn over the terminal is in both windows, and goes when the step is run: the
      // command's output would move under it.
      for (let at = 0; at <= 10; at++) sender().send({ type: "pointer", kind: "draw", stroke: 40, x: 0.1 + at * 0.03, y: 0.1 });
      sender().send({ type: "pointer", kind: "lift", stroke: 40, x: 0.4, y: 0.1 });
      await until(room(), `document.querySelector("canvas.pointer-layer")?.dataset.lines === "1"`);
      await until(view(), `document.querySelector("canvas.pointer-layer")?.dataset.lines === "1"`);
      await room().keyboard.press("Enter");
      await until(room(), `document.querySelector("canvas.pointer-layer")?.dataset.lines === "0"`);
      await until(view(), `document.querySelector("canvas.pointer-layer")?.dataset.lines === "0"`);
    } finally {
      await room().keyboard.press("Control+]");
    }
  });
});

/** What a window says it drew of the lines from the phone: how many, and the newest's ends, width and colour. */
interface Lines {
  count: number;
  first: { x: number; y: number };
  last: { x: number; y: number };
  width: number;
  colour: string;
}
const linesIn = (window: Page): Promise<Lines> =>
  window.evaluate<Lines>(`(() => {
    const data = document.querySelector("canvas.pointer-layer")?.dataset ?? {};
    const [x0, y0, x1, y1, width, colour] = (data.line ?? "").split(" ");
    return { count: Number(data.lines ?? "0"), first: { x: Number(x0), y: Number(y0) }, last: { x: Number(x1), y: Number(y1) }, width: Number(width), colour: colour ?? "" };
  })()`);

/** Waits until the window says it draws `count` lines. */
const linesDrawn = (window: Page, count: number, timeout = 10_000): Promise<void> =>
  until(window, `document.querySelector("canvas.pointer-layer")?.dataset.lines === "${count}"`, timeout);

/** The theme's red, which these tests' phone chooses. */
const RED = "#E0383E";

/**
 * Draws line `stroke` across the slide at height `y`, from `from` to `to` across, as the phone does
 * while Pointer is held: a `draw` every 16 ms, then a `lift` where the pen ends.
 */
async function drawAcross(stroke: number, y: number, from: number, to: number, lift = true): Promise<void> {
  for (let at = 0; at <= 12; at++) {
    sender().send({ type: "pointer", kind: "draw", stroke, x: from + ((to - from) * at) / 12, y });
    await new Promise((done) => setTimeout(done, 16));
  }
  if (lift) sender().send({ type: "pointer", kind: "lift", stroke, x: to, y });
}

/**
 * Waits until the window's newest line runs from fractions `from` to `to` of the slide, within a
 * pixel, and says what it drew. It waits because the last positions may still be on their way, and
 * while the pen is down the line ends under the gliding dot rather than at the newest position.
 */
async function lineRuns(window: Page, selector: string, from: { x: number; y: number }, to: { x: number; y: number }): Promise<Lines> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const box = await rectOf(window, selector);
    const drawn = await linesIn(window);
    const near = (a: { x: number; y: number }, b: { x: number; y: number }): boolean =>
      Math.abs(a.x - (box.x + b.x * box.width)) <= 1 && Math.abs(a.y - (box.y + b.y * box.height)) <= 1;
    if (near(drawn.first, from) && near(drawn.last, to)) return drawn;
    if (Date.now() > deadline) throw new Error(`The newest line over ${selector} does not run from ${JSON.stringify(from)} to ${JSON.stringify(to)}: ${JSON.stringify(drawn)}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

describe("lines drawn from the phone, while presenting", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    // The middle size, 40 pixels at 1920 by 1080, so the line is the design's 10.
    sender().send({ type: "pointer-style", size: 0.5, trail: 0, colour: "red" });
    await until(room(), `document.querySelector("canvas.pointer-layer")?.dataset.lines === "0"`);
  });

  it("draws a line where the pen went, in both windows, in the pointer's colour, and keeps it after the pen lifts and the phone falls silent", async () => {
    await drawAcross(1, 0.3, 0.2, 0.6);
    await linesDrawn(room(), 1);
    await linesDrawn(view(), 1);
    // The dot goes half a second after the last position; the line stays, and does not fade.
    await noDot(room(), 3000);
    await noDot(view(), 3000);
    const inRoom = await lineRuns(room(), ROOM_SLIDE, { x: 0.2, y: 0.3 }, { x: 0.6, y: 0.3 });
    const inView = await lineRuns(view(), VIEW_SLIDE, { x: 0.2, y: 0.3 }, { x: 0.6, y: 0.3 });
    expect(inRoom.colour).toBe(RED);
    expect(inView.colour).toBe(RED);
    // A quarter of the dot's width, scaled with each slide: smaller in the presenter view.
    expect(inRoom.width).toBeCloseTo(scaled(10, await rectOf(room(), ROOM_SLIDE)), 0);
    expect(inView.width).toBeLessThan(inRoom.width);
    // And it really is drawn there: the canvas's pixel halfway along it is the theme's red.
    const pixel = await room().evaluate<number[]>(`(() => {
      const canvas = document.querySelector("canvas.pointer-layer");
      const ratio = canvas.width / innerWidth;
      return [...canvas.getContext("2d").getImageData(Math.round(${(inRoom.first.x + inRoom.last.x) / 2} * ratio), Math.round(${inRoom.first.y} * ratio), 1, 1).data];
    })()`);
    expect(pixel).toEqual([0xe0, 0x38, 0x3e, 255]);
    await new Promise((done) => setTimeout(done, 300));
    expect((await linesIn(room())).count).toBe(1);
  });

  it("keeps two lines apart: a lift ends one, and the next starts where its own pen went down", async () => {
    await drawAcross(2, 0.5, 0.3, 0.7);
    await linesDrawn(room(), 2);
    await linesDrawn(view(), 2);
    await lineRuns(room(), ROOM_SLIDE, { x: 0.3, y: 0.5 }, { x: 0.7, y: 0.5 });
    await lineRuns(view(), VIEW_SLIDE, { x: 0.3, y: 0.5 }, { x: 0.7, y: 0.5 });
    // The same number again after its lift is a new line too, as the phone's count wraps round.
    await drawAcross(2, 0.7, 0.3, 0.5);
    await linesDrawn(room(), 3);
    await lineRuns(room(), ROOM_SLIDE, { x: 0.3, y: 0.7 }, { x: 0.5, y: 0.7 });
  });

  it("bridges a short gap in the positions, and starts a new piece after a silence long enough to hide the dot", async () => {
    sender().send({ type: "clear-drawing" });
    await linesDrawn(room(), 0);
    await drawAcross(9, 0.4, 0.1, 0.3, false);
    // A Bluetooth hiccup: a fifth of a second with nothing, then the pen goes on.
    await new Promise((done) => setTimeout(done, 200));
    await drawAcross(9, 0.4, 0.35, 0.5, false);
    await linesDrawn(room(), 1);
    await new Promise((done) => setTimeout(done, 100));
    expect((await linesIn(room())).count).toBe(1);
    // The phone gone for more than half a second: the dot goes and the line ends there, so the pen
    // coming back is not joined to it by a straight stroke across the slide.
    await noDot(room(), 3000);
    await drawAcross(9, 0.8, 0.6, 0.8);
    await linesDrawn(room(), 2);
    await linesDrawn(view(), 2);
    await lineRuns(room(), ROOM_SLIDE, { x: 0.6, y: 0.8 }, { x: 0.8, y: 0.8 });
  });

  it("takes every line away when the phone's Clear comes, in both windows", async () => {
    await drawAcross(3, 0.6, 0.2, 0.4);
    await until(room(), `Number(document.querySelector("canvas.pointer-layer")?.dataset.lines) > 0`);
    sender().send({ type: "clear-drawing" });
    await linesDrawn(room(), 0);
    await linesDrawn(view(), 0);
  });

  it("takes the lines away when the slide moves on, in both windows, and keeps them through a blank", async () => {
    await drawAcross(4, 0.4, 0.2, 0.5);
    await linesDrawn(room(), 1);
    await linesDrawn(view(), 1);
    // Blanked, nothing is drawn; back, the same slide still has its line.
    await room().keyboard.press("b");
    await linesDrawn(room(), 0);
    await room().keyboard.press("b");
    await linesDrawn(room(), 1);
    // The next screen: the line was round something no longer there.
    await room().keyboard.press("ArrowRight");
    await linesDrawn(room(), 0);
    await linesDrawn(view(), 0);
    await room().keyboard.press("ArrowLeft");
    await until(room(), `document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
    // Coming back does not bring it back: it was taken away, not hidden.
    await new Promise((done) => setTimeout(done, 300));
    expect((await linesIn(room())).count).toBe(0);
    expect((await linesIn(view())).count).toBe(0);
  });
});
