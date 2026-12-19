// The phone remote's service: what the laptop says to the phones and does with what they say
// (docs/remote.md is the contract it is built to). One for the whole laptop, in the app's main
// process, beside the assistant tools' address.
//
// Why one, in the main process, rather than one in each deck's server: burfdeck runs a server for
// every deck open, but a laptop can offer only one burfdeck Bluetooth service, and a phone should
// not have to know which decks are open. So, like the assistant tools, the service acts on the deck
// in the window the presenter used last (packages/mcp/src/which-deck.ts says why that one), and
// passes each command on to that deck's server through a RemoteDeck (deck-link.ts). When the
// presenter turns to another deck's window, the phones are told, and follow it.
//
// It knows nothing of Bluetooth: the bytes come and go through a transport (transport.ts), BlueZ on
// the laptop and a stand-in in the tests. What it does:
//
// - Joins each phone's frames into messages (framing.ts), and frames what it sends for the
//   smallest MTU among the phones, since every notification reaches all of them.
// - Lets a phone in only once the presenter has allowed it. The first time a paired phone says
//   hello, the windows are asked, through the deck's server, and the answer is kept in
//   remote-phones.json (phones.ts). Until then it may write nothing but `hello`, its pointer is
//   dropped, and every other phone is sent nothing at all, because BlueZ sends each notification to
//   every phone subscribed and there is no way to send to one alone (see "One channel for every
//   phone", below). A refused phone is disconnected as soon as it connects, until burfdeck closes.
//   A phone is asked about, and written down, only under the address it keeps: one that connected
//   under a private address waits until pairing has given its identity address (see `hold`).
// - Sends the lecture's state (the deck, the slide on show, whether it is presented, the demo, the
//   timing) after `welcome`, and again whenever a part changes, each message replacing everything
//   the phone knew of its part, so a phone that missed one is right again at the next.
// - Passes the pointer on to the presenting windows at once, the newest packet winning
//   (pointer.ts), with the look the phone chose.
//
// One channel for every phone. BlueZ has a route that gives each phone a channel of its own for
// notifications (AcquireNotify: BlueZ 5.88 keeps one per phone, src/gatt-database.c), which would
// let the service tell the phone being asked about apart from the others. But that route hands the
// program an open socket over D-Bus, and receiving one needs a compiled add-on (dbus-next's
// usocket), which the AppImage would have to carry and build for old Linux machines, as it does
// node-pty. The question comes once per phone, usually before the lecture, so holding everything
// back for the few seconds it takes costs nothing in practice, and the plain route is kept.
import type { OpenDeck } from "../assistant.js";
import type { PointerAt, PointerStyle, RemoteStatus } from "../protocol.js";
import {
  PROTOCOL,
  SMALLEST_MTU,
  STARTING_POINTER_STYLE,
  pointerStyleFrom,
  type Command,
  type HelloPictures,
  type LectureState,
  type PicturesState,
  type State,
} from "./contract.js";
import { FrameReader, MessageNumbers, notificationFrames } from "./framing.js";
import type { PhoneList } from "./phones.js";
import type { PictureEvents, PictureSenderMaker } from "./picture-seam.js";
import { PointerFilter, readPointer } from "./pointer.js";
import type { PhoneLink, RemoteTransport, TransportState, WriteAnswer } from "./transport.js";

/** A phone's `hello`. */
type Hello = Extract<Command, { type: "hello" }>;

/** Addresses compared as BlueZ may write them: upper or lower case. */
const sameAddress = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The commands a deck's server carries out. */
export type DeckCommand = Extract<Command, { type: "go" | "start-presenting" | "stop-presenting" | "press" }>;

/**
 * The deck the phones drive, as the service needs it: its state, a way to act on it, and the way
 * to the windows. deck-link.ts gives one over the deck's server; the tests give their own.
 */
