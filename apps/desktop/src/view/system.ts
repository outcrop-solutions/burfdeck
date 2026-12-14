// The clipboard, and web pages opened in the presenter's own browser, for the demos' Setup dialog
// (demo-setup-dialog.ts): through the main process (preload.ts, burfdeckSystem; main.ts,
// answerSystem), in the editor's window and the presenter view.
//
// A window started without the bridge (the window's tests, with no deck) falls back to the page's
// own clipboard, which works only while the window has the keyboard, and opens nothing: a link
// opened from the page itself would open inside Electron, not in the presenter's browser.

interface SystemBridge {
  copy: (text: string) => void;
  paste: () => Promise<string>;
  open: (link: string) => void;
  stepAside: (aside: boolean) => void;
}

declare global {
  interface Window {
    burfdeckSystem?: SystemBridge;
  }
}

/** Puts `text` on the clipboard. */
export function copyText(text: string): void {
  if (window.burfdeckSystem !== undefined) window.burfdeckSystem.copy(text);
  else navigator.clipboard.writeText(text).catch(() => undefined);
}

/** What is on the clipboard, or nothing when it cannot be read. */
export async function pasteText(): Promise<string> {
  if (window.burfdeckSystem !== undefined) return window.burfdeckSystem.paste();
  return navigator.clipboard.readText().catch(() => "");
}

/**
 * Minimises this window, to show the demo browser under it on the presenter's screen (`aside`), or
 * restores it, in front and with the keyboard, when the presenter is back in the demo's terminal.
 * Does nothing without the bridge.
 */
export function stepAside(aside: boolean): void {
  window.burfdeckSystem?.stepAside(aside);
}

/** Opens a web page in the presenter's own browser. Only http and https addresses are opened. */
export function openLink(link: string): void {
  window.burfdeckSystem?.open(link);
}
