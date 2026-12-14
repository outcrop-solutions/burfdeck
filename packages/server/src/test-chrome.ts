// The Chrome the tests drive the demo browser with: Google Chrome when it is installed, otherwise
// the Chromium Playwright downloads for the engine's tests (`pnpm test:install`). Undefined when
// there is neither, and those tests are skipped.
import { existsSync } from "node:fs";
import { findChrome } from "./demo-browser.js";

export async function testChrome(): Promise<string | undefined> {
  const found = findChrome();
  if (found !== undefined) return found;
  try {
    const { chromium } = await import("playwright");
    const path = chromium.executablePath();
    return existsSync(path) ? path : undefined;
  } catch {
    return undefined;
  }
}