export interface RemoteDeck {
  /** The deck's folder and its server, which the picture sender asks for pictures. */
  readonly deck: OpenDeck;
  /** Every part of the lecture known so far, in the order the contract sends them after `welcome`. */
  state(): LectureState[];
  /** Called with each part as it changes. */
  onState(listener: (part: LectureState) => void): void;
  /** Called with each answer a window gives to "Allow this phone?". */
  onAnswer(listener: (address: string, allow: boolean) => void): void;
  /** The pointer's look as the deck's theme starts it; undefined until the theme is known. */
  pointerLook(): PointerStyle | undefined;
  /** Called whenever the theme's starting look changes: the theme read at first, or edited. */
  onPointerLook(listener: (look: PointerStyle) => void): void;
  /** Carries out a phone's command. Resolves with a sentence for the presenter when it did nothing, and why. */
  act(command: DeckCommand): Promise<string | undefined>;
  /** Passes the pointer on to the presenting windows. */
  pointer(at: PointerAt): void;
  /** Passes the pointer's look on to the presenting windows. */
  pointerStyle(style: PointerStyle): void;
  /** Takes away the lines drawn from the phone, in the presenting windows and the demo browser's page. */
  clearDrawing(): void;
  /** Tells the windows the remote's state, for the status bar and the question. */
  status(status: RemoteStatus): void;
  close(): void;
}

export interface RemoteServiceOptions {
  transport: RemoteTransport;
  phones: PhoneList;
  /** burfdeck's version, for `welcome`. */
  version: string;
  /** Opens the way to a deck: deck-link.ts's DeckLink in the app. */
  link: (deck: OpenDeck) => RemoteDeck;
  /** Makes the picture sender (issue 231); without it, no pictures are sent. */
  pictures?: PictureSenderMaker;
  /**
   * How long a refused phone is left connected before it is sent away, so its `access` "refused"
   * reaches it first and it can say so; 1 second unless given.
   */
  refuseDelay?: number;
  /**
   * How long a phone's `hello` is held while its address is still a private one, waiting for
   * pairing to give the phone's identity address (`hold` says why); 10 seconds unless given.
   */
  settleWait?: number;
}

/** One phone connected, as the service knows it. */
interface Phone {
  link: PhoneLink;
  /** The MTU its writes say its link was given; undefined until it has written. */
  mtu: number | undefined;
  reader: FrameReader;
  pointer: PointerFilter;
  /** The id its app sent in `hello`, which `access` and `welcome` are addressed to. */
  id?: string;
  /** The pictures its `hello` said it has, kept while it waits for the presenter's answer. */
  hello?: HelloPictures | undefined;
  /** Its `hello`, held until its address has settled (`hold`). */
  held?: Hello | undefined;
  /** The end of the wait for its address to settle. */
  settleTimer?: ReturnType<typeof setTimeout> | undefined;
  /** Its address never settled in time, so its `hello` went ahead with the address it had. */
  waited?: boolean;
  /** The address the presenter was asked about it under, which the window's answer names. */
  askedAs?: string;
  /** Where it is: connected and silent; waiting for the presenter; let in; or turned away. */
  stage: "connected" | "asking" | "welcomed" | "refused" | "wrong-version";
}

/** A command's `type`, when it is an object with one. */
const typeOf = (message: unknown): string | undefined =>
  typeof message === "object" && message !== null && typeof (message as { type?: unknown }).type === "string" ? (message as { type: string }).type : undefined;

export class RemoteService {
  private readonly phones = new Map<string, Phone>();
  /** The phones waiting for the presenter's answer, the first being the one asked about. */
  private readonly queue: Phone[] = [];
  private readonly numbers = new MessageNumbers();
  private transportState: TransportState = { bluetooth: "stopped" };
  private deck: RemoteDeck | undefined;
  private style: PointerStyle = STARTING_POINTER_STYLE;
  /**
   * Whether a phone has chosen the pointer's look. Until one has, the look follows the deck's
   * theme, as the presenting windows do; once one has, the choice stays while burfdeck is open,
   * whatever deck the phones turn to.
   */
  private chosen = false;
  private readonly pictures: PictureEvents | undefined;
  /** Commands are carried out one at a time, in the order they were written. */
  private acting: Promise<void> = Promise.resolve();
  private lastStatus = "";
  private offering = false;
  private readonly refuseDelay: number;
  private readonly settleWait: number;

