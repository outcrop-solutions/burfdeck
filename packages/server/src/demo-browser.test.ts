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

  it("opens more pages in tabs of their own", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    const browser = new DemoBrowser({ executable: chrome ?? "", profile, kiosk: false, headless: true }, { frame: () => undefined, pointer: () => undefined, back: () => undefined, closed: () => undefined });
    await browser.openTab(`data:text/html,${encodeURIComponent("<p>one</p>")}`);
    await browser.openTab(`data:text/html,${encodeURIComponent("<p>two</p>")}`);
    await until(() => browser.tabs === 2, "two tabs");
    await browser.close();
  });

  it("says a browser that cannot be started cannot", async () => {
    const profile = await mkdtemp(join(tmpdir(), "burfdeck-browser-"));
    folders.push(profile);
    const browser = new DemoBrowser({ executable: join(profile, "no-such-chrome"), profile, kiosk: true, headless: true }, { frame: () => undefined, pointer: () => undefined, back: () => undefined, closed: () => undefined });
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
