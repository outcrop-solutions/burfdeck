// Transitions while presenting: the room's window, on a copy of the spill-test deck inside a copy
// of the sample project, whose burfdeck theme is given a push of a second and a half: long enough
// to catch both screens on the stage while it plays. Everything runs with no display, as in
// window.test.ts.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { ServerMessage } from "@burfdeck/desktop/protocol";
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client } from "./test-client.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let project = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let room: Page | undefined;

const view = (): Page => {
  if (room === undefined) throw new Error("The presenting window did not open.");
  return room;
};

/** Waits until `expression`, run in the window, is true (see window.test.ts for why it polls). */
async function until(expression: string, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view().evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The presenting window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

/**
 * Each screen on the stage, oldest first: its page and screen, how its running animation starts
 * (a move, a cut-out shape or a swept angle) and plays, and the mask and layer it has meanwhile.
 */
const onStage = (): Promise<{ page: string; screen: string; from: string; clip: string; sweep: string; direction: string; mask: string; layer: string }[]> =>
  view().evaluate(`[...document.querySelectorAll("#stage > .frame")].map((frame) => {
    const canvas = frame.querySelector("[data-burfdeck='canvas']");
    const animation = frame.getAnimations()[0];
    const first = animation?.effect?.getKeyframes()[0];
    return {
      page: canvas?.dataset.page ?? "",
      screen: canvas?.dataset.screen ?? "",
      from: first?.transform ?? "",
      clip: first?.clipPath ?? "",
      sweep: first?.["--burfdeck-sweep"] ?? "",
      direction: animation?.effect?.getTiming().direction ?? "",
      mask: frame.style.maskImage,
      layer: frame.style.zIndex,
    };
  })`);

/**
 * Gives the theme another transition, and moves on (→) until a move plays it: the window has the
 * theme again only once the server has read the saved file and sent it on.
 */
async function transitionBecomes(effect: string, played: (stage: Awaited<ReturnType<typeof onStage>>) => boolean): Promise<Awaited<ReturnType<typeof onStage>>> {
  const file = join(project, "themes", "burfdeck", "theme.toml");
  await writeFile(file, (await readFile(file, "utf8")).replace(/\[transition\]\neffect = "[a-z]+"/, `[transition]\neffect = "${effect}"`));
  const deadline = Date.now() + 15_000;
  for (;;) {
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
    await view().keyboard.press("ArrowRight");
    await until(`document.querySelectorAll("#stage > .frame").length === 2`);
    const stage = await onStage();
    if (played(stage)) return stage;
    if (Date.now() > deadline) throw new Error(`No move played the ${effect} transition: ${JSON.stringify(stage)}`);
    await new Promise((done) => setTimeout(done, 300));
  }
}

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "burfdeck-transitions-"));
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "deck"), { recursive: true });
  await appendFile(join(project, "themes", "burfdeck", "theme.toml"), '\n[transition]\neffect = "push"\nseconds = 1.5\n');
  measurer = await startMeasurer();
  server = await startServer({ deck: join(project, "deck"), port: 0, measurer });
  app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present"] });
  room = await app.firstWindow();
  await until(`document.querySelector("#stage [data-burfdeck='canvas']")?.dataset.page === "one-long-list"`);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (project !== "") await rm(project, { recursive: true, force: true });
});

