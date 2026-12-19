// What a demo needs beyond its steps, with real Docker: the questions Setup asks and the answers
// kept on this computer, the setup commands run in a terminal the presenter types in, the cleanup
// commands run at Setup, Reset and the end, a step that opens a web page in the demo browser, the
// steps that mark parts of that page, and the phone's pointer drawn in it.
//
// Built from ubuntu:24.04, as the other demo tests are, so on a machine that has that image these
// tests need no network. Skipped without Docker; the browser step is skipped without Chrome.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DemoInfo, ServerMessage } from "@burfdeck/desktop/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DemoBrowser } from "./demo-browser.js";
import { DemoRoom } from "./demos.js";
import { testChrome } from "./test-chrome.js";

const docker = (...args: string[]): string => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const hasDocker = ((): boolean => {
  try {
    docker("version", "--format", "{{.Server.Version}}");
    return true;
  } catch {
    return false;
  }
})();
if (!hasDocker) console.warn("Skipping the demo setup tests: Docker is not installed or not running.");
const chrome = await testChrome();

/** A window, as the demo room sees it: every message it was sent. */
class Window {
  readonly messages: ServerMessage[] = [];
  screen(channel: string): string {
    return this.messages
      .filter((message): message is Extract<ServerMessage, { type: "demo-output" }> => message.type === "demo-output" && message.demo === channel)
      .map((message) => message.data)
      .join("");
  }
  all<T extends ServerMessage["type"]>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.messages.filter((message): message is Extract<ServerMessage, { type: T }> => message.type === type);
  }
}

const lines = (...text: string[]): string => text.join("\n") + "\n";

