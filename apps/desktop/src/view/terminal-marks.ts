// A demo's marks, drawn on its terminal in a presenting window (summary, section 11, "Demos";
// docs/file-formats.md, section 9, "Marks"). The server says when a command runs and which text a
// mark step marks (packages/server/src/terminal-marks.ts says why it leaves the finding to the
// windows); this finds the text in the window's own copy of the terminal and draws the mark there.
//
// The problem it solves: during a demo the presenter wants to point at a tool's name in what a
// command printed, without turning round to the screen. Both presenting windows draw the same
// marks, the room's and the presenter view's, each finding the text in its own terminal, which
// holds the same lines.
//
// Why marks are fixed to their lines with xterm.js's own markers and decorations, rather than laid
// over the terminal at a place worked out once: the presenter scrolls back through long output,
// and new output pushes old lines up. A mark drawn at a fixed place on the screen stayed put while
// its text moved away. A marker is xterm.js's own record of a line, which it moves as the lines
// move, and a decoration is an element it keeps over the marker's line, at the same columns; so
// the mark moves with its text, hides while its line is scrolled out of view, and goes for good
// when the line leaves the terminal's scrollback. xterm.js draws decorations only on the normal
// screen: a program on the alternate screen (vim, Claude Code's full screen) has nothing marked,
// and its marks are reported as not found.
//
// Where the text is looked for: the output of the last command run, from the row after the one
// the command was typed on (marked when the server says a command ran) to the row before the
// prompt. Its first match on one row is marked; a mark never spans two rows.
//
// How it looks is the theme's `[marks]` alone (files.ts, `Marks`): a box round the text, a line
// under it, or a wash over it, in the theme's colour for a dark or a light background, whichever
// stands out more against the terminal's; coming in at once, fading in, or drawn on. A mark with
// words (`callout`) shows them either in the margin beside the output, numbered to match a badge
// on the mark, or in a bubble under the newest mark (the approved designs, "Marks on the terminal"
// and "Marks with callouts"). The sizes below are the design's, drawn beside a 16-pixel terminal
// font, and scale with the terminal's font, so the room's large terminal and the presenter view's
// small copy look alike.
import type { Marks } from "@burfdeck/format";
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { findMark, marginColumn, markColour, markScale, numberCallouts, outputRows, rowLength, rowText, stackCallouts, type Cell, type RowText } from "./mark-finding.js";

/** What the marks need to know about the terminal they are drawn on. */
export interface MarksLook {
  /** The theme's `[marks]`. */
  marks: Marks;
  /** The terminal's background, which the mark colour must stand out against. */
  background: string;
  /** The theme's code size, on the layout set's canvas, and the canvas's width: for `markScale`. */
  codeSize: number;
  canvasWidth: number;
}

/** One mark step's mark, drawn or not found. */
interface Mark {
  step: number;
  callout?: string;
  found: boolean;
  marker?: IMarker;
  decoration?: IDecoration;
  /** The columns its text starts at, and takes. */
  column: number;
  width: number;
  /** The element xterm.js keeps over its text, once it has been on screen. */
  element?: HTMLElement;
}

/** The design's sizes, in pixels beside a 16-pixel terminal font. */
const DESIGN = {
  /** The height of a row's letters, which a box or highlighter is drawn round. */
  text: 22,
  /** How far a box reaches beyond its text, across and up and down; and its corners. */
  boxAcross: 5,
  boxUpDown: 4,
  boxCorner: 6,
  /** The same for the highlighter's wash. */
  washAcross: 3,
  washHeight: 26,
  washCorner: 4,
  /** How far below the letters an underline is drawn. */
  underlineGap: 2,
  /** The number badge on a mark, and its number. */
  badge: 18,
  badgeText: 11,
  /** A callout: its height, corners, padding, number circle, words, and the space between two. */
  callout: 36,
  calloutCorner: 8,
  calloutPadding: 7,
  calloutNumber: 22,
  calloutNumberText: 12,
  calloutText: 14,
  calloutGap: 8,
  /** The bubble under a mark: its words, how far below the box it is, and its pointer. */
  bubbleText: 15,
  bubbleGap: 10,
  tailWidth: 20,
  tailHeight: 9,
  tailIn: 20,
} as const;

/** The callouts' words are the app's, in its own type, as the presenter view's are. */
const CALLOUT_FONT = `"Atkinson Hyperlegible Next", system-ui, sans-serif`;

export class TerminalMarks {
  /** The row the last command was typed on; undefined before one has run, or when it has left the scrollback. */
  private command: IMarker | undefined;
  private marks: Mark[] = [];
  /** The column the margin's callouts start at, for this command's output. */
  private margin = 0;

