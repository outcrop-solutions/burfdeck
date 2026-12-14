// The app's icons (issue 154): one picture for each size the AppImage and the windows use, made
// from the design by `pnpm icons` and committed. A size missing, or of the wrong size, would leave
// some taskbar or menu showing a blurry or default icon, which nothing else would notice.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { ICON_SIZES, ICONS } from "./icons.js";

describe("the app's icons", () => {
  it.each(ICON_SIZES.map(({ size }) => size))("has a %i-pixel picture, that size, with see-through corners", (size) => {
    const picture = PNG.sync.read(readFileSync(join(ICONS, `${size}x${size}.png`)));
    expect([picture.width, picture.height]).toEqual([size, size]);
    // The tile's corners are rounded, so the picture's own corner is see-through, and its middle is
    // solid.
    const alpha = (x: number, y: number): number => picture.data[(y * size + x) * 4 + 3] ?? -1;
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(Math.floor(size / 2), Math.floor(size / 2))).toBe(255);
  });

  it("uses the full drawing from 64 pixels up and the small one below", () => {
    expect(ICON_SIZES.filter(({ from }) => from === "app-icon.svg").map(({ size }) => size)).toEqual([512, 256, 128, 64]);
    expect(ICON_SIZES.filter(({ from }) => from === "app-icon-small.svg").map(({ size }) => size)).toEqual([48, 32, 16]);
  });
});
