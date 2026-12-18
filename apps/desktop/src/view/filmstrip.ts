// The filmstrip along the bottom of the window beside the editor (issue 58), to the Penpot boards
// "Main window / dark" and "Navigation & overlays" (design/app/): every screen of the deck as a
// thumbnail, in order, so the author sees the whole deck as the audience will.
//
// It counts screens, as the audience does, but labels them by page: a page that became several
// screens (it spilled, or the author split it with ---) has its screens grouped on a panel of
// their own and labelled page.screen ("7.1", "7.2"), so it is clear they come from one file. The
// screen on show is outlined, and a page with a problem has a red dot.
//
// Thumbnails are drawn as the slide is, from the plans the server's measurer worked out, then
// scaled down; nothing is measured here. Each page is drawn again only when it changes, so typing
// in one page redraws its thumbnails and nothing else.
//
// On a layout set that stacks its pages (a handout), each thumbnail is the page's block, cut to
// its content, as it will sit on the sheet; a page whose layout takes a whole sheet keeps it. So a
// short page shows as a short strip, and the author sees at a glance which pages are long.
//
// Clicking a thumbnail shows that screen and takes nvim to its page, at the screen's first line.
import { readPage } from "@burfdeck/format";
import { asBlock, drawFooter, drawScreen, takesWholeSheet, type DrawnCanvas } from "@burfdeck/engine";
import type { LayoutSetInput, ServerMessage, ThemeInput } from "../protocol.js";
import { blockRoomOf, canvasOf, frameCanvas, laidOut, optionsFor, planOf } from "./pages.js";

type PageMessage = Extract<ServerMessage, { type: "page" }>;

export interface FilmstripDeck {
  pages: string[];
  footer?: string;
  screens: number[];
  layouts: Record<string, string>;
  theme?: ThemeInput;
  /** The layout set on view: the pages held are drawn only if they were fitted in it. */
  set: LayoutSetInput;
}

/**
 * The room for a thumbnail: the design's 128 by 72, a 1920 by 1080 screen at a fifteenth. A page
 * of another shape (A4, a phone upright) keeps the height and is narrower.
 */
const THUMB = { width: 128, height: 72 };

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

export class Filmstrip {
  readonly element: HTMLElement;
  private deck: FilmstripDeck | undefined;
  /** Each page's group of thumbnails, and the text and fit it was drawn from. */
  private readonly groups = new Map<string, { group: HTMLElement; drawn?: string }>();
  private readonly pages = new Map<string, PageMessage>();
  private current: { page: string; screen: number } | undefined;

  /**
   * `fetch` asks the server for a page the strip has not been sent; `pick` is called with the page
   * and screen of a thumbnail clicked, and the first line of that screen in the page's file.
   */
  constructor(
    private readonly fetch: (page: string) => void,
    private readonly pick: (page: string, screen: number, line: number) => void,
  ) {
    this.element = element("nav", "filmstrip");
    this.element.setAttribute("aria-label", "Every screen of the deck");
  }

  /** The deck's pages and screen counts, as the server sends them. Asks for pages not yet here. */
  setDeck(deck: FilmstripDeck): void {
    // The author switched the layout set: the pages held were fitted in the old one, so they are
    // dropped rather than drawn in layouts they were not split for. They are not asked for: the
    // server sends every page in the new set after a switch, and asking as well would measure
    // each page twice. Until a page arrives, its old thumbnails stay.
    const switched = this.deck !== undefined && this.deck.set.name !== deck.set.name;
    if (switched) this.pages.clear();
    this.deck = deck;
    const groups = deck.pages.map((page) => {
      let entry = this.groups.get(page);
      if (entry === undefined) {
        entry = { group: element("div", "group") };
        entry.group.dataset.page = page;
        this.groups.set(page, entry);
      }
      return entry.group;
    });
    for (const page of [...this.groups.keys()]) if (!deck.pages.includes(page)) this.groups.delete(page);
    this.element.replaceChildren(...groups);
    // A page's number is its place, which a change to the deck can move, so all are drawn again.
    for (const entry of this.groups.values()) delete entry.drawn;
    for (const page of deck.pages) {
      const message = this.pages.get(page);
      if (message !== undefined) this.draw(message);
      else if (!switched) this.fetch(page);
    }
    this.mark();
  }

