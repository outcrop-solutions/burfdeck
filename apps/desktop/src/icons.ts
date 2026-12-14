// Makes the app's icons from the design (issue 154): `pnpm icons`, after exporting the icon from
// Penpot again (design/README.md).
//
// Without an icon of its own, every burfdeck window showed Electron's icon in the taskbar. The icon
// is the Penpot "App icon" component, a cobalt tile with three cream slides and the JPB mark, at 64
// pixels and up. At 48 and below its three slides blur into one, so those sizes use its "Favicon"
// variant, with one back slide and a larger mark, as the design intends.
//
// The pictures are drawn by Playwright's Chromium, which the tests already install, so making them
// needs no image tools on the computer. They are committed, so building the app or the AppImage
// never needs to run this: the AppImage reads every size from build/icons/ (electron-builder.yml),
// and the windows take one of them (build.ts, main.ts).
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const design = join(root, "..", "..", "design");
export const ICONS = join(root, "build", "icons");

/** Every size made, in pixels, and which drawing it is made from. */
export const ICON_SIZES: { size: number; from: "app-icon.svg" | "app-icon-small.svg" }[] = [
  ...[512, 256, 128, 64].map((size) => ({ size, from: "app-icon.svg" as const })),
  ...[48, 32, 16].map((size) => ({ size, from: "app-icon-small.svg" as const })),
];

async function makeIcons(): Promise<void> {
  await mkdir(ICONS, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const { size, from } of ICON_SIZES) {
      const svg = await readFile(join(design, from), "utf8");
      const page = await browser.newPage({ viewport: { width: size, height: size } });
      // The drawing stretched to the whole picture, on nothing, so the tile's rounded corners
      // stay see-through.
      await page.setContent(
        `<html style="background: transparent"><body style="margin: 0"><img style="display: block; width: ${size}px; height: ${size}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"></body></html>`,
      );
      await page.evaluate("document.querySelector('img').decode()");
      await page.screenshot({ path: join(ICONS, `${size}x${size}.png`), omitBackground: true });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await makeIcons();