  constructor(private readonly options: RemoteServiceOptions) {
    this.refuseDelay = options.refuseDelay ?? 1000;
    this.settleWait = options.settleWait ?? 10_000;
    this.pictures = options.pictures?.({
      sendChunk: async (chunk) => {
        if (this.open()) await this.options.transport.notifyPicture(chunk);
      },
      sendState: (message: PicturesState) => this.send(message),
      deck: () => this.deck?.deck,
    });
  }

  /**
   * The deck the phones drive: the one in the window used last, or none when no deck is open. The
   * service is offered while there is one, and taken away, with every phone's connection, when the
   * last deck closes (docs/remote.md, "When the service is offered").
   */
  async use(deck: OpenDeck | undefined): Promise<void> {
    const now = this.deck?.deck;
    if (now?.folder === deck?.folder && now?.server === deck?.server) return;
    this.deck?.close();
    this.deck = undefined;
    if (deck === undefined) {
      if (this.offering) {
        this.offering = false;
        await this.options.transport.stop();
      }
      return;
    }
    const link = this.options.link(deck);
    this.deck = link;
    link.onState((part) => {
      if (this.deck !== link) return;
      this.send(part);
      this.pictures?.lecture(part);
    });
    link.onAnswer((address, allow) => {
      if (this.deck === link) void this.answer(address, allow);
    });
    link.onPointerLook((look) => {
      if (this.deck === link) this.themeLook(look);
    });
    const look = link.pointerLook();
    if (look !== undefined) this.themeLook(look);
    // A look chosen on a phone while another deck was in use: this deck's windows have never heard it.
    if (this.chosen) link.pointerStyle(this.style);
    this.lastStatus = "";
    this.tellStatus();
    // Every phone welcomed hears of the new deck, and then everything else about it, as the link
    // learns it.
    for (const part of link.state()) {
      this.send(part);
      this.pictures?.lecture(part);
    }
    if (!this.offering) {
      this.offering = true;
      await this.options.transport.start({
        command: (phone, frame, mtu) => this.command(phone, frame, mtu),
        pointer: (phone, packet, mtu) => this.pointer(phone, packet, mtu),
        connected: (phone) => this.connected(phone),
        changed: (phone) => this.changed(phone),
        gone: (id) => this.gone(id),
        state: (state) => {
          this.transportState = state;
          this.tellStatus();
        },
      });
    }
  }

  /** The deck's theme gave the pointer's starting look: it is the look until a phone chooses one. */
  private themeLook(look: PointerStyle): void {
    if (this.chosen || JSON.stringify(look) === JSON.stringify(this.style)) return;
    this.style = look;
    this.send({ type: "pointer-style", ...this.style });
  }

  /** Stops offering the service, for burfdeck closing. */
  async close(): Promise<void> {
    this.pictures?.close();
    await this.use(undefined);
    for (const phone of this.phones.values()) {
      phone.pointer.stop();
      clearTimeout(phone.settleTimer);
    }
    this.phones.clear();
    this.queue.length = 0;
  }

  /** The remote's state as the windows are told it. */
  status(): RemoteStatus {
    const state = this.transportState;
    const asking = this.queue[0];
    return {
      bluetooth: state.bluetooth === "stopped" ? "on" : state.bluetooth,
      ...("problem" in state ? { problem: state.problem } : {}),
      phones: [...this.phones.values()]
        .filter((phone) => phone.stage === "welcomed" || phone.stage === "asking")
        .map((phone) => ({ address: phone.link.address, name: phone.link.name, state: phone.stage === "welcomed" ? "allowed" : "asking" })),
      ...(asking === undefined ? {} : { asking: { address: asking.link.address, name: asking.link.name } }),
    };
  }

  // ── From the phones ────────────────────────────────────────────────────────────────────────────