/** Waits until `ready` holds, checking every 50 milliseconds, for up to 20 seconds. */
const until = async (ready: () => boolean, what: string): Promise<void> => {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 20_000) throw new Error(`Gave up waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 50));
  }
};

describe.skipIf(!hasDocker)("a demo's questions, setup, cleanup and browser steps", { timeout: 120_000 }, () => {
  let deck = "";
  let settings = "";
  let keyFile = "";
  let site: Server;
  let siteAddress = "";
  const asked: string[] = [];
  const everyone: ServerMessage[] = [];
  // The keys the demo room handed to a presenting window to press, from the demo browser's page.
  const presses: string[] = [];
  const cleaned = (): Extract<ServerMessage, { type: "demo-cleaned" }>[] =>
    everyone.filter((message): message is Extract<ServerMessage, { type: "demo-cleaned" }> => message.type === "demo-cleaned");
  let room: DemoRoom<Window>;
  const window = new Window();
  const latest = (): DemoInfo | undefined =>
    everyone.findLast((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos")?.demos.find((demo) => demo.name === "repo");
  const container = (): string => `burfdeck-demo-${createHash("sha256").update(deck).digest("hex").slice(0, 10)}-repo`;

  /** Answers the setup terminal's passphrase prompt, once it has asked, and waits for it to finish. */
  const unlock = async (passphrase: string): Promise<void> => {
    const before = window.all("demo-setup-terminal").filter((message) => message.state !== "running").length;
    await until(() => window.screen("repo#setup").split("Passphrase:").length - 1 > before, "the passphrase prompt");
    room.input("repo#setup", `${passphrase}\r`);
    await until(() => window.all("demo-setup-terminal").filter((message) => message.state !== "running").length > before, "the setup commands to finish");
  };

  beforeAll(async () => {
    deck = await mkdtemp(join(tmpdir(), "burfdeck-demo-setup-"));
    settings = await mkdtemp(join(tmpdir(), "burfdeck-settings-"));
    keyFile = join(settings, "my-key");
    await writeFile(keyFile, "the presenter's key\n");
    // The page presses Ctrl ] itself, once, a moment after it loads, as the presenter would to go
    // back to the terminal. Loaded again, it would press it again.
    // Pages under /stay/ press nothing, so the browser stays on show; each request is kept.
    site = createServer((request, response) => {
      asked.push(request.url ?? "");
      if (request.url?.startsWith("/stay/") === true) response.end(`<h1>${request.url}</h1>`);
      else response.end(`<h1>The repository</h1><script>setTimeout(() => dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, code: "BracketRight", key: "]" })), 1500)</script>`);
    });
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
    const address = site.address();
    siteAddress = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/`;

    const repo = join(deck, "demos", "repo");
    await mkdir(repo, { recursive: true });
    await writeFile(join(repo, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo"));
    await writeFile(
      join(repo, "demo.toml"),
      lines(
        'title = "A repository"',
        "[[ask]]",
        'question = "Where is your key?"',
        'mount = "/keys/key"',
        "[[ask]]",
        'question = "Your name?"',
        'env = "DEMO_NAME"',
        'default = "Ada"',
        "[[setup]]",
        `run = 'read -r -p "Passphrase: " phrase; echo "$phrase" > /tmp/unlocked'`,
        "[[step]]",
        'run = "cat /keys/key; echo name=$DEMO_NAME; cat /tmp/unlocked"',
        "[[step]]",
        `open = "${siteAddress}"`,
        "[[step]]",
        "show-browser = true",
        // Two pages in a row, then a command: the browser moves with the steps while on show.
        "[[step]]",
        `open = "${siteAddress}stay/one"`,
        "[[step]]",
        `open = "${siteAddress}stay/two"`,
        "[[step]]",
        'run = "echo back in the terminal"',
        // Marks on the page: a part named by a CSS selector, text, and a part the page does not have.
        "[[step]]",
        'mark-page = "h1"',
        'callout = "Its title"',
        "[[step]]",
        'mark = "The repository"',
        "[[step]]",
        'mark-page = "#no-such-part"',
        "[[step]]",
        'run = "echo marks gone"',
        // Stands up what the demo works on: here a file, standing in for a repository on GitHub.
        "[[prepare]]",
        'run = "echo standing up; date +%s%N > /tmp/prepared"',
        "[[cleanup]]",
        'run = "false"',
        // Takes down what prepare stood up, as deleting the repository would.
        "[[cleanup]]",
        'run = "rm -f /tmp/prepared; touch /tmp/cleaned"',
      ),
    );
    room = new DemoRoom<Window>(
      { deck, settings, ...(chrome === undefined ? {} : { browser: { executable: chrome, headless: true } }) },
      { send: (to, message) => to.messages.push(message), broadcast: (message) => everyone.push(message), press: (action) => presses.push(action) },
    );
    await room.read();
  });

  afterAll(async () => {
    await room.close();
    site.close();
    try {
      docker("image", "rm", "-f", container());
    } catch {
      // Never built.
    }
    for (const folder of [deck, settings]) if (folder !== "") await rm(folder, { recursive: true, force: true });
  });

  it("asks its questions at Setup, then runs its setup commands in a terminal the presenter types in, its cleanup, then its prepare commands", async () => {
    const setup = room.runSetup(window);
    await until(() => window.all("demos-ask").length > 0, "the questions");
    const questions = window.all("demos-ask")[0]?.questions ?? [];
    expect(questions.map(({ question, answer, file }) => ({ question, answer, file }))).toEqual([
      { question: "Where is your key?", answer: "", file: true },
      { question: "Your name?", answer: "Ada", file: false },
    ]);
    room.answer(window, [
      { demo: "repo", key: "/keys/key", answer: keyFile },
      { demo: "repo", key: "$DEMO_NAME", answer: "Grace" },
    ]);
    await until(() => window.all("demo-setup-terminal").length > 0, "the setup terminal");
    expect(window.all("demo-setup-terminal")[0]).toMatchObject({ demo: "repo", title: "A repository", channel: "repo#setup", state: "running" });
    await unlock("s3cret");
    await setup;
    expect(window.all("demo-setup-terminal").at(-1)?.state).toBe("done");
    expect(latest()?.state).toBe("ready");
    // Every cleanup command ran, the one after a failure too, and the failure was named.
    expect(cleaned().at(-1)).toEqual({ type: "demo-cleaned", demo: "repo", title: "A repository", problems: ["false: it ended with code 1"] });
    expect(docker("exec", container(), "ls", "/tmp/cleaned")).toBe("/tmp/cleaned");
    // Prepare ran after the cleanup, so what it stood up is still there; and in the setup terminal,
    // which stayed open from the setup commands to the prepare commands and ended once.
    expect(docker("exec", container(), "ls", "/tmp/prepared")).toBe("/tmp/prepared");
    expect(window.screen("repo#setup")).toMatch(/Passphrase:[\s\S]*Cleaning up what an earlier run left[\s\S]*Preparing what the demo works on[\s\S]*standing up/);
    expect(window.all("demo-setup-terminal").map((message) => message.state)).toEqual(["running", "done"]);
    // The answers are kept in the settings folder, not the deck.
    expect(JSON.parse(await readFile(join(settings, "demo-answers.json"), "utf8"))).toEqual({ [deck]: { repo: { "/keys/key": keyFile, $DEMO_NAME: "Grace" } } });
  });

  it("gives the container the file read-only, and the text in its variable", async () => {
    await room.open(window, "repo", { cols: 100, rows: 24 });
    await until(() => window.screen("repo").includes("cat /keys/key"), "the first step");
    room.input("repo", "\r");
    await until(() => window.screen("repo").includes("s3cret"), "the step's output");
    expect(window.screen("repo")).toContain("the presenter's key");
    expect(window.screen("repo")).toContain("name=Grace");
    expect(docker("exec", container(), "sh", "-c", "echo x > /keys/key 2>&1 || echo refused")).toContain("refused");
  });

  it("asks nothing the second time, unless an answer stopped working", async () => {
    const asked = window.all("demos-ask").length;
    const setup = room.runSetup(window);
    await unlock("again");
    await setup;
    expect(window.all("demos-ask").length).toBe(asked);

    await rm(keyFile);
    const third = room.runSetup(window);
    await until(() => window.all("demos-ask").length > asked, "the question asked again");
    expect(window.all("demos-ask").at(-1)?.questions[0]?.problem).toBe(`There is no file or folder at ${keyFile}, the answer to "Where is your key?".`);
    await writeFile(keyFile, "the presenter's key\n");
    room.answer(window, [{ demo: "repo", key: "/keys/key", answer: keyFile }]);
    await unlock("third");
    await third;
    expect(latest()?.state).toBe("ready");
  });

  it("leaves a demo unstarted when its questions are cancelled", async () => {
    const asked = window.all("demos-ask").length;
    const setup = room.runSetup(window, true);
    await until(() => window.all("demos-ask").length > asked, "the questions, asked again on request");
    room.answer(window, undefined);
    await setup;
    expect(latest()).toMatchObject({ state: "failed", detail: "Its questions were not answered, so it was not started." });
  });

  it("runs the cleanup, then the setup and prepare commands again, on Reset", async () => {
    const before = cleaned().length;
    const stoodUp = docker("exec", container(), "cat", "/tmp/prepared");
    const reset = room.reset("repo", window);
    await unlock("after reset");
    await reset;
    // Cleaned up once, in the old container, and not again after the setup commands.
    expect(cleaned().length).toBe(before + 1);
    expect(latest()?.state).toBe("ready");
    expect(docker("exec", container(), "cat", "/tmp/unlocked")).toBe("after reset");
    // Stood up again, fresh.
    expect(docker("exec", container(), "cat", "/tmp/prepared")).not.toBe(stoodUp);
  });

  it.skipIf(chrome === undefined)("opens a browser step's page on Enter, keeps it running behind the terminal on Ctrl ], shows it again, and closes it", async () => {
    await room.open(window, "repo", { cols: 100, rows: 24 });
    room.step("repo", 1);
    await until(() => latest()?.step === 1, "the browser step");
    // Typed on the line since the step was put there: Enter is the shell's, not the browser's.
    room.input("repo", "echo typed");
    await room.enter("repo");
    await until(() => window.screen("repo").includes("typed\r\n"), "the typed command to run");
    expect(latest()?.browsing).toBe(false);
    // Before any page is open, there is none to show again.
    await expect(room.showBrowser("repo")).rejects.toThrow(/not open for this demo/);

    room.step("repo", 1);
    await room.enter("repo");
    expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
    await until(() => window.all("demo-frame").length > 0, "a picture of the page");

    // Ctrl ] in the page: back to the terminal, the browser left running.
    await until(() => latest()?.browsing === false, "Ctrl ] in the page");
    expect(latest()?.browserOpen).toBe(true);

    // Ctrl Shift B shows it again, as it was: not loaded again, so its Ctrl ] does not come again.
    await room.showBrowser("repo");
    expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
    await new Promise((done) => setTimeout(done, 2500));
    expect(latest()?.browsing).toBe(true);

    // A show-browser step does the same, from the terminal.
    await room.closeBrowser();
    await until(() => latest()?.browserOpen === false, "the browser to close");
    room.step("repo", 1);
    await room.enter("repo");
    await until(() => latest()?.browsing === false && latest()?.browserOpen === true, "Ctrl ] in the page again");
    room.step("repo", 2);
    await until(() => latest()?.step === 2, "the show-browser step");
    await room.enter("repo");
    expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
    expect(latest()?.ran).toContain(2);

    await room.closeBrowser();
    await until(() => latest()?.browserOpen === false, "the browser to close");
    expect(latest()?.browsing).toBe(false);
  });

  it.skipIf(chrome === undefined)("moves the browser from page to page as the steps move while it is on show, and goes back to the terminal for a command", async () => {
    await room.open(window, "repo", { cols: 100, rows: 24 });
    room.step("repo", 3);
    await room.enter("repo");
    expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
    // The next page opens in the same browser on the step alone, with no Enter, and counts as run.
    room.step("repo", 4);
    await until(() => asked.includes("/stay/two"), "the next page to load");
    await until(() => latest()?.ran.includes(4) === true, "the page step to count as run");
    expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
    // A command: back to the terminal, the browser left running behind it, the command not run.
    room.step("repo", 5);
    await until(() => latest()?.browsing === false, "back to the terminal");
    expect(latest()?.browserOpen).toBe(true);
    await until(() => window.screen("repo").includes("echo back in the terminal"), "the command on the input line");
    expect(window.screen("repo")).not.toContain("back in the terminal\r\n");
    await room.closeBrowser();
    await until(() => latest()?.browserOpen === false, "the browser to close");
  });

  it.skipIf(chrome === undefined)("hands Page Down, Page Up and Enter pressed in the page to a presenting window, only while the page is on show for the demo", async () => {
    await room.open(window, "repo", { cols: 100, rows: 24 });
    const browser = (): DemoBrowser | undefined => (room as unknown as { browser?: DemoBrowser }).browser;
    const key = async (name: string): Promise<void> => {
      await browser()?.evaluate(`dispatchEvent(new KeyboardEvent("keydown", { key: "${name}", code: "${name}" }))`);
    };
    presses.length = 0;
    try {
      room.step("repo", 3);
      await room.enter("repo");
      expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
      await key("PageDown");
      await key("PageUp");
      await key("Enter");
      await until(() => presses.length === 3, "the three keys");
      expect(presses).toEqual(["demo-next-step", "demo-previous-step", "demo-run-step"]);
      // Back in the terminal, with the page running behind it: a key that still reaches the page
      // is not the presenter's, and is not passed on.
      room.step("repo", 5);
      await until(() => latest()?.browsing === false, "back to the terminal");
      await key("PageDown");
      await new Promise((done) => setTimeout(done, 300));
      expect(presses).toHaveLength(3);
    } finally {
      await room.closeBrowser();
      await until(() => latest()?.browserOpen === false, "the browser to close");
    }
  });

  it.skipIf(chrome === undefined)("draws the phone's pointer in the page only while the room sees the page, and takes it off when the room stops seeing it", async () => {
    await room.open(window, "repo", { cols: 100, rows: 24 });
    const browser = (): DemoBrowser | undefined => (room as unknown as { browser?: DemoBrowser }).browser;
    /** Whether the page shows the pointer's dot, read from the page itself. */
    const dotShown = async (): Promise<boolean> => {
      // Drawn on the page's next frame.
      await browser()?.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))");
      return (await browser()?.evaluate(`(() => { const screen = document.querySelector("burfdeck-layer")?.shadowRoot.querySelector(".screen"); return screen !== undefined && screen !== null && getComputedStyle(screen).display !== "none"; })()`)) === true;
    };
    const at = (x: number) => ({ kind: "point" as const, stroke: 0, x, y: 0.5 });
    const settled = (): Promise<unknown> => new Promise((done) => setTimeout(done, 100));
    /**
     * Sends positions, as a phone does while its pointer is on, until the page shows the dot: a
     * busy machine may take longer than the half second the dot lasts after one position.
     */
    const showsDot = async (...args: [ReturnType<typeof at>, Parameters<DemoRoom<Window>["pointer"]>[1], string | undefined]): Promise<boolean> => {
      for (const started = Date.now(); Date.now() - started < 10_000; ) {
        room.pointer(...args);
        await settled();
        if (await dotShown()) return true;
      }
      return false;
    };
    try {
      room.step("repo", 3);
      await room.enter("repo");
      expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
      // The presenting windows show this demo, and the browser is on show for it: drawn in the page.
      expect(await showsDot(at(0.4), undefined, "repo")).toBe(true);
      // The windows went back to the slide: the page's dot goes at once, not half a second later.
      room.pointer(at(0.5), undefined, undefined);
      await settled();
      expect(await dotShown()).toBe(false);
      expect(await showsDot(at(0.5), { size: 1, trail: 0, colour: "green" }, "repo")).toBe(true);
      expect(await browser()?.evaluate(`getComputedStyle([...document.querySelector("burfdeck-layer").shadowRoot.querySelectorAll(".dot")].at(-1)).backgroundColor`)).toBe("rgb(31, 157, 99)");
      // A command: the terminal is on show, the browser running behind it. Its page has no dot.
      room.step("repo", 5);
      await until(() => latest()?.browsing === false, "back to the terminal");
      room.pointer(at(0.6), undefined, "repo");
      await settled();
      expect(await dotShown()).toBe(false);
    } finally {
      await room.closeBrowser();
      await until(() => latest()?.browserOpen === false, "the browser to close");
    }
    // With no browser, a position is passed over without trouble.
    room.pointer(at(0.6), undefined, "repo");
  });

  it.skipIf(chrome === undefined)("marks the page on Enter on a mark step, says when nothing matches, and clears the marks when a command runs", async () => {
    await room.open(window, "repo", { cols: 100, rows: 24 });
    const found = (index: number): boolean | undefined => latest()?.steps[index]?.found;
    /** How many pieces of marks the page has, read from the page itself. */
    const pieces = async (): Promise<number> => {
      const browser = (room as unknown as { browser?: DemoBrowser }).browser;
      return (await browser?.evaluate(`document.querySelector("burfdeck-layer")?.shadowRoot.querySelectorAll(".piece").length ?? 0`)) as number;
    };
    const enterOn = async (index: number): Promise<void> => {
      room.step("repo", index);
      await until(() => latest()?.step === index, `step ${index + 1} on the line`);
      await room.enter("repo");
    };

    // No page open for this demo: nothing to find, and the step is run.
    expect(found(6)).toBeUndefined();
    await enterOn(6);
    expect(found(6)).toBe(false);
    expect(latest()?.ran).toContain(6);

    // The page opens, then presses Ctrl ] itself: the browser is left running behind the terminal.
    await enterOn(1);
    await until(() => latest()?.browsing === false && latest()?.browserOpen === true, "Ctrl ] in the page");
    // A mark-page step shows it again, marked.
    await enterOn(6);
    expect(latest()).toMatchObject({ browsing: true, browserOpen: true });
    expect(found(6)).toBe(true);
    expect(await pieces()).toBe(1);
    // Text, while the page is on show, adds a second mark.
    await enterOn(7);
    expect(found(7)).toBe(true);
    expect(await pieces()).toBe(2);
    // A part the page does not have: not found, and the marks already there stay.
    await enterOn(8);
    expect(found(8)).toBe(false);
    expect(await pieces()).toBe(2);
    // A command run clears them, from the page still running behind the terminal.
    await enterOn(9);
    await until(() => window.screen("repo").includes("marks gone\r\n"), "the command to run");
    expect(latest()?.browsing).toBe(false);
    await until(() => latest()?.ran.includes(9) === true, "the command to count as run");
    expect(await pieces()).toBe(0);
    // What was found is kept, for the presenter view and the phone.
    expect([found(6), found(7), found(8)]).toEqual([true, true, false]);
    await room.closeBrowser();
    await until(() => latest()?.browserOpen === false, "the browser to close");
  });

  it("cleans up every running demo when asked, without closing, and stops its container", async () => {
    const before = cleaned().length;
    await room.cleanUpNow();
    expect(cleaned().length).toBe(before + 1);
    expect(everyone.findLast((message) => message.type === "demos-cleaned-up")).toEqual({ type: "demos-cleaned-up", demos: ["A repository"] });
    expect(docker("ps", "-a", "--filter", `name=^${container()}$`, "--format", "{{.Names}}")).toBe("");
    // Shown again, it asks for its setup commands to run first, as after a restart.
    const later = new Window();
    await expect(room.open(later, "repo")).rejects.toThrow(/setup commands to run first/);
    room.leave(later);
  });

  it("stops the setup commands when the presenter wants out, and leaves the demo not ready, saying why", async () => {
    const before = window.all("demo-setup-terminal").filter((message) => message.state !== "running").length;
    const asked = window.screen("repo#setup").split("Passphrase:").length - 1;
    const setup = room.runSetup(window);
    await until(() => window.screen("repo#setup").split("Passphrase:").length - 1 > asked, "the passphrase prompt");
    room.stopSetup("repo#setup");
    await setup;
    const ended = window.all("demo-setup-terminal").filter((message) => message.state !== "running");
    expect(ended.length).toBe(before + 1);
    expect(ended.at(-1)).toMatchObject({ state: "failed", detail: "Its setup was stopped before it finished: run Setup again when ready." });
    expect(latest()).toMatchObject({ state: "failed", detail: "Its setup was stopped before it finished: run Setup again when ready." });
  });

  it("closes without waiting for setup commands still waiting for the presenter, and cleans up as it does", async () => {
    const before = cleaned().length;
    const asked = window.screen("repo#setup").split("Passphrase:").length - 1;
    void room.runSetup(window);
    await until(() => window.screen("repo#setup").split("Passphrase:").length - 1 > asked, "the passphrase prompt");
    const started = Date.now();
    await room.close();
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(cleaned().length).toBe(before + 1);
  });
});

