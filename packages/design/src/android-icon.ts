// Makes the phone remote's launcher icon from the design (issue 233): `pnpm icons`, after exporting
// the App icon from Penpot again (design/README.md).
//
// Without an icon of its own, the remote showed Android's default robot in the app list. The icon is
// the same Penpot "App icon" the laptop app uses (design/app-icon.svg): a cobalt tile with three
// cream slides and the JPB mark. On a phone it has to be an "adaptive icon": the launcher, not the
// app, decides the icon's outline (a circle on a Pixel, a squircle or a rounded square on other
// phones), so the app gives the tile and the picture on it as separate layers, each 108 dp square,
// and the launcher cuts them to its shape. Only the middle 66 dp circle is promised never to be cut.
//
// So the drawing cannot simply be the SVG made into a picture, as `pnpm icons` does for the laptop:
//
// - The tile becomes the background layer: one colour, the tile's.
// - The slides and the mark become the foreground layer, shrunk so that they sit inside the 66 dp
//   circle. The 192-unit drawing is laid on the 108 dp canvas at 0.69 of its full size (0.388 dp a
//   unit), as the approved board "Phone / App icon (adaptive)" shows.
// - Android 13 and later can draw every icon in two colours of the wallpaper ("themed icons"). For
//   that the app gives a third, one-colour layer, of which Android keeps only the shape. It is the
//   three slides as one shape, with the mark cut out so the light colour shows through it, and a
//   thin gap cut round the two front slides so the three still read as a stack.
//
// Android draws these layers from vector drawables, its own XML form of a drawing, rather than
// pictures, so one file serves every screen density. This file reads the shapes out of the SVG and
// writes those drawables; nothing is drawn here. They are committed, so building the app never
// needs to run this, and a test (android-icon.test.ts) fails if they no longer match the SVG.
// The app's own test (LauncherIconTest.kt) draws them with Android's drawing code and checks the
// result; `pnpm android:screens` saves those drawings, cut to each shape, to compare with the board.
//
// It reads only what Penpot's export of this component holds (rounded rectangles, stroked paths of
// straight lines and curves, and a round dot) and stops with a message on anything else, rather
// than writing an icon that is quietly wrong.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The size of an adaptive icon's layers, in dp. */
const CANVAS = 108;
/**
 * How much of the canvas the 192-unit drawing takes: the drawing is scaled to 0.69 of the canvas.
 * At that size its content (the slides, 142 by 110 units) fits the 66 dp circle that no launcher
 * cuts, with the rounded corners of the front and back slides just touching it. Larger, a round
 * icon would clip the corners of the slides; smaller, the icon would look smaller than its
 * neighbours in the app list.
 */
const SHARE = 0.69;
/**
 * The gap, in the drawing's units, cut round each of the two front slides in the one-colour layer.
 * In one colour the three slides would otherwise merge into one blob. 6 units (about 2.3 dp) is
 * the gap the approved board draws.
 */
const GAP = 6;
/**
 * A rectangle well beyond the canvas, in the drawing's units, drawn clockwise. A cut-out is made by
 * keeping only what lies inside this rectangle and outside the shape being cut, so it must hold
 * everything.
 */
const EVERYWHERE = "M-200,-200 H400 V400 H-200 Z";
/** How many straight pieces each curve of the mark becomes when its outline is worked out. */
const CURVE_STEPS = 24;

export interface Slide {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  colour: string;
  opacity: number;
}

/** One stroked path of the mark: its path data, as SVG writes it, and the pen it is drawn with. */
export interface Stroke {
  path: string;
  width: number;
  colour: string;
  opacity: number;
}

export interface Dot {
  x: number;
  y: number;
  radius: number;
  colour: string;
}

/** The App icon's shapes, in the order Penpot draws them, in the drawing's own 192 units. */
export interface AppIcon {
  size: number;
  tile: string;
  slides: Slide[];
  strokes: Stroke[];
  dots: Dot[];
}

/** The files written, by their path under the app's `res/` folder. */
export type IconFiles = Record<string, string>;

