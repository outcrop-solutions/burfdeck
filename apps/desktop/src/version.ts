// burfdeck's own version, as the app tells others it: the assistant tools give it as theirs, and
// the phone remote sends it in `welcome` (docs/remote.md).
//
// Electron's `app.getVersion()` is the obvious source, and in a release it is right: the release
// script hands the version to electron-builder, which writes it into the packaged app
// (scripts/release.sh). Anywhere else it is wrong. Run from the repository (`pnpm app`), the built
// app has no package.json of its own beside it, so Electron gives its own version instead, and a
// phone was told it was talking to burfdeck 45.6.1. An AppImage built without a version
// (`pnpm appimage`) says 0.0.0, the placeholder in apps/desktop/package.json.
//
// So outside a release, the version is worked out when the app is built (build.ts): the newest
// release tag and the commit, such as "0.2.3-dev+117ad98", which says plainly that this is a build
// after 0.2.3 and which one. The newest tag is found by sorting the tags, not with `git describe`:
// releases are tagged in the public repository on commits this repository's history never holds
// (CLAUDE.md, "Two repositories"), so `git describe` finds an old tag.
import { execFileSync } from "node:child_process";

/** A build's version from the repository's tags and its commit: "0.2.3-dev+117ad98", or "dev" with neither. */
export function devVersion(tags: string[], commit: string | undefined): string {
  const releases = tags
    .map((tag) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => [Number(match[1]), Number(match[2]), Number(match[3])] as const)
    .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  const newest = releases[0];
  const after = newest === undefined ? "0.0.0" : newest.join(".");
  return commit === undefined || commit === "" ? (newest === undefined ? "dev" : `${after}-dev`) : `${after}-dev+${commit}`;
}

/** The version of a build made in `repository` now, read from git; "dev" when git cannot say. */
export function buildVersion(repository: string): string {
  const git = (...args: string[]): string | undefined => {
    try {
      return execFileSync("git", args, { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return undefined;
    }
  };
  return devVersion((git("tag", "--list", "v*") ?? "").split("\n"), git("rev-parse", "--short", "HEAD"));
}

/**
 * The version the app gives: Electron's when packaged with a real version (a release), otherwise the
 * one worked out when it was built.
 */
export function appVersion(packaged: boolean, electronVersion: string, built: string): string {
  return packaged && electronVersion !== "0.0.0" ? electronVersion : built;
}
