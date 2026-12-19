// The demo browser, with a real Chrome and no window: it opens a page and sends pictures of it,
// tells where the mouse is and when Ctrl ] is pressed in the page, and says when it has closed.
// Google Chrome when it is installed, otherwise the Chromium Playwright downloaded for the engine's
// tests (`pnpm test:install`); skipped when there is neither.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { chromeEnvironment, DemoBrowser, findChrome } from "./demo-browser.js";
import { testChrome } from "./test-chrome.js";

const chrome = await testChrome();
if (chrome === undefined) console.warn("Skipping the demo browser tests: neither Google Chrome nor Playwright's Chromium is installed.");

/** Waits until `ready` holds, checking every 25 milliseconds, for up to 10 seconds. */
const until = async (ready: () => boolean, what: string): Promise<void> => {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 10_000) throw new Error(`Gave up waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
};

describe.skipIf(chrome === undefined)("the demo browser", { timeout: 30_000 }, () => {
  const folders: string[] = [];
  afterAll(async () => {
    for (const folder of folders) await rm(folder, { recursive: true, force: true });
  });

  it("shows a page, tells where the mouse is and when Ctrl ] is pressed, and closes", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    const frames: { width: number; height: number }[] = [];
    const pointers: ({ x: number; y: number } | undefined)[] = [];
    let back = 0;
    let closed = 0;
    const browser = new DemoBrowser(
      { executable: chrome ?? "", profile, kiosk: true, headless: true, frameSize: { width: 800, height: 600 } },
      {
        frame: (_data, width, height) => frames.push({ width, height }),
        pointer: (at) => pointers.push(at),
        back: () => back++,
        step: () => undefined,
        closed: () => closed++,
      },
    );
    // The page itself moves the mouse and presses Ctrl ], as a presenter would: the script
    // burfdeck puts in every page is there before the page's own runs.
    const page = `<body style="margin:0;background:#2f5bff"><script>
      setTimeout(() => dispatchEvent(new MouseEvent("mousemove", { clientX: innerWidth / 4, clientY: innerHeight / 2 })), 200);
      setTimeout(() => dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, code: "BracketRight", key: "]" })), 400);
    </script></body>`;
    await browser.open(`data:text/html,${encodeURIComponent(page)}`);
    expect(browser.running).toBe(true);
    await until(() => frames.length > 0, "a picture of the page");
    expect(frames[0]?.width).toBeGreaterThan(0);
    // Chrome may report its own mouse at the corner first, before the page moves it.
    await until(() => pointers.some((at) => at !== undefined && at.x > 0.1), "the mouse's place");
    const moved = pointers.find((at) => at !== undefined && at.x > 0.1);
    expect(moved?.x).toBeCloseTo(0.25, 2);
    expect(moved?.y).toBeCloseTo(0.5, 2);
    await until(() => back > 0, "Ctrl ]");
    await browser.close();
    expect(browser.running).toBe(false);
    expect(closed).toBe(1);
  });

  it("hides and shows its page again without loading it again, sending no pictures while hidden", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    let frames = 0;
    const heights: number[] = [];
    const browser = new DemoBrowser(
      { executable: chrome ?? "", profile, kiosk: true, headless: true, frameSize: { width: 800, height: 600 } },
      {
        frame: () => frames++,
        pointer: (at) => {
          if (at !== undefined) heights.push(at.y);
        },
        back: () => undefined,
        step: () => undefined,
        closed: () => undefined,
      },
    );
    // The page changes colour all the time, so Chrome has pictures to send, and keeps moving the
    // mouse to a height drawn at random when the page loads: a page loaded again would report
    // another height.
    const page = `<body style="margin:0"><script>
      const loaded = 0.1 + Math.random() * 0.8;
      let tick = 0;
      setInterval(() => {
        document.body.style.background = tick++ % 2 === 0 ? "#2f5bff" : "#ffd23f";
        dispatchEvent(new MouseEvent("mousemove", { clientX: innerWidth / 2, clientY: innerHeight * loaded }));
      }, 50);
    </script></body>`;
    await browser.open(`data:text/html,${encodeURIComponent(page)}`);
    await until(() => frames > 0 && heights.length > 0, "the page's pictures and its mouse");
    const before = heights.at(-1) ?? 0;

    browser.hide();
    expect(browser.running).toBe(true);
    expect(browser.isHidden).toBe(true);
    const hiddenAt = frames;
    await new Promise((done) => setTimeout(done, 500));
    expect(frames).toBe(hiddenAt);

    await browser.show();
    expect(browser.isHidden).toBe(false);
    await until(() => frames > hiddenAt, "a picture once shown again");
    const after = heights.length;
    await until(() => heights.length > after, "the mouse once shown again");
    expect(heights.at(-1)).toBeCloseTo(before, 5);
    await browser.close();
  });

  it("keeps Page Down, Page Up and Enter pressed alone from the page and tells of them, and leaves every other key to the page", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    const steps: string[] = [];
    const browser = new DemoBrowser(
      { executable: chrome ?? "", profile, kiosk: true, headless: true, stepKeys: true },
      { frame: () => undefined, pointer: () => undefined, back: () => undefined, step: (key) => steps.push(key), closed: () => undefined },
    );
    // A page taller than the window, with a form that says when it is sent and a note of every key
    // press and release that reaches the page's own listeners.
    const page = `<body style="margin:0;height:5000px"><form><input id="field"></form><script>
      window.seen = [];
      window.sent = 0;
      document.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); window.sent++; });
      for (const type of ["keydown", "keyup"]) {
        document.addEventListener(type, (event) => {
          seen.push(type + " " + [event.ctrlKey && "Control", event.altKey && "Alt", event.shiftKey && "Shift", event.key].filter(Boolean).join("+"));
        });
      }
    </script></body>`;
    await browser.open(`data:text/html,${encodeURIComponent(page)}`);
    await until(() => browser.tabs === 1, "the page");
    const seen = async (): Promise<string[]> => (await browser.evaluate("window.seen")) as string[];
    const scrolled = async (): Promise<number> => (await browser.evaluate("scrollY")) as number;
    await browser.evaluate(`new Promise((done) => document.readyState === "complete" ? done() : addEventListener("load", () => done()))`);
    await browser.evaluate(`document.querySelector("#field").focus()`);

    // Real key presses, as Chrome gets them from the keyboard, not events a page makes up: only
    // those scroll the page or send a form.
    type Internals = { call(method: string, params: Record<string, unknown>, sessionId?: string): Promise<unknown>; pages: { sessionId: string }[] };
    const keys: Record<string, { code: string; keyCode: number; text?: string }> = {
      PageDown: { code: "PageDown", keyCode: 34 },
      PageUp: { code: "PageUp", keyCode: 33 },
      Enter: { code: "Enter", keyCode: 13, text: "\r" },
      ArrowDown: { code: "ArrowDown", keyCode: 40 },
    };
    /** Presses `key` in `target`'s page, with Alt (1), Ctrl (2), Meta (4) or Shift (8) held as `modifiers` says. */
    const pressIn = async (target: DemoBrowser, key: string, modifiers = 0): Promise<void> => {
      const internals = target as unknown as Internals;
      const known = keys[key];
      if (known === undefined) throw new Error(`No key ${key}.`);
      const sessionId = internals.pages.at(-1)?.sessionId;
      const text = modifiers === 0 ? known.text : undefined;
      const common = { key, code: known.code, windowsVirtualKeyCode: known.keyCode, modifiers };
      await internals.call("Input.dispatchKeyEvent", { type: text === undefined ? "rawKeyDown" : "keyDown", ...common, ...(text === undefined ? {} : { text }) }, sessionId);
      await internals.call("Input.dispatchKeyEvent", { type: "keyUp", ...common }, sessionId);
    };
    const press = (key: string, modifiers = 0): Promise<void> => pressIn(browser, key, modifiers);

    // Each step key, alone: told, and kept from the page, its press and its release.
    await press("PageDown");
    await press("PageUp");
    await press("Enter");
    await until(() => steps.length === 3, "the three step keys");
    expect(steps).toEqual(["next", "previous", "run"]);
    expect(await seen()).toEqual([]);
    // Enter did not send the form, and Page Down did not scroll the page.
    expect(await browser.evaluate("window.sent")).toBe(0);
    expect(await scrolled()).toBe(0);

    // The arrows still scroll the page, and are the page's.
    await browser.evaluate(`document.activeElement.blur()`);
    await press("ArrowDown");
    const started = Date.now();
    while ((await scrolled()) === 0 && Date.now() - started < 5000) await new Promise((done) => setTimeout(done, 25));
    expect(await scrolled()).toBeGreaterThan(0);
    expect(await seen()).toEqual(["keydown ArrowDown", "keyup ArrowDown"]);

    // With Ctrl, Alt or Shift held, the keys are the page's.
    await browser.evaluate("window.seen = []");
    await press("Enter", 2);
    await press("PageDown", 1);
    await press("PageDown", 8);
    await press("Enter", 8);
    expect(await seen()).toEqual([
      "keydown Control+Enter",
      "keyup Control+Enter",
      "keydown Alt+PageDown",
      "keyup Alt+PageDown",
      "keydown Shift+PageDown",
      "keyup Shift+PageDown",
      "keydown Shift+Enter",
      "keyup Shift+Enter",
    ]);
    // So is an Enter that ends an input method's character, rather than a step.
    await browser.evaluate("window.seen = []");
    await browser.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true }))`);
    expect(await seen()).toEqual(["keydown Enter"]);
    await new Promise((done) => setTimeout(done, 200));
    expect(steps).toEqual(["next", "previous", "run"]);
    await browser.close();

    // The browser opened to sign in leaves every key to the page: Enter sends its forms.
    const signIn = new DemoBrowser(
      { executable: chrome ?? "", profile, kiosk: false, headless: true },
      { frame: () => undefined, pointer: () => undefined, back: () => undefined, step: (key) => steps.push(key), closed: () => undefined },
    );
    await signIn.open(`data:text/html,${encodeURIComponent(page)}`);
    await until(() => signIn.tabs === 1, "the page");
    await signIn.evaluate(`new Promise((done) => document.readyState === "complete" ? done() : addEventListener("load", () => done()))`);
    await signIn.evaluate(`document.querySelector("#field").focus()`);
    await pressIn(signIn, "Enter");
    await pressIn(signIn, "PageDown");
    const sent = Date.now();
    while ((await signIn.evaluate("window.sent")) === 0 && Date.now() - sent < 5000) await new Promise((done) => setTimeout(done, 25));
    expect(await signIn.evaluate("window.sent")).toBe(1);
    expect(await signIn.evaluate("window.seen")).toEqual(["keydown Enter", "keyup Enter", "keydown PageDown", "keyup PageDown"]);
    expect(steps).toEqual(["next", "previous", "run"]);
    await signIn.close();
  });

  it("opens more pages in tabs of their own", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    const browser = new DemoBrowser({ executable: chrome ?? "", profile, kiosk: false, headless: true }, { frame: () => undefined, pointer: () => undefined, back: () => undefined, step: () => undefined, closed: () => undefined });
    await browser.openTab(`data:text/html,${encodeURIComponent("<p>one</p>")}`);
    await browser.openTab(`data:text/html,${encodeURIComponent("<p>two</p>")}`);
    await until(() => browser.tabs === 2, "two tabs");
    await browser.close();
  });

  it("says a browser that cannot be started cannot", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    const browser = new DemoBrowser({ executable: join(profile, "no-such-chrome"), profile, kiosk: true, headless: true }, { frame: () => undefined, pointer: () => undefined, back: () => undefined, step: () => undefined, closed: () => undefined });
    await expect(browser.open("about:blank")).rejects.toThrow(/could not be started/);
  });
});

describe("the demo browser's program and environment", () => {
  it("is the one BURFDECK_BROWSER names, or the first Chrome on the path", () => {
    expect(findChrome({ BURFDECK_BROWSER: "/opt/my-chrome", PATH: "/usr/bin" })).toBe("/opt/my-chrome");
    expect(findChrome({ PATH: "/no/such/folder" })).toBeUndefined();
  });

  it("starts without the AppImage's own libraries, which would break Chrome", () => {
    const cleaned = chromeEnvironment({ APPDIR: "/tmp/.mount_x", LD_LIBRARY_PATH: "/tmp/.mount_x/usr/lib:/usr/lib", PATH: "/tmp/.mount_x/usr/bin:/usr/bin", HOME: "/home/me", APPIMAGE: "/a.AppImage" });
    expect(cleaned).toEqual({ LD_LIBRARY_PATH: "/usr/lib", PATH: "/usr/bin", HOME: "/home/me" });
    expect(chromeEnvironment({ PATH: "/usr/bin" })).toEqual({ PATH: "/usr/bin" });
  });
});
