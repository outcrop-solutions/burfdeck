// A deck's live demos, with real Docker: Setup builds each demo's image and starts its container,
// a window opening a demo gets a shell in it with the first step waiting on the input line, steps
// move with the presenter, Reset gives a fresh container, and closing leaves nothing running.
//
// The demo is built from ubuntu:24.04, so on a machine that has that image these tests need no
// network. On a machine without Docker they are skipped, and say so.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DemoInfo, ServerMessage } from "@burfdeck/desktop/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoRoom } from "./demos.js";

const docker = (...args: string[]): string => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const hasDocker = ((): boolean => {
  try {
    docker("version", "--format", "{{.Server.Version}}");
    return true;
  } catch {
    return false;
  }
})();
if (!hasDocker) console.warn("Skipping the demo tests: Docker is not installed or not running.");

/** A window, as the demo room sees it: every message it was sent. */
class Window {
  readonly messages: ServerMessage[] = [];
  /** Everything the demo's terminal wrote to this window, as one text. */
  screen(demo: string): string {
    return this.messages
      .filter((message): message is Extract<ServerMessage, { type: "demo-output" }> => message.type === "demo-output" && message.demo === demo)
      .map((message) => message.data)
      .join("");
  }
}

const lines = (...text: string[]): string => text.join("\n") + "\n";

