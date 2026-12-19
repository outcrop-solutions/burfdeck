// A transport in memory, standing in for Bluetooth: for the tests of the remote's service, and for
// anyone building on it (the slide pictures) who wants to test without a phone. See transport.ts.
//
// It behaves as BlueZ does in the ways that matter to the service: every notification reaches
// every phone connected, whoever it was meant for; a write to Command is answered at once, "ok" or
// "not-authorized"; a phone's MTU is known only from its writes; a phone may connect under a
// private address that changes to its identity address as pairing ends (`pair`); and a
// notification too long for what BlueZ sends in one is cut short without a word, as BlueZ 5.88
// does to a paired Android phone (`through`).
import { FrameReader, frames } from "./framing.js";
import { writePointer, type PointerPacket } from "./pointer.js";
import type { PhoneLink, RemoteTransport, TransportEvents, TransportState, WriteAnswer } from "./transport.js";

/** A phone on the stand-in: what it writes, and everything it has been sent. */
export class StandInPhone {
  /** The JSON messages it has read on State, in order. */
  readonly states: { type: string; [field: string]: unknown }[] = [];
  /** The chunks it has received on Pictures. */
  readonly pictures: Uint8Array[] = [];
  /** The answer to each of its Command writes, in order. */
  readonly answers: WriteAnswer[] = [];
  connected = true;
  private readonly reader = new FrameReader();
  private number = 0;

  constructor(
    private readonly transport: StandInTransport,
    /** The link as the transport describes it now: `pair` changes it. */
    public link: PhoneLink,
    /** The MTU its link was given, which goes with every write. */
    public mtu = 517,
  ) {}

  /** Writes one message to Command, framed for its MTU, as the phone app does. Gives the last frame's answer. */
  write(message: object): WriteAnswer {
    let answer: WriteAnswer = "ok";
    for (const frame of frames(message, this.number, this.mtu)) answer = this.writeFrame(frame);
    this.number = (this.number + 1) & 0x7f;
    return answer;
  }

  /** Writes one frame to Command, as it is. */
  writeFrame(frame: Uint8Array): WriteAnswer {
    if (!this.connected) throw new Error("This phone is not connected.");
    const answer = this.transport.events?.command(this.link, frame, this.mtu) ?? "not-authorized";
    this.answers.push(answer);
    return answer;
  }

  /** Writes a pointer packet, without a response. */
  point(packet: PointerPacket): void {
    if (!this.connected) throw new Error("This phone is not connected.");
    this.transport.events?.pointer(this.link, writePointer(packet), this.mtu);
  }

  /** The State messages of `type` it has read. */
  read<T extends string>(type: T): { type: T; [field: string]: unknown }[] {
    return this.states.filter((each): each is { type: T; [field: string]: unknown } => each.type === type);
  }

  /** Reads one State frame, as much of it as BlueZ lets through. */
  receiveState(frame: Uint8Array): void {
    const got = this.reader.receive(this.through(frame));
    if (got.kind === "message") this.states.push(got.message as { type: string });
  }

  /** Receives one Pictures chunk, as much of it as BlueZ lets through. */
  receivePicture(chunk: Uint8Array): void {
    this.pictures.push(this.through(chunk));
  }

  /**
   * What reaches the phone of one notification: no more than the MTU its writes report less 5,
   * the rest cut off silently. That is what BlueZ 5.88 does to a phone that takes several
   * notifications in one packet, as a paired Android phone does (framing.ts, notificationRoom,
   * says where in BlueZ), so anything sized by the MTU less 3 arrives 2 bytes short here too.
   */
  private through(bytes: Uint8Array): Uint8Array {
    return bytes.subarray(0, this.mtu - 5);
  }
}

export class StandInTransport implements RemoteTransport {
  events: TransportEvents | undefined;
  readonly phones: StandInPhone[] = [];
  /** Every State frame sent, to whoever was connected. */
  readonly stateFrames: Uint8Array[] = [];
  /** How the stand-in says it is: on, unless a test says otherwise. */
  offered: TransportState = { bluetooth: "on" };
  started = false;

  constructor(private readonly name = "test-laptop") {}

  start(events: TransportEvents): Promise<void> {
    this.events = events;
    this.started = true;
    events.state(this.offered);
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.started = false;
    for (const phone of this.phones.filter((each) => each.connected)) this.drop(phone);
    this.events?.state({ bluetooth: "stopped" });
    return Promise.resolve();
  }

  /** Says the transport's state changed (Bluetooth turned off, say). */
  set(state: TransportState): void {
    this.offered = state;
    this.events?.state(state);
  }

  /**
   * A phone connects. Unless `settled` is false, its address is the one it keeps, as a phone paired
   * before is known by its identity address from the moment it connects.
   */
  connect(address: string, name: string, mtu = 517, settled = true): StandInPhone {
    if (!this.started) throw new Error("The service is not offered.");
    const phone = new StandInPhone(this, { id: `/stand-in/${address}/${this.phones.length}`, address, name, settled }, mtu);
    this.phones.push(phone);
    this.events?.connected(phone.link);
    return phone;
  }

  /**
   * Pairing ends for a phone that connected under a private address: from now on it is known by
   * `identity`, its identity address, on the same link, as BlueZ does.
   */
  pair(phone: StandInPhone, identity: string): void {
    phone.link = { ...phone.link, address: identity, settled: true };
    this.events?.changed(phone.link);
  }

  /** A phone's link drops. */
  drop(phone: StandInPhone): void {
    if (!phone.connected) return;
    phone.connected = false;
    this.events?.gone(phone.link.id);
  }

  notifyState(frame: Uint8Array): void {
    this.stateFrames.push(frame);
    for (const phone of this.phones) if (phone.connected) phone.receiveState(frame);
  }

  notifyPicture(chunk: Uint8Array): Promise<void> {
    for (const phone of this.phones) if (phone.connected) phone.receivePicture(chunk);
    return Promise.resolve();
  }

  disconnect(id: string): Promise<void> {
    const phone = this.phones.find((each) => each.link.id === id);
    if (phone !== undefined) this.drop(phone);
    return Promise.resolve();
  }

  computer(): string {
    return this.name;
  }
}
