// burfdeck's version as the app gives it (version.ts): a release's own, and otherwise one that
// says which build it is, never Electron's.
import { describe, expect, it } from "vitest";
import { appVersion, buildVersion, devVersion } from "./version.js";

describe("appVersion", () => {
  it("is the release's version when packaged with one", () => {
    expect(appVersion(true, "0.3.0", "0.2.3-dev+117ad98")).toBe("0.3.0");
  });

  it("is the build's own outside a release, never Electron's version", () => {
    // Run from the repository, Electron gives its own version, which a phone was once told.
    expect(appVersion(false, "45.6.1", "0.2.3-dev+117ad98")).toBe("0.2.3-dev+117ad98");
    // An AppImage built without a version carries the placeholder 0.0.0.
    expect(appVersion(true, "0.0.0", "0.2.3-dev+117ad98")).toBe("0.2.3-dev+117ad98");
  });
});

describe("devVersion", () => {
  it("is after the newest release tag, by number rather than as text, with the commit", () => {
    expect(devVersion(["v0.1.5", "v0.2.3", "v0.2.10", "v0.10.0-beta.1", "not-a-tag", ""], "117ad98")).toBe("0.2.10-dev+117ad98");
  });

  it("still says it is a build in development with no tags or no commit", () => {
    expect(devVersion([], "117ad98")).toBe("0.0.0-dev+117ad98");
    expect(devVersion(["v0.2.3"], undefined)).toBe("0.2.3-dev");
    expect(devVersion([], undefined)).toBe("dev");
  });

  it("is read from this repository's git", () => {
    expect(buildVersion(import.meta.dirname)).toMatch(/^\d+\.\d+\.\d+-dev(\+[0-9a-f]+)?$|^dev$/);
  });
});
