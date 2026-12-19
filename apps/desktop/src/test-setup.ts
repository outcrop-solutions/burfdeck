// Builds the desktop app once, before any test runs (vitest.config.ts, `globalSetup`). The app's
// tests start the built Electron app; building it inside each test file instead let two files
// build at the same moment, and one build deleted the files the other's Electron was loading.
//
// The build runs as `pnpm build` runs it: build.ts handed straight to Node, in a process of its
// own. Importing buildApp from build.ts here would build the same app, but through Vitest, which
// finds a .ts file behind an import that names .js. Node does not, and the tests once passed while
// `pnpm build` and `pnpm app` failed on exactly such an import (build.ts says more). Running it
// with Node costs nothing extra and makes `pnpm check` fail when the real build would.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const build = fileURLToPath(new URL("./build.ts", import.meta.url));

export default async function setup(): Promise<void> {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [build], { maxBuffer: 16 * 1024 * 1024 });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
}
