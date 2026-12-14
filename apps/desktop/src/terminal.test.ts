// The editor panel's terminal (issue 54): nvim run in it by the real app, with no display, and the
// environment nvim is given. The same proof runs inside the packaged AppImage on clean machines
// with `pnpm appimage:prove` (scripts/prove-appimage.sh).
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appMain, electronPath, NO_DISPLAY } from "./measure.js";

import { terminalEnvironment } from "./terminal.js";

describe("the editor panel's terminal", () => {
  let home = "";
  beforeAll(async () => {
    // An nvim configuration of its own, so the answer does not depend on the machine's.
    home = await mkdtemp(join(tmpdir(), "burfdeck-terminal-"));
    await mkdir(join(home, "config", "nvim"), { recursive: true });
    await writeFile(join(home, "config", "nvim", "init.lua"), 'vim.g.burfdeck_test = "loaded"\n');
  });
  afterAll(async () => {
    if (home !== "") await rm(home, { recursive: true, force: true });
  });

  it("runs burfdeck's own nvim, with the plugin, drawn by xterm.js, answering what it is typed", () => {
    const environment: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state") };
    delete environment.DISPLAY;
    delete environment.WAYLAND_DISPLAY;
    const run = spawnSync(electronPath(), [...NO_DISPLAY, appMain(), "--prove-terminal"], { env: environment, encoding: "utf8", timeout: 90_000 });
    // burfdeck's configuration, not the one this machine's nvim would read.
    expect(run.stdout).toMatch(/BURFDECK-PROOF nvim \d+\.\d+\.\d+\S* config app\/init\.lua plugins burfdeck/);
    expect(run.status).toBe(0);
  }, 120_000);
});

describe("the terminal's environment", () => {
  it("is the app's own, with a terminal type that has colours", () => {
    expect(terminalEnvironment({ HOME: "/home/author", PATH: "/usr/bin" })).toEqual({ HOME: "/home/author", PATH: "/usr/bin", TERM: "xterm-256color", COLORTERM: "truecolor" });
  });

  it("leaves out what the AppImage sets for itself, so nvim uses the system's libraries", () => {
    const inside = {
      APPDIR: "/tmp/.mount_burfdeck",
      APPIMAGE: "/home/author/burfdeck.AppImage",
      ARGV0: "./burfdeck.AppImage",
      OWD: "/home/author",
      LD_LIBRARY_PATH: "/tmp/.mount_burfdeck/usr/lib:/opt/lib",
      PATH: "/tmp/.mount_burfdeck/usr/bin:/usr/local/bin:/usr/bin",
      XDG_DATA_DIRS: "/tmp/.mount_burfdeck/usr/share",
      HOME: "/home/author",
    };
    expect(terminalEnvironment(inside)).toEqual({ LD_LIBRARY_PATH: "/opt/lib", PATH: "/usr/local/bin:/usr/bin", HOME: "/home/author", TERM: "xterm-256color", COLORTERM: "truecolor" });
  });
});