function attributes(tag: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, name, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) found[name!] = value!;
  return found;
}

function styles(style: string | undefined): Record<string, string> {
  const found: Record<string, string> = {};
  for (const part of (style ?? "").split(";")) {
    const colon = part.indexOf(":");
    if (colon > 0) found[part.slice(0, colon).trim()] = part.slice(colon + 1).trim();
  }
  return found;
}

function hex(rgb: string | undefined, what: string): string {
  const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(rgb ?? "");
  if (!match) throw new Error(`The App icon's ${what} has a colour this script cannot read: ${rgb ?? "none"}.`);
  return "#" + match.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, "0").toUpperCase()).join("");
}

function number(value: string | undefined, what: string): number {
  const read = Number(value);
  if (value === undefined || !Number.isFinite(read)) throw new Error(`The App icon's ${what} is not a number: ${value ?? "missing"}.`);
  return read;
}

/** Penpot writes every shape with a transform; the script only knows the one that does nothing. */
function untransformed(found: Record<string, string>, what: string): void {
  const transform = found.transform;
  if (transform === undefined) return;
  const values = /^matrix\(([^)]*)\)$/.exec(transform)?.[1]?.split(",").map(Number);
  if (!values || values.join(",") !== "1,0,0,1,0,0") {
    throw new Error(`The App icon's ${what} is turned, stretched or moved by a transform (${transform}), which this script does not follow.`);
  }
}

/** Reads the tile, slides and mark out of Penpot's export of the App icon. */
export function readAppIcon(svg: string): AppIcon {
  const size = number(/viewBox="0 0 (\S+) \S+"/.exec(svg)?.[1], "size");
  let tile: string | undefined;
  const slides: Slide[] = [];
  for (const [tag] of svg.matchAll(/<rect\b[^>]*>/g)) {
    const found = attributes(tag);
    const style = styles(found.style);
    // The frame's own background and its clipping rectangle have no colour of their own.
    if (style.fill === undefined) continue;
    untransformed(found, "rectangle");
    const [x, y, width, height] = (["x", "y", "width", "height"] as const).map((name) => number(found[name], `rectangle's ${name}`)) as [number, number, number, number];
    if (x === 0 && y === 0 && width === size && height === size) {
      tile = hex(style.fill, "tile");
      continue;
    }
    slides.push({
      x, y, width, height,
      radius: number(found.rx, "slide's corner"),
      colour: hex(style.fill, "slide"),
      opacity: style["fill-opacity"] === undefined ? 1 : number(style["fill-opacity"], "slide's opacity"),
    });
  }
  const strokes: Stroke[] = [];
  for (const [, path, style] of svg.matchAll(/<g class="stroke-shape"><path d="([^"]+)" style="([^"]*)"/g)) {
    const pen = styles(style);
    strokes.push({
      path: path!,
      width: number(pen["stroke-width"], "stroke's width"),
      colour: hex(pen.stroke, "stroke"),
      opacity: pen["stroke-opacity"] === undefined ? 1 : number(pen["stroke-opacity"], "stroke's opacity"),
    });
  }
  const dots: Dot[] = [];
  for (const [tag] of svg.matchAll(/<ellipse\b[^>]*>/g)) {
    const found = attributes(tag);
    untransformed(found, "dot");
    const rx = number(found.rx, "dot's width");
    if (Math.abs(rx - number(found.ry, "dot's height")) > 0.01) throw new Error("The App icon has an oval, not a round dot, which this script does not draw.");
    dots.push({ x: number(found.cx, "dot's centre"), y: number(found.cy, "dot's centre"), radius: rx, colour: hex(styles(found.style).fill, "dot") });
  }
  if (tile === undefined) throw new Error("The App icon has no tile: no rectangle covers the whole drawing.");
  if (slides.length !== 3) throw new Error(`The App icon should have three slides; this one has ${slides.length}.`);
  if (strokes.length === 0) throw new Error("The App icon has no mark: no stroked paths were found.");
  return { size, tile, slides, strokes, dots };
}