describe.skipIf(!hasDocker)("a deck's demos", { timeout: 120_000 }, () => {
  let deck = "";
  const everyone: ServerMessage[] = [];
  let room: DemoRoom<Window>;
  const window = new Window();
  const latest = (): DemoInfo[] => everyone.findLast((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos")?.demos ?? [];
  const stateOf = (name: string): DemoInfo | undefined => latest().find((demo) => demo.name === name);

  /** Waits until `ready` holds, checking every 50 milliseconds, for up to 20 seconds. */
  const until = async (ready: () => boolean, what: string): Promise<void> => {
    const started = Date.now();
    while (!ready()) {
      if (Date.now() - started > 20_000) throw new Error(`Gave up waiting for ${what}.`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  /** This deck's hello container's name, or "" when none runs. By the deck's own label, since another test may run a "hello" too. */
  const container = (): string =>
    docker("ps", "--filter", `label=burfdeck.deck=${createHash("sha256").update(deck).digest("hex").slice(0, 10)}`, "--format", "{{.Names}}")
      .split("\n")
      .find((name) => name.endsWith("-hello")) ?? "";

  beforeAll(async () => {
    deck = await mkdtemp(join(tmpdir(), "burfdeck-demos-"));
    const hello = join(deck, "demos", "hello");
    await mkdir(hello, { recursive: true });
    await writeFile(join(hello, "Dockerfile"), lines("FROM ubuntu:24.04", "WORKDIR /demo", "COPY greeting.txt ."));
    await writeFile(join(hello, "greeting.txt"), "hello from the demo\n");
    await writeFile(join(hello, "demo.toml"), lines('title = "Hello"', "", "[[step]]", 'page = "intro"', 'run = "cat greeting.txt"', 'note = "First."', "", "[[step]]", 'run = "echo $((6 * 7))"'));
    // A demo with a demo.toml but nothing to build it from, and a step for a page the deck lacks.
    await mkdir(join(deck, "demos", "unbuildable"), { recursive: true });
    await writeFile(join(deck, "demos", "unbuildable", "demo.toml"), lines("[[step]]", 'page = "nowhere"', 'run = "ls"'));
    room = new DemoRoom<Window>(
      { deck, pages: () => ["intro"] },
      {
        send: (to, message) => to.messages.push(message),
        broadcast: (message) => everyone.push(message),
      },
    );
    await room.read();
  });

  afterAll(async () => {
    await room.close();
    // This deck's images only: another test may have built a "hello" of its own.
    const deckId = createHash("sha256").update(deck).digest("hex").slice(0, 10);
    for (const name of ["hello", "unbuildable"]) {
      try {
        docker("image", "rm", "-f", `burfdeck-demo-${deckId}-${name}`);
      } catch {
        // Never built.
      }
    }
    if (deck !== "") await rm(deck, { recursive: true, force: true });
  });

  it("knows each demo by its folder, with what is wrong with it, before anything is built", async () => {
    expect(room.names()).toEqual(["hello", "unbuildable"]);
    await until(() => stateOf("hello") !== undefined, "the demos' states");
    expect(stateOf("hello")).toMatchObject({ title: "Hello", network: false, state: "not-built", step: -1, ran: [], problems: [] });
    expect(stateOf("hello")?.steps).toEqual([{ page: "intro", run: "cat greeting.txt", note: "First." }, { run: "echo $((6 * 7))" }]);
    expect(stateOf("unbuildable")?.problems).toEqual([
      "demos/unbuildable/ has no Dockerfile, so it cannot be built.",
      'demos/unbuildable/demo.toml, line 1: the deck has no page "nowhere", so this slide\'s steps are never listed. `page` is a page\'s file name without .md, as deck.toml lists it.',
    ]);
  });

  it("builds every image in Setup and starts a container with no network, reporting the demo it could not build", async () => {
    await room.runSetup();
    expect(stateOf("hello")?.state).toBe("ready");
    expect(stateOf("unbuildable")?.state).toBe("failed");
    const done = everyone.findLast((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos");
    expect(done?.setup).toBe("failed");
    expect(container()).not.toBe("");
    expect(docker("inspect", "--format", "{{.HostConfig.NetworkMode}}", container())).toBe("none");
  });

  it("opens a shell in the demo with its first step on the input line, not run", async () => {
    await room.open(window, "hello", { cols: 80, rows: 24 });
    await until(() => window.screen("hello").includes("cat greeting.txt"), "the first step on the input line");
    await new Promise((done) => setTimeout(done, 300));
    expect(window.screen("hello")).not.toContain("hello from the demo");
    expect(stateOf("hello")?.step).toBe(0);
    // Enter is the presenter's.
    room.input("hello", "\r");
    await until(() => window.screen("hello").includes("hello from the demo"), "the step's output");
  });

  it("puts the next step on the line and runs it only on Enter, and goes back a step", async () => {
    room.step("hello", 1);
    await until(() => window.screen("hello").includes("echo $((6 * 7))"), "the second step");
    expect(window.screen("hello")).not.toMatch(/^42\r?$/m);
    room.input("hello", "\r");
    await until(() => /^42\r?$/m.test(window.screen("hello")), "the second step's output");
    room.step("hello", 0);
    expect(stateOf("hello")?.step).toBe(0);
    // Both steps were run, with Enter: going back a step does not unmark one.
    expect(stateOf("hello")?.ran).toEqual([0, 1]);
  });

  it("replays what the terminal wrote to a window that opens it later", async () => {
    const later = new Window();
    await room.open(later, "hello");
    const replay = later.messages.find((message) => message.type === "demo-output");
    expect(replay).toMatchObject({ replay: true });
    expect(later.screen("hello")).toContain("hello from the demo");
    expect(later.messages.find((message) => message.type === "demo-size")).toMatchObject({ cols: 80, rows: 24 });
    room.leave(later);
  });

  it("notices a demo's folder changed since its image was built", async () => {
    await writeFile(join(deck, "demos", "hello", "greeting.txt"), "hello again\n");
    await room.read();
    await until(() => stateOf("hello")?.state === "changed", "the demo to be marked changed");
  });

  it("throws the container away on Reset, and starts the shell again from the first step", async () => {
    room.input("hello", "\x05\x15touch /tmp/left-behind\r");
    await new Promise((done) => setTimeout(done, 500));
    const before = container();
    expect(docker("exec", before, "ls", "/tmp")).toContain("left-behind");
    window.messages.length = 0;
    await room.reset("hello");
    expect(docker("exec", container(), "ls", "/tmp")).not.toContain("left-behind");
    await until(() => window.screen("hello").includes("cat greeting.txt"), "the first step again");
    expect(stateOf("hello")?.ran).toEqual([]);
  });

  it("opens one shell for two windows asking at once, with the first step typed once", async () => {
    await room.reset("hello");
    const audience = new Window();
    const presenter = new Window();
    room.leave(window);
    await Promise.all([room.open(audience, "hello", { cols: 80, rows: 24 }), room.open(presenter, "hello")]);
    await new Promise((done) => setTimeout(done, 500));
    expect(audience.screen("hello").split("cat greeting.txt").length - 1).toBe(1);
    expect(presenter.screen("hello")).toBe(audience.screen("hello"));
    room.leave(audience);
    room.leave(presenter);
  });

  it("removes its containers when it closes", async () => {
    await room.close();
    await until(() => container() === "", "the container to be removed");
  });
});

describe("a deck's demos without Docker", () => {
  it("says Docker is needed, for every demo, and Setup fails saying so", async () => {
    const deck = await mkdtemp(join(tmpdir(), "burfdeck-no-docker-"));
    try {
      await mkdir(join(deck, "demos", "hello"), { recursive: true });
      await writeFile(join(deck, "demos", "hello", "demo.toml"), "");
      await writeFile(join(deck, "demos", "hello", "Dockerfile"), "FROM scratch\n");
      const told: ServerMessage[] = [];
      const room = new DemoRoom<undefined>({ deck, docker: join(deck, "no-such-docker") }, { send: () => undefined, broadcast: (message) => told.push(message) });
      await room.read();
      await room.refresh();
      const last = (): Extract<ServerMessage, { type: "demos" }> | undefined => told.findLast((message): message is Extract<ServerMessage, { type: "demos" }> => message.type === "demos");
      expect(last()?.demos[0]).toMatchObject({ state: "no-docker", detail: "Demos need Docker, and it is not installed." });
      await room.runSetup();
      expect(last()?.setup).toBe("failed");
      await room.close();
    } finally {
      await rm(deck, { recursive: true, force: true });
    }
  });
});