describe("a theme's transition, while presenting", () => {
  it("pushes the next screen in from the right over the one before, then leaves only the new one", async () => {
    await view().keyboard.press("ArrowRight");
    await until(`document.querySelectorAll("#stage > .frame").length === 2`);
    const stage = await onStage();
    expect(stage.map(({ page, screen }) => `${page} ${screen}`)).toEqual(["one-long-list 0", "one-long-list 1"]);
    expect(stage[1]?.from).toBe("translateX(100vw)");
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
    expect((await onStage()).map(({ page, screen }) => `${page} ${screen}`)).toEqual(["one-long-list 1"]);
  });

  it("pushes back from the left on ←", async () => {
    await view().keyboard.press("ArrowLeft");
    await until(`document.querySelectorAll("#stage > .frame").length === 2`);
    expect((await onStage())[1]?.from).toBe("translateX(-100vw)");
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
  });

  it("finishes a transition at once when the lecturer moves again before it ends", async () => {
    await view().keyboard.press("ArrowRight");
    await until(`document.querySelectorAll("#stage > .frame").length === 2`);
    await view().keyboard.press("ArrowRight");
    await until(`document.querySelector("#stage > .frame:last-child [data-burfdeck='canvas']")?.dataset.page === "sub-bullets-split"`);
    // Never more than the screen leaving and the one arriving.
    expect((await onStage()).length).toBeLessThanOrEqual(2);
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
  });

  it("sweeps the next screen in like a clock hand from twelve, masked until the sweep is done", async () => {
    const stage = await transitionBecomes("clock", (each) => each[1]?.sweep === "0deg");
    expect(stage[1]?.mask).toContain("conic-gradient");
    // Once swept, the mask goes, or the screen would be hidden again.
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
    expect((await onStage())[0]?.mask).toBe("");
  }, 30_000);

  it("wipes across going forward, and back on ← by wiping the screen being left away over the one before", async () => {
    const forward = await transitionBecomes("wipe", (each) => each[1]?.clip === "inset(0px 100% 0px 0px)");
    expect(forward[1]?.direction).toBe("normal");
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
    await view().keyboard.press("ArrowLeft");
    await until(`document.querySelectorAll("#stage > .frame").length === 2`);
    // The screen being left is the one that moves, above the one returned to, playing the wipe backwards.
    const [leaving] = await onStage();
    expect(leaving).toMatchObject({ clip: "inset(0px 100% 0px 0px)", direction: "reverse", layer: "1" });
    await until(`document.querySelectorAll("#stage > .frame").length === 1`, 5000);
  }, 30_000);
});

describe("a mistake in the theme, which can still be read", () => {
  it("is sent to every window, and shown in the presenter view, the setting using its default meanwhile", async () => {
    if (server === undefined) throw new Error("The server did not start.");
    const file = join(project, "themes", "burfdeck", "theme.toml");
    await appendFile(file, "\n[build]\nseconds = 35\n");
    const client = await Client.connect(server.url);
    let presenting: ElectronApplication | undefined;
    try {
      const deck = await client.next((message): message is Extract<ServerMessage, { type: "deck" }> => message.type === "deck" && (message.themeWarnings ?? []).length > 0, 0, 15_000);
      expect(deck.themeWarnings).toEqual([expect.stringMatching(/^themes\/burfdeck\/theme\.toml, line \d+: `seconds` in \[build\] must be from 0 to 10\.$/)]);
      presenting = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter"] });
      const deadline = Date.now() + 15_000;
      let presenter: Page | undefined;
      while (presenter === undefined) {
        if (Date.now() > deadline) throw new Error("The presenter view did not open.");
        presenter = presenting.windows().find((each) => each.url().includes("mode=presenter"));
        await new Promise((done) => setTimeout(done, 50));
      }
      const shown = presenter;
      const until = async (expression: string): Promise<void> => {
        const end = Date.now() + 10_000;
        while (!(await shown.evaluate<boolean>(expression))) {
          if (Date.now() > end) throw new Error(`The presenter view never showed: ${expression}`);
          await new Promise((done) => setTimeout(done, 25));
        }
      };
      await until(`document.querySelector("#presenter .theme-mistakes")?.hidden === false && document.querySelector("#presenter .theme-mistakes").textContent !== ""`);
      expect(await shown.evaluate<string>(`document.querySelector("#presenter .theme-mistakes")?.textContent ?? ""`)).toMatch(/^The theme has a mistake.*must be from 0 to 10\..*Each uses its default until it is fixed\.$/);
    } finally {
      client.close();
      await presenting?.close();
    }
  }, 60_000);
});
