// The layer of marks over what a presenting window shows (summary, section 11, "The phone
// remote"), with the phone's pointer as its first mark: a dot with a fading trail, drawn over the
// slide, a demo's terminal or a video, in the room's window and over the presenter view's copy of
// the same, so the presenter sees what the room sees.
//
// Where it is drawn. The phone sends where it points as fractions, 0 to 1 across and down, of what
// the room's window shows in place of the slide (docs/remote.md, "The pointer and drawing"). Each
// window turns them into pixels over its own copy of that: the slide's frame, the terminal's
// characters, or the video's picture. So the dot lands on the same word in both windows, however
// each one has fitted the slide to its screen, and on the same character of a terminal, which the
// presenter view draws smaller. Over the demo browser nothing is drawn: the page draws the dot
// itself, inside the page, and a second one here, over the room's copy of it, would make two.
//
// How it is drawn. One canvas over the whole window, on which nothing else depends. Drawing the dot
// as an element over the slide, moved 60 times a second, would have the browser work out the
// slide's layout again for every move; a canvas only repaints itself. It draws only while there is
// a dot or a trail to draw, and stops asking for frames when there is none.
//
// Why the dot glides. Positions reach the laptop in 15 ms slots, when the phone's radio and the
// laptop's meet, so now and then two arrive together after a 30 ms wait. Drawn where each one
// says, the dot would stutter. Instead, every frame moves it part of the way to the newest
// position, so it stays smooth and is never more than a frame or two behind.
//
// How it looks: the theme's `[marks]` (docs/file-formats.md, section 5) give the five colours, the
// smallest and largest sizes and the look the dot starts with; a phone's `pointer-style` then
// changes the size, trail and colour while presenting. Every dot has a white ring and a thin dark
// edge, so each of the five colours shows on a light, dark or cobalt slide alike (the design's
// "Pointer looks" board). The trail is a row of fading beads of the dot's colour, smaller the older
// they are, as the design's "Room screen / Pointer with trail" board draws it.
//
// Lines drawn from the phone (issue 242). Holding the phone's Pointer key draws: the phone sends
// `draw` positions with a line number, and `lift` where the line ends (docs/remote.md, "The pointer
// and drawing"). Each line is drawn in the colour the pointer had when it started, a quarter of the
// dot's width, with round ends and corners and a faint dark edge a little wider than the line, so
// it shows on light and dark slides alike (the design's "Room screen / Drawing from the phone").
//
// A line has nothing in the slide, terminal or page to hold on to, so it is kept in fractions of
// what is shown, as the dot is. When what is under it changes (another slide or screen, a video or
// a demo opened or closed, another demo step, the terminal's lines moving), it would sit over the
// wrong thing, so it goes instead. The window says what is under the lines (`under`), and the
// layer compares it whenever it draws. Lines never fade, and are never written anywhere: they live
// in this layer alone, and the phone's Clear takes them away.
import { MARKS_DEFAULTS, type Marks } from "@burfdeck/format";
import { POINTER_SILENCE, type PointerAt, type PointerStyle, type ServerMessage } from "../protocol.js";

/** The screen the theme's pixel sizes are given on (docs/file-formats.md, section 5, `[marks]`). */
const DESIGN_SCREEN = { width: 1920, height: 1080 };

/**
 * How quickly the dot catches up with the newest position: after this many milliseconds it has
 * gone about two thirds of the way. Short enough that the dot never seems to lag the presenter's
 * hand; long enough to smooth over two positions arriving together after a 30 ms gap.
 */
const GLIDE_MS = 35;

/**
 * Where the fractions are measured, and what the dot's size is scaled by. `area` is what the phone's
 * 0 to 1 covers; `box` is the whole of what is shown, which the dot is kept inside and whose size
 * against a 1920 by 1080 screen scales the theme's pixel sizes, as a slide's own sizes are scaled.
 * For a slide the two are the same; for a terminal, `area` is its characters and `box` the panel.
 */