// ---- Path data. Numbers are written to 3 decimals, a thousandth of a unit, far below a pixel.

const n = (value: number): string => String(Math.round(value * 1000) / 1000);
/** The scale and shift of the whole drawing, to 6 decimals, since an error there grows with it. */
const exact = (value: number): string => String(Number(value.toFixed(6)));

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
}

/**
 * A rounded rectangle's outline, going clockwise on screen or, with `backwards`, anticlockwise.
 * The direction matters only for cut-outs (`outside`).
 */
function roundedRectangle({ x, y, width, height, radius = 0 }: Box, backwards = false): string {
  const r = radius;
  const right = x + width;
  const bottom = y + height;
  if (!backwards) {
    return `M${n(x + r)},${n(y)} H${n(right - r)} A${n(r)},${n(r)} 0 0 1 ${n(right)},${n(y + r)} V${n(bottom - r)} A${n(r)},${n(r)} 0 0 1 ${n(right - r)},${n(bottom)} H${n(x + r)} A${n(r)},${n(r)} 0 0 1 ${n(x)},${n(bottom - r)} V${n(y + r)} A${n(r)},${n(r)} 0 0 1 ${n(x + r)},${n(y)} Z`;
  }
  return `M${n(x + r)},${n(y)} A${n(r)},${n(r)} 0 0 0 ${n(x)},${n(y + r)} V${n(bottom - r)} A${n(r)},${n(r)} 0 0 0 ${n(x + r)},${n(bottom)} H${n(right - r)} A${n(r)},${n(r)} 0 0 0 ${n(right)},${n(bottom - r)} V${n(y + r)} A${n(r)},${n(r)} 0 0 0 ${n(right - r)},${n(y)} Z`;
}

function circle({ x, y, radius }: Dot, backwards = false): string {
  const sweep = backwards ? 0 : 1;
  return `M${n(x - radius)},${n(y)} A${n(radius)},${n(radius)} 0 1 ${sweep} ${n(x + radius)},${n(y)} A${n(radius)},${n(radius)} 0 1 ${sweep} ${n(x - radius)},${n(y)} Z`;
}

/**
 * Everything except one shape: a rectangle round the whole drawing, clockwise, with the shape inside
 * it anticlockwise. Android fills where the outlines wind round a point some net number of times,
 * so inside the shape (wound once each way) is left empty. Used as a clip, it lets through only
 * what lies outside the shape: the one way a vector drawable can cut a hole in another path.
 */
function outside(shape: string): string {
  return `${EVERYWHERE} ${shape}`;
}

type Point = [number, number];

/** The pieces of an SVG path as Penpot writes them: absolute moves, lines and cubic curves. */
function pieces(path: string): { start: Point; segments: Point[][] } {
  const tokens = path.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  let at = 0;
  const take = (): Point => {
    const x = Number(tokens[at++]);
    const y = Number(tokens[at++]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`A path of the mark ends early: ${path}`);
    return [x, y];
  };
  let start: Point | undefined;
  let pen: Point | undefined;
  const segments: Point[][] = [];
  while (at < tokens.length) {
    const command = tokens[at++];
    if (command === "M" && start === undefined) {
      start = pen = take();
    } else if (command === "L" && pen) {
      const to = take();
      segments.push([pen, to]);
      pen = to;
    } else if (command === "C" && pen) {
      const one = take();
      const two = take();
      const to = take();
      segments.push([pen, one, two, to]);
      pen = to;
    } else {
      throw new Error(`A path of the mark uses "${command}", which this script does not follow (only one M, then L and C): ${path}`);
    }
  }
  if (!start) throw new Error(`A path of the mark is empty: ${path}`);
  return { start, segments };
}

/** A point on a segment (a line or a cubic curve), and which way the segment runs there. */
function along(segment: Point[], t: number): { at: Point; heading: Point } {
  if (segment.length === 2) {
    const [a, b] = segment as [Point, Point];
    return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading: [b[0] - a[0], b[1] - a[1]] };
  }
  const [a, b, c, d] = segment as [Point, Point, Point, Point];
  const u = 1 - t;
  const at = (i: 0 | 1): number => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i];
  const heading = (i: 0 | 1): number => 3 * u * u * (b[i] - a[i]) + 6 * u * t * (c[i] - b[i]) + 3 * t * t * (d[i] - c[i]);
  return { at: [at(0), at(1)], heading: [heading(0), heading(1)] };
}

