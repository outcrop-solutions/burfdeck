// Unit tests for every TypeScript package, run together by `pnpm test`.
//
// Tests sit next to the code they cover, named `*.test.ts`, in one of two projects:
//
// - `node`: format, server, mcp and the desktop app's Node side.
// - `browser`: the engine. Whether text fits can only be measured by the thing that draws it, so
//   the engine's tests run in a real Chromium, driven by Playwright, headless. `pnpm test:install`
//   downloads that Chromium once. It is Playwright's Chromium, used for milestone M1's tests only:
//   from M2 on, measuring moves to Electron's own Chromium (docs/mvp-plan.md, section 3; issue 22).
//
// Both read `format` (and the server reads the desktop app's launcher) from source rather than
// from a build, so a change there is tested at once.
//
// - `docker`: the tests of a deck's live demos, which build Docker images and start containers and
//   the app's windows. They run after the other two have finished: run beside them, the load they
//   put on the computer made the tests that time nvim's round trip to the server (a tenth of a
//   second) fail now and then. They are skipped on a computer without Docker.
//
// A further project, `preview`, exists only when `pnpm preview <deck folder>` names a deck (through
// the BURFDECK_PREVIEW variable that scripts/preview.sh sets). It is not a test: it draws every
// screen of the deck in the same Chromium and saves the pictures (packages/engine/src/deck-preview.ts).
// Leaving it out otherwise keeps `pnpm test` from ever running it.
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

const formatSource = new URL("./packages/format/src/index.ts", import.meta.url).pathname;
const desktopSource = new URL("./apps/desktop/src/measure.ts", import.meta.url).pathname;
const protocolSource = new URL("./apps/desktop/src/protocol.ts", import.meta.url).pathname;
const exportSource = new URL("./apps/desktop/src/export.ts", import.meta.url).pathname;
const remoteSource = new URL("./apps/desktop/src/remote/index.ts", import.meta.url).pathname;
const remotePicturesSource = new URL("./apps/desktop/src/remote-pictures.ts", import.meta.url).pathname;
const pictureSenderSource = new URL("./apps/desktop/src/picture-sender.ts", import.meta.url).pathname;
const previewDeck = process.env.BURFDECK_PREVIEW;
/** The tests that use Docker (the `docker` project, below). */
const dockerTests = ["packages/server/src/demos.test.ts", "packages/server/src/demo-setup.test.ts", "packages/server/src/present-demo.test.ts", "packages/server/src/present-demo-setup.test.ts", "packages/server/src/present-terminal-marks.test.ts"];

/** Chromium as the engine's tests and the preview use it: headless, at the presentation canvas's size. */
const chromium = {
  enabled: true,
  provider: playwright(),
  headless: true,
  // The presentation canvas's own size, so a whole slide is on screen at its real size.
  viewport: { width: 1920, height: 1080 },
  instances: [{ browser: "chromium" as const }],
  // How closely a picture test's drawing must match its reference picture. The references are
  // made on a developer's machine, and GitHub's Ubuntu machines smooth the edges of letters a
  // little differently: every line breaks in the same place, but on the first run there, 61
  // pictures differed at the edges of their letters (up to 1.3% of a picture's pixels).
  //
  // A share of pixels allowed to differ would have hidden that, but at more than 1% it would also
  // hide a word moving to the next line. A difference of colour allowed per pixel does better:
  // smoothing only softens an edge, while a real change puts ink where there was none. In the
  // same Ubuntu image as GitHub's (`pnpm test:ubuntu`), 0.3 passed every smoothing difference
  // and 0.25 did not, while 5 real changes (code panels gaining padding, a code line wrapping
  // differently) still failed at 0.45. 0.35 leaves room above 0.3 in case GitHub's machines
  // shift a little.
  //
  // On a developer's own machine (no CI variable) the comparison keeps Vitest's default of 0.1,
  // which is where every change is checked before its pull request, so a change too small for
  // GitHub to see is still seen there.
  ...(process.env.CI ? { expect: { toMatchScreenshot: { comparatorName: "pixelmatch" as const, comparatorOptions: { threshold: 0.35 } } } } : {}),
};

export default defineConfig({
  resolve: {
    // Longest first: "@burfdeck/desktop/protocol" must not be read as "@burfdeck/desktop".
    alias: {
      "@burfdeck/desktop/protocol": protocolSource,
      "@burfdeck/desktop/export": exportSource,
      "@burfdeck/desktop/remote-pictures": remotePicturesSource,
      "@burfdeck/desktop/picture-sender": pictureSenderSource,
      "@burfdeck/desktop/remote": remoteSource,
      "@burfdeck/desktop": desktopSource,
      "@burfdeck/format": formatSource,
    },
  },
  test: {
    // Every app the tests start serves the assistant tools (apps/desktop/src/assistant.ts) on a
    // free port of its own rather than 7331, so a test never takes the port from a burfdeck the
    // developer has open, nor finds it taken and runs differently. Tests of the tools' port set
    // their own.
    // Nor does any offer the phone remote's Bluetooth service (apps/desktop/src/remote/start.ts):
    // dozens of apps registering with BlueZ on the developer's laptop, and advertising to every
    // phone nearby, would test nothing the remote's own tests do not.
    env: { BURFDECK_MCP_PORT: "0", BURFDECK_REMOTE: "off" },
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
          exclude: ["packages/engine/**", ...dockerTests],
          // The desktop app's tests start the built Electron app, so it is built once first.
          globalSetup: ["apps/desktop/src/test-setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "docker",
          include: dockerTests,
          globalSetup: ["apps/desktop/src/test-setup.ts"],
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: "browser",
          include: ["packages/engine/src/**/*.test.ts"],
          browser: chromium,
        },
      },
      ...(previewDeck === undefined
        ? []
        : [
            {
              extends: true,
              test: {
                name: "preview",
                include: ["packages/engine/src/deck-preview.ts"],
                provide: { previewDeck },
                // A long deck takes a while to draw; the default of five seconds is for tests.
                testTimeout: 600_000,
                browser: chromium,
              },
            },
          ]),
    ],
  },
});