interface Surface {
  area: DOMRect;
  box: DOMRect;
}

/** A place the dot has been, in fractions of the area, and when (from performance.now()). */
interface Trace {
  x: number;
  y: number;
  at: number;
}

/** A line drawn from the phone: its number, its colour and the dot's width when it started, and its points. */
interface Line {
  stroke: number;
  colour: string;
  /** The dot's width when the line started, in pixels on a 1920 by 1080 screen. */
  dot: number;
  /** In fractions of the area, oldest first. */
  points: { x: number; y: number }[];
}

/** The faint dark edge under every line: the design's #1A171A at 35%. */
const LINE_EDGE = "rgb(26 23 26 / 0.35)";

/**
 * A line's width: a quarter of the dot's, so it is clearly thinner than the dot at the pen's tip,
 * and grows and shrinks with the size the presenter chose (10 pixels at the theme's middle size
 * on a 1920 by 1080 screen, as the design draws it). The demo browser's page uses the same figures
 * (packages/server/src/page-layer.ts).
 */
export const lineWidth = (dot: number): number => dot * 0.25;

/** The edge's width: the line's, and a quarter of it again on each side, never under a pixel a side. */
export const lineEdgeWidth = (width: number): number => width + 2 * Math.max(1, width * 0.25);

/**
 * Where the pointer's fractions are measured inside `container`, a window's place for the slide
 * (the room's stage, or the presenter view's current screen), going by what it holds now:
 *
 * - a live demo's terminal: its characters, unless the demo browser's copy of a page is laid over
 *   them, in which case nothing (the page draws its own dot);
 * - a video: the picture as it is fitted in its player, keeping its shape;
 * - otherwise the slide's frame, the newest when a transition holds two.
 *
 * Found afresh on every frame, so the layer never has to be told that a demo or a video opened, or
 * that the slide moved.
 */
export function surfaceIn(container: Element): Surface | undefined {
  const terminal = container.querySelector<HTMLElement>(".demo-terminal");
  if (terminal !== null) {
    const browser = terminal.querySelector<HTMLElement>(".demo-browser");
    if (browser !== null && !browser.hidden) return undefined;
    const characters = terminal.querySelector(".xterm-screen");
    const box = terminal.getBoundingClientRect();
    return { area: characters?.getBoundingClientRect() ?? box, box };
  }
  const video = container.querySelector<HTMLElement>(".video-stage");
  if (video !== null) {
    const box = video.getBoundingClientRect();
    return { area: fitted(box, pictureShape(video)), box };
  }
  const frames = container.querySelectorAll(":scope > .frame");
  const frame = frames[frames.length - 1];
  if (frame === undefined) return undefined;
  const box = frame.getBoundingClientRect();
  return { area: box, box };
}

/**
 * The shape of a video's picture, width over height: a video file's own, once it has loaded; a
 * YouTube player's is not known to the page, so 16 by 9, the shape YouTube draws in.
 */
function pictureShape(stage: HTMLElement): number {
  const file = stage.querySelector("video");
  if (file !== null && file.videoWidth > 0 && file.videoHeight > 0) return file.videoWidth / file.videoHeight;
  return 16 / 9;
}

/** The largest rectangle of shape `ratio` that fits in `box`, centred, as `object-fit: contain` places a picture. */
function fitted(box: DOMRect, ratio: number): DOMRect {
  const width = Math.min(box.width, box.height * ratio);
  const height = width / ratio;
  return new DOMRect(box.x + (box.width - width) / 2, box.y + (box.height - height) / 2, width, height);
}

/** `#RRGGBB` and an opacity as a CSS colour. */
function withAlpha(colour: string, alpha: number): string {
  const value = parseInt(colour.slice(1), 16);
  return `rgb(${(value >> 16) & 255} ${(value >> 8) & 255} ${value & 255} / ${alpha})`;
}