  private phoneOf(link: PhoneLink, mtu: number | undefined): Phone {
    let phone = this.phones.get(link.id);
    if (phone === undefined) {
      // The first phone after none: the laptop's messages are numbered from 0 again.
      if (this.phones.size === 0) this.numbers.reset();
      phone = { link, mtu, reader: new FrameReader(), pointer: new PointerFilter((at) => this.deck?.pointer(at)), stage: "connected" };
      this.phones.set(link.id, phone);
    }
    if (mtu !== undefined) phone.mtu = mtu;
    return phone;
  }

  private connected(link: PhoneLink): void {
    // A phone refused since burfdeck opened is sent away as soon as it connects, so one that
    // reconnects by itself every few seconds does not ask again and again.
    if (this.options.phones.refused(link.address)) void this.options.transport.disconnect(link.id);
  }

  /**
   * What the transport knows of a phone changed: usually pairing has just ended, and the phone is
   * now known by its identity address on the same link. A `hello` held for that goes on now.
   */
  private changed(link: PhoneLink): void {
    const phone = this.phones.get(link.id);
    if (phone === undefined) {
      // Connected but silent so far: its writes will carry the new address. One refused under it is
      // sent away now, as on connecting.
      if (this.options.phones.refused(link.address)) void this.options.transport.disconnect(link.id);
      return;
    }
    const before = phone.link.address;
    phone.link = link;
    if (link.settled) this.release(phone);
    // A phone let in under an address that then changed (it never settled in time, see `hold`) is
    // written down again under the new one, in place of the old, which it will not use again.
    if (phone.stage === "welcomed" && !sameAddress(before, link.address)) {
      this.queueAct(async () => {
        if (await this.options.phones.allowed(before)) await this.options.phones.allow(link.address, link.name, { replacing: before });
      });
    }
    this.tellStatus();
  }

  private command(link: PhoneLink, frame: Uint8Array, mtu: number | undefined): WriteAnswer {
    if (this.options.phones.refused(link.address)) {
      void this.options.transport.disconnect(link.id);
      return "not-authorized";
    }
    const phone = this.phoneOf(link, mtu);
    const got = phone.reader.receive(frame);
    // A frame of a message still being built is taken: whether the message is allowed is known only
    // once it is whole, and `hello` may take several frames on a small MTU.
    if (got.kind === "partial") return "ok";
    // A message that does not read, or has no type, is ignored, as one of an unknown type is.
    if (got.kind === "broken") return "ok";
    const type = typeOf(got.message);
    if (type === undefined) return "ok";
    if (type === "hello") {
      this.queueAct(() => this.hello(phone, got.message as Extract<Command, { type: "hello" }>));
      return "ok";
    }
    if (phone.stage !== "welcomed") return "not-authorized";
    const message = got.message as Command;
    switch (message.type) {
      case "go":
      case "start-presenting":
      case "stop-presenting":
      case "press":
        this.queueAct(async () => {
          const deck = this.deck;
          if (deck === undefined) return;
          let note: string | undefined;
          try {
            note = await deck.act(message);
          } catch (error) {
            note = error instanceof Error ? error.message : String(error);
          }
          if (note !== undefined) this.send({ type: "note", text: note });
        });
        break;
      case "pointer-style":
        this.chosen = true;
        this.style = pointerStyleFrom(message, this.style);
        this.deck?.pointerStyle(this.style);
        // Every phone shows the same choice: the one that set it hears it back too.
        this.send({ type: "pointer-style", ...this.style });
        break;
      case "ack":
        if (typeof message.chunks === "number") this.pictures?.ack(link.id, message.chunks);
        break;
      case "picture-again":
        if (typeof message.slide === "number") this.pictures?.pictureAgain(link.id, message.slide);
        break;
      case "clear-drawing":
        // The phone's Clear: the lines drawn from it go from every presenting surface.
        this.deck?.clearDrawing();
        break;
    }
    return "ok";
  }

