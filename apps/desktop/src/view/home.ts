// The no-project screen (issue 60): what the app shows when it is started with no deck, as the
// AppImage is. It offers three ways in: open a deck or a project folder, start from a copy of the
// sample lecture, or pick one of the decks opened lately.
//
// Penpot has no board for this screen yet (#55 is to draw it). Until it does, it is made from the
// design system's own colours and type, as the rest of the window is, and #55 may change it.
//
// The page cannot reach the disk or show a folder chooser; it asks the main process through the
// preload script's burfdeckHome bridge (main.ts, answerHome), which also opens the deck. Once a deck
// is open, the main process closes this window: the editor window has taken its place.

interface RecentEntry {
  deck: string;
  title: string;
  folder: string;
  opened: string;
}
interface FoundDeck {
  deck: string;
  title: string;
  folder: string;
}
interface HomeBridge {
  recent(): Promise<RecentEntry[]>;
  choose(): Promise<{ canceled: true } | { folder: string; decks: FoundDeck[] }>;
  open(deck: string): Promise<{ problem?: string }>;
  sample(): Promise<{ canceled: true } | { problem?: string }>;
  /** From the editor window: close the deck, once nvim agrees, and show this screen. */
  leave(): void;
}

declare global {
  interface Window {
    burfdeckHome?: HomeBridge;
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

/** How long ago `iso` was, in words: "today", "yesterday", "3 days ago", or the date. */
function ago(iso: string): string {
  const then = new Date(iso);
  const days = Math.floor((Date.now() - then.getTime()) / 86_400_000);
  if (Number.isNaN(days)) return "";
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

/** Builds the screen in `host`, with `problem` (a deck named on the command line that failed) shown. */
export function startHome(host: HTMLElement, problem: string | undefined): void {
  const bridge = window.burfdeckHome;
  document.body.dataset.home = "";
  const screen = element("div", "home");
  const brand = element("div", "brand");
  const mark = element("span", "app-mark");
  mark.setAttribute("aria-hidden", "true");
  for (let card = 0; card < 3; card++) mark.append(element("i", "card"));
  brand.append(mark, element("h1", "name", "burfdeck"));
  const tagline = element("p", "tagline", "Slides written in markdown, one file per page, in nvim and git. Text that is too long shrinks, then spills onto a second screen.");

  const open = element("button", "action primary");
  open.type = "button";
  open.append(element("b", "", "Open a deck or project…"), element("span", "", "A folder with a deck.toml in it, or a project holding several decks."));
  const sample = element("button", "action");
  sample.type = "button";
  sample.append(element("b", "", "Start from the sample"), element("span", "", "A walk-through that teaches burfdeck by doing, a deck on why it works this way, and a real lecture, copied into a folder you choose."));
  const actions = element("div", "actions");
  actions.append(open, sample);

  const message = element("p", "message");
  const found = element("section", "found");
  found.hidden = true;
  const recent = element("section", "recent");
  screen.append(brand, tagline, actions, message, found, recent);
  host.replaceChildren(screen);

  const say = (text: string, kind: "problem" | "busy" = "problem"): void => {
    message.textContent = text;
    message.dataset.kind = kind;
  };
  if (problem !== undefined) say(problem);
  if (bridge === undefined) {
    say("This window was opened without the app's bridge to the main process, so it cannot open anything.");
    return;
  }

  /** While a deck opens (its server and nvim starting), nothing else can be asked for. */
  const busy = (on: boolean): void => {
    for (const button of screen.querySelectorAll("button")) button.disabled = on;
  };
  // The row clicked says "Opening…" on its right and stays lit while the rest of the screen dims,
  // as the design's "Opening a project" board shows, so it is clear which deck is starting.
  const openDeck = async (deck: string, title: string, row?: HTMLButtonElement): Promise<void> => {
    busy(true);
    say(`Opening "${title}"…`, "busy");
    const opening = element("span", "opening", "Opening…");
    if (row !== undefined) {
      row.dataset.opening = "";
      row.append(opening);
    }
    const answer = await bridge.open(deck);
    // Opened: the main process closes this window. Not opened: say why.
    busy(false);
    if (row !== undefined) delete row.dataset.opening;
    opening.remove();
    if (answer.problem !== undefined) say(answer.problem);
  };

  /** A button for one deck: its title, its folder, and when it was opened, if it was. */
  const deckButton = (entry: { deck: string; title: string; folder: string; opened?: string }): HTMLButtonElement => {
    const button = element("button", "deck");
    button.type = "button";
    button.dataset.deck = entry.deck;
    button.append(element("b", "title", entry.title), element("span", "folder", entry.folder));
    if (entry.opened !== undefined) button.append(element("span", "when", ago(entry.opened)));
    button.addEventListener("click", () => void openDeck(entry.deck, entry.title, button));
    return button;
  };

  open.addEventListener("click", () => {
    void (async () => {
      say("");
      found.hidden = true;
      const chosen = await bridge.choose();
      if ("canceled" in chosen) return;
      const [only] = chosen.decks;
      if (chosen.decks.length === 0) {
        say(`There is no deck in ${chosen.folder}. A deck is a folder with a deck.toml file in it, and a project is a folder holding layouts/, themes/ and its decks.`);
      } else if (chosen.decks.length === 1 && only !== undefined) {
        await openDeck(only.deck, only.title);
      } else {
        // The folder keeps its own case: the heading is set in capitals, and a path must read as it is.
        const heading = element("h2", "", "Decks in ");
        heading.append(element("span", "path", chosen.folder));
        found.replaceChildren(heading, ...chosen.decks.map((deck) => deckButton(deck)));
        found.hidden = false;
      }
    })();
  });
  sample.addEventListener("click", () => {
    void (async () => {
      say("");
      busy(true);
      say("Copying the sample…", "busy");
      const answer = await bridge.sample();
      busy(false);
      if ("canceled" in answer) say("");
      else if (answer.problem !== undefined) say(answer.problem);
    })();
  });

  void bridge.recent().then((entries) => {
    if (entries.length === 0) {
      recent.replaceChildren(element("h2", "", "Recent"), element("p", "none", "Decks you open will be listed here."));
      return;
    }
    recent.replaceChildren(element("h2", "", "Recent"), ...entries.map((entry) => deckButton(entry)));
  });
}
