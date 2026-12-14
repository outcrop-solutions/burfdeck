// The search box (issue 115): Ctrl K, or a click on "Go to page or layout…" in the title bar, opens
// a box to type in, over the window, with a list under it that narrows as you type. Picking a page
// shows it and takes nvim there; picking the deck file, the theme or a layout opens it in nvim;
// the last item adds a new page after the one on show.
//
// It only lists and picks. What each item does, and what is in the list, is given by view.ts,
// which knows the deck; so this file knows nothing about pages or files.
//
// The keys: ↑ and ↓ move through the list, Enter picks, Esc closes. Closing gives the keyboard
// back to nvim, as the author was most likely typing there before.

export interface SearchItem {
  /** A short word for what it is, shown first: "Page 5", "Theme", "New". */
  kind: string;
  /** What it is called, and a line after it in grey: a page's title, a file's purpose. */
  label: string;
  detail: string;
  /**
   * What picking it does. Anything it gives back is a reason it could not be done, shown under the
   * box, which then stays open so the author can type again; nothing given back closes the box.
   */
  run: () => void | Promise<string | undefined>;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

/** True when every word typed appears in the item's kind, label or detail, in any case. */
function matches(item: SearchItem, query: string): boolean {
  const haystack = `${item.kind} ${item.label} ${item.detail}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
}

export class Search {
  /** The box and its list, hidden until opened. */
  readonly element = element("div", "search-overlay");
  private readonly input = element("input", "search-input");
  private readonly list = element("ul", "search-list");
  private readonly problem = element("p", "search-problem");
  private items: SearchItem[] = [];
  private chosen = 0;
  private busy = false;

  /**
   * `itemsFor` gives the list for what has been typed (all of it, before narrowing: the box
   * narrows it); `closed` is called when the box closes, to give the keyboard back.
   */
  constructor(
    private readonly itemsFor: (query: string) => SearchItem[],
    private readonly closed: () => void,
  ) {
    this.element.hidden = true;
    this.element.setAttribute("role", "dialog");
    this.element.setAttribute("aria-label", "Go to a page or a file");
    const box = element("div", "search-box");
    this.input.type = "text";
    this.input.placeholder = "Go to page or layout…";
    this.input.spellcheck = false;
    this.input.setAttribute("aria-label", "Page, file, or the name of a new page");
    this.list.setAttribute("role", "listbox");
    box.append(this.input, this.list, this.problem);
    this.element.append(box);
    // A click outside the box closes it.
    this.element.addEventListener("mousedown", (event) => {
      if (event.target === this.element) this.close();
    });
    this.input.addEventListener("input", () => {
      this.chosen = 0;
      this.problem.textContent = "";
      this.render();
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const count = this.items.length;
        if (count > 0) this.chosen = (this.chosen + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
        this.render();
      } else if (event.key === "Enter") {
        event.preventDefault();
        void this.pick(this.items[this.chosen]);
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
      // Every other key is typing in the box, not a key for the window or nvim.
      event.stopPropagation();
    });
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  /** Opens the box, empty, with the whole list under it. */
  show(): void {
    this.element.hidden = false;
    this.input.value = "";
    this.problem.textContent = "";
    this.chosen = 0;
    this.render();
    this.input.focus();
  }

  close(): void {
    if (this.element.hidden) return;
    this.element.hidden = true;
    this.closed();
  }

  private async pick(item: SearchItem | undefined): Promise<void> {
    if (item === undefined || this.busy) return;
    this.busy = true;
    try {
      const problem = await item.run();
      if (problem === undefined) this.close();
      else this.problem.textContent = problem;
    } finally {
      this.busy = false;
    }
  }

  private render(): void {
    const query = this.input.value.trim();
    this.items = this.itemsFor(query).filter((item) => item.kind === "New" || matches(item, query));
    this.chosen = Math.min(this.chosen, Math.max(this.items.length - 1, 0));
    this.list.replaceChildren(
      ...this.items.map((item, index) => {
        const row = element("li", "search-item");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(index === this.chosen));
        row.dataset.kind = item.kind;
        row.append(element("span", "kind", item.kind), element("span", "label", item.label), element("span", "detail", item.detail));
        // Picked on mousedown, before the box loses the keyboard.
        row.addEventListener("mousedown", (event) => {
          event.preventDefault();
          this.chosen = index;
          void this.pick(item);
        });
        return row;
      }),
    );
    this.list.querySelector("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }
}
