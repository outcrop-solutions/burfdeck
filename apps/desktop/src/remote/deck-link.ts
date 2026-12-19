// The phone remote's way to one deck: a connection to the deck's server, over the same WebSocket
// the window, nvim and the assistant tools use, from the app's main process.
//
// The server already does everything a phone asks for, for the assistant tools: moving between
// slides, starting and stopping presenting, pressing the presenting windows' keys, and saying which
// slide is on show with its cues, notes and demo steps (`navigate`, answered with `shown`). So the
// link asks it the same way, and adds no second way of doing any of it.
//
// What the assistant tools never needed is to hear of a change without asking. The server already
// tells every connection when something moves (the page on show, the nvim cursor's screen, a
// presenting window moving or blanking, a demo's step), so the link listens to those, and on each
// asks the server again what is on show (`navigate` with nothing to move), and passes on only the
// parts that came out different. Asking again rather than working the slide out from the messages
// keeps one place, the server, deciding which slide is on show and what its number is.
import { readTheme } from "@burfdeck/format";
import type { OpenDeck } from "../assistant.js";
import {
  PRESENTING_ACTIONS,
  themeFamily,
  type ClientMessage,
  type LectureTiming,
  type PointerAt,
  type PointerStyle,
  type RemoteStatus,
  type ServerMessage,
  type ShownDemo,
  type ThemeInput,
} from "../protocol.js";
import { NOT_PRESENTING, pointerStyleOf, type DemoOnShow, type DemoStep, type LectureState, type PresentingState, type SlideState } from "./contract.js";
import type { DeckCommand, RemoteDeck } from "./service.js";

type Shown = Extract<ServerMessage, { type: "shown" }>;
type Navigate = Omit<Extract<ClientMessage, { type: "navigate" }>, "type" | "id">;

/** The demo on show, as the phone lists it (docs/remote.md, `demo`). */
export function demoOnShow(demo: ShownDemo): DemoOnShow {
  return {
    name: demo.name,
    title: demo.title,
    browsing: demo.browsing,
    line: demo.step < 0 ? null : demo.step + 1,
    total: demo.total,
    before: demo.before,
    after: demo.after,
    // `found`: whether a mark step that has run found what it marks; absent until it runs.
    steps: demo.steps.map(
      (step): DemoStep => ({
        number: step.number,
        kind: step.kind,
        ...(step.text === undefined ? {} : { text: step.text }),
        ...(step.note === undefined ? {} : { note: step.note }),
        ran: step.ran,
        ...(step.found === undefined ? {} : { found: step.found }),
      }),
    ),
  };
}

/** The slide on show, as the phone is sent it (docs/remote.md, `slide`), from the server's answer. */
export function slideOf(shown: Shown): SlideState {
  return {
    type: "slide",
    slide: shown.slide,
    slides: shown.slides,
    page: shown.page,
    number: shown.number,
    title: shown.title,
    screen: shown.screen + 1,
    screens: shown.screens,
    cues: shown.cues ?? "",
    notes: shown.notes ?? "",
    demos: shown.pageDemos ?? [],
    // Always a number, 0 when the deck is not being presented, so a phone can tell "no video on
    // this screen" from a burfdeck too old to say, which leaves the field out.
    videos: shown.videos ?? 0,
  };
}

/** What the presenting windows last said about the room's screen (their `presenting` messages). */
interface Room {
  blank: boolean;
  build?: number;
  video?: string;
  paused: boolean;
  demo?: string;
}

const EMPTY_ROOM: Room = { blank: false, paused: false };

export interface DeckLinkOptions {
  /** How long to wait before connecting again after the connection drops; 1 second unless given. */
  retry?: number;
}

