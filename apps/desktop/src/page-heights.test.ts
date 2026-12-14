// Pins down what the phone's continuous column will rest on (issue 137, for issue 136): Electron's
// Chromium printing one PDF whose pages each have their own height.
//
// The phone copy of a deck is planned as a PDF with one page per page of the deck, each only as
// tall as its content, so a phone's PDF viewer scrolls through them as one column. A web page
// would scroll more naturally, but the phone's browser would then break the lines itself, and only
// Electron's Chromium may decide where text falls (CLAUDE.md, the four rules). The plan works only
// because Chromium honours a different `@page` size for each printed page (CSS named pages: an
// `@page` rule per height, and each block naming its rule with `page`) when it is told to prefer
// the page's own sizes. Without that, every page comes out the same height. If an Electron upgrade
// ever stops honouring them, this test says so before the phone export quietly turns into fixed
// screens again.
//
// It needs nothing of the app: it starts the same Electron the app runs in, with no display, on a
// few lines written into a temporary folder, and reads each page's size back from the PDF.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { electronEnvironment, electronPath, NO_DISPLAY } from "./measure.js";

const run = promisify(execFile);

/** Three blocks at a phone's width, the middle one a whole phone screen, the last taller than one. */
const HEIGHTS = [300, 844, 1500];

const PRINT = `
const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");
const heights = ${JSON.stringify(HEIGHTS)};
const html = \`<!doctype html><html><head><style>
\${heights.map((height, index) => \`@page block-\${index} { size: 390px \${height}px; margin: 0; }\`).join("\\n")}
html, body { margin: 0; }
.block { position: relative; width: 390px; overflow: hidden; break-after: page; background: #141114; color: #fff; }
.block:last-child { break-after: auto; }
\${heights.map((height, index) => \`.b\${index} { page: block-\${index}; height: \${height}px; }\`).join("\\n")}
</style></head><body>
\${heights.map((height, index) => \`<div class="block b\${index}">Block \${index + 1}</div>\`).join("\\n")}
</body></html>\`;
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 390, height: 844 });
  await window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  const pdf = await window.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  writeFileSync(process.argv.at(-1), pdf);
  app.quit();
});
`;

let folder = "";
afterAll(async () => {
  if (folder !== "") await rm(folder, { recursive: true, force: true });
});

describe("Electron's Chromium printing pages of different heights", () => {
  it("gives each printed page the height its @page rule names, at one width", async () => {
    folder = await mkdtemp(join(tmpdir(), "burfdeck-page-heights-"));
    const main = join(folder, "main.cjs");
    const out = join(folder, "blocks.pdf");
    await writeFile(main, PRINT);
    await run(electronPath(), [...NO_DISPLAY, main, out], { env: electronEnvironment(), timeout: 60_000 });
    const pdf = (await readFile(out)).toString("latin1");
    // Each page's size in points, 72 to the inch; CSS pixels are 96 to the inch.
    const sizes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((box) => [(Number(box[1]) * 96) / 72, (Number(box[2]) * 96) / 72]);
    expect(sizes).toHaveLength(HEIGHTS.length);
    // Chromium rounds a page's size slightly (390 pixels comes back as 390.72), so within a pixel.
    for (const [index, [width, height]] of sizes.entries()) {
      expect(Math.abs((width ?? 0) - 390)).toBeLessThan(1);
      expect(Math.abs((height ?? 0) - (HEIGHTS[index] ?? 0))).toBeLessThan(1);
    }
  }, 90_000);
});
