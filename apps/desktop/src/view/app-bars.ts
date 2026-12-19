// The title bar and the status bar of the window beside the editor (issue 59), to the Penpot board
// "Main window / dark" (design/app/).
//
// The title bar names the deck and where it sits in its git repository, with the branch and how
// many files have changed (an amber dot when any have), and a button to present. The status bar
// says whether the engine (the server) is connected and on which port, how many problems the deck
// has (clicking goes to the next page with some), the phone remote's state (phone-remote.ts),
// whether an assistant is connected, and the theme, layout set and the deck's size in pages and
// screens.
//
// Everything here is read-only: git's state comes from the server, which only ever reads it.
// The design's search box opens search.ts (issue 115), and its Export button the Export dialog
// (export-dialog.ts, issue 135). A deck with live demos also gets a Demos button, which runs
// Setup: it builds every demo's image and starts a fresh container for each, before the lecture
// (summary, section 11, "Demos"). Its dot says whether every demo is ready. No Penpot board draws
// it yet. Its settings are not built yet, so they are not shown: a button
// that does nothing would be worse than none.
import type { ServerMessage } from "../protocol.js";

type Status = Extract<ServerMessage, { type: "status" }>;
type Demos = Extract<ServerMessage, { type: "demos" }>;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

export interface BarsDeck {
  title: string;
  folder?: string;
  pages: string[];
  screens: number[];
  problems?: number[];
  themeName?: string;
  /** The layout set on view, which the status bar names beside the theme. */
  set: { name: string };
}

export class AppBars {
  readonly title = element("header", "titlebar");
  readonly status = element("footer", "statusbar");
  private readonly deckTitle = element("span", "deck-title");
  private readonly deckFolder = element("span", "deck-folder");
  private readonly git = element("span", "git");
  private readonly branch = element("span", "branch");
  private readonly changed = element("span", "changed");
  private readonly engine = element("span", "item engine");
  private readonly engineText = element("span", "text");
  private readonly problems = element("button", "item problems");
  private readonly assistant = element("span", "item assistant");
  private readonly theme = element("span", "item theme");
  private readonly size = element("span", "item size");
  private readonly demos = element("button", "demos");
  private deck: BarsDeck | undefined;
  private gitFolder: string | undefined;
  /**
   * The assistant tools the app serves (main.ts, assistant.ts): the port they are on, or why they
   * are off. Neither for a window whose app did not say (its tests, run with a server alone).
   */
  private readonly assistantTools: { port?: string; off?: string };

  /**
   * `port` is the server's, for the status bar; `present` starts presenting from the page on
   * show, the slides alone when Shift was held; `toProblems` goes to the next page with problems; `search` opens the search box;
   * `leave` closes this deck, once nvim agrees, for the no-project screen; `exporting` opens
   * the Export dialog; `setup` runs the demos' Setup. `assistantTools` is the port the app serves
   * the assistant tools on, or why it does not (main.ts); neither when the app did not say.
   */
  constructor(
    private readonly port: string,
    present: (slidesOnly: boolean, presenter: boolean) => void,
    toProblems: () => void,
    search: () => void,
    leave: () => void,
    exporting: () => void,
    setup: () => void,
    assistantTools: { port?: string; off?: string } = {},
  ) {
    this.assistantTools = assistantTools;
    // The title bar.
    // The mark is the way back to the no-project screen, to open another deck (issue 60), as an
    // app's own mark so often is.
    const mark = element("button", "app-mark");
    mark.type = "button";
    mark.title = "Open another deck or project";
    mark.setAttribute("aria-label", "Open another deck or project");
    for (let card = 0; card < 3; card++) mark.append(element("i", "card"));
    mark.addEventListener("click", leave);
    this.git.append(element("span", "icon", "⑂"), this.branch, element("i", "dot"), this.changed);
    this.git.hidden = true;
    const presentButton = element("button", "present", "Present");
    presentButton.type = "button";
    presentButton.title = "Present from the page on show (P). Shift-click, or Shift P, for the slides only, on this screen, with no presenter view. Ctrl-click, or Ctrl P, for the presenter view even on one screen";
    presentButton.addEventListener("click", (event) => present(event.shiftKey, event.ctrlKey));
    const exportButton = element("button", "export", "Export");
    exportButton.type = "button";
    exportButton.title = "Make a PDF or pictures of the deck";
    exportButton.addEventListener("click", exporting);
    // The search box's place in the title bar: a button that opens it (search.ts).
    const searchButton = element("button", "search");
    searchButton.type = "button";
    searchButton.title = "Go to a page, the deck file, the theme or a layout, or add a page (Ctrl K)";
    searchButton.append(element("span", "icon", "⌕"), element("span", "text", "Go to page or layout…"), element("kbd", "kbd", "Ctrl K"));
    searchButton.addEventListener("click", search);
    this.demos.type = "button";
    this.demos.hidden = true;
    this.demos.addEventListener("click", setup);
    this.title.append(mark, this.deckTitle, this.deckFolder, this.git, element("span", "spacer"), searchButton, this.demos, exportButton, presentButton);

    // The status bar.
    this.engine.append(element("i", "dot"), this.engineText);
    this.problems.type = "button";
    this.problems.title = "Go to the next page with problems";
    this.problems.addEventListener("click", toProblems);
    this.status.append(this.engine, this.problems, element("span", "spacer"), this.assistant, this.theme, this.size);
    this.connected(false);
    this.setStatus({ type: "status", assistants: 0 });
  }