export class PointerLayer {
  /** The canvas the marks are drawn on: put it in the window over what is shown. */
  readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  /** The theme's pointer settings: the five colours, the sizes, and the look it starts with. */
  private theme: Marks["pointer"] = MARKS_DEFAULTS.pointer;
  /** The look a phone chose, which wins over the theme's starting look once there is one. */
  private chosen: PointerStyle | undefined;
  /** The newest position heard, in fractions; undefined while the pointer is off. */
  private target: { x: number; y: number } | undefined;
  /** Where the dot is drawn, gliding towards `target`. */
  private dot: { x: number; y: number } | undefined;
  /** Where the dot has been lately, newest last, for the trail. */
  private trail: Trace[] = [];
  /** When the newest position was heard, for hiding the dot after a silence. */
  private heard = 0;
  private lastFrame = 0;
  private frame: number | undefined;
  /** What was last written on the canvas's data attributes, so they are written only on a change. */
  private said = "";
  /** The lines drawn from the phone, oldest first. */
  private lines: Line[] = [];
  /** The line being drawn now, or undefined. */
  private pen: Line | undefined;
  /** What the lines were drawn over, as `under` said when the first was started. */
  private drawnOver: string | undefined;

  /**
   * `container` gives the element that holds what is shown in place of the slide (see surfaceIn).
   * `hidden` says when nothing is to be drawn at all: while the room's screen is blanked. `under`
   * describes what is shown, in any words, changing whenever lines drawn over it would no longer
   * be over the same thing; the lines go when it changes.
   */
  constructor(
    private readonly container: () => Element,
    private readonly hidden: () => boolean,
    private readonly under: () => string = () => "",
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "pointer-layer";
    this.canvas.dataset.pointer = "off";
    this.canvas.dataset.lines = "0";
    this.context = this.canvas.getContext("2d");
    addEventListener("resize", () => this.resize());
    this.resize();
  }

  /**
   * Takes a message from the server, if it is the pointer's: where it is, or how it looks. Says
   * whether it was, so the window can leave the rest of its messages to itself.
   */
  handle(message: ServerMessage): boolean {
    if (message.type === "pointer") {
      this.at(message);
      return true;
    }
    if (message.type === "pointer-style") {
      this.chosen = { size: message.size, trail: message.trail, colour: message.colour };
      this.wake();
      return true;
    }
    if (message.type === "clear-drawing") {
      this.clearDrawing();
      return true;
    }
    return false;
  }

  /** Takes every line drawn from the phone away. */
  clearDrawing(): void {
    this.lines = [];
    this.pen = undefined;
    this.drawnOver = undefined;
    this.wake();
  }

  /**
   * What is shown may have changed (the window redrew, a demo stepped, its terminal scrolled):
   * the lines are checked against it, and drawn again over it.
   */
  refresh(): void {
    this.wake();
  }

  /** The theme's pointer settings, from `marksFor`: given again whenever the deck's theme may have changed. */
  setTheme(pointer: Marks["pointer"]): void {
    this.theme = pointer;
    this.wake();
  }

  /**
   * Where the pointer is. `point` puts the dot there. `draw` puts it there too, and carries line
   * `stroke` on to it, starting the line if it is not the one being drawn. `lift` puts the dot there
   * and ends the line. `off` hides the dot and ends the line.
   *
   * A line ends on anything but a `draw` for it: a `point` too, or a `draw` with another number.
   * The phone's link keeps only the newest packet while one waits to go, so a `lift` can be
   * replaced by the `point` after it; ending the line on either means a lost lift never joins one
   * line to the next.
   */
  at(at: PointerAt): void {
    this.checkUnder();
    if (at.kind === "off") {
      this.off();
      return;
    }
    const x = Math.min(1, Math.max(0, at.x));
    const y = Math.min(1, Math.max(0, at.y));
    if (at.kind === "point") this.pen = undefined;
    else this.penAt(at.kind, at.stroke, x, y);
    this.target = { x, y };
    this.heard = performance.now();
    // A dot coming on appears where it points, rather than gliding in from where it went off.
    this.dot ??= { x, y };
    this.wake();
  }

