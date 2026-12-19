// "Allow a phone to drive your presentations?" and the phone's state, in the real app with no
// display (issue 230): the window beside the editor, and then the presenting windows. The tests
// run with the Bluetooth service off (BURFDECK_REMOTE=off, vitest.config.ts), so a test connection
// plays its part: it says hello as the remote, sends the `remote` states a phone's comings and
// goings would make, and reads the answers the windows send back. The service's side of asking
// (holding the other phones, remembering the answer) is tested in apps/desktop/src/remote/.
import { appMain, electronPath, NO_DISPLAY, startMeasurer, type Measurer } from "@burfdeck/desktop";
import type { RemoteStatus, ServerMessage } from "@burfdeck/desktop/protocol";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client } from "./test-client.js";

const SPILL_TESTS = join(import.meta.dirname, "..", "..", "..", "examples", "spill-tests");
/** Longer than the moment after the question opens in which keys cannot answer it (phone-remote.ts, SETTLE). */
const SETTLED = 500;

let home = "";
let measurer: Measurer | undefined;
let server: Server | undefined;
let app: ElectronApplication | undefined;
let appWindow: Page | undefined;
let remote: Client | undefined;

const view = (): Page => {
  if (appWindow === undefined) throw new Error("The window did not open.");
  return appWindow;
};
const service = (): Client => {
  if (remote === undefined) throw new Error("No remote connection.");
  return remote;
};

