// How a JSON message travels over one Bluetooth characteristic (docs/remote.md, "How a JSON
// message is written").
//
// A Bluetooth write carries at most the link's MTU less 3 bytes, and a notification from burfdeck
// a little less (notificationRoom says how much, and why). Most messages fit in one, but a page's
// notes can run to several kilobytes, so every message goes as one or more frames: one header
// byte, then a piece of the message's UTF-8 text. The header's top bit (0x80) says more frames of
// the message follow; its low seven bits number the message, 0 to 127, the same in every frame of
// one message, so a receiver that lost the end of one message notices when the next one starts,
// throws the part away and starts again.
//
// The pieces are cut from the bytes, not the text, and joined as bytes before they are read as
// text, because a frame can end in the middle of a letter written in two or more bytes (an "é", a
// "→"). Reading each frame as text on its own would turn such a letter into two broken ones.

/** Bytes in each written packet that are Bluetooth's own, and so not ours to fill. */
const ATT_HEADER = 3;
const MORE = 0x80;

/**
 * Bytes of each notification that are Bluetooth's own when BlueZ sends it as a "multiple handle
 * value notification": one for the kind of packet, two naming the characteristic, and two giving
 * the value's length. A plain notification has no length, and costs 3.
 */
const NOTIFICATION_HEADER = 5;

/** The longest value a characteristic may have, whatever the MTU (the Bluetooth core specification's limit). */
export const LONGEST_VALUE = 512;

/**
 * The most bytes burfdeck puts in one notification, on State or Pictures, for a link whose MTU
 * BlueZ reports as `mtu`.
 *
 * The obvious answer, the MTU less 3, cut every slide picture on a paired Pixel 10 Pro: each chunk
 * arrived 2 bytes short, every JPEG was damaged, and the phone showed placeholders. Two things in
 * BlueZ 5.88 add up to that. When the phone says it can take several notifications in one packet
 * (Android does once the link is encrypted), BlueZ sends every notification that way, and the
 * packet then also carries the value's length, 2 bytes more: `bt_gatt_server_send_notification` in
 * src/shared/gatt-server.c, called with `multiple` from src/gatt-database.c. A value too long for
 * the packet is cut to fit there, with no error to anyone. And the MTU BlueZ reports with each
 * write is the largest of the link's channels (`bt_att_attach_chan` in src/shared/att.c), not
 * the one a write came on: 518 on the Pixel, which had asked for 517. BlueZ cuts each notification
 * by that same largest MTU, so leaving 5 bytes is exactly enough.
 *
 * Never more than 512 either, the longest value Bluetooth allows a characteristic, whatever the
 * MTU. At the usual MTU of 517 or 518 that also keeps each packet within 517 bytes, so it still fits
 * the link's first channel if a larger one closes; BlueZ holds back a packet too long for every
 * channel left, and everything queued behind it with it.
 */
export function notificationRoom(mtu: number): number {
  return Math.min(mtu - NOTIFICATION_HEADER, LONGEST_VALUE);
}

/** The frames of one message, numbered `number` (0 to 127), each one write on a link of `mtu`. */
export function frames(message: object, number: number, mtu: number): Uint8Array[] {
  return split(message, number, mtu - ATT_HEADER);
}

/**
 * The frames of one message, numbered `number` (0 to 127), each one notification to phones whose
 * smallest MTU is `mtu`: shorter than a write's, so BlueZ never cuts one (notificationRoom).
 */
export function notificationFrames(message: object, number: number, mtu: number): Uint8Array[] {
  return split(message, number, notificationRoom(mtu));
}

/** Cuts a message into frames of at most `size` bytes, header included. */
function split(message: object, number: number, size: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(JSON.stringify(message));
  const room = size - 1;
  if (room < 1) throw new Error(`A packet of ${size} bytes leaves no room for a frame.`);
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length || at === 0; at += room) {
    const piece = bytes.subarray(at, at + room);
    const last = at + room >= bytes.length;
    const frame = new Uint8Array(1 + piece.length);
    frame[0] = (number & 0x7f) | (last ? 0 : MORE);
    frame.set(piece, 1);
    out.push(frame);
    if (last) break;
  }
  return out;
}

/** Counts the messages one side sends on a connection: 0 to 127, then 0 again. */
export class MessageNumbers {
  private next = 0;

  take(): number {
    const number = this.next;
    this.next = (this.next + 1) & 0x7f;
    return number;
  }

  /** From 0 again, for a new connection. */
  reset(): void {
    this.next = 0;
  }
}

/** What a frame did to the message being built. */
export type Received =
  /** The message is whole: its text, read as JSON (anything JSON allows; the caller checks it is an object with a type). */
  | { kind: "message"; message: unknown }
  /** More frames are to come. */
  | { kind: "partial" }
  /** The message's text was not JSON. */
  | { kind: "broken"; reason: string };

/**
 * Joins one sender's frames into messages. One reader per connection: frames of two phones never
 * mix, since each writes over its own link.
 */
export class FrameReader {
  private parts: Uint8Array[] = [];
  private number: number | undefined;
  /** How many messages were thrown away part-built, because the next one started before they ended. */
  dropped = 0;

  /** Takes one frame. */
  receive(frame: Uint8Array): Received {
    if (frame.length === 0) return { kind: "broken", reason: "An empty frame." };
    const header = frame[0] ?? 0;
    const number = header & 0x7f;
    if (this.number !== undefined && this.number !== number) {
      // The rest of the message being built was lost: start again from this frame.
      this.dropped++;
      this.parts = [];
    }
    this.number = number;
    this.parts.push(frame.subarray(1));
    if ((header & MORE) !== 0) return { kind: "partial" };
    const length = this.parts.reduce((sum, part) => sum + part.length, 0);
    const whole = new Uint8Array(length);
    let at = 0;
    for (const part of this.parts) {
      whole.set(part, at);
      at += part.length;
    }
    this.parts = [];
    this.number = undefined;
    try {
      return { kind: "message", message: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(whole)) as unknown };
    } catch (error) {
      return { kind: "broken", reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Whether a message is part-built: frames with 0x80 have arrived and its last has not. */
  get building(): boolean {
    return this.number !== undefined;
  }
}
