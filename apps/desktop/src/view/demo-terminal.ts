// A live demo's terminal in a presenting window (summary, section 11, "Demos"): xterm.js drawing
// the shell the server runs in the demo's container (packages/server/src/demos.ts).
//
// The terminal itself lives in the server, not here: there are two presenting windows, the
// audience's and the presenter view, and both must show one terminal and agree on the step. So
// each window draws what the server sends and sends back the keys typed into it. Nothing here
// reaches Docker or the computer; it all goes over the window's connection to the server.
//
// The audience's window decides the terminal's size: it fills the screen, in the theme's code font
// at the code style's largest size, scaled with the window exactly as a slide is, so a demo reads
// as the code on the slides does. It tells the server how many characters that makes. The
// presenter view draws the same characters smaller, scaled to fit its pane, and never resizes it:
// two windows sizing one terminal would fight, and the room's is the one that matters.
//
// Every key goes to the shell except three, which the presenting window acts on: Page Down and
// Page Up (the next and the previous step) and Ctrl ] (back to the slide). xterm.js is told to
// leave those alone, so a presenter's clicker never types into the shell. Enter is left alone too
// while the step on show opens a web page: that Enter opens it. Which keys those are is decided in
// demo-keys.ts.
//
// Scrolling back. A step can print more than a screen (Claude Code asking nine questions, say), so
// the presenter can scroll back through what ran off the top: Shift ↑ and ↓ a line, Shift Page Up
// and Page Down a screen, and the mouse wheel or trackpad. Both windows draw their own copy of the
// terminal, so a scroll in one would leave the other where it was, and the class would not see what
// the presenter is reading. So every scroll the presenter makes is sent to the server, which tells
// the other window, and that window scrolls to the same place without telling anyone back. The
// place is counted in lines up from the newest line, because a window that opened the demo later
// was sent less of the past, so its lines are numbered differently from the top. A key typed into
// the shell brings both windows back to the bottom, and so does a step (the server sends that).
//
// The wheel is taken over from xterm.js rather than left to it: xterm.js scrolls its own view with
// no word of it to anyone, and scrolls smoothly, a little at a time, so there is no one moment to
// tell the other window. A program on the alternate screen (vim, less, Claude Code's own screen)
// has no lines above the screen to scroll back to, and one that asked for the mouse wants the
// wheel itself; both are left to xterm.js, which turns the wheel into keys or mouse codes for the
// program. The presenter view passes only those on, as the room's window passes on everything.
//
// On the alternate screen the scroll keys turn the wheel too, a notch for Shift ↑ or ↓ and several
// for Shift Page Up or Down, so the program scrolls itself. Claude Code's main screen is drawn
// there, with the mouse taken: the scroll keys were first handed to it as plain keys, which it
// ignores, so they did nothing in the very demo they were made for. A real terminal does no
// better there (its scrollback is empty too); the wheel is the one thing such programs all take.
//
// While the demo browser shows one of the demo's pages, a live copy of it is laid over the
// terminal: the pictures Chrome sends, with a dot where the presenter's mouse is, since the room
// cannot see the pointer otherwise. The presenter drives the real Chrome on their own screen.
//
// A third kind of terminal, "setup", is the one in the Setup dialog (demo-setup-dialog.ts), where a
// demo's setup commands run: it sizes itself, as the room's does, and every key goes to it but
// three. Ctrl ] stops the commands; Ctrl Shift C copies what is selected and Ctrl Shift V pastes,
// as in most Linux terminals, since a login in a container hands over codes and addresses to copy
// and wants codes pasted back. A web address in it opens in the presenter's own browser when
// clicked, and a program that copies something itself (with the OSC 52 code, as some tools'
// "copy" keys do) puts it on the clipboard. Only there: only the presenter sees that terminal, and
// a demo's terminal is the room's, where a click should never open anything.
//
// A demo's `mark` steps draw on its terminal in both presenting windows, each finding the text in
// its own copy (terminal-marks.ts).
import { marksFor, type Marks } from "@burfdeck/format";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { ClientMessage } from "../protocol.js";
import { demoKey, scrollKey } from "./demo-keys.js";
import { copyText, openLink, pasteText } from "./system.js";
import { TerminalMarks } from "./terminal-marks.js";