  private pointer(link: PhoneLink, bytes: Uint8Array, mtu: number | undefined): void {
    const phone = this.phones.get(link.id);
    if (phone === undefined || phone.stage !== "welcomed") return;
    if (mtu !== undefined) phone.mtu = mtu;
    const packet = readPointer(bytes);
    if (packet !== undefined) phone.pointer.take(packet);
  }

  private gone(id: string): void {
    const phone = this.phones.get(id);
    if (phone === undefined) return;
    this.phones.delete(id);
    phone.pointer.stop();
    clearTimeout(phone.settleTimer);
    this.pictures?.phoneLeft(id);
    this.dequeue(phone);
    this.tellStatus();
  }

  private queueAct(work: () => Promise<void>): void {
    this.acting = this.acting.then(work).catch(() => undefined);
  }

  /** `hello`: welcome a phone allowed before, ask about a new one, turn away one refused. */
  private async hello(phone: Phone, hello: Hello): Promise<void> {
    if (typeof hello.phone !== "string") return;
    phone.id = hello.phone;
    if (hello.protocol !== PROTOCOL) {
      phone.stage = "wrong-version";
      const state = typeof hello.protocol === "number" && hello.protocol > PROTOCOL ? "update-burfdeck" : "update-phone";
      this.send({ type: "access", phone: hello.phone, state, protocol: PROTOCOL }, true);
      return;
    }
    if (this.options.phones.refused(phone.link.address)) {
      this.refuse(phone);
      return;
    }
    if (phone.stage === "asking") {
      // Asked again while waiting (a phone that reconnected without its drop being seen).
      this.send({ type: "access", phone: hello.phone, state: "asking" }, true);
      return;
    }
    if (!phone.link.settled && phone.waited !== true) {
      this.hold(phone, hello);
      return;
    }
    if (await this.options.phones.allowed(phone.link.address)) {
      if (this.phones.get(phone.link.id) !== phone) return;
      this.welcome(phone, hello.pictures);
      return;
    }
    phone.stage = "asking";
    phone.hello = hello.pictures;
    phone.askedAs = phone.link.address;
    this.queue.push(phone);
    // Every notification reaches every phone, so the pictures stop too until the presenter answers.
    if (this.queue.length === 1) this.pictures?.pause();
    this.send({ type: "access", phone: hello.phone, state: "asking" }, true);
    this.tellStatus();
  }

  /**
   * Keeps a phone's `hello` until its address is the one it keeps (`settled`, transport.ts), so
   * the presenter is asked about it, and remote-phones.json written, under its identity address.
   *
   * Why wait rather than go by the address the phone wrote from: a phone such as Android connects
   * under a private address that it changes every few minutes, and the laptop learns its lasting
   * identity address only as pairing ends, a moment after the link is encrypted and the phone may
   * already write. A phone allowed under the private address was asked about again on its next
   * connection, since that address is never seen again. The wait is usually under a second.
   *
   * If the address never settles (a phone paired without giving its identity), the `hello` goes
   * on after `settleWait` with the address the phone has, as before this wait existed: the phone is
   * asked about again on each new address, but it can still be let in.
   */
  private hold(phone: Phone, hello: Hello): void {
    phone.held = hello;
    if (phone.settleTimer !== undefined) return;
    phone.settleTimer = setTimeout(() => {
      phone.settleTimer = undefined;
      phone.waited = true;
      this.release(phone);
    }, this.settleWait);
  }

  /** Lets a held `hello` go on, once the phone's address has settled or the wait is over. */
  private release(phone: Phone): void {
    clearTimeout(phone.settleTimer);
    phone.settleTimer = undefined;
    const held = phone.held;
    phone.held = undefined;
    if (held === undefined || this.phones.get(phone.link.id) !== phone) return;
    this.queueAct(() => this.hello(phone, held));
  }