export class DeckLink implements RemoteDeck {
  private socket: WebSocket | undefined;
  private closed = false;
  private readonly parts = new Map<LectureState["type"], LectureState>();
  private readonly stateListeners: ((part: LectureState) => void)[] = [];
  private readonly answerListeners: ((address: string, allow: boolean) => void)[] = [];
  private readonly waiting = new Map<number, { resolve: (shown: Shown) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  private room: Room = EMPTY_ROOM;
  private presenters = { windows: 0, presenterView: false };
  /** The last `shown` answer, for which page is on show and whether it is being presented. */
  private shown: Shown | undefined;
  private refreshing = false;
  private again = false;
  private lastStatus: RemoteStatus | undefined;
  /** The timing as the server last sent it (the presenter view's), passed on only while presenting. */
  private timing: LectureTiming | null = null;
  private readonly retry: number;
  /** The pointer's look as the deck's theme starts it, once the server has sent the theme. */
  private themeLook: PointerStyle | undefined;
  /** The theme's text that look was read from, so it is read again only when the theme changes. */
  private themeRead: string | undefined;
  private readonly lookListeners: ((look: PointerStyle) => void)[] = [];
  /**
   * The look a phone chose, passed on again whenever the connection to the server opens. The server
   * keeps it for presenting windows that open later, but a server that was not running when the
   * phone chose (another deck, opened after) has never heard of it.
   */
  private chosenLook: PointerStyle | undefined;

  constructor(
    readonly deck: OpenDeck,
    options: DeckLinkOptions = {},
  ) {
    this.retry = options.retry ?? 1000;
    this.connect();
  }

  state(): LectureState[] {
    return (["deck", "slide", "presenting", "demo", "timing"] as const).flatMap((type) => {
      const part = this.parts.get(type);
      return part === undefined ? [] : [part];
    });
  }

  onState(listener: (part: LectureState) => void): void {
    this.stateListeners.push(listener);
  }

  onAnswer(listener: (address: string, allow: boolean) => void): void {
    this.answerListeners.push(listener);
  }

  pointerLook(): PointerStyle | undefined {
    return this.themeLook;
  }

  onPointerLook(listener: (look: PointerStyle) => void): void {
    this.lookListeners.push(listener);
  }

  async act(command: DeckCommand): Promise<string | undefined> {
    const presenting = this.shown?.presenting === true;
    let request: Navigate;
    switch (command.type) {
      case "go":
        if ("slide" in command) {
          if (!Number.isInteger(command.slide)) return "That is not a slide number.";
          request = { slide: command.slide };
        } else if (command.move === "next" || command.move === "previous") {
          // While presenting, → and ← as the presenting windows do them, a bullet at a time on a page
          // that builds; otherwise a screen in the author's window, as show_slide moves it.
          request = presenting ? { action: command.move } : { move: command.move };
        } else return undefined;
        break;
      case "start-presenting":
        if (presenting) return "The deck is already being presented.";
        request = { present: "start", ...(typeof command.slide === "number" ? { slide: command.slide } : {}) };
        break;
      case "stop-presenting":
        if (!presenting) return "The deck is not being presented.";
        request = { present: "stop" };
        break;
      case "press":
        if (!(PRESENTING_ACTIONS as readonly string[]).includes(command.action)) return `burfdeck on the laptop has no key called "${command.action}". It may be older than the phone's app.`;
        if (!presenting) return "The deck is not being presented, so there is nothing to press. Start presenting first.";
        request = { action: command.action as (typeof PRESENTING_ACTIONS)[number] };
        break;
    }
    const shown = await this.navigate({ ...request, notes: true });
    this.took(shown);
    return shown.idle === true ? (shown.note ?? "Nothing changed.") : undefined;
  }

  pointer(at: PointerAt): void {
    this.post({ type: "pointer", ...at });
  }

  clearDrawing(): void {
    this.post({ type: "clear-drawing" });
  }

  pointerStyle(style: PointerStyle): void {
    this.chosenLook = style;
    this.post({ type: "pointer-style", ...style });
  }

  status(status: RemoteStatus): void {
    this.lastStatus = status;
    this.post({ type: "remote", remote: status });
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
    this.socket = undefined;
  }

  // ── The connection ─────────────────────────────────────────────────────────────────────────────

  private connect(): void {
    if (this.closed) return;
    const socket = new WebSocket(this.deck.server);
    this.socket = socket;
    socket.addEventListener("open", () => {
      this.post({ type: "hello", client: "remote" });
      if (this.lastStatus !== undefined) this.post({ type: "remote", remote: this.lastStatus });
      if (this.chosenLook !== undefined) this.post({ type: "pointer-style", ...this.chosenLook });
      this.refresh();
    });
    socket.addEventListener("message", (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      this.received(message);
    });
    socket.addEventListener("close", () => {
      for (const each of this.waiting.values()) each.reject(new Error("burfdeck's engine for this deck stopped while answering."));
      this.waiting.clear();
      if (this.socket !== socket || this.closed) return;
      // The server went away for a moment; the deck's window closing closes the link first.
      setTimeout(() => this.connect(), this.retry);
    });
    // A refused connection is followed by "close", which tries again.
    socket.addEventListener("error", () => undefined);
  }

  private post(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private navigate(request: Navigate): Promise<Shown> {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("burfdeck's engine for this deck is not answering just now."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ type: "navigate", id, ...request } satisfies ClientMessage));
    });
  }

  private received(message: ServerMessage): void {
    switch (message.type) {
      case "shown": {
        this.waiting.get(message.id)?.resolve(message);
        this.waiting.delete(message.id);
        return;
      }
      case "error":
        if (message.id !== undefined && this.waiting.has(message.id)) {
          this.waiting.get(message.id)?.reject(new Error(message.message));
          this.waiting.delete(message.id);
        }
        return;
      case "deck":
        this.put({ type: "deck", title: message.title });
        this.readLook(message.theme);
        this.refresh();
        return;
      case "page":
        // Typing on the page on show changes its cues and notes; a page shown moves the window.
        if (message.source === "shown" || message.page === this.shown?.page) this.refresh();
        return;
      case "focus":
      case "demos":
      case "screen-videos":
        // screen-videos: a presenting window has drawn a screen and counted its videos anew.
        this.refresh();
        return;
      case "presenting":
        this.room = message.ended === true ? EMPTY_ROOM : this.roomOf(message);
        this.refresh();
        return;
      case "presenters":
        this.presenters = { windows: message.windows, presenterView: message.presenterView };
        if (message.windows === 0) this.room = EMPTY_ROOM;
        this.refresh();
        return;
      case "timing":
        this.timing = message.timing;
        if (this.shown?.presenting === true) this.putTiming(message.timing);
        // Said by the presenter view as it opens, which is also how the link first hears that a
        // presentation with a presenter view has started.
        this.refresh();
        return;
      case "remote-answer":
        for (const listener of this.answerListeners) listener(message.address, message.allow);
        return;
      default:
        return;
    }
  }

  private roomOf(message: Extract<ServerMessage, { type: "presenting" }>): Room {
    return {
      blank: message.blank === true,
      ...(message.build === undefined ? {} : { build: message.build }),
      ...(message.video === undefined ? {} : { video: message.video }),
      paused: message.paused === true,
      ...(message.demo === undefined ? {} : { demo: message.demo }),
    };
  }

  /** Asks the server what is on show now, one question at a time, and once more if anything moved meanwhile. */
  private refresh(): void {
    if (this.refreshing) {
      this.again = true;
      return;
    }
    this.refreshing = true;
    this.again = false;
    this.navigate({ notes: true })
      .then(
        (shown) => this.took(shown),
        () => undefined,
      )
      .finally(() => {
        this.refreshing = false;
        if (this.again) this.refresh();
      });
  }

  /** Passes on the parts of a `shown` answer that changed. */
  private took(shown: Shown): void {
    this.shown = shown;
    this.put(slideOf(shown));
    if (!shown.presenting) this.room = EMPTY_ROOM;
    this.put(this.presentingOf(shown));
    this.put({ type: "demo", demo: shown.presenting && shown.demo !== undefined ? demoOnShow(shown.demo) : null });
    // The timing is the presenter view's, and there is none while not presenting. Kept apart and
    // put here, so an answer about the slide that was already on its way when presenting started
    // cannot leave the phone without the timing the presenter view has since sent.
    this.putTiming(shown.presenting ? this.timing : null);
  }

  private presentingOf(shown: Shown): PresentingState {
    if (!shown.presenting) return NOT_PRESENTING;
    const room = this.room;
    return {
      type: "presenting",
      presenting: true,
      presenterView: shown.presenterView === true || this.presenters.presenterView,
      blank: room.blank,
      build: room.build ?? null,
      video: room.video === undefined ? null : { paused: room.paused },
      demo: shown.demo?.name ?? room.demo ?? null,
    };
  }

  private putTiming(timing: LectureTiming | null): void {
    // `left` counts down as time passes, so a message that differs only in it is not a change:
    // the phone keeps the clock itself from the one it was sent.
    const now = this.parts.get("timing");
    const same = (a: LectureTiming | null, b: LectureTiming | null): boolean =>
      a === null || b === null ? a === b : a.sections === b.sections && a.section === b.section && a.index === b.index && a.late === b.late;
    if (now?.type === "timing" && same(now.timing, timing)) return;
    this.put({ type: "timing", timing });
  }

  /**
   * Reads the pointer's starting look from the deck's theme, and passes it on when it changed. The
   * server sends the theme's text with every `deck` message, which comes again whenever a page's
   * count of screens changes, so the text is read only when it differs from the last.
   */
  private readLook(input: ThemeInput | undefined): void {
    const text = input === undefined ? "" : JSON.stringify([input.text, ...(input.parents ?? []).map((parent) => parent.text)]);
    if (text === this.themeRead) return;
    this.themeRead = text;
    const look = pointerStyleOf(input === undefined ? undefined : readTheme(input.text, "theme.toml", themeFamily(input)).value);
    if (JSON.stringify(look) === JSON.stringify(this.themeLook)) return;
    this.themeLook = look;
    for (const listener of this.lookListeners) listener(look);
  }

  /** Keeps a part, and passes it on when it differs from what was passed on last. */
  private put(part: LectureState): void {
    const before = this.parts.get(part.type);
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(part)) return;
    this.parts.set(part.type, part);
    for (const listener of this.stateListeners) listener(part);
  }
}
