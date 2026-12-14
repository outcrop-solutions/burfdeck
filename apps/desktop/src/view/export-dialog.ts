// The Export dialog (issue 135), to the Penpot boards "Export dialog / dark" and "/ light"
// (design/app/): the title bar's Export button, or "Export…" in Ctrl K, opens it over the window.
//
// The author picks a layout set (slides, handouts, a phone copy: whichever the theme supports and
// the project has, never a fixed list), and a PDF, pictures or both, each with where it goes. Before
// exporting, the dialog says how many pages and screens that is, which pages have problems, and
// which pages have changes typed in nvim and not saved: the export is of the saved files, which are
// the deck (CLAUDE.md, the four rules), so unsaved changes are not in it.
//
// The export itself is the server's (packages/server/src/server.ts, `export`), which runs the same
// export as `pnpm export`, drawn by the measurer so it splits exactly as the window shows. This file
// only asks, and shows the answer. Choosing a path goes through the system's own dialogs, which the
// page can only reach through the main process (preload.ts, burfdeckFiles); a path can be typed too.
//
// The paths start in an `exports/` folder beside the deck, one PDF and one picture folder for each
// layout set, so slides and handouts do not overwrite each other. The server keeps that folder out
// of git, with a `.gitignore` of its own.
import type { LayoutSetInput, PageReport } from "../protocol.js";

/** What the dialog needs of the deck. */
export interface ExportDeck {
  title: string;
  folder?: string;
  pages: string[];
  sets: string[];
  setDetails?: LayoutSetInput[];
  set: LayoutSetInput;
}

/** What the dialog asks the server: every page's fit report in a set, and the export itself. */
export interface ExportServer {
  report(layoutSet: string): Promise<{ pages: PageReport[]; unsaved?: string[] }>;
  export(layoutSet: string, pdf: string | undefined, png: string | undefined): Promise<{ files: string[]; screens: number; sheets?: number }>;
}

/** The system's dialogs, through the main process (preload.ts). Missing in a window without it. */
export interface FilesBridge {
  pdf(suggested: string): Promise<string | undefined>;
  folder(suggested: string): Promise<string | undefined>;
  show(path: string): void;
}