  /** The look in use: the phone's choice, or until there is one the theme's. */
  private look(): { size: number; trail: number; colour: string } {
    const style = this.chosen ?? this.theme;
    return { size: style.size, trail: style.trail, colour: this.theme.colours[style.colour] };
  }

  /**
   * The pen at x, y: on line `stroke`, started here unless it is the line being drawn. A `lift` for a
   * line not being drawn draws nothing: every position of that line went missing.
   */
  private penAt(kind: "draw" | "lift", stroke: number, x: number, y: number): void {
    if (this.pen?.stroke !== stroke) {
      this.pen = undefined;
      if (kind === "lift") return;
      if (this.lines.length === 0) this.drawnOver = this.under();
      const look = this.look();
      this.pen = { stroke, colour: look.colour, dot: this.theme.sizeMin + (this.theme.sizeMax - this.theme.sizeMin) * look.size, points: [] };
      this.lines.push(this.pen);
    }
    const last = this.pen.points.at(-1);
    if (last?.x !== x || last.y !== y) this.pen.points.push({ x, y });
    if (kind === "lift") this.pen = undefined;
  }

  /** Takes the lines away if what they were drawn over is no longer what is shown. */
  private checkUnder(): void {
    if (this.lines.length > 0 && this.under() !== this.drawnOver) this.clearDrawing();
  }

  /**
   * The dot goes, and the line being drawn ends. Positions for the same line after a silence then
   * start a new piece of it where the pen is, rather than a straight stroke across the slide from
   * where it stopped half a second or more before.
   */
  private off(): void {
    this.target = undefined;
    this.dot = undefined;
    this.trail = [];
    this.pen = undefined;
    this.wake();
  }

  /** Asks for a frame, unless one is already coming. */
  private wake(): void {
    if (this.frame !== undefined) return;
    this.lastFrame = performance.now();
    this.frame = requestAnimationFrame((now) => this.tick(now));
  }

  private resize(): void {
    const ratio = devicePixelRatio || 1;
    this.canvas.width = Math.round(innerWidth * ratio);
    this.canvas.height = Math.round(innerHeight * ratio);
    this.wake();
  }

  private tick(now: number): void {
    this.frame = undefined;
    const step = Math.max(0, now - this.lastFrame);
    this.lastFrame = now;
    this.checkUnder();
    // The phone keeps sending while the pointer is on, so a silence means it has gone.
    if (this.target !== undefined && now - this.heard > POINTER_SILENCE) this.off();
    const look = this.look();
    if (this.target !== undefined && this.dot !== undefined) {
      const part = 1 - Math.exp(-step / GLIDE_MS);
      this.dot = { x: this.dot.x + (this.target.x - this.dot.x) * part, y: this.dot.y + (this.target.y - this.dot.y) * part };
      this.trail.push({ ...this.dot, at: now });
    }
    while (this.trail.length > 0 && (this.trail[0]?.at ?? now) < now - look.trail) this.trail.shift();
    const drawn = this.draw(look, now);
    // Frames keep coming while the dot glides or its trail fades; with nothing on show they stop.
    if (this.target !== undefined || this.trail.length > 0) this.frame = requestAnimationFrame((next) => this.tick(next));
    this.tell(drawn);
  }

