// What the title bar's git chip shows (issue 59): the branch the deck's repository is on, how
// many files under the project have changed since the last commit, and where the deck sits in
// the repository ("lectures/cell-biology-01").
//
// It only reads. It runs `git rev-parse` and `git status` and nothing else, so the app never
// stages, commits or changes anything in the author's repository: git must only ever see what the
// author did (CLAUDE.md, the four rules). Any failure (no git installed, a folder outside a
// repository, a repository with no commits yet that git cannot describe) gives no state rather
// than a wrong one, and the chip is simply not shown.
import { execFile } from "node:child_process";
import { relative } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface GitState {
  /** The branch, or the commit's short name when no branch is checked out. */
  branch: string;
  /** How many files under the project have uncommitted changes, new files included. */
  changed: number;
  /** The deck's folder, relative to the repository's top. */
  folder: string;
}

/**
 * `git` with `args` in `cwd`: its output, or undefined if it failed or took over 3 seconds.
 *
 * `GIT_OPTIONAL_LOCKS=0` stops `git status` from briefly locking the repository's index to
 * refresh it, which it otherwise does. The app asks every few seconds, so without this the
 * author's own `git commit` or `git add` could now and then fail with "index.lock exists"
 * because the app was holding the lock at that moment.
 */
async function git(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["-C", cwd, ...args], {
      timeout: 3000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    return stdout;
  } catch {
    return undefined;
  }
}

/** The git state of `deck`, counting changes under `project` (the deck's folder if not given). */
export async function gitState(deck: string, project = deck): Promise<GitState | undefined> {
  const top = (await git(deck, ["rev-parse", "--show-toplevel"]))?.trim();
  if (top === undefined || top === "") return undefined;
  // A branch's name; with none checked out, the commit's short name.
  let branch = (await git(deck, ["symbolic-ref", "--quiet", "--short", "HEAD"]))?.trim();
  if (branch === undefined || branch === "") branch = (await git(deck, ["rev-parse", "--short", "HEAD"]))?.trim();
  if (branch === undefined || branch === "") return undefined;
  const status = await git(top, ["status", "--porcelain=v1", "--untracked-files=all", "--", relative(top, project) || "."]);
  if (status === undefined) return undefined;
  const changed = status.split("\n").filter((line) => line.trim() !== "").length;
  return { branch, changed, folder: relative(top, deck) || "." };
}
