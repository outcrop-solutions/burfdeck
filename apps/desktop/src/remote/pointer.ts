// The phone's pointer packets (docs/remote.md, "The pointer and drawing").
//
// While the pointer is on, the phone writes an 8-byte packet to the Pointer characteristic about 60
// times a second, without waiting for an answer: a position is out of date 16 ms later, and waiting
// for each would hold every one up behind the last. Fixed bytes rather than JSON, so a packet always
// fits in one Bluetooth packet and there is nothing to parse:
//
//   bytes 0-1  sequence  0 to 65535, one more each packet, back to 0 after 65535
//   byte  2    kind      0 off, 1 point, 2 draw, 3 lift
//   byte  3    stroke    which line, for draw and lift
//   bytes 4-5  across    0 the left edge, 65535 the right
//   bytes 6-7  down      0 the top edge, 65535 the bottom
//
// all little-endian, lowest byte first, as Bluetooth's own numbers are.
import { POINTER_SILENCE, type PointerAt } from "../protocol.js";

const KINDS = ["off", "point", "draw", "lift"] as const;

/** A packet as read: its sequence number and where it points. */
export interface PointerPacket extends PointerAt {
  sequence: number;
}

/** Reads one packet; undefined for one that is not 8 bytes or has a kind the contract does not know. */
export function readPointer(bytes: Uint8Array): PointerPacket | undefined {
  if (bytes.length !== 8) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = KINDS[view.getUint8(2)];
  if (kind === undefined) return undefined;
  return { sequence: view.getUint16(0, true), kind, stroke: view.getUint8(3), x: view.getUint16(4, true) / 65535, y: view.getUint16(6, true) / 65535 };
}

/** Writes a packet, as the phone does: for the tests, and for anything that stands in for a phone. */
export function writePointer(packet: PointerPacket): Uint8Array {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, packet.sequence & 0xffff, true);
  view.setUint8(2, KINDS.indexOf(packet.kind));
  view.setUint8(3, packet.stroke & 0xff);
  view.setUint16(4, Math.round(Math.min(1, Math.max(0, packet.x)) * 65535), true);
  view.setUint16(6, Math.round(Math.min(1, Math.max(0, packet.y)) * 65535), true);
  return bytes;
}

/**
 * Whether `sequence` is newer than `last`: one to 32767 ahead of it, counting round past 65535.
 * Packets written without a response still arrive in order on one link, but a laptop that is busy
 * for a moment can be handed two at once, and the older must not pull the dot back. Half the
 * numbers ahead count as newer and half as older, so the count going round from 65535 to 0 is
 * still read the right way.
 */
export function newer(sequence: number, last: number): boolean {
  const ahead = (sequence - last + 65536) % 65536;
  return ahead >= 1 && ahead <= 32767;
}

/**
 * One phone's pointer: keeps the packets that are newer than the last acted on, and hides the dot
 * when nothing has come for 500 ms while it was showing. While the pointer is on the phone keeps
 * sending at least every 100 ms even when it is still, so silence means the phone has gone (out of
 * range, its screen locked), not that the presenter is holding it steady. The `off` sent then also
 * ends a line being drawn; the lines already drawn stay (view/pointer-layer.ts).
 */
export class PointerFilter {
  private last: number | undefined;
  private showing = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `pass` is given every packet to act on, and an `off` of its own after a silence. */
  constructor(private readonly pass: (at: PointerAt) => void) {}

  /** Takes one packet; says whether it was acted on. */
  take(packet: PointerPacket): boolean {
    // The first packet after connecting is always taken: there is nothing to compare it with.
    if (this.last !== undefined && !newer(packet.sequence, this.last)) return false;
    this.last = packet.sequence;
    const { kind, stroke, x, y } = packet;
    this.pass({ kind, stroke, x, y });
    // Every kind but off shows the dot: a lift ends a line and leaves the pointer on.
    this.showing = kind !== "off";
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.showing) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.showing = false;
        this.pass({ kind: "off", stroke: 0, x: 0, y: 0 });
      }, POINTER_SILENCE);
    }
    return true;
  }

  /** The phone has gone: hide its dot now if it was showing, and forget its count. */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.showing) this.pass({ kind: "off", stroke: 0, x: 0, y: 0 });
    this.showing = false;
    this.last = undefined;
  }
}
