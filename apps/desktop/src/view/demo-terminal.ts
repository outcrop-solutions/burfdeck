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
// while the step on show opens a web page: that Enter opens it.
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
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { ClientMessage } from "../protocol.js";
import { copyText, openLink, pasteText } from "./system.js";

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
}

/** What a presenting window does with the keys it keeps from the shell. */
export type DemoKey = "next-step" | "previous-step" | "back" | "show-browser";

/** The demo key a key press is, if it is one. */
export function demoKey(event: KeyboardEvent): DemoKey | undefined {
  if (event.key === "PageDown") return "next-step";
  if (event.key === "PageUp") return "previous-step";
  // By the key's place, not its character, so it is the same key on every keyboard layout.
  if (event.ctrlKey && event.code === "BracketRight") return "back";
  // Back to the demo browser, left running when Ctrl ] came back from it. Not plain B, which the
  // presenter types in the terminal; with Ctrl and Shift, as copying and pasting are in the setup
  // terminal, so a shell's own Ctrl B (back a character) still reaches it.
  if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyB") return "show-browser";
  return undefined;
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
  /** Told when text is selected in the setup terminal, or no longer is: its Copy button follows. */
  selected: (some: boolean) => void = () => undefined;
  /** Told what the setup terminal put on the clipboard: what was selected, or what a program copied. */
  copied: (text: string) => void = () => undefined;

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
      terminal.onResize(({ cols, rows }) => this.send({ type: "demo-resize", demo, cols, rows }));
      this.send({ type: "demo-open", demo, cols: terminal.cols, rows: terminal.rows, role: "audience", screen: windowScreen() });
    } else {
      // The presenter view sends only the keys pressed in it. Its terminal also answers what the
      // shell asks a terminal (where the cursor is, say); passing those on too would answer twice.
      terminal.onKey(({ key }) => this.send({ type: "demo-input", demo, data: key }));
      this.send({ type: "demo-open", demo, role: "presenter", screen: windowScreen() });
    }
    terminal.focus();
  }

  /** Back to the slide: the server is told this window no longer shows the demo, unless `tell` is false. */
  close(tell = true): void {
    if (tell && this.demo !== undefined) this.send({ type: "demo-leave", demo: this.demo });
    this.terminal?.dispose();
    this.terminal = undefined;
    this.fit = undefined;
    this.demo = undefined;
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
    if (replay) this.terminal.reset();
    this.terminal.write(data);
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