describe.skipIf(!hasDocker)("a demo whose prepare command fails", { timeout: 120_000 }, () => {
  let deck = "";
  let settings = "";
  let room: DemoRoom<Window>;
  const window = new Window();
  const everyone: ServerMessage[] = [];
  const container = (): string => `burfdeck-demo-${createHash("sha256").update(deck).digest("hex").slice(0, 10)}-board`;

  beforeAll(async () => {
    deck = await mkdtemp(join(tmpdir(), "burfdeck-demo-prepare-"));
    settings = await mkdtemp(join(tmpdir(), "burfdeck-settings-"));
    const board = join(deck, "demos", "board");
    await mkdir(board, { recursive: true });
    await writeFile(join(board, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo"));
    // No setup commands: the prepare commands open the terminal on their own.
    await writeFile(join(board, "demo.toml"), lines('title = "A board"', "[[prepare]]", 'run = "echo making the issues; exit 3"', "[[prepare]]", 'run = "echo never reached"'));
    room = new DemoRoom<Window>({ deck, settings }, { send: (to, message) => to.messages.push(message), broadcast: (message) => everyone.push(message) });
    await room.read();
  });

  afterAll(async () => {
    await room.close();
    try {
      docker("image", "rm", "-f", container());
    } catch {
      // Never built.
    }
    for (const folder of [deck, settings]) if (folder !== "") await rm(folder, { recursive: true, force: true });
  });

  it("fails the demo, saying so in the terminal the presenter watched, and runs no prepare command after it", async () => {
    await room.runSetup(window);
    const problem = "A prepare command failed (it ended with code 3): its terminal shows why.";
    expect(window.all("demo-setup-terminal").map(({ state, detail }) => ({ state, detail }))).toEqual([{ state: "running", detail: undefined }, { state: "failed", detail: problem }]);
    expect(window.screen("board#setup")).toContain("making the issues");
    expect(window.screen("board#setup")).not.toContain("never reached");
    const demo = everyone.findLast((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos")?.demos.find((each) => each.name === "board");
    expect(demo).toMatchObject({ state: "failed", detail: problem });
  });
});