  /**
   * Draws the lines, the dot and its trail, and says what it drew: where the dot went (in the
   * window's CSS pixels), if anywhere, and the lines.
   */
  private draw(look: { size: number; trail: number; colour: string }, now: number): Drawn {
    const context = this.context;
    if (context === null) return {};
    const ratio = this.canvas.width / Math.max(1, innerWidth);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const dot = this.dot;
    if ((dot === undefined && this.lines.length === 0) || this.hidden()) return {};
    const surface = surfaceIn(this.container());
    if (surface === undefined || surface.area.width === 0 || surface.box.width === 0) return {};
    const { area, box } = surface;
    const scale = Math.min(box.width / DESIGN_SCREEN.width, box.height / DESIGN_SCREEN.height);
    const diameter = (this.theme.sizeMin + (this.theme.sizeMax - this.theme.sizeMin) * look.size) * scale;
    const place = (point: { x: number; y: number }): { x: number; y: number } => ({ x: area.x + point.x * area.width, y: area.y + point.y * area.height });

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.save();
    // Kept to what is shown, so in the presenter view the dot never spills over the notes beside it.
    context.beginPath();
    context.rect(box.x, box.y, box.width, box.height);
    context.clip();

    const lines = this.drawLines(context, scale, place);
    if (dot === undefined) {
      context.restore();
      return { lines };
    }

    this.drawTrail(context, look, now, diameter, place);

    const centre = place(dot);
    const radius = diameter / 2;
    // The white ring, and the thin dark edge round it, as the design draws them: about a ninth and
    // a twentieth of the dot's width, never thinner than a couple of pixels, so they still show on
    // the presenter view's small copy of the slide.
    const ring = Math.max(2, diameter * 0.11);
    const edge = Math.max(1.25, diameter * 0.055);
    const circle = (r: number, fill: string): void => {
      context.beginPath();
      context.arc(centre.x, centre.y, r, 0, Math.PI * 2);
      context.fillStyle = fill;
      context.fill();
    };
    // A soft glow of the dot's own colour, drawn with the outermost circle so it sits behind the rings.
    context.shadowColor = withAlpha(look.colour, 0.45);
    context.shadowBlur = diameter * 0.6;
    circle(radius + ring + edge, "#141114");
    context.shadowColor = "transparent";
    context.shadowBlur = 0;
    circle(radius + ring, "#FFFDF8");
    circle(radius, look.colour);
    context.restore();
    return { dot: { x: centre.x, y: centre.y, size: diameter }, lines };
  }

  /**
   * Draws the lines, every edge before any line, so a line drawn across another does not cut it
   * with its dark edge. Each goes through the middle of each pair of its points with a gentle curve,
   * so the corners between positions 16 ms apart do not show; the line being drawn ends under the
   * dot, wherever the dot has glided to, rather than a little ahead of it. Says what it drew.
   */
  private drawLines(context: CanvasRenderingContext2D, scale: number, place: (point: { x: number; y: number }) => { x: number; y: number }): DrawnLines | undefined {
    if (this.lines.length === 0) return undefined;
    const paths = this.lines.map((line) => {
      const points = line.points.map(place);
      if (line === this.pen && this.dot !== undefined) points[points.length - 1] = place(this.dot);
      return { line, points, width: lineWidth(line.dot) * scale };
    });
    const trace = (points: { x: number; y: number }[]): void => {
      const first = points[0];
      if (first === undefined) return;
      context.beginPath();
      context.moveTo(first.x, first.y);
      // A line of one point: a round dot, the width of the line.
      if (points.length === 1) context.lineTo(first.x + 0.01, first.y);
      for (let at = 1; at < points.length - 1; at++) {
        const here = points[at];
        const next = points[at + 1];
        if (here === undefined || next === undefined) continue;
        context.quadraticCurveTo(here.x, here.y, (here.x + next.x) / 2, (here.y + next.y) / 2);
      }
      const end = points[points.length - 1];
      if (points.length > 1 && end !== undefined) context.lineTo(end.x, end.y);
    };
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = LINE_EDGE;
    for (const { points, width } of paths) {
      context.lineWidth = lineEdgeWidth(width);
      trace(points);
      context.stroke();
    }
    for (const { line, points, width } of paths) {
      context.strokeStyle = line.colour;
      context.lineWidth = width;
      trace(points);
      context.stroke();
    }
    const newest = paths[paths.length - 1];
    const first = newest?.points[0];
    const last = newest?.points[newest.points.length - 1];
    return { count: paths.length, ...(newest === undefined || first === undefined || last === undefined ? {} : { first, last, width: newest.width, colour: newest.line.colour }) };
  }

