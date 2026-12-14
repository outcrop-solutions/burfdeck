// The editor panel in the page (issue 54): xterm.js drawing the terminal the main process runs
// (terminal.ts), through the bridge the preload script gives (preload.ts). Keys typed go to the
// terminal; what it writes is drawn; the panel's size in characters follows the window.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";

interface TerminalBridge {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  onData(listener: (data: string) => void): void;
  onExit(listener: (code: number) => void): void;
}

declare global {
  interface Window {
    burfdeckTerminal?: TerminalBridge;
    /** The terminal's screen as text, line by line: for proving it runs (main.ts, --prove-terminal). */
    burfdeckTerminalText?: () => string;
  }
}

/**
 * Starts the terminal panel in `host`. Undefined when the window was opened without the bridge.
 * `toSlide` is called when nvim asks to give the keyboard to the slide (Ctrl W then l or →, in
 * the app's nvim configuration, packages/nvim/app/init.lua).
 */
export function startTerminalPanel(host: HTMLElement, toSlide?: () => void): Terminal | undefined {
  const bridge = window.burfdeckTerminal;
  if (bridge === undefined) return undefined;
  // The app's dark colours (design/tokens/app/dark.json). The font is one from the computer, unlike
  // a slide's: the terminal shows the author's own nvim, and configurations such as LazyVim draw
  // icons that only a "Nerd Font" has. So the usual Nerd Fonts come first, in case one is
  // installed, then the system's monospace.
  const terminal = new Terminal({
    fontFamily: [
      "Symbols Nerd Font Mono",
      "JetBrainsMono Nerd Font Mono",
      "FiraCode Nerd Font Mono",
      "Hack Nerd Font Mono",
      "CaskaydiaCove Nerd Font Mono",
      "MesloLGS Nerd Font Mono",
      "monospace",
    ]
      .map((family) => (family === "monospace" ? family : `"${family}"`))
      .join(", "),
    fontSize: 14,
    cursorBlink: true,
    theme: { background: "#141114", foreground: "#f6eedc", cursor: "#7c95ff", selectionBackground: "#3d373a" },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(host);
  fit.fit();
  // nvim's request for the slide: an OSC escape sequence, number 7330, saying "slide" (issue 157).
  // Handled here, it is never drawn. Any other text under that number is ignored, and still not
  // drawn, so a program printing something odd cannot move the keyboard.
  terminal.parser.registerOscHandler(7330, (data) => {
    if (data === "slide") toSlide?.();
    return true;
  });
  // The terminal's size is sent again when its program first writes. The page sizes the terminal
  // as soon as it loads, before the main process has started the program and is listening, so
  // that first size was lost, and nvim drew for a wider terminal than the one shown: its lines
  // and its status line wrapped onto the next row.
  let sized = false;
  bridge.onData((data) => {
    if (!sized) {
      sized = true;
      bridge.resize(terminal.cols, terminal.rows);
    }
    terminal.write(data);
  });
  bridge.onExit(() => terminal.write("\r\n[nvim has stopped]\r\n"));
  terminal.onData((data) => bridge.write(data));
  terminal.onResize(({ cols, rows }) => bridge.resize(cols, rows));
  bridge.resize(terminal.cols, terminal.rows);
  // Refitted whenever the panel changes size: the window resized, or the bar between the panels
  // dragged, or the panel laid out for the first time after the terminal was started.
  new ResizeObserver(() => fit.fit()).observe(host);
  terminal.focus();
  window.burfdeckTerminalText = () => {
    const lines: string[] = [];
    const buffer = terminal.buffer.active;
    for (let row = 0; row < buffer.length; row++) lines.push(buffer.getLine(row)?.translateToString(true) ?? "");
    return lines.join("\n");
  };
  return terminal;
}