  /**
   * `report` tells the server whether a step's text was found; `reveal` scrolls the window to a
   * row out of view, so a mark on text printed above the screen is seen.
   */
  constructor(
    private readonly terminal: Terminal,
    private readonly look: MarksLook,
    private readonly report: (step: number, found: boolean) => void,
    private readonly reveal: (line: number) => void,
  ) {}

  /**
   * A command ran: the marks go, and the row the cursor is on is where the next marks start
   * looking. Waits for what the terminal was sent before to be drawn first: xterm.js takes in
   * what it is sent a little later, and the cursor must be where the command was typed.
   */
  commandRan(): void {
    this.terminal.write("", () => {
      this.clear();
      // xterm.js has no markers on the alternate screen, where a program such as vim draws: Enter
      // pressed there runs nothing on the normal screen, so the last command there is still the last.
      const marker = this.terminal.buffer.active.type === "normal" ? (this.terminal.registerMarker(0) as IMarker | undefined) : undefined;
      if (marker === undefined) return;
      this.command?.dispose();
      this.command = marker;
    });
  }

  /** Mark step `step`: finds `text` and draws its mark, once what the terminal was sent before is drawn. */
  mark(step: number, text: string, callout: string | undefined): void {
    this.terminal.write("", () => this.place(step, text, callout));
  }

  /** Takes every mark away: the next command ran, or the terminal is being drawn again from the start. */
  clear(): void {
    for (const mark of this.marks) {
      mark.decoration?.dispose();
      mark.marker?.dispose();
    }
    this.marks = [];
    this.margin = 0;
  }

  /** The terminal is cleared for a replay, or closed: nothing is left, the last command's row included. */
  reset(): void {
    this.clear();
    this.command?.dispose();
    this.command = undefined;
  }

  private place(step: number, text: string, callout: string | undefined): void {
    const already = this.marks.find((mark) => mark.step === step);
    if (already !== undefined) {
      this.report(step, already.found);
      return;
    }
    const found = this.find(text);
    const mark: Mark = { step, found: false, column: 0, width: 0, ...(callout === undefined ? {} : { callout }) };
    if (found !== undefined) {
      const buffer = this.terminal.buffer.normal;
      const marker = this.terminal.registerMarker(found.line - (buffer.baseY + buffer.cursorY)) as IMarker | undefined;
      const decoration = marker === undefined ? undefined : this.terminal.registerDecoration({ marker, x: found.column, width: found.width, layer: "top" });
      if (marker !== undefined && decoration !== undefined) {
        Object.assign(mark, { found: true, marker, decoration, column: found.column, width: found.width });
        this.margin = Math.max(this.margin, found.margin);
        decoration.onRender((element) => this.render(mark, element));
      } else marker?.dispose();
    }
    this.marks.push(mark);
    this.report(step, mark.found);
    // Callouts are numbered, and stacked in the margin, across all the marks: the others move to make room.
    for (const each of this.marks) if (each.element !== undefined) this.render(each, each.element);
    if (mark.found && mark.marker !== undefined) this.reveal(mark.marker.line);
  }

  /** Where `text` first is in the last command's output: its line in the buffer, columns, and the margin's column for that output. */
  private find(text: string): { line: number; column: number; width: number; margin: number } | undefined {
    if (this.terminal.buffer.active.type !== "normal") return undefined;
    const buffer = this.terminal.buffer.normal;
    // A command row that has left the scrollback: everything still there came after it.
    const command = this.command === undefined || this.command.isDisposed ? -1 : this.command.line;
    const range = outputRows(command, buffer.baseY + buffer.cursorY);
    if (range === undefined) return undefined;
    const rows: RowText[] = [];
    for (let line = range.from; line <= range.to; line++) {
      const row = buffer.getLine(line);
      const cells: Cell[] = [];
      for (let column = 0; column < this.terminal.cols; column++) {
        const cell = row?.getCell(column);
        cells.push({ chars: cell?.getChars() ?? "", width: cell?.getWidth() ?? 1 });
      }
      rows.push(rowText(cells));
    }
    const found = findMark(rows, text);
    if (found === undefined) return undefined;
    return { line: range.from + found.row, column: found.column, width: found.width, margin: marginColumn(rows.map(rowLength)) };
  }