  /**
   * The trail: beads of the dot's colour along the path it took in the last `trail` milliseconds,
   * a little more than a dot's width apart, the newest nearly as large as the dot and two thirds
   * opaque, the oldest a third of its size and all but gone. Spaced by distance rather than one per
   * frame, so a slow movement does not pile beads into a smear, and a fast one is still a line of
   * beads rather than a few far apart.
   */
  private drawTrail(
    context: CanvasRenderingContext2D,
    look: { trail: number; colour: string },
    now: number,
    diameter: number,
    place: (point: { x: number; y: number }) => { x: number; y: number },
  ): void {
    if (look.trail <= 0 || this.trail.length < 2) return;
    const spacing = Math.max(3, diameter * 1.05);
    const points = this.trail.map((trace) => ({ ...place(trace), at: trace.at }));
    // Walked from the dot backwards, a bead each `spacing` along the way; the first is a whole
    // space behind the dot, so none hides under it.
    let left = spacing;
    context.fillStyle = look.colour;
    for (let index = points.length - 1; index > 0; index--) {
      const from = points[index];
      const to = points[index - 1];
      if (from === undefined || to === undefined) continue;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      let along = 0;
      while (length - along >= left) {
        along += left;
        left = spacing;
        const part = along / length;
        const at = from.at + (to.at - from.at) * part;
        // 1 for a bead laid just now, 0 for one as old as the trail lasts.
        const fresh = Math.max(0, 1 - (now - at) / look.trail);
        if (fresh <= 0) return;
        context.globalAlpha = 0.08 + 0.5 * fresh * fresh;
        context.beginPath();
        context.arc(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part, (diameter * (0.3 + 0.55 * fresh)) / 2, 0, Math.PI * 2);
        context.fill();
      }
      left -= length - along;
    }
    context.globalAlpha = 1;
  }

  /**
   * Writes what is drawn on the canvas's data attributes: `data-pointer` "on" or "off", and while
   * on the dot's centre (`data-x`, `data-y`) and width (`data-size`) in the window's CSS pixels and
   * its colour (`data-colour`); `data-lines`, how many lines are drawn, and for the newest
   * `data-line`: its first and last points, its width and its colour. Nothing reads them but the
   * tests, which cannot see inside a canvas otherwise; written only when they change, rounded to a
   * tenth of a pixel.
   */
  private tell(drawn: Drawn): void {
    const colour = this.look().colour;
    const dot = drawn.dot;
    const lines = drawn.lines;
    const line =
      lines?.first === undefined || lines.last === undefined || lines.width === undefined
        ? undefined
        : `${lines.first.x.toFixed(1)} ${lines.first.y.toFixed(1)} ${lines.last.x.toFixed(1)} ${lines.last.y.toFixed(1)} ${lines.width.toFixed(1)} ${lines.colour ?? ""}`;
    const said = `${dot === undefined ? "off" : `${dot.x.toFixed(1)} ${dot.y.toFixed(1)} ${dot.size.toFixed(1)} ${colour}`}|${lines?.count ?? 0}|${line ?? ""}`;
    if (said === this.said) return;
    this.said = said;
    const data = this.canvas.dataset;
    data.lines = String(lines?.count ?? 0);
    if (line === undefined) delete data.line;
    else data.line = line;
    data.pointer = dot === undefined ? "off" : "on";
    if (dot === undefined) {
      delete data.x;
      delete data.y;
      delete data.size;
      delete data.colour;
      return;
    }
    data.x = dot.x.toFixed(1);
    data.y = dot.y.toFixed(1);
    data.size = dot.size.toFixed(1);
    data.colour = colour;
  }
}

/** What the lines drawn came to: how many, and the newest's ends, width and colour. */
interface DrawnLines {
  count: number;
  first?: { x: number; y: number };
  last?: { x: number; y: number };
  width?: number;
  colour?: string;
}

/** What one frame drew: the dot, if any, and the lines, if any. */
interface Drawn {
  dot?: { x: number; y: number; size: number };
  lines?: DrawnLines | undefined;
}