  /**
   * Puts the phone remote's state (phone-remote.ts) in the status bar, before the assistant's, where
   * the design has it. It is made and kept up to date there, with the question it goes with.
   */
  placePhone(item: HTMLElement): void {
    this.assistant.before(item);
  }

  /** Whether the window is connected to the server. */
  connected(on: boolean): void {
    this.engine.classList.toggle("off", !on);
    this.engineText.textContent = on ? `Engine running · localhost:${this.port}` : "Reconnecting to the engine…";
  }

  setDeck(deck: BarsDeck): void {
    this.deck = deck;
    this.deckTitle.textContent = deck.title;
    this.showFolder();
    const total = (deck.problems ?? []).reduce((sum, count) => sum + count, 0);
    this.problems.replaceChildren(element("span", "icon", "⚠"), element("span", "text", plural(total, "problem")));
    this.problems.classList.toggle("none", total === 0);
    this.problems.disabled = total === 0;
    this.theme.textContent = `theme ${deck.themeName ?? "none"} · ${deck.set.name}`;
    const screens = deck.screens.reduce((sum, count) => sum + count, 0);
    this.size.textContent = `${plural(deck.pages.length, "page")} · ${plural(screens, "screen")}`;
  }

  setStatus(status: Status): void {
    this.git.hidden = status.git === undefined;
    if (status.git !== undefined) {
      this.branch.textContent = status.git.branch;
      this.changed.textContent = `${status.git.changed} changed`;
      this.git.classList.toggle("dirty", status.git.changed > 0);
      this.git.title = `On ${status.git.branch}; ${plural(status.git.changed, "file")} changed since the last commit. burfdeck never commits.`;
      this.gitFolder = status.git.folder;
    } else this.gitFolder = undefined;
    this.showFolder();
    this.assistant.classList.toggle("on", status.assistants > 0);
    // When the tools could not start (their port taken, most often by a second burfdeck), that is
    // said here, where the author looks to see whether an assistant is connected, with what to do
    // about it. The app itself works as usual.
    const off = status.assistants === 0 ? this.assistantTools.off : undefined;
    this.assistant.classList.toggle("off", off !== undefined);
    const text = status.assistants > 0 ? "Assistant connected (MCP)" : (off ?? "No assistant connected");
    this.assistant.replaceChildren(element("span", "icon", "✦"), element("span", "text", text));
    this.assistant.title =
      off !== undefined
        ? `${off} Another program, often a second burfdeck, is using the port. Close it, or start burfdeck with BURFDECK_MCP_PORT set to a free port and point the assistant there.`
        : this.assistantTools.port === undefined
          ? ""
          : `The assistant tools are at http://127.0.0.1:${this.assistantTools.port}/mcp while burfdeck is open (docs/assistant.md).`;
  }

  /**
   * The deck's demos: the button shows once the deck has any, with a dot that is green when every
   * demo is ready to present and amber when one is not, and says "Setting up…" while Setup runs.
   */
  setDemos(demos: Demos): void {
    this.demos.hidden = demos.demos.length === 0;
    const running = demos.setup === "running";
    const waiting = demos.demos.filter((demo) => demo.state !== "ready");
    this.demos.disabled = running;
    this.demos.classList.toggle("ready", waiting.length === 0);
    this.demos.classList.toggle("running", running);
    this.demos.replaceChildren(element("i", "dot"), element("span", "text", running ? "Setting up demos…" : waiting.length === 0 ? "Demos ready" : "Set up demos"));
    this.demos.title = running
      ? "Building each demo's image and starting its container"
      : waiting.length === 0
        ? `${plural(demos.demos.length, "demo")} built and ready. Click to start every demo afresh.`
        : `${waiting.map((demo) => demo.title).join(", ")} ${waiting.length === 1 ? "is" : "are"} not ready. Click to build every demo's image and start its container, before presenting; building may need the network.`;
  }

  /** Where the deck is: its folder in the repository, or its folder's name outside one. */
  private showFolder(): void {
    this.deckFolder.textContent = this.gitFolder ?? this.deck?.folder?.split("/").at(-1) ?? "";
  }
}