  /** A page as the server sent it: its thumbnails are drawn again if it changed. */
  setPage(message: PageMessage): void {
    // Fitted in a set no longer on view (sent just before a switch): the new set's follows.
    if (this.deck !== undefined && message.report.layoutSet !== this.deck.set.name) return;
    this.pages.set(message.page, message);
    this.draw(message);
    this.mark();
  }

  /** Outlines the screen on show. */
  show(page: string, screen: number): void {
    this.current = { page, screen };
    this.mark();
  }

  private draw(message: PageMessage): void {
    const deck = this.deck;
    const entry = this.groups.get(message.page);
    if (deck === undefined || entry === undefined) return;
    const key = `${message.text}\u0000${JSON.stringify(message.fit.screens)}\u0000${message.report.problems.length}`;
    if (entry.drawn === key) return;
    entry.drawn = key;

    const number = deck.pages.indexOf(message.page) + 1;
    const parsed = readPage(message.text);
    const plan = planOf(message.fit);
    const first = laidOut(message.fit.layout, message.fit.look, deck);
    const later = message.fit.continuesAs === undefined ? undefined : laidOut(message.fit.continuesAs, message.fit.look, deck);
    const before = deck.pages.slice(0, number - 1).reduce((sum, page, index) => sum + (this.pages.get(page)?.fit.screens.length ?? deck.screens[index] ?? 0), 0);
    const several = plan.screens.length > 1;
    const stacks = deck.set.stack === true;
    const blocks: { canvas: DrawnCanvas; frame: HTMLElement; room: number | undefined }[] = [];
    const problem = message.report.problems.length > 0;
    const group = entry.group;
    group.classList.toggle("several", several);
    group.title = several ? `Page ${number}: one page, ${plan.screens.length} screens` : `Page ${number}`;

    const thumbs = plan.screens.map((screen, index) => {
      const look = index > 0 && plan.later !== undefined && later !== undefined ? later : first;
      const canvas = canvasOf(look);
      drawScreen(canvas, parsed, first.styles, plan, index, { ...optionsFor(message), ...(later === undefined ? {} : { continuation: { canvas, styles: later.styles } }) });
      // A stacked handout numbers sheets, not screens, so a block has no footer of its own.
      if (!stacks) drawFooter(canvas, look.footer, deck.footer, before + index + 1);
      const frame = element("span", "frame");
      frame.append(canvas.canvas);
      frameCanvas(frame, canvas.canvas, THUMB);
      if (stacks && !(look.layout !== undefined && takesWholeSheet(look.layout))) blocks.push({ canvas, frame, room: blockRoomOf(canvas, look.name, deck) });
      if (problem) {
        const dot = element("span", "problem-dot");
        dot.title = `${message.report.problems.length} ${message.report.problems.length === 1 ? "problem" : "problems"} on this page`;
        frame.append(dot);
      }
      const thumb = element("button", "thumb");
      thumb.type = "button";
      thumb.dataset.screen = String(index);
      thumb.append(frame, element("span", "label", several ? `${number}.${index + 1}` : String(number)));
      // The screen's first line in the page's file: its first piece's item, or the page's top.
      const piece = screen.pieces[0];
      const line = (piece === undefined ? undefined : parsed.body[piece.item]?.line) ?? 1;
      thumb.addEventListener("click", () => this.pick(message.page, index, index === 0 ? 1 : line));
      return thumb;
    });
    group.replaceChildren(...thumbs);
    if (blocks.length > 0) void this.asBlocks(blocks, entry, key);
  }

  /**
   * Cuts a page's thumbnails to their blocks, once they are in the window: a block's height is
   * measured, which needs it drawn. Dropped if the page was drawn again meanwhile, since those
   * thumbnails are no longer shown.
   */
  private async asBlocks(blocks: { canvas: DrawnCanvas; frame: HTMLElement; room: number | undefined }[], entry: { drawn?: string }, key: string): Promise<void> {
    for (const { canvas, frame, room } of blocks) {
      if (entry.drawn !== key || !canvas.canvas.isConnected) return;
      await asBlock(canvas, room);
      frameCanvas(frame, canvas.canvas, THUMB);
    }
  }

  private mark(): void {
    for (const thumb of this.element.querySelectorAll<HTMLElement>(".thumb")) {
      const page = thumb.parentElement?.dataset.page;
      const on = this.current !== undefined && page === this.current.page && thumb.dataset.screen === String(this.current.screen);
      thumb.toggleAttribute("aria-current", on);
      if (on) thumb.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
}

