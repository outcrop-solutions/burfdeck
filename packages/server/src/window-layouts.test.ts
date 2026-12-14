// The window drawing pages in the layouts and looks their page types name, on a copy of the
// spill-test deck inside a copy of the sample project's layouts and theme, so the window and the
// measurer both have the project's files. Everything runs with no display, as in window.test.ts.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client, isPage } from "./test-client.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let project = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let appWindow: Page | undefined;
let nvim: Client | undefined;

const view = (): Page => {
  if (appWindow === undefined) throw new Error("The window did not open.");
  return appWindow;
};
const editor = (): Client => {
  if (nvim === undefined) throw new Error("No editor connection.");
  return nvim;
};

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "burfdeck-layouts-"));
  await cp(join(EXAMPLES, "layouts"), join(project, "layouts"), { recursive: true });
  await cp(join(EXAMPLES, "themes"), join(project, "themes"), { recursive: true });
  await cp(join(EXAMPLES, "spill-tests"), join(project, "deck"), { recursive: true });
  measurer = await startMeasurer();
  server = await startServer({ deck: join(project, "deck"), port: 0, measurer });
  app = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`] });
  appWindow = await app.firstWindow();
  nvim = await Client.connect(server.url);
  await until(`document.querySelector(".screen") !== null`);
}, 120_000);

afterAll(async () => {
  nvim?.close();
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (project !== "") await rm(project, { recursive: true, force: true });
});

/** Waits until `expression`, run in the window, is true (see window.test.ts for why it polls). */
async function until(expression: string, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await view().evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

const layoutsShown = (): Promise<string[]> =>
  view().evaluate<string[]>(`[...document.querySelectorAll(".screen [data-burfdeck='canvas']")].map((canvas) => canvas.dataset.layout)`);

describe("the window, with the project's layouts", () => {
  it("draws a long text-image page in text-image, then in title-body, as the measurer reports", async () => {
    const file = join(project, "deck", "pages", "lead-ins.md");
    const points = Array.from({ length: 16 }, (_, i) => `- Point ${i + 1}: a membrane lets some things through and keeps others out, which is how a cell keeps itself alive`);
    const text = ["---", "type: text-image", "---", "", "# Membranes", "", ...points].join("\n") + "\n";
    const from = editor().messages.length;
    editor().send({ type: "edit", file, text });
    const page = await editor().next(isPage("lead-ins", text), from, 15_000);
    expect(page.fit).toMatchObject({ layout: "text-image", continuesAs: "title-body" });
    await until(`document.querySelector(".screen [data-burfdeck='canvas']")?.dataset.layout === "text-image"`);
    const expected = page.fit.screens.map((_, index) => (index === 0 ? "text-image" : "title-body"));
    expect(await layoutsShown()).toEqual(expected);
  });

  it("paints a page in its page type's look: the dark look's background, title and footer mark", async () => {
    const file = join(project, "deck", "pages", "lead-ins.md");
    const text = ["---", "type: title-body-dark", "---", "", "# In the dark", "", "- One point"].join("\n") + "\n";
    editor().send({ type: "edit", file, text });
    await until(`document.querySelector(".screen [data-burfdeck='canvas']")?.dataset.look === "dark"`);
    const painted = await view().evaluate<string[]>(
      `(() => { const canvas = document.querySelector(".screen [data-burfdeck='canvas']"); return [getComputedStyle(canvas).backgroundColor, getComputedStyle(canvas.querySelector("[data-box='title']")).color, String(canvas.querySelector("[data-footer='mark']") !== null)]; })()`,
    );
    // neutral.950 behind, neutral.50 for the title, as design/tokens/look/dark.json has them.
    expect(painted).toEqual(["rgb(20, 17, 20)", "rgb(246, 238, 220)", "true"]);
  });

  it("draws a two-columns page in two columns", async () => {
    const file = join(project, "deck", "pages", "lead-ins.md");
    const text = ["---", "type: two-columns", "---", "", "# Before and after", "", "- Before: one connector per app", "- After: one protocol for all"].join("\n") + "\n";
    editor().send({ type: "edit", file, text });
    await until(`document.querySelectorAll(".screen [data-column]").length === 2`);
    expect(await layoutsShown()).toEqual(["two-columns"]);
  });
});