function area(points: Point[]): number {
  let sum = 0;
  points.forEach(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length]!;
    sum += x * ny - nx * y;
  });
  return sum / 2;
}

/**
 * The outline of a stroke of the mark, as a filled shape: the line the pen's two edges trace, with
 * square-cut ends (SVG's default, which Penpot uses). Needed because a vector drawable can cut a
 * hole only with a filled shape, never with a stroke. Each curve is followed in short straight
 * steps, close enough that the difference is a small fraction of a pixel at any size.
 *
 * Only strokes that bend smoothly are handled: where two pieces meet at a corner, the edges would
 * need a mitred join, which the mark does not have, so the script stops rather than guess.
 */
function strokeOutline({ path, width }: Stroke, backwards: boolean): string {
  const { segments } = pieces(path);
  const half = width / 2;
  const left: Point[] = [];
  const right: Point[] = [];
  let lastHeading: Point | undefined;
  for (const segment of segments) {
    const steps = segment.length === 2 ? 1 : CURVE_STEPS;
    for (let step = 0; step <= steps; step++) {
      const { at, heading } = along(segment, step / steps);
      const length = Math.hypot(heading[0], heading[1]);
      if (length === 0) throw new Error(`A curve of the mark stops dead, so its direction is unknown: ${path}`);
      const way: Point = [heading[0] / length, heading[1] / length];
      if (step === 0 && lastHeading) {
        const turn = Math.abs(Math.atan2(lastHeading[0] * way[1] - lastHeading[1] * way[0], lastHeading[0] * way[0] + lastHeading[1] * way[1]));
        if (turn > 0.02) throw new Error(`A path of the mark turns a corner, which this script cannot outline: ${path}`);
        if (left.length > 0) continue; // The same point as the end of the last piece.
      }
      left.push([at[0] - way[1] * half, at[1] + way[0] * half]);
      right.push([at[0] + way[1] * half, at[1] - way[0] * half]);
      lastHeading = way;
    }
  }
  let outline = [...left, ...right.reverse()];
  // Clockwise on screen (y downwards) is a positive area.
  if (area(outline) > 0 === backwards) outline = outline.reverse();
  return `M${outline.map(([x, y]) => `${n(x)},${n(y)}`).join(" L")} Z`;
}

// ---- The files.

const NOTE = `<!-- Made by \`pnpm icons\` (packages/design/src/android-icon.ts) from design/app-icon.svg.
     Change the design and run it again, rather than editing this file. -->`;

function alpha(name: string, value: number): string {
  return value === 1 ? "" : `\n            android:${name}="${n(value)}"`;
}

/** The vector drawable's frame: the 108 dp canvas, and the drawing scaled and centred on it. */
function vector(icon: AppIcon, body: string): string {
  const scale = (CANVAS / icon.size) * SHARE;
  const shift = CANVAS / 2 - (icon.size / 2) * scale;
  return `<?xml version="1.0" encoding="utf-8"?>
${NOTE}
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${CANVAS}dp"
    android:height="${CANVAS}dp"
    android:viewportWidth="${CANVAS}"
    android:viewportHeight="${CANVAS}">
    <group
        android:scaleX="${exact(scale)}"
        android:scaleY="${exact(scale)}"
        android:translateX="${exact(shift)}"
        android:translateY="${exact(shift)}">
${body}
    </group>
</vector>
`;
}

