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
const previewDeck = process.env.BURFDECK_PREVIEW;
/** The tests that use Docker (the `docker` project, below). */
const dockerTests = ["packages/server/src/demos.test.ts", "packages/server/src/demo-setup.test.ts", "packages/server/src/present-demo.test.ts", "packages/server/src/present-demo-setup.test.ts"];

/** Chromium as the engine's tests and the preview use it: headless, at the presentation canvas's size. */
const chromium = {
  enabled: true,
  provider: playwright(),
  headless: true,
  // The presentation canvas's own size, so a whole slide is on screen at its real size.
  viewport: { width: 1920, height: 1080 },
  instances: [{ browser: "chromium" as const }],
};

export default defineConfig({
  resolve: {
    // Longest first: "@burfdeck/desktop/protocol" must not be read as "@burfdeck/desktop".
    alias: { "@burfdeck/desktop/protocol": protocolSource, "@burfdeck/desktop/export": exportSource, "@burfdeck/desktop": desktopSource, "@burfdeck/format": formatSource },
  },
  test: {
    // Every app the tests start serves the assistant tools (apps/desktop/src/assistant.ts) on a
    // free port of its own rather than 7331, so a test never takes the port from a burfdeck the
    // developer has open, nor finds it taken and runs differently. Tests of the tools' port set
    // their own.
    env: { BURFDECK_MCP_PORT: "0" },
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