  /**
   * Draws `mark` in the element xterm.js keeps over its text. Called whenever xterm.js places the
   * element (the terminal scrolled, or changed size) and when another mark comes in. The shapes are
   * made the first time, with the theme's way of coming in; after that only their sizes and the
   * callouts' places change.
   */
  private render(mark: Mark, element: HTMLElement): void {
    const first = mark.element !== element;
    mark.element = element;
    const { marks } = this.look;
    const fontSize = this.terminal.options.fontSize ?? 16;
    const u = fontSize / 16;
    const line = Math.max(1, marks.mark.thickness * markScale(fontSize, this.look.codeSize, this.look.canvasWidth));
    const cellHeight = parseFloat(element.style.height) || fontSize * 1.3;
    const cellWidth = (parseFloat(element.style.width) || fontSize * 0.6 * mark.width) / Math.max(1, mark.width);
    const width = cellWidth * mark.width;
    const colour = markColour(marks.mark, this.look.background);
    // The letters sit in the middle of their row; a box goes round them, whatever the row's height.
    const textTop = (cellHeight - DESIGN.text * u) / 2;
    const box = { left: -DESIGN.boxAcross * u, top: textTop - DESIGN.boxUpDown * u, width: width + 2 * DESIGN.boxAcross * u, height: (DESIGN.text + 2 * DESIGN.boxUpDown) * u };

    if (first) {
      element.classList.add("terminal-mark");
      element.dataset.step = String(mark.step);
      element.style.pointerEvents = "none";
      element.style.overflow = "visible";
      element.replaceChildren(this.shape());
    }
    const shape = element.querySelector<HTMLElement | SVGSVGElement>(".terminal-mark-shape");
    if (shape instanceof SVGSVGElement) {
      // The box, as an outline that can be drawn on a stroke at a time.
      Object.assign(shape.style, { left: `${box.left}px`, top: `${box.top}px` });
      shape.setAttribute("width", String(box.width));
      shape.setAttribute("height", String(box.height));
      const rect = shape.firstElementChild;
      if (rect !== null) {
        for (const [name, value] of Object.entries({ x: line / 2, y: line / 2, width: Math.max(0, box.width - line), height: Math.max(0, box.height - line), rx: DESIGN.boxCorner * u, "stroke-width": line, stroke: colour })) rect.setAttribute(name, String(value));
      }
    } else if (shape !== null && marks.mark.style === "underline") {
      Object.assign(shape.style, { left: "0px", top: `${textTop + (DESIGN.text + DESIGN.underlineGap) * u}px`, width: `${width}px`, height: `${line}px`, borderRadius: `${line / 2}px`, background: colour });
    } else if (shape !== null) {
      Object.assign(shape.style, {
        left: `${-DESIGN.washAcross * u}px`,
        top: `${(cellHeight - DESIGN.washHeight * u) / 2}px`,
        width: `${width + 2 * DESIGN.washAcross * u}px`,
        height: `${DESIGN.washHeight * u}px`,
        borderRadius: `${DESIGN.washCorner * u}px`,
        background: `color-mix(in srgb, ${colour} 28%, transparent)`,
      });
    }
    this.renderCallout(mark, element, { u, cellHeight, cellWidth, box });
    if (first) this.comeIn(element);
  }

  /** A mark's shape, by the theme's style: an outline (SVG, so it can be drawn on), or a bar. */
  private shape(): HTMLElement | SVGSVGElement {
    if (this.look.marks.mark.style === "box") {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.classList.add("terminal-mark-shape");
      svg.style.position = "absolute";
      svg.style.overflow = "visible";
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.setAttribute("fill", "none");
      // Its outline measured as 1, however long, so drawing it on is the same sum for any box.
      rect.setAttribute("pathLength", "1");
      svg.append(rect);
      return svg;
    }
    const bar = document.createElement("div");
    bar.className = "terminal-mark-shape";
    bar.style.position = "absolute";
    return bar;
  }