/** The slides and the mark in their own colours, as the laptop's icon draws them, with no tile. */
export function foreground(icon: AppIcon): string {
  const parts = [
    ...icon.slides.map(
      (slide) => `        <path
            android:pathData="${roundedRectangle(slide)}"
            android:fillColor="${slide.colour}"${alpha("fillAlpha", slide.opacity)} />`,
    ),
    ...icon.strokes.map(
      (stroke) => `        <path
            android:pathData="${stroke.path}"
            android:strokeColor="${stroke.colour}"${alpha("strokeAlpha", stroke.opacity)}
            android:strokeWidth="${stroke.width}" />`,
    ),
    ...icon.dots.map(
      (dot) => `        <path
            android:pathData="${circle(dot)}"
            android:fillColor="${dot.colour}" />`,
    ),
  ];
  return vector(icon, parts.join("\n"));
}

/**
 * The one-colour layer for themed icons. Android keeps only how solid each point is, so everything
 * is drawn white, fully solid. Cut-outs are clips: a clip lets through only what lies outside its
 * shape (`outside`), and clips in a group, and in the groups round it, all apply together.
 */
export function monochrome(icon: AppIcon): string {
  const [back, middle, front] = icon.slides as [Slide, Slide, Slide];
  const widened = (slide: Slide): Box => ({
    x: slide.x - GAP,
    y: slide.y - GAP,
    width: slide.width + 2 * GAP,
    height: slide.height + 2 * GAP,
    radius: slide.radius + GAP,
  });
  const clip = (shape: string, indent: string): string => `${indent}<clip-path android:pathData="${outside(shape)}" />`;
  const fill = (shape: string, indent: string): string => `${indent}<path
${indent}    android:pathData="${shape}"
${indent}    android:fillColor="#FFFFFF" />`;
  const markHoles = [
    ...icon.strokes.map((stroke) => strokeOutline(stroke, true)),
    ...icon.dots.map((dot) => circle(dot, true)),
  ];
  const body = `        <!-- The back and middle slides, with a gap cut round the front slide. -->
        <group>
${clip(roundedRectangle(widened(front), true), "            ")}
            <!-- The back slide, with a gap cut round the middle one. -->
            <group>
${clip(roundedRectangle(widened(middle), true), "                ")}
${fill(roundedRectangle(back), "                ")}
            </group>
${fill(roundedRectangle(middle), "            ")}
        </group>
        <!-- The front slide, with each stroke of the mark, and its dot, cut out of it. -->
        <group>
${markHoles.map((hole) => clip(hole, "            ")).join("\n")}
${fill(roundedRectangle(front), "            ")}
        </group>`;
  return vector(icon, body);
}

/** Every file of the launcher icon, by its path under `res/`. */
export function iconFiles(icon: AppIcon): IconFiles {
  // minSdk is 33, and every Android from 8 (API 26) on draws adaptive icons, so the icon needs no
  // pictures for older phones, and the folder needs no "-v26" in its name.
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
${NOTE}
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />
</adaptive-icon>
`;
  return {
    "mipmap-anydpi/ic_launcher.xml": adaptive,
    // The same icon, named for launchers that ask for a round one.
    "mipmap-anydpi/ic_launcher_round.xml": adaptive,
    "drawable/ic_launcher_foreground.xml": foreground(icon),
    "drawable/ic_launcher_monochrome.xml": monochrome(icon),
    "values/ic_launcher_background.xml": `<?xml version="1.0" encoding="utf-8"?>
${NOTE}
<resources>
    <!-- The App icon's tile, the background layer of the launcher icon. -->
    <color name="ic_launcher_background">${icon.tile}</color>
</resources>
`,
  };
}

// This file is packages/design/src/ (run directly) or packages/design/dist/ (built), so the
// repository is three folders up either way.
const ROOT = join(import.meta.dirname, "..", "..", "..");
export const APP_ICON = join(ROOT, "design", "app-icon.svg");
export const ANDROID_RES = join(ROOT, "apps", "android", "app", "src", "main", "res");

async function writeIcon(): Promise<void> {
  const files = iconFiles(readAppIcon(await readFile(APP_ICON, "utf8")));
  for (const [name, text] of Object.entries(files)) {
    const path = join(ANDROID_RES, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  console.log(`Wrote the phone remote's launcher icon (${Object.keys(files).length} files) into apps/android/app/src/main/res/.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await writeIcon();