  /**
   * The presenter's answer, from a window: for the phone at `address`. That is the address the
   * question named, which may since have changed to the phone's identity address; the phone is
   * written down under the one it has now.
   */
  private async answer(address: string, allow: boolean): Promise<void> {
    const waiting = this.queue.filter((phone) => sameAddress(phone.link.address, address) || (phone.askedAs !== undefined && sameAddress(phone.askedAs, address)));
    if (waiting.length === 0) return;
    const first = waiting[0];
    if (allow) {
      if (first !== undefined) await this.options.phones.allow(first.link.address, first.link.name);
      for (const phone of waiting) {
        this.queue.splice(this.queue.indexOf(phone), 1);
        if (this.phones.get(phone.link.id) === phone) this.welcome(phone, phone.hello);
      }
    } else {
      this.options.phones.refuse(address);
      for (const phone of waiting) this.options.phones.refuse(phone.link.address);
      for (const phone of waiting) {
        this.queue.splice(this.queue.indexOf(phone), 1);
        this.refuse(phone);
      }
    }
    this.released();
    this.tellStatus();
  }

  private refuse(phone: Phone): void {
    phone.stage = "refused";
    if (phone.id !== undefined) this.send({ type: "access", phone: phone.id, state: "refused" }, true);
    setTimeout(() => void this.options.transport.disconnect(phone.link.id), this.refuseDelay);
  }

  /** Lets a phone in: `welcome`, then everything about the lecture, then its pictures. */
  private welcome(phone: Phone, pictures: HelloPictures | undefined): void {
    phone.stage = "welcomed";
    if (phone.id === undefined) return;
    this.send({ type: "welcome", phone: phone.id, protocol: PROTOCOL, burfdeck: this.options.version, computer: this.options.transport.computer() });
    this.everything();
    this.pictures?.phoneJoined(phone.link.id, phone.mtu ?? SMALLEST_MTU, pictures);
    this.tellStatus();
  }

  /** Takes a phone off the queue, when it has gone, and lets everything through again if it was the last. */
  private dequeue(phone: Phone): void {
    const at = this.queue.indexOf(phone);
    if (at === -1) return;
    this.queue.splice(at, 1);
    this.released();
  }

  /** The question is answered for every phone: what was held back goes now. */
  private released(): void {
    if (this.queue.length > 0) return;
    // Each message replaces everything the phone knew of its part, so what was held back is
    // simply sent again, as it is now.
    if (this.welcomed()) this.everything();
    this.pictures?.resume();
  }

  /** Everything about the lecture, in the contract's order: the pointer's look, then each part. */
  private everything(): void {
    this.send({ type: "pointer-style", ...this.style });
    for (const part of this.deck?.state() ?? []) this.send(part);
  }

  // ── To the phones ──────────────────────────────────────────────────────────────────────────────

  private welcomed(): boolean {
    return [...this.phones.values()].some((phone) => phone.stage === "welcomed");
  }

  /** Whether anything but `access` may be sent: a phone is welcomed, and none is waiting for an answer. */
  private open(): boolean {
    return this.queue.length === 0 && this.welcomed();
  }

  /** The smallest MTU among the phones connected: every notification reaches all of them, so it must fit the smallest. */
  private mtu(): number {
    const known = [...this.phones.values()].flatMap((phone) => (phone.mtu === undefined ? [] : [phone.mtu]));
    return known.length === 0 ? SMALLEST_MTU : Math.min(...known);
  }

  /**
   * Sends a State message to every phone subscribed. Anything but `access` waits while a phone is
   * asked about (and is sent afresh once the presenter answers), and goes only when some phone has
   * been welcomed.
   */
  private send(message: State, access = false): void {
    if (!access && !this.open()) return;
    if (this.phones.size === 0) return;
    // Framed shorter than a write would be: BlueZ cuts a notification sized as a write, silently,
    // and the phone could not read the message (framing.ts, notificationRoom).
    for (const frame of notificationFrames(message, this.numbers.take(), this.mtu())) this.options.transport.notifyState(frame);
  }

  /** Tells the windows, through the deck's server, when the remote's state has changed. */
  private tellStatus(): void {
    const status = this.status();
    const said = JSON.stringify(status);
    if (said === this.lastStatus) return;
    this.lastStatus = said;
    this.deck?.status(status);
  }
}
