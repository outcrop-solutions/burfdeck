// Keeps docs/licences.md true as fonts and pictures are added (issue 65). Everything in the
// sample is shipped in the AppImage and copied into people's own repositories, so each font and
// picture has to be one we may pass on, and the guide is where a person checks that. A file the
// guide does not name is one nobody has checked; this test fails until it is added to the guide.
// It also checks that each font has its licence text beside it, because the fonts' licence (the
// SIL Open Font Licence) asks for that text to go wherever the font goes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");
const FONT = /\.(ttf|otf|woff2?)$/i;
const PICTURE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;

/** Every file under a folder, as paths from the repository's root, skipping installed packages. */
const filesUnder = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.parentPath.includes("node_modules"))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));

const shipped = [...filesUnder("examples"), ...filesUnder("packages/engine/src/fonts")].filter((path) => FONT.test(path) || PICTURE.test(path));

// The Android remote's copies of the fonts. Android allows nothing but fonts in an app's font
// folder, so their licence texts are in the app's assets/licences instead of beside them.
const ANDROID_LICENCES = "apps/android/app/src/main/assets/licences";
const androidFonts = filesUnder("apps/android/app/src/main/res/font").filter((path) => FONT.test(path));
const guide = readFileSync(join(ROOT, "docs/licences.md"), "utf8");

describe("docs/licences.md", () => {
  it("finds the sample's fonts and pictures", () => {
    // A guard on the search itself: if it found nothing, every check below would pass.
    expect(shipped.filter((path) => FONT.test(path)).length).toBeGreaterThanOrEqual(5);
    expect(shipped.filter((path) => PICTURE.test(path)).length).toBeGreaterThanOrEqual(6);
  });

  it.each(shipped)("names %s", (path) => {
    expect(guide).toContain(`\`${path}\``);
  });

  it.each(shipped.filter((path) => FONT.test(path)))("finds the licence text beside %s", (path) => {
    expect(existsSync(join(ROOT, path.replace(FONT, "-OFL.txt")))).toBe(true);
  });

  it.each(androidFonts)("names %s", (path) => {
    expect(guide).toContain(`\`${path}\``);
  });

  it.each(androidFonts)("finds the licence text for %s in the app's assets", (path) => {
    // atkinson_hyperlegible_next.ttf goes with AtkinsonHyperlegibleNext-OFL.txt.
    const font = (path.split("/").at(-1) ?? "").replace(FONT, "").replaceAll("_", "").toLowerCase();
    const licences = readdirSync(join(ROOT, ANDROID_LICENCES)).map((name) => name.replace(/-OFL\.txt$/, "").toLowerCase());
    expect(licences).toContain(font);
  });

  it("names only files that exist", () => {
    // A row left behind after a file is deleted or renamed would claim a licence for nothing.
    const named = [...guide.matchAll(/`((?:examples|packages|apps)\/[^`]+\.[a-z0-9]+)`/g)].map((match) => match[1] ?? "");
    expect(named.filter((path) => !existsSync(join(ROOT, path)))).toEqual([]);
  });
});
