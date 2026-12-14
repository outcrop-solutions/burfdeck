// A short notice in the window's bottom-right corner, to the Penpot board "Navigation & overlays"
// (the toast): an icon, a line in bold, a line under it, and a button to close it. It closes by
// itself after a few seconds, because it reports something that already happened (the theme was
// read again, say) and needs nothing from the author. A notice that does need something, such as a
// theme file with a mistake in it, stays until it is closed.
//
// One notice at a time: a new one replaces the one on show, so a run of saves leaves one notice
// about the last, not a stack of them.

/** How long a notice that needs nothing stays, in milliseconds. */
const SHOWN_FOR = 5000;

let shown: { element: HTMLElement; timer?: ReturnType<typeof setTimeout> } | undefined;

function close(): void {
  if (shown === undefined) return;
  clearTimeout(shown.timer);
  shown.element.remove();
  shown = undefined;
}

/**
 * Shows a notice, its `detail` a line or several under the title; `stays` keeps it until it is
 * closed, for one the author has to act on.
 */
export function toast(title: string, detail: string | string[], options: { stays?: boolean; icon?: string } = {}): void {
  close();
  const element = document.createElement("div");
  element.className = "toast";
  element.setAttribute("role", "status");
  element.classList.toggle("stays", options.stays === true);
  const icon = document.createElement("span");
  icon.className = "icon";
  icon.textContent = options.icon ?? "↻";
  icon.setAttribute("aria-hidden", "true");
  const words = document.createElement("div");
  words.className = "words";
  const heading = document.createElement("b");
  heading.textContent = title;
  words.append(heading);
  for (const text of typeof detail === "string" ? [detail] : detail) {
    const line = document.createElement("p");
    line.textContent = text;
    words.append(line);
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "close";
  button.title = "Close";
  button.textContent = "×";
  button.addEventListener("click", close);
  element.append(icon, words, button);
  document.body.append(element);
  shown = { element, ...(options.stays === true ? {} : { timer: setTimeout(close, SHOWN_FOR) }) };
}