  /**
   * The mark's number badge and its words, where the theme puts them: in the margin, numbered, for
   * every mark with words; or in a bubble under the newest such mark only, the earlier ones keeping
   * just their mark.
   */
  private renderCallout(mark: Mark, element: HTMLElement, at: { u: number; cellHeight: number; cellWidth: number; box: { left: number; top: number; width: number; height: number } }): void {
    const { u, cellHeight, cellWidth, box } = at;
    const look = this.look.marks.callout;
    const placement = look.placement;
    const numbers = numberCallouts(this.marks);
    const index = this.marks.indexOf(mark);
    const number = numbers[index];
    const newest = numbers.findLastIndex((each) => each !== undefined) === index;
    const shows = number !== undefined && (placement === "margin" || newest);
    let badge = element.querySelector<HTMLElement>(".terminal-mark-badge");
    let words = element.querySelector<HTMLElement>(".terminal-mark-callout");
    if (!shows || mark.callout === undefined) {
      badge?.remove();
      words?.remove();
      return;
    }

    if (placement === "margin") {
      if (badge === null) {
        badge = document.createElement("div");
        badge.className = "terminal-mark-badge";
        element.append(badge);
      }
      badge.textContent = String(number);
      const size = DESIGN.badge * u;
      // Centred on the mark's top right corner.
      Object.assign(badge.style, {
        position: "absolute",
        left: `${box.left + box.width - size / 2}px`,
        top: `${box.top - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: "50%",
        display: "grid",
        placeItems: "center",
        background: look.background,
        color: look.colour,
        font: `800 ${DESIGN.badgeText * u}px ${CALLOUT_FONT}`,
      });
    } else badge?.remove();

    if (words === null) {
      words = document.createElement("div");
      words.className = "terminal-mark-callout";
      const circle = document.createElement("span");
      circle.className = "terminal-mark-number";
      const text = document.createElement("span");
      text.className = "terminal-mark-words";
      words.append(circle, text);
      element.append(words);
    }
    const [circle, text] = [words.firstElementChild as HTMLElement, words.lastElementChild as HTMLElement];
    circle.textContent = String(number);
    text.textContent = mark.callout;
    Object.assign(words.style, {
      position: "absolute",
      display: "flex",
      alignItems: "center",
      gap: `${DESIGN.calloutGap * u}px`,
      boxSizing: "border-box",
      height: `${DESIGN.callout * u}px`,
      padding: `0 ${12 * u}px 0 ${DESIGN.calloutPadding * u}px`,
      borderRadius: `${DESIGN.calloutCorner * u}px`,
      background: look.background,
      color: look.colour,
      whiteSpace: "nowrap",
      font: `700 ${(placement === "margin" ? DESIGN.calloutText : DESIGN.bubbleText) * u}px ${CALLOUT_FONT}`,
    });
    Object.assign(circle.style, {
      flex: "none",
      display: "grid",
      placeItems: "center",
      width: `${DESIGN.calloutNumber * u}px`,
      height: `${DESIGN.calloutNumber * u}px`,
      borderRadius: "50%",
      background: look.colour,
      color: look.background,
      font: `700 ${DESIGN.calloutNumberText * u}px ${CALLOUT_FONT}`,
    });

    if (placement === "margin") {
      // Level with the mark's row, or below the callout before it when their rows are close.
      const numbered = this.marks.filter((_, each) => numbers[each] !== undefined);
      const offsets = stackCallouts(
        numbered.map((each) => each.marker?.line ?? 0),
        (DESIGN.callout * u) / cellHeight,
        (DESIGN.calloutGap * u) / cellHeight,
      );
      const offset = offsets[numbered.indexOf(mark)] ?? 0;
      // Beside the output, unless that would run off the terminal's right edge.
      const fits = (this.terminal.cols - mark.column - 1) * cellWidth - words.offsetWidth;
      words.style.left = `${Math.min((this.margin - mark.column) * cellWidth, fits)}px`;
      words.style.top = `${offset * cellHeight}px`;
      words.querySelector(".terminal-mark-tail")?.remove();
      return;
    }
    // Under the mark, pointing up at it, as far left as the box, kept inside the terminal.
    words.style.left = `${Math.max(-mark.column * cellWidth, Math.min(box.left + 6 * u, (this.terminal.cols - mark.column) * cellWidth - words.offsetWidth))}px`;
    words.style.top = `${box.top + box.height + DESIGN.bubbleGap * u}px`;
    let tail = words.querySelector<HTMLElement>(".terminal-mark-tail");
    if (tail === null) {
      tail = document.createElement("span");
      tail.className = "terminal-mark-tail";
      words.append(tail);
    }
    Object.assign(tail.style, {
      position: "absolute",
      left: `${DESIGN.tailIn * u}px`,
      top: `${-DESIGN.tailHeight * u + 1}px`,
      width: `${DESIGN.tailWidth * u}px`,
      height: `${DESIGN.tailHeight * u}px`,
      background: look.background,
      clipPath: "polygon(50% 0, 100% 100%, 0 100%)",
    });
  }

  /** The theme's way in, played once when a mark is first drawn: at once, fading in, or drawn on. */
  private comeIn(element: HTMLElement): void {
    const { effect, seconds } = this.look.marks.mark;
    if (effect === "appear" || seconds <= 0) return;
    const duration = seconds * 1000;
    const timing: KeyframeAnimationOptions = { duration, easing: "ease-out", fill: "backwards" };
    const shape = element.querySelector<HTMLElement | SVGSVGElement>(".terminal-mark-shape");
    const words = [...element.querySelectorAll<HTMLElement>(".terminal-mark-badge, .terminal-mark-callout")];
    if (effect === "fade" || shape === null) {
      for (const part of [shape, ...words]) part?.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      return;
    }
    if (shape instanceof SVGSVGElement) shape.firstElementChild?.animate([{ strokeDasharray: "1", strokeDashoffset: "1" }, { strokeDasharray: "1", strokeDashoffset: "0" }], { ...timing, fill: "both" });
    else if (this.look.marks.mark.style === "underline") shape.animate([{ transform: "scaleX(0)", transformOrigin: "left" }, { transform: "scaleX(1)", transformOrigin: "left" }], timing);
    else shape.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], timing);
    // The words come in once the mark is drawn, as a presenter would write them after circling.
    for (const part of words) part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: Math.min(200, duration), delay: duration, easing: "ease-out", fill: "backwards" });
  }
}