declare global {
  interface Window {
    burfdeckFiles?: FilesBridge;
  }
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

/** A file name from the deck's folder name: lowercase, with anything but letters and digits as dashes. */
const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "deck";

/**
 * What a layout set makes, in a few words, from its set.toml: its paper or its canvas's size, and
 * whether its pages are stacked. Worked out from the file rather than from the set's name, since a
 * project can call its sets anything.
 */
export function setMakes(set: LayoutSetInput): string {
  const size = set.print ?? `${set.canvas.width} × ${set.canvas.height}`;
  if (set.scroll === true) return `${set.canvas.width}-pixel-wide pages, each as tall as its content, to scroll through`;
  if (set.stack === true) return `${size} sheets, pages stacked under their slide numbers`;
  if (set.print !== undefined) return `${size} pages, one per screen`;
  return `${size} screens, as presented`;
}

/**
 * What one printed page of a set is, in the dialog's words: a screen as presented, a sheet of
 * stacked pages, or, on a set that scrolls, one page's block at its own height.
 */
function printedAs(set: LayoutSetInput | undefined): "screen" | "sheet" | "page" {
  return set?.scroll === true ? "page" : set?.stack === true ? "sheet" : "screen";
}

export class ExportDialog {
  /** The dialog and the dimmed window behind it, hidden until opened. */
  readonly element = element("div", "export-overlay");
  private readonly box = element("section", "export-dialog");
  private readonly subtitle = element("p", "export-deck");
  private readonly switcher = element("div", "switcher export-sets");
  private readonly makes = element("span", "export-makes");
  private readonly pdfOn = element("input", "export-check");
  private readonly pdfPath = element("input", "export-path");
  private readonly pngOn = element("input", "export-check");
  private readonly pngPath = element("input", "export-path");
  private readonly count = element("p", "export-count");
  private readonly warnings = element("div", "export-warnings");
  private readonly outcome = element("div", "export-outcome");
  private readonly cancel = element("button", "export-cancel", "Cancel");
  private readonly go = element("button", "export-go", "Export");
  private deck: ExportDeck | undefined;
  private set = "presentation";
  private busy = false;
  /** Counts the reports asked for, so a slow answer for a set no longer chosen is dropped. */
  private asked = 0;

  /** `closed` gives the keyboard back when the dialog closes. */
  constructor(
    private readonly server: ExportServer,
    private readonly closed: () => void,
  ) {
    this.element.hidden = true;
    this.box.setAttribute("role", "dialog");
    this.box.setAttribute("aria-modal", "true");
    this.box.setAttribute("aria-label", "Export");
    const close = element("button", "export-close", "✕");
    close.type = "button";
    close.title = "Close (Esc)";
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", () => this.close());
    const head = element("div", "export-head");
    const titles = element("div", "export-titles");
    titles.append(element("h2", "export-title", "Export"), this.subtitle);
    head.append(titles, close);

    const setRow = element("div", "export-set-row");
    this.switcher.setAttribute("role", "group");
    this.switcher.setAttribute("aria-label", "Layout set");
    setRow.append(this.switcher, this.makes);

    const body = element("div", "export-body");
    body.append(
      element("h3", "export-label", "Layout set"),
      setRow,
      element("h3", "export-label", "Make"),
      this.choice(this.pdfOn, this.pdfPath, "PDF", "pdf", (path) => window.burfdeckFiles?.pdf(path)),
      this.choice(this.pngOn, this.pngPath, "PNG pictures", "png", (path) => window.burfdeckFiles?.folder(path)),
      this.count,
      this.warnings,
      this.outcome,
    );

    const foot = element("div", "export-foot");
    this.cancel.type = "button";
    this.cancel.addEventListener("click", () => this.close());
    this.go.type = "button";
    this.go.addEventListener("click", () => void this.run());
    foot.append(element("span", "export-note", "Drawn by the engine, so each screen splits as in the window"), this.cancel, this.go);

    this.box.append(head, body, foot);
    this.element.append(this.box);
    // A click on the dimmed window behind closes it, unless an export is running.
    this.element.addEventListener("mousedown", (event) => {
      if (event.target === this.element) this.close();
    });
    this.element.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
    });
  }

  /** One of the two things to make: a check box, what it is, and its path with "Change…". */
  private choice(check: HTMLInputElement, path: HTMLInputElement, name: string, kind: string, choose: (path: string) => Promise<string | undefined> | undefined): HTMLElement {
    const row = element("div", "export-choice");
    row.dataset.kind = kind;
    const label = element("label", "export-what");
    check.type = "checkbox";
    label.append(check, element("b", "export-name", name), element("span", "export-each", ""));
    path.type = "text";
    path.spellcheck = false;
    path.setAttribute("aria-label", `Where the ${name} go`);
    const change = element("button", "export-change", "Change…");
    change.type = "button";
    change.title = "Choose with the system's dialog";
    // Without the main process's bridge (a window opened in a test), the path can still be typed.
    change.disabled = window.burfdeckFiles === undefined;
    change.addEventListener("click", () => {
      void choose(path.value)?.then((chosen) => {
        if (chosen === undefined) return;
        path.value = chosen;
        check.checked = true;
        this.refresh();
      });
    });
    const where = element("div", "export-where");
    where.append(path, change);
    check.addEventListener("change", () => this.refresh());
    path.addEventListener("input", () => {
      check.checked = path.value.trim() !== "";
      this.refresh();
    });
    row.append(label, where);
    return row;
  }

  /** Opens the dialog for `deck`, on the set on view, with the PDF chosen. */
  show(deck: ExportDeck): void {
    this.deck = deck;
    this.subtitle.textContent = deck.title;
    this.outcome.replaceChildren();
    this.pdfOn.checked = true;
    this.pngOn.checked = false;
    this.choose(deck.sets.includes(deck.set.name) ? deck.set.name : (deck.sets[0] ?? "presentation"));
    this.element.hidden = false;
    this.go.focus();
  }

  /** Closes it, unless an export is running, which cannot be stopped halfway. */
  close(): void {
    if (this.busy || this.element.hidden) return;
    this.element.hidden = true;
    this.closed();
  }

  /** Chooses a layout set: its buttons, its line, the default paths, and its count, asked afresh. */
  private choose(set: string): void {
    const deck = this.deck;
    if (deck === undefined) return;
    this.set = set;
    this.switcher.replaceChildren(
      ...deck.sets.map((each) => {
        const button = element("button", "set", each.charAt(0).toUpperCase() + each.slice(1));
        button.type = "button";
        button.dataset.set = each;
        button.setAttribute("aria-pressed", String(each === set));
        button.addEventListener("click", () => {
          if (!this.busy && each !== this.set) this.choose(each);
        });
        return button;
      }),
    );
    const details = this.details(set);
    this.makes.textContent = details === undefined ? "" : setMakes(details);
    const each = printedAs(details);
    this.box.querySelector('[data-kind="pdf"] .export-each')!.textContent = each === "page" ? "one PDF page per page, as tall as it is" : `one page per ${each}`;
    this.box.querySelector('[data-kind="png"] .export-each')!.textContent = `one file per ${each}`;
    const base = deck.folder === undefined ? undefined : `${deck.folder}/exports/${slug(deck.folder.split("/").at(-1) ?? deck.title)}-${slug(set)}`;
    if (base !== undefined) {
      this.pdfPath.value = `${base}.pdf`;
      this.pngPath.value = base;
    }
    this.outcome.replaceChildren();
    this.count.textContent = "Counting the screens…";
    this.warnings.replaceChildren();
    this.recount();
    this.refresh();
  }

  /**
   * The deck changed while the dialog is open (a page added, typed or saved, the theme edited):
   * counts again, so the count and the warnings are never of the deck as it was when opened.
   */
  deckChanged(deck: ExportDeck): void {
    if (this.element.hidden || this.busy) return;
    this.deck = deck;
    this.recount();
  }

  /** Asks the server for the chosen set's fit report, for the count line and the warnings. */
  private recount(): void {
    const set = this.set;
    const each = printedAs(this.details(set));
    const asked = ++this.asked;
    this.server.report(set).then(
      (report) => {
        if (asked === this.asked) this.counted(report, each);
      },
      (error: unknown) => {
        if (asked === this.asked) this.count.textContent = `Could not count the screens: ${error instanceof Error ? error.message : String(error)}`;
      },
    );
  }

  /** A set's size and settings, from the deck message. */
  private details(set: string): LayoutSetInput | undefined {
    return this.deck?.setDetails?.find((each) => each.name === set) ?? (this.deck?.set.name === set ? this.deck.set : undefined);
  }

  /** The count line and the warnings, from the set's fit report. */
  private counted(report: { pages: PageReport[]; unsaved?: string[] }, each: "screen" | "sheet" | "page"): void {
    const screens = report.pages.reduce((sum, page) => sum + page.screens, 0);
    this.count.textContent = {
      sheet: `${plural(report.pages.length, "page")}, ${plural(screens, "block")}, stacked onto sheets · labels, footers and sheet numbers included`,
      page: `${plural(screens, "block")} from ${plural(report.pages.length, "page")}, each a PDF page as tall as it is · slide labels included`,
      screen: `${plural(screens, "screen")} from ${plural(report.pages.length, "page")} · footers and screen numbers included`,
    }[each];
    const warnings: string[] = [];
    const withProblems = report.pages.filter((page) => page.problems.length > 0);
    if (withProblems.length > 0) {
      const first = withProblems[0];
      const named = withProblems.length === 1 && first !== undefined ? `Page ${first.number} has a problem: ${first.problems[0]?.message ?? ""}` : `Pages ${withProblems.map((page) => page.number).join(", ")} have problems.`;
      warnings.push(`${named} Fix them first, or export anyway.`);
    }
    const unsaved = report.unsaved ?? [];
    if (unsaved.length > 0) {
      warnings.push(`${unsaved.length === 1 ? `${unsaved[0] ?? ""} has` : `${plural(unsaved.length, "page")} (${unsaved.join(", ")}) have`} changes not saved yet. The export uses the saved files: save in nvim first (:wa) to include them.`);
    }
    this.warnings.replaceChildren(...warnings.map((text) => element("p", "export-warning", text)));
  }

  /** Whether Export can be pressed: something chosen, each chosen thing with a path. */
  private refresh(): void {
    const wanted = [
      { on: this.pdfOn.checked, path: this.pdfPath.value.trim() },
      { on: this.pngOn.checked, path: this.pngPath.value.trim() },
    ].filter((each) => each.on);
    this.go.disabled = this.busy || wanted.length === 0 || wanted.some((each) => each.path === "");
    this.pdfPath.disabled = this.busy;
    this.pngPath.disabled = this.busy;
  }

  /** Exports, saying so while it runs, then what was made or what went wrong. */
  private async run(): Promise<void> {
    if (this.busy) return;
    const pdf = this.pdfOn.checked ? this.pdfPath.value.trim() : undefined;
    const png = this.pngOn.checked ? this.pngPath.value.trim() : undefined;
    this.busy = true;
    this.box.toggleAttribute("data-busy", true);
    this.cancel.disabled = true;
    this.go.textContent = "Exporting…";
    this.refresh();
    this.outcome.replaceChildren(element("p", "export-progress", "Drawing every page in Electron's Chromium; a long deck takes some seconds."));
    try {
      const done = await this.server.export(this.set, pdf, png);
      const made = done.sheets === undefined ? plural(done.screens, "screen") : plural(done.sheets, printedAs(this.details(this.set)) === "page" ? "page" : "sheet");
      const result = element("div", "export-done");
      result.append(element("p", "export-made", `Exported ${made}: ${plural(done.files.length, "file")}.`));
      const first = pdf ?? done.files[0];
      if (first !== undefined && window.burfdeckFiles !== undefined) {
        const show = element("button", "export-show", "Show in folder");
        show.type = "button";
        show.addEventListener("click", () => window.burfdeckFiles?.show(first));
        result.append(show);
      }
      this.outcome.replaceChildren(result);
    } catch (error) {
      this.outcome.replaceChildren(element("p", "export-failed", `The export failed: ${error instanceof Error ? error.message : String(error)}`));
    } finally {
      this.busy = false;
      this.box.toggleAttribute("data-busy", false);
      this.cancel.disabled = false;
      this.cancel.textContent = "Close";
      this.go.textContent = "Export";
      this.refresh();
      // The Export button was disabled while it ran, which takes the keyboard out of the dialog,
      // so Esc would no longer reach it. Close is what the author most likely wants next.
      this.cancel.focus();
    }
  }
}
