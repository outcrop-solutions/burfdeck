// Where the slide pictures plug into the phone remote (docs/remote.md, "Slide pictures").
//
// Making the pictures, choosing their order and keeping the link from flooding are their own piece
// of work (issue 231: picture-sender.ts and remote-pictures.ts), built beside this one. What the
// remote's service gives that work is here: a channel to send on, and the events it needs, so the
// two meet at one small, named place and neither has to know how the other is built. The names
// follow picture-sender.ts's PictureSender, so wiring it in is a few lines (pictures.ts).
//
// The service owns the Bluetooth side: which phones are welcomed, each link's MTU, and when nothing
// may be sent at all. A picture chunk is a notification on Pictures, and BlueZ sends every
// notification to every phone subscribed, so while a phone waits for the presenter's answer to
// "Allow this phone?" no chunk may go, exactly as no State message may: the service says `pause()`
// then, and `resume()` once the presenter has answered.
import type { OpenDeck } from "../assistant.js";
import type { HelloPictures, LectureState, PicturesState } from "./contract.js";

/** What the picture sender is given to send with: the shape of picture-sender.ts's options. */
export interface PictureChannel {
  /**
   * Sends the `pictures` State message, before a set's first chunk. Like every State message it is
   * dropped while a phone is asked about, or while no phone is welcomed; the sender is paused then.
   */
  sendState(message: PicturesState): void;
  /**
   * Sends one chunk, header included, as a notification on Pictures, to every phone subscribed.
   * Resolves once the chunk has been handed to BlueZ, so the next is not piled on top of it; the
   * flow is held back by the phones' `ack`s, not by this. A chunk sent while paused is dropped.
   */
  sendChunk(chunk: Uint8Array): Promise<void>;
  /** The deck the phones are driving, with the address of its server, to ask it for pictures; undefined when none is open. */
  deck(): OpenDeck | undefined;
}

/**
 * What the service tells the picture sender. Each phone is named by its connection, which is what
 * the contract's `ack` counts against: chunks received on this connection.
 */
export interface PictureEvents {
  /** A phone was welcomed after `hello`: its link's MTU, which its chunks must fit, and the pictures it says it has. */
  phoneJoined(connection: string, mtu: number, pictures?: HelloPictures): void;
  /** A phone's link went down. */
  phoneLeft(connection: string): void;
  /** A phone's `ack`: how many chunks it has received on this connection. */
  ack(connection: string, chunks: number): void;
  /** A phone's `picture-again`: one slide's picture did not join up. */
  pictureAgain(connection: string, slide: number): void;
  /** A phone is being asked about: send nothing until `resume`. */
  pause(): void;
  /** The presenter has answered: sending may go on. */
  resume(): void;
  /**
   * A part of the lecture changed: `presenting` (presenting started, so pictures are to be made, or
   * stopped), `slide` (the slide on show, which goes first), or `deck` (the phones now drive
   * another deck). The sender's start, stop and showing follow from these.
   */
  lecture(part: LectureState): void;
  /** The service stops: no more sending. */
  close(): void;
}

/** Makes the picture sender, given its channel. */
export type PictureSenderMaker = (channel: PictureChannel) => PictureEvents;
