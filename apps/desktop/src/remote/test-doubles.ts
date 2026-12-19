// Stand-ins for the remote's service's tests: a deck that keeps what it is told, and the list of
// allowed phones kept in memory. The transport's stand-in is stand-in.ts.
import type { OpenDeck } from "../assistant.js";
import type { PointerAt, PointerStyle, RemoteStatus } from "../protocol.js";
import { NOT_PRESENTING, type LectureState } from "./contract.js";
import type { PhoneList } from "./phones.js";
import type { DeckCommand, RemoteDeck } from "./service.js";

/** A deck that keeps what it is told and answers commands as the test says. */
export class TestDeck implements RemoteDeck {
  readonly acted: DeckCommand[] = [];
  readonly pointers: PointerAt[] = [];
  readonly styles: PointerStyle[] = [];
  /** How many times the phone's Clear reached the windows. */
  clears = 0;
  readonly statuses: RemoteStatus[] = [];
  closed = false;
  /** What `act` answers: a sentence when the command did nothing. */
  answer: string | undefined;
  private parts: LectureState[];
  private readonly listeners: ((part: LectureState) => void)[] = [];
  private readonly answerers: ((address: string, allow: boolean) => void)[] = [];
  private readonly lookers: ((look: PointerStyle) => void)[] = [];
  /** The pointer's look as the deck's theme starts it; set it with `themeLook`. */
  look: PointerStyle | undefined;

  constructor(
    readonly deck: OpenDeck,
    title: string,
  ) {
    this.parts = [
      { type: "deck", title },
      { type: "slide", slide: 1, slides: 3, page: "intro", number: 1, title: "Intro", screen: 1, screens: 1, cues: "", notes: "Say hello.", demos: [], videos: 0 },
      NOT_PRESENTING,
      { type: "demo", demo: null },
      { type: "timing", timing: null },
    ];
  }
  state(): LectureState[] {
    return this.parts;
  }
  onState(listener: (part: LectureState) => void): void {
    this.listeners.push(listener);
  }
  onAnswer(listener: (address: string, allow: boolean) => void): void {
    this.answerers.push(listener);
  }
  pointerLook(): PointerStyle | undefined {
    return this.look;
  }
  onPointerLook(listener: (look: PointerStyle) => void): void {
    this.lookers.push(listener);
  }
  /** The deck's theme is read, or edited, and starts the pointer with `look`. */
  themeLook(look: PointerStyle): void {
    this.look = look;
    for (const listener of this.lookers) listener(look);
  }
  act(command: DeckCommand): Promise<string | undefined> {
    this.acted.push(command);
    return Promise.resolve(this.answer);
  }
  pointer(at: PointerAt): void {
    this.pointers.push(at);
  }
  pointerStyle(style: PointerStyle): void {
    this.styles.push(style);
  }
  clearDrawing(): void {
    this.clears += 1;
  }
  status(status: RemoteStatus): void {
    this.statuses.push(status);
  }
  close(): void {
    this.closed = true;
  }
  /** A part changes, as the server says it did. */
  change(part: LectureState): void {
    this.parts = [...this.parts.filter((each) => each.type !== part.type), part];
    for (const listener of this.listeners) listener(part);
  }
  /** A window answers "Allow this phone?". */
  answerPhone(address: string, allow: boolean): void {
    for (const answerer of this.answerers) answerer(address, allow);
  }
  get lastStatus(): RemoteStatus | undefined {
    return this.statuses.at(-1);
  }
}

/** Remembers allowed phones in memory, as the file would. */
export class TestPhones implements PhoneList {
  readonly allowedList = new Set<string>();
  private readonly refusals = new Set<string>();
  allowed(address: string): Promise<boolean> {
    return Promise.resolve(this.allowedList.has(address));
  }
  refused(address: string): boolean {
    return this.refusals.has(address);
  }
  allow(address: string, _name: string, options: { replacing?: string } = {}): Promise<void> {
    if (options.replacing !== undefined) this.allowedList.delete(options.replacing);
    this.allowedList.add(address);
    return Promise.resolve();
  }
  refuse(address: string): void {
    this.refusals.add(address);
  }
}
