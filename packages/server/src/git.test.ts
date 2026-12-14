// The git state the title bar's chip shows, read from throwaway repositories.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gitState } from "./git.js";

let home = "";
const git = (...args: string[]): string => execFileSync("git", ["-C", home, ...args], { encoding: "utf8" }).trim();

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "burfdeck-git-"));
  await mkdir(join(home, "lectures", "membranes", "pages"), { recursive: true });
  await writeFile(join(home, "lectures", "membranes", "pages", "one.md"), "# One\n");
  await writeFile(join(home, "README.md"), "Not part of the project\n");
  git("init", "-q", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "First");
});
afterAll(async () => {
  if (home !== "") await rm(home, { recursive: true, force: true });
});

describe("the git state", () => {
  const deck = (): string => join(home, "lectures", "membranes");

  it("gives the branch, nothing changed, and the deck's folder in the repository", async () => {
    expect(await gitState(deck(), join(home, "lectures"))).toEqual({ branch: "main", changed: 0, folder: "lectures/membranes" });
  });

  it("counts changed and new files under the project, not elsewhere in the repository", async () => {
    await writeFile(join(deck(), "pages", "one.md"), "# One, changed\n");
    await writeFile(join(deck(), "pages", "two.md"), "# Two, new\n");
    await writeFile(join(home, "README.md"), "Changed, but outside the project\n");
    expect((await gitState(deck(), join(home, "lectures")))?.changed).toBe(2);
  });

  it("names the commit when no branch is checked out", async () => {
    git("checkout", "-q", "--detach");
    expect((await gitState(deck()))?.branch).toBe(git("rev-parse", "--short", "HEAD"));
    git("checkout", "-q", "main");
  });

  it("gives nothing outside a repository", async () => {
    const outside = await mkdtemp(join(tmpdir(), "burfdeck-not-git-"));
    try {
      expect(await gitState(outside)).toBeUndefined();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
