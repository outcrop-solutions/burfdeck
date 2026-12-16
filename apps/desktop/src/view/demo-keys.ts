// The keys a presenting window keeps from a live demo's terminal (summary, section 11, "Demos"),
// worked out from the key press alone. Kept apart from demo-terminal.ts, which draws the terminal
// with xterm.js, so the choice of keys can be tested without a window.
//
// Two kinds. The demo keys move the demo: Page Down and Page Up step through it, Ctrl ] goes back
// to the slide, Ctrl Shift B back to the demo browser. The scroll keys move the terminal's view up
// and down through what has already run off the top of the screen: Shift with ↑ and ↓ a line at a
// time, Shift with Page Up and Page Down a screen at a time.
//
// A presentation clicker sends plain Page Down and Page Up, never with Shift, so a clicker always
// steps and never scrolls. That is why Shift is checked before a Page key is taken as a step: the
// first version took Page Up as "previous step" whatever was held, so Shift Page Up, the usual
// terminal key for scrolling back, changed the step instead, and nothing could scroll back to
// read a long output (issue 206).

/** What a presenting window does with the keys it keeps from the shell. */
export type DemoKey = "next-step" | "previous-step" | "back" | "show-browser";

/** The demo key a key press is, if it is one. */
export function demoKey(event: KeyboardEvent): DemoKey | undefined {
  // Shift with a Page key scrolls the terminal (scrollKey below); only the plain key steps.
  if (event.key === "PageDown" && !event.shiftKey) return "next-step";
  if (event.key === "PageUp" && !event.shiftKey) return "previous-step";
  // By the key's place, not its character, so it is the same key on every keyboard layout.
  if (event.ctrlKey && event.code === "BracketRight") return "back";
  // Back to the demo browser, left running when Ctrl ] came back from it. Not plain B, which the
  // presenter types in the terminal; with Ctrl and Shift, as copying and pasting are in the setup
  // terminal, so a shell's own Ctrl B (back a character) still reaches it.
  if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyB") return "show-browser";
  return undefined;
}

/**
 * How far a scroll key moves the terminal's view, if the key press is one: a number of lines, or a
 * number of screens, negative to go back up. Shift alone, with no Ctrl or Alt, so the shell keeps
 * Ctrl Shift and Alt Shift with the arrows (word by word, in some editors).
 */
export function scrollKey(event: KeyboardEvent): { lines: number } | { pages: number } | undefined {
  if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return undefined;
  if (event.key === "ArrowUp") return { lines: -1 };
  if (event.key === "ArrowDown") return { lines: 1 };
  if (event.key === "PageUp") return { pages: -1 };
  if (event.key === "PageDown") return { pages: 1 };
  return undefined;
}