/** How a demo's terminal looks: the theme's code style on the page it was opened from. */
export interface DemoLook {
  /** The code font's family, already loaded into the window. */
  font: string;
  /** The code style's largest size, on the layout set's canvas. */
  size: number;
  lineHeight: number;
  /** The code panel's colour, and the code's. */
  background: string;
  foreground: string;
  /** The layout set's canvas, which `size` is measured on. */
  canvas: { width: number; height: number };
  /** How the theme draws a demo's marks (`[marks]`); its defaults when not given. */
  marks?: Marks;
}

/** Copy or paste, by Ctrl Shift C and Ctrl Shift V, by the key's place as Ctrl ] is. */
function clipboardKey(event: KeyboardEvent): "copy" | "paste" | undefined {
  if (!event.ctrlKey || !event.shiftKey || event.altKey) return undefined;
  if (event.code === "KeyC") return "copy";
  if (event.code === "KeyV") return "paste";
  return undefined;
}

/** The text of an OSC 52 clipboard code's base64 part, which is UTF-8. */
function fromBase64(data: string): string | undefined {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(data), (character) => character.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

/** The presenter view draws its copy at this size and then scales it to fit; the setup terminal too. */
const PRESENTER_FONT_SIZE = 14;

/**
 * How many lines a terminal keeps above its screen to scroll back through. xterm.js keeps 1,000 by
 * default; the server replays up to 400,000 characters of a demo's past to a window that opens it
 * (MAX_BACKLOG in packages/server/src/demos.ts), several thousand lines, so this keeps all of them.
 */
const SCROLLBACK = 10_000;

/** The live copy of the page the demo browser shows, with the presenter's pointer. */
class BrowserCopy {
  readonly root = document.createElement("div");
  private readonly picture = document.createElement("img");
  private readonly pointer = document.createElement("div");
  private size = { width: 0, height: 0 };
  private at: { x: number; y: number } | undefined;

  constructor() {
    this.root.className = "demo-browser";
    this.root.hidden = true;
    this.picture.alt = "";
    this.pointer.className = "demo-pointer";
    this.pointer.hidden = true;
    this.root.append(this.picture, this.pointer);
  }

  frame(data: string, width: number, height: number): void {
    this.picture.src = `data:image/jpeg;base64,${data}`;
    this.size = { width, height };
    this.place();
  }

  point(at: { x: number; y: number } | undefined): void {
    this.at = at;
    this.place();
  }

  clear(): void {
    this.picture.removeAttribute("src");
    this.at = undefined;
    this.place();
  }

  /** Puts the pointer over the picture, which is scaled to fit and centred, as `object-fit: contain` draws it. */
  place(): void {
    const at = this.at;
    const box = { width: this.root.clientWidth, height: this.root.clientHeight };
    if (at === undefined || this.size.width === 0 || box.width === 0) {
      this.pointer.hidden = true;
      return;
    }
    const scale = Math.min(box.width / this.size.width, box.height / this.size.height);
    const drawn = { width: this.size.width * scale, height: this.size.height * scale };
    this.pointer.hidden = false;
    this.pointer.style.left = `${(box.width - drawn.width) / 2 + at.x * drawn.width}px`;
    this.pointer.style.top = `${(box.height - drawn.height) / 2 + at.y * drawn.height}px`;
  }
}

export class DemoTerminal {
  readonly root: HTMLElement;
  /** The demo shown, by name; undefined while the slide is. */
  demo: string | undefined;
  private terminal: Terminal | undefined;
  private fit: FitAddon | undefined;
  private look: DemoLook | undefined;
  private readonly host: HTMLElement;
  private readonly browser = new BrowserCopy();
  /** The marks the demo's `mark` steps draw on its terminal; none in the setup terminal. */
  private marks: TerminalMarks | undefined;
  /** Told when text is selected in the setup terminal, or no longer is: its Copy button follows. */
  selected: (some: boolean) => void = () => undefined;
  /** Told what the setup terminal put on the clipboard: what was selected, or what a program copied. */
  copied: (text: string) => void = () => undefined;
  /**
   * How many times the terminal's lines have moved on the screen: output pushing them up, a scroll
   * back or down, or a mark step scrolling back to the text it marks (reveal). The phone's lines drawn over the terminal go when it changes, since they
   * would no longer be over what they were drawn round (pointer-layer.ts). Output written below the
   * last line, with nothing pushed up, does not count.
   */
  moves = 0;
  /** Told each time `moves` goes up. */
  moved: () => void = () => undefined;
  /** The view's top line when the lines last moved, to tell a scroll that moved them from one that did not. */
  private shownFrom = 0;
  /** Whether the view is scrolled up from the bottom, by this window or the other one. */
  private scrolledUp = false;
  /** The part of a line the wheel has moved but not yet scrolled: a trackpad sends a pixel at a time. */
  private wheelRest = 0;
  /**
   * True while a wheel event is passed on to a program on the alternate screen, or one that asked
   * for the mouse: what xterm.js makes of it in that moment is the wheel's, for the presenter view
   * to pass on.
   */
  private wheeling = false;

  /**
   * `holds` says which other keys the presenting window keeps from the shell, decided as each is
   * pressed: Enter, while the step on show opens a web page.
   */
  constructor(
    private readonly role: "audience" | "presenter" | "setup",
    private readonly send: (message: ClientMessage) => void,
    private readonly holds: (event: KeyboardEvent) => boolean = () => false,
  ) {
    this.root = document.createElement("div");
    this.root.className = "demo-terminal";
    this.host = document.createElement("div");
    this.host.className = "demo-host";
    this.root.append(this.host, this.browser.root);
    new ResizeObserver(() => this.layout()).observe(this.root);
    // Before xterm.js sees it, which is why it is caught on the way down to xterm's own elements.
    this.host.addEventListener("wheel", (event) => this.wheel(event), { capture: true, passive: false });
  }

  /** Shows `demo`'s terminal, asking the server for it; a terminal already showing it is kept. */
  show(demo: string, look: DemoLook): void {
    if (this.demo === demo && this.terminal !== undefined) {
      this.terminal.focus();
      return;
    }
    this.close(false);
    this.demo = demo;
    this.look = look;
    this.root.style.background = look.background;
    const terminal = new Terminal({
      fontFamily: `"${look.font}", monospace`,
      fontSize: this.role === "audience" ? this.audienceFontSize(look) : PRESENTER_FONT_SIZE,
      lineHeight: Math.max(1, Math.min(1.6, look.lineHeight * 0.85)),
      cursorBlink: true,
      scrollback: SCROLLBACK,
      // Markers and decorations, which fix a mark step's mark to its line (terminal-marks.ts), are
      // what xterm.js calls its proposed interface: without this it refuses to make them.
      allowProposedApi: true,
      // Nothing the shell prints can make a demo's window open a link. In the setup terminal, a
      // link a program marks as one (the OSC 8 code) opens in the presenter's browser when clicked.
      linkHandler: this.role === "setup" ? { activate: (_event, link) => openLink(link) } : null,
      // The scrollbar's slider is made invisible. xterm has no setting that leaves the scrollbar
      // out, and on a projector its light slider showed as a stripe down the demo's right edge.
      theme: {
        background: look.background,
        foreground: look.foreground,
        cursor: look.foreground,
        selectionBackground: `${look.foreground}44`,
        scrollbarSliderBackground: "transparent",
        scrollbarSliderHoverBackground: "transparent",
        scrollbarSliderActiveBackground: "transparent",
      },
    });
    // In the setup terminal every key is the commands' but Ctrl ], the way out, and copy and paste;
    // in a demo, the window keeps a few.
    terminal.attachCustomKeyEventHandler((event) => {
      // Shift with the arrows or the Page keys scrolls back, or, on the alternate screen, turns the
      // wheel for the program there (scrollBy).
      const scroll = scrollKey(event);
      if (scroll !== undefined) {
        if (event.type === "keydown") {
          // Kept from the page too, which Page Up would otherwise try to scroll.
          event.preventDefault();
          this.scrollBy(scroll);
        }
        return false;
      }
      if (this.role !== "setup") return demoKey(event) === undefined && !this.holds(event);
      const clipboard = clipboardKey(event);
      if (clipboard === undefined) return demoKey(event) !== "back";
      // Kept from the shell on key down, key press and key up alike, and acted on once.
      if (event.type === "keydown") {
        event.preventDefault();
        if (clipboard === "copy") this.copy();
        else void this.paste();
      }
      return false;
    });
    terminal.open(this.host);
    this.terminal = terminal;
    this.shownFrom = 0;
    // xterm.js says "scroll" whenever a line is added at the bottom, even while the view is scrolled
    // up and nothing on the screen moves; and when its store of lines is full, the view's top line
    // stays the same number while the text moves up under it. So the lines on the screen moved when
    // the view's top line changed, or when the view is at the bottom, where a new line pushes the
    // rest up.
    terminal.onScroll(() => {
      const buffer = terminal.buffer.active;
      if (buffer.viewportY !== this.shownFrom || buffer.viewportY === buffer.baseY) {
        this.moves += 1;
        this.moved();
      }
      this.shownFrom = buffer.viewportY;
    });
    if (this.role !== "setup") {
      this.marks = new TerminalMarks(
        terminal,
        { marks: look.marks ?? marksFor(undefined), background: look.background, codeSize: look.size, canvasWidth: look.canvas.width },
        (step, found) => this.send({ type: "demo-mark-found", demo, step, found }),
        (line) => this.reveal(line),
      );
    }
    if (this.role === "setup") {
      terminal.loadAddon(new WebLinksAddon((_event, link) => openLink(link)));
      // A program's own copy: `ESC ] 52 ; c ; <base64> BEL`. Asking to read the clipboard back
      // ("?" in place of the text) is ignored: the container has no business reading it.
      terminal.parser.registerOscHandler(52, (data) => {
        const text = fromBase64(data.slice(data.indexOf(";") + 1));
        if (text !== undefined && text !== "?" && text !== "") {
          copyText(text);
          this.copied(text);
        }
        return true;
      });
      terminal.onSelectionChange(() => this.selected(terminal.hasSelection()));
      // Already running on the server: only its size and keys go back.
      this.fit = new FitAddon();
      terminal.loadAddon(this.fit);
      this.fit.fit();
      terminal.onData((data) => this.send({ type: "demo-input", demo, data }));
      terminal.onResize(({ cols, rows }) => this.send({ type: "demo-resize", demo, cols, rows }));
      this.send({ type: "demo-resize", demo, cols: terminal.cols, rows: terminal.rows });
    } else if (this.role === "audience") {
      // The room's window sizes the terminal and types into it, query answers included.
      this.fit = new FitAddon();
      terminal.loadAddon(this.fit);
      this.fit.fit();
      terminal.onData((data) => this.send({ type: "demo-input", demo, data }));
      terminal.onKey(() => this.typed());
      terminal.onResize(({ cols, rows }) => this.send({ type: "demo-resize", demo, cols, rows }));
      this.send({ type: "demo-open", demo, cols: terminal.cols, rows: terminal.rows, role: "audience", screen: windowScreen() });
    } else {
      // The presenter view sends only the keys pressed in it, and what the wheel makes for a
      // program that takes the wheel itself. Its terminal also answers what the shell asks a
      // terminal (where the cursor is, say); passing those on too would answer twice.
      terminal.onKey(({ key }) => {
        this.send({ type: "demo-input", demo, data: key });
        this.typed();
      });
      terminal.onData((data) => {
        if (this.wheeling) this.send({ type: "demo-input", demo, data });
      });
      this.send({ type: "demo-open", demo, role: "presenter", screen: windowScreen() });
    }
    terminal.focus();
  }

  /** Back to the slide: the server is told this window no longer shows the demo, unless `tell` is false. */
  close(tell = true): void {
    if (tell && this.demo !== undefined) this.send({ type: "demo-leave", demo: this.demo });
    this.marks?.reset();
    this.marks = undefined;
    this.terminal?.dispose();
    this.terminal = undefined;
    this.fit = undefined;
    this.demo = undefined;
    this.scrolledUp = false;
    this.wheelRest = 0;
    this.host.replaceChildren();
    this.browsing(false);
  }

  /** Whether the demo browser shows one of this demo's pages: its copy is laid over the terminal, or taken away. */
  browsing(on: boolean): void {
    if (this.browser.root.hidden === !on) return;
    this.browser.root.hidden = !on;
    if (!on) {
      this.browser.clear();
      this.terminal?.focus();
    }
  }

  /** A picture of the page the demo browser shows. */
  frame(demo: string, data: string, width: number, height: number): void {
    if (demo === this.demo) this.browser.frame(data, width, height);
  }

  /** Where the presenter's mouse is on that page; undefined when it left it. */
  pointer(demo: string, at: { x: number; y: number } | undefined): void {
    if (demo === this.demo) this.browser.point(at);
  }

  /** What the demo's terminal wrote. A replay is everything before this window opened it. */
  output(demo: string, data: string, replay: boolean): void {
    if (demo !== this.demo || this.terminal === undefined) return;
    if (replay) {
      this.marks?.reset();
      this.terminal.reset();
    }
    this.terminal.write(data);
  }

  /** A command ran in the demo's terminal: its marks go, and the next ones look in what it prints. */
  commandRan(demo: string): void {
    if (demo === this.demo) this.marks?.commandRan();
  }

  /** Mark step `step`: marks `text` in the last command's output, with `callout` beside it. */
  mark(demo: string, step: number, text: string, callout: string | undefined): void {
    if (demo === this.demo) this.marks?.mark(step, text, callout);
  }

  /**
   * Brings row `line` of the terminal into view, a third of the way down, when a mark lands on it
   * out of view: output longer than the screen leaves its first lines above it. Each window does
   * this itself, from the same rows, so they end up at the same place without telling each other.
   */
  private reveal(line: number): void {
    const terminal = this.terminal;
    if (terminal === undefined) return;
    const buffer = terminal.buffer.active;
    if (line >= buffer.viewportY && line < buffer.viewportY + terminal.rows) return;
    terminal.scrollToLine(Math.max(0, line - Math.floor(terminal.rows / 3)));
    this.scrolledUp = this.linesUp() > 0;
  }

  /**
   * Scrolls the view by some lines or screens, negative to go back up, and tells the other window.
   * On the alternate screen, where a program such as vim or Claude Code draws and the terminal
   * keeps no lines above the screen, the program is sent wheel turns instead, to scroll itself.
   * False only with no terminal on show.
   */
  scrollBy(amount: { lines: number } | { pages: number }): boolean {
    const terminal = this.terminal;
    if (terminal === undefined) return false;
    if (terminal.buffer.active.type !== "normal") {
      // A notch for a line. For a screen, a notch for every three lines, as a program that scrolls
      // by the wheel usually moves about three lines a notch; how far it goes is the program's.
      const notches = "lines" in amount ? amount.lines : amount.pages * Math.max(1, Math.round((terminal.rows - 1) / 3));
      this.turnWheel(notches);
      return true;
    }
    if ("lines" in amount) terminal.scrollLines(amount.lines);
    else terminal.scrollPages(amount.pages);
    this.tell();
    return true;
  }

  /**
   * Turns the wheel over the middle of the terminal, `notches` times, negative for up: xterm.js
   * makes of each what it makes of a real one, the mouse code for a program that took the mouse or
   * an arrow key for one that did not. Without Shift, which xterm.js takes to mean the wheel is not
   * for the program. Each goes through wheel() below, which lets the presenter view pass it on.
   */
  private turnWheel(notches: number): void {
    const screen = this.host.querySelector<HTMLElement>(".xterm-screen");
    if (screen === null) return;
    const box = screen.getBoundingClientRect();
    for (let notch = 0; notch < Math.abs(notches); notch++) {
      screen.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: Math.sign(notches),
          deltaMode: WheelEvent.DOM_DELTA_LINE,
          clientX: box.left + box.width / 2,
          clientY: box.top + box.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
  }

  /**
   * The other window scrolled to `up` lines above the newest line, or a step was put on the input
   * line (`up` is 0): this one goes to the same place, and tells no one, so the two never echo.
   */
  scrollTo(demo: string, up: number): void {
    const terminal = this.terminal;
    if (demo !== this.demo || terminal === undefined) return;
    const buffer = terminal.buffer.active;
    terminal.scrollToLine(Math.max(0, buffer.baseY - up));
    this.scrolledUp = up > 0;
  }

  /** How many lines the view sits above the newest line: 0 at the bottom. */
  private linesUp(): number {
    const buffer = this.terminal?.buffer.active;
    return buffer === undefined ? 0 : Math.max(0, buffer.baseY - buffer.viewportY);
  }

  /** Tells the server where this window scrolled to, for the other window; the setup terminal has none. */
  private tell(): void {
    const up = this.linesUp();
    this.scrolledUp = up > 0;
    if (this.role !== "setup" && this.demo !== undefined) this.send({ type: "demo-scroll", demo: this.demo, up });
  }

  /**
   * A key went to the shell: back to the bottom, in both windows, where what was typed shows.
   * xterm.js brings its own view down on typing, but not the other window's.
   */
  private typed(): void {
    if (!this.scrolledUp) return;
    this.terminal?.scrollToBottom();
    this.tell();
  }

  /** The mouse wheel or trackpad over the terminal: scrolls back through it, as the scroll keys do. */
  private wheel(event: WheelEvent): void {
    const terminal = this.terminal;
    if (terminal === undefined) return;
    if (terminal.buffer.active.type !== "normal" || terminal.modes.mouseTrackingMode !== "none") {
      // The program's to have: xterm.js turns it into keys or mouse codes as it handles this event.
      this.wheeling = true;
      setTimeout(() => (this.wheeling = false), 0);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // In lines. A pixel delta is divided by a line's height as drawn, which in the presenter view is
    // after its copy is scaled down to fit.
    const drawn = this.host.querySelector<HTMLElement>(".xterm-screen")?.getBoundingClientRect().height ?? 0;
    const lineHeight = drawn > 0 ? drawn / terminal.rows : 16;
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * terminal.rows : event.deltaY / lineHeight;
    // Turned round, the part of a line left over is dropped, so the first notch back moves at once.
    if (Math.sign(lines) !== Math.sign(this.wheelRest)) this.wheelRest = 0;
    this.wheelRest += lines;
    const whole = Math.trunc(this.wheelRest);
    if (whole === 0) return;
    this.wheelRest -= whole;
    this.scrollBy({ lines: whole });
  }

  /** The terminal's size, which the audience's window set: the presenter view draws the same. */
  size(demo: string, cols: number, rows: number): void {
    if (demo !== this.demo || this.terminal === undefined || this.role === "audience") return;
    this.terminal.resize(cols, rows);
    this.layout();
  }

  /** The demo's shell ended. Showing the demo again starts a new one. */
  ended(demo: string): void {
    if (demo !== this.demo) return;
    this.terminal?.write("\r\n\x1b[2m[The demo's shell has ended. Ctrl ] goes back to the slide; D opens it again.]\x1b[0m\r\n");
  }

  /** Why the demo could not be opened, said where its terminal would have been. */
  problem(message: string): void {
    this.terminal?.write(`\x1b[1mThis demo could not be opened.\x1b[0m\r\n${message.replace(/\n/g, "\r\n")}\r\n\r\n\x1b[2mCtrl ] goes back to the slide.\x1b[0m\r\n`);
  }

  focus(): void {
    this.terminal?.focus();
  }

  /** Copies what is selected in the terminal, if anything is. */
  copy(): void {
    const text = this.terminal?.getSelection() ?? "";
    if (text !== "") {
      copyText(text);
      this.copied(text);
    }
    this.terminal?.focus();
  }

  /**
   * Types what is on the clipboard into the terminal, as a paste: a shell that asked to be told
   * (bracketed paste) gets it marked as one, so a pasted line ending is not taken for Enter.
   */
  async paste(): Promise<void> {
    const text = await pasteText();
    if (text !== "") this.terminal?.paste(text);
    this.terminal?.focus();
  }

  /** The window or pane changed size. */
  layout(): void {
    this.browser.place();
    const terminal = this.terminal;
    if (terminal === undefined || this.look === undefined) return;
    if (this.role === "audience") {
      terminal.options.fontSize = this.audienceFontSize(this.look);
      this.fit?.fit();
      return;
    }
    if (this.role === "setup") {
      this.fit?.fit();
      return;
    }
    // Scaled as a whole to fit the pane, keeping the audience's characters and lines.
    const screen = this.host.querySelector<HTMLElement>(".xterm-screen");
    if (screen === null) return;
    this.host.style.transform = "";
    const scale = Math.min(this.root.clientWidth / Math.max(1, screen.offsetWidth), this.root.clientHeight / Math.max(1, screen.offsetHeight));
    this.host.style.transform = `scale(${Number.isFinite(scale) && scale > 0 ? scale : 1})`;
  }

  /** The code size on the canvas, scaled as the slide is scaled to fit the window. */
  private audienceFontSize(look: DemoLook): number {
    const scale = Math.min(innerWidth / look.canvas.width, innerHeight / look.canvas.height);
    return Math.max(10, Math.round(look.size * scale));
  }
}

/**
 * The screen this window is on, in the desktop's coordinates: the demo browser opens on the
 * presenter view's. `availLeft` and `availTop` are Chromium's, not yet in TypeScript's types.
 */
function windowScreen(): { x: number; y: number; width: number; height: number } {
  const seen = window.screen as Screen & { availLeft?: number; availTop?: number };
  return { x: seen.availLeft ?? 0, y: seen.availTop ?? 0, width: seen.width, height: seen.height };
}
