// The phone remote's launcher icon, made from design/app-icon.svg by `pnpm icons` and committed.
// If the design is exported again and the icon is not remade, the phone and the laptop would show
// different icons with nothing to say so; and a change to the script that misreads the design would
// write an icon that still builds. The app's own test (LauncherIconTest.kt) draws the result.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANDROID_RES, APP_ICON, iconFiles, readAppIcon } from "./android-icon.js";

describe("the phone remote's launcher icon", () => {
  it("reads the tile, the three slides and the mark out of the App icon", async () => {
    const icon = readAppIcon(await readFile(APP_ICON, "utf8"));
    expect(icon.size).toBe(192);
    expect(icon.tile).toBe("#2F5BFF");
    expect(icon.slides.map(({ x, y, opacity }) => [x, y, opacity])).toEqual([
      [43, 41, 0.35],
      [34, 52, 0.6],
      [25, 63, 1],
    ]);
    // The J and the B: two uprights, the J's hook, the B's two bowls, and the dot at the hook's end.
    expect(icon.strokes).toHaveLength(5);
    expect(icon.dots).toHaveLength(1);
  });

  it("is committed as the design makes it (run `pnpm icons` after exporting the design again)", async () => {
    const files = iconFiles(readAppIcon(await readFile(APP_ICON, "utf8")));
    for (const [name, text] of Object.entries(files)) {
      expect(await readFile(join(ANDROID_RES, name), "utf8"), name).toBe(text);
    }
  });

  it("stops on a shape it would draw wrongly, rather than writing a wrong icon", async () => {
    const svg = await readFile(APP_ICON, "utf8");
    // The front slide stretched to twice its width by a transform, which the script does not follow.
    const stretched = svg.replace(/(x="25" y="63" transform=")matrix\([^)]*\)/, "$1matrix(2.000000, 0.000000, 0.000000, 1.000000, 0.000000, 0.000000)");
    expect(stretched).not.toBe(svg);
    expect(() => readAppIcon(stretched)).toThrow(/transform/);
    // The B's upright turned into an L, whose corner the one-colour layer's cut-out cannot follow.
    const cornered = svg.replace(
      /(<g class="stroke-shape"><path d="M87\.09024047851562,127\.09437561035156L87\.09024047851562,72\.83946228027344)/,
      "$1L100,72.83946228027344",
    );
    expect(cornered).not.toBe(svg);
    expect(() => iconFiles(readAppIcon(cornered))).toThrow(/corner/);
  });
});