/** Waits until `expression`, run in `page`, is true (see window.test.ts for why it polls). */
async function until(page: Page, expression: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await page.evaluate<boolean>(expression))) {
    if (Date.now() > deadline) throw new Error(`The window never showed: ${expression}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

const asking = (address: string, name: string): RemoteStatus => ({ bluetooth: "on", phones: [{ address, name, state: "asking" }], asking: { address, name } });
const open = `document.querySelector(".phone-overlay")?.hidden === false`;
const closed = `document.querySelector(".phone-overlay")?.hidden === true`;
const isAnswer = (message: ServerMessage): message is Extract<ServerMessage, { type: "remote-answer" }> => message.type === "remote-answer";

/** Sends `status` as the remote, and waits until `page` has drawn it in its bar. */
async function say(status: RemoteStatus, page = view()): Promise<void> {
  service().send({ type: "remote", remote: status });
  await new Promise((done) => setTimeout(done, 50));
  await until(page, `document.querySelector(".phone-state")?.hidden === false`);
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "burfdeck-remote-dialog-"));
  const deck = join(home, "deck");
  await cp(SPILL_TESTS, deck, { recursive: true });
  // nvim's own configuration: nothing but a quiet start.
  await mkdir(join(home, "config", "nvim"), { recursive: true });
  await writeFile(join(home, "config", "nvim", "init.lua"), "vim.opt.shortmess:append('I')\nvim.opt.swapfile = false\n");
  measurer = await startMeasurer();
  server = await startServer({ deck, port: 0, measurer });
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined && name !== "DISPLAY" && name !== "WAYLAND_DISPLAY") environment[name] = value;
  app = await electron.launch({
    executablePath: electronPath(),
    args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, `--deck=${deck}`],
    env: { ...environment, XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state") },
  });
  appWindow = await app.firstWindow();
  await until(view(), `document.querySelector(".statusbar") !== null && document.querySelector(".screen") !== null`, 30_000);
  remote = await Client.connect(server.url);
  remote.send({ type: "hello", client: "remote" });
}, 120_000);

afterAll(async () => {
  remote?.close();
  await app?.close();
  await server?.close();
  await measurer?.close();
  if (home !== "") await rm(home, { recursive: true, force: true });
});

describe("the phone remote in the window beside the editor", { timeout: 30_000 }, () => {
  it("shows nothing about a phone until the remote has said something", async () => {
    expect(await view().evaluate(`document.querySelector(".statusbar .phone-state")?.hidden`)).toBe(true);
    expect(await view().evaluate(closed)).toBe(true);
  });

  it("shows each of the phone's states in the status bar, before the assistant's", async () => {
    const bar = async (): Promise<{ kind: string; text: string; title: string; next: string }> =>
      view().evaluate(`(() => {
        const item = document.querySelector(".statusbar .phone-state");
        return { kind: item.dataset.kind, text: item.textContent, title: item.title, next: item.nextElementSibling?.className ?? "" };
      })()`);
    const shows = async (status: RemoteStatus, text: string): Promise<{ kind: string; title: string; next: string }> => {
      await say(status);
      await until(view(), `document.querySelector(".statusbar .phone-state")?.textContent === ${JSON.stringify(text)}`);
      return bar();
    };
    expect(await shows({ bluetooth: "on", phones: [] }, "Phone: waiting for one to connect")).toMatchObject({ kind: "waiting", next: "item assistant" });
    expect(await shows({ bluetooth: "on", phones: [{ address: "4C:2E:5E:11:A0:3B", name: "Pixel 10 Pro", state: "allowed" }] }, "Phone connected · Pixel 10 Pro")).toMatchObject({ kind: "connected" });
    const off = await shows({ bluetooth: "off", problem: "Bluetooth is turned off, so no phone can connect.", phones: [] }, "Bluetooth is off: phones can’t connect");
    expect(off).toMatchObject({ kind: "off", title: "Bluetooth is turned off, so no phone can connect." });
    // With no Bluetooth to use, the words are quiet, and why is said on hover.
    const none = await shows({ bluetooth: "no-adapter", problem: "This computer has no Bluetooth adapter.", phones: [] }, "No Bluetooth on this computer");
    expect(none).toMatchObject({ kind: "unavailable", title: "This computer has no Bluetooth adapter." });
    expect(await shows({ bluetooth: "no-bluez", phones: [] }, "No Bluetooth on this computer")).toMatchObject({ kind: "unavailable" });
    const failed = await shows({ bluetooth: "failed", problem: "Bluetooth would not offer the phone remote: refused.", phones: [] }, "Phone remote unavailable");
    expect(failed).toMatchObject({ kind: "unavailable", title: "Bluetooth would not offer the phone remote: refused." });
    // Clicked, it says the same in a notice.
    await view().click(".statusbar .phone-state");
    await until(view(), `document.querySelector(".toast")?.textContent?.includes("Bluetooth would not offer the phone remote: refused.") === true`);
  });

  it("asks when a phone is waiting, with the keyboard, and Allow sends the answer", async () => {
    const from = service().messages.length;
    await say(asking("4C:2E:5E:11:A0:3B", "Pixel 10 Pro"));
    await until(view(), open);
    expect(await view().evaluate(`document.querySelector(".phone-body")?.textContent`)).toContain("“Pixel 10 Pro”");
    expect(await view().evaluate(`document.querySelector(".phone-note")?.textContent`)).toBe("To remove it later, unpair it in your desktop’s Bluetooth settings.");
    expect(await view().evaluate(`document.activeElement?.className`)).toBe("phone-allow");
    expect(await view().evaluate(`document.querySelector(".statusbar .phone-state")?.textContent`)).toBe("Phone: waiting for your answer");
    await view().click(".phone-allow");
    expect(await service().next(isAnswer, from)).toEqual({ type: "remote-answer", address: "4C:2E:5E:11:A0:3B", allow: true });
    await until(view(), closed);
  });

  it("does not let a key pressed as the question opens answer it, and Enter allows once it has settled", async () => {
    const from = service().messages.length;
    await say(asking("11:22:33:44:55:66", "Work phone"));
    await until(view(), open);
    // A key already on its way, as when the question opens mid-word in nvim.
    await view().keyboard.press("Enter");
    await new Promise((done) => setTimeout(done, SETTLED));
    expect(service().messages.slice(from).some(isAnswer)).toBe(false);
    expect(await view().evaluate(open)).toBe(true);
    await view().keyboard.press("Enter");
    expect(await service().next(isAnswer, from)).toEqual({ type: "remote-answer", address: "11:22:33:44:55:66", allow: true });
    await until(view(), closed);
  });

  it("takes Esc and Not now as not allowing", async () => {
    let from = service().messages.length;
    await say(asking("AA:BB:CC:DD:EE:01", "A stranger's phone"));
    await until(view(), open);
    await new Promise((done) => setTimeout(done, SETTLED));
    await view().keyboard.press("Escape");
    expect(await service().next(isAnswer, from)).toEqual({ type: "remote-answer", address: "AA:BB:CC:DD:EE:01", allow: false });
    await until(view(), closed);
    from = service().messages.length;
    await say(asking("AA:BB:CC:DD:EE:02", "Another phone"));
    await until(view(), open);
    await view().click(".phone-not-now");
    expect(await service().next(isAnswer, from)).toEqual({ type: "remote-answer", address: "AA:BB:CC:DD:EE:02", allow: false });
    await until(view(), closed);
  });

  it("closes by itself when the phone goes away before anyone answers", async () => {
    const from = service().messages.length;
    await say(asking("AA:BB:CC:DD:EE:03", "Gone phone"));
    await until(view(), open);
    await say({ bluetooth: "on", phones: [] });
    await until(view(), closed);
    await until(view(), `document.querySelector(".statusbar .phone-state")?.textContent === "Phone: waiting for one to connect"`);
    expect(service().messages.slice(from).some(isAnswer)).toBe(false);
  });
});

describe("the phone remote while presenting", { timeout: 60_000 }, () => {
  let presenting: ElectronApplication | undefined;
  let audience: Page | undefined;
  let presenter: Page | undefined;
  const room = (): Page => {
    if (audience === undefined) throw new Error("The room's window did not open.");
    return audience;
  };
  const presenterView = (): Page => {
    if (presenter === undefined) throw new Error("The presenter view did not open.");
    return presenter;
  };

  beforeAll(async () => {
    if (server === undefined) throw new Error("The server did not start.");
    presenting = await electron.launch({ executablePath: electronPath(), args: [...NO_DISPLAY, appMain(), `--server=${server.url}`, "--present", "--presenter", "--from-screen=0,0,1920,1080"] });
    const deadline = Date.now() + 15_000;
    while (audience === undefined || presenter === undefined) {
      if (Date.now() > deadline) throw new Error("The two presenting windows did not open.");
      audience = presenting.windows().find((each) => /mode=present(&|$)/.test(each.url()));
      presenter = presenting.windows().find((each) => each.url().includes("mode=presenter"));
      await new Promise((done) => setTimeout(done, 50));
    }
    await until(presenterView(), `document.querySelector("#presenter .bar .end") !== null`);
    await until(room(), `document.querySelector("#stage") !== null`);
  }, 60_000);

  afterAll(async () => {
    await presenting?.close();
  });

  it("says in the presenter view's top bar that a phone is connected, and never in the room's window", async () => {
    await say({ bluetooth: "on", phones: [{ address: "4C:2E:5E:11:A0:3B", name: "Pixel 10 Pro", state: "allowed" }] }, presenterView());
    await until(presenterView(), `document.querySelector("#presenter .bar .phone-state")?.textContent === "Phone connected · Pixel 10 Pro"`);
    expect(await presenterView().evaluate(`document.querySelector("#presenter .bar .phone-state")?.nextElementSibling?.className`)).toBe("end");
    expect(await room().evaluate(`document.querySelector(".phone-state, .phone-overlay") === null`)).toBe(true);
  });

  it("asks in the presenter view and the window beside the editor, never in the room's, and one answer closes both", async () => {
    const from = service().messages.length;
    await say(asking("AA:BB:CC:DD:EE:04", "Pixel 8"), presenterView());
    await until(presenterView(), open);
    await until(view(), open);
    expect(await presenterView().evaluate(`document.querySelector(".phone-body")?.textContent`)).toContain("“Pixel 8”");
    expect(await room().evaluate(`document.querySelector(".phone-overlay") === null`)).toBe(true);
    // Esc in the presenter view answers the question rather than ending the presentation.
    await new Promise((done) => setTimeout(done, SETTLED));
    await presenterView().keyboard.press("Escape");
    expect(await service().next(isAnswer, from)).toEqual({ type: "remote-answer", address: "AA:BB:CC:DD:EE:04", allow: false });
    await until(presenterView(), closed);
    expect(presenting?.windows().length).toBe(2);
    // The service then says the phone is no longer asking, which closes the other window's question.
    await say({ bluetooth: "on", phones: [{ address: "4C:2E:5E:11:A0:3B", name: "Pixel 10 Pro", state: "allowed" }] });
    await until(view(), closed);
  });
});
