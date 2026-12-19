// Sends the slide pictures to the phones over Bluetooth, in chunks, as docs/remote.md, "Slide
// pictures", lays them out (issue 231). remote-pictures.ts makes the pictures.
//
// This file knows nothing of Bluetooth. It is handed two ways to send, one for a JSON message on
// the State characteristic and one for a chunk of bytes on the Pictures characteristic, and is
// told what the phones say (who connected, their acknowledgements, a picture asked for again).
// The Bluetooth service (issue 230) supplies the two and passes the phones' messages on; the
// tests supply stand-ins. So everything about the order, the chunks and the pace is tested here
// without a radio.
//
// The problem it solves. A 40-slide lecture is some 1.5 MB of pictures, and Bluetooth carries
// about 75 KB a second, so the whole deck takes 20 seconds or more. The presenter must not wait
// that long to see the slide on show, so that one goes first, then the next few, then the rest
// from the start; and when the presenter moves to a slide the phone does not have yet, it jumps
// the queue.
//
// Why it does not simply hand every chunk to BlueZ at once. BlueZ queues the notifications it is
// given and sends them as the radio allows; given chunks faster than the radio sends them, its
// queue fills and it drops them, and a state message (the slide changed) waits behind the whole
// queue. So the phone acknowledges as it receives (`ack`, every 16 chunks and at each picture's
// end), and at most `WINDOW` chunks are ever sent and not yet acknowledged. With several phones,
// BlueZ sends every notification to all of them, so the limit is counted against the phone
// furthest behind. The research check behind docs/remote.md used 16 and 48 and lost nothing.
//
// Two rules keep the phone's job simple. A picture once started is finished before another
// starts, so chunks of two pictures never mix (one takes well under a second). And the `pictures`
// message, which tells a phone which set is coming, how many slides and their size, goes out
// between pictures, never in the middle of one: a phone that connects while a picture is on its
// way is told about the set once that picture ends, and is sent that picture again later.
import { notificationRoom } from "./remote/framing.js";
import type { SlidePictures } from "./remote-pictures.js";
import { AHEAD } from "./remote-pictures.js";

/** The `pictures` message on State (docs/remote.md, "To the phone"). */
export interface PicturesMessage {
  type: "pictures";
  set: string;
  slides: number;
  width: number;
  height: number;
  format: "jpeg";
}

/** At most this many chunks sent and not yet acknowledged by the phone furthest behind. */
export const WINDOW = 48;

/** How long to wait before trying again after Bluetooth refused a chunk, in milliseconds. */
const RETRY = 1000;

/** Bytes of each chunk that are its header, before the JPEG's. */
const CHUNK_HEADER = 4;

/**
 * One chunk of a picture, as one notification on Pictures: a 4-byte header, then the JPEG's bytes.
 * The header is the slide's number (from 1), then the chunk's place in the picture (from 0) with
 * the top bit set on the picture's last chunk, both as 16-bit numbers lowest byte first.
 */
export function pictureChunk(slide: number, index: number, last: boolean, bytes: Uint8Array): Uint8Array {
  if (slide < 1 || slide > 0xffff) throw new Error(`Slide ${slide} cannot be named in a chunk's header.`);
  if (index < 0 || index > 0x7fff) throw new Error(`A picture of more than ${0x8000} chunks cannot be sent.`);
  const chunk = new Uint8Array(4 + bytes.length);
  const view = new DataView(chunk.buffer);
  view.setUint16(0, slide, true);
  view.setUint16(2, index | (last ? 0x8000 : 0), true);
  chunk.set(bytes, 4);
  return chunk;
}

/** What the sender is given to send with, and told about failures. */
export interface PictureSenderOptions {
  /** Sends a JSON message on State, to every phone. The Bluetooth service frames it. */
  sendState(message: PicturesMessage): void | Promise<void>;
  /**
   * Sends one chunk on Pictures, as one notification to every phone subscribed. The next chunk
   * waits until this one's promise settles. A failure leaves the picture unfinished, to be sent
   * again once anything changes (an acknowledgement, a phone, the slide).
   */
  sendChunk(chunk: Uint8Array): void | Promise<void>;
  /**
   * Told when a picture could not be drawn or sent (with its slide), or the `pictures` message
   * could not be sent (with none). A picture that could not be drawn is skipped.
   */
  onError?(error: Error, slide?: number): void;
}

/** What the sender knows of one phone's connection. */
interface Phone {
  /** The largest Bluetooth packet the link carries; chunks are sized to the smallest phone's. */
  mtu: number;
  /** Chunks sent since the phone joined, which its acknowledgements count against. */
  sent: number;
  /** The most chunks it has said it received. */
  acked: number;
  /** Whether it has been sent the current set's `pictures` message. */
  told: boolean;
  /** The current set's slides it has whole. */
  has: Set<number>;
}

/**
 * Sends one presentation's pictures to every phone connected, in the order the presenter needs
 * them, never flooding the link. One sender serves the whole laptop, as the Bluetooth service does.
 *
 * Phones are named by `connection`, whatever names one connection to the Bluetooth service (BlueZ's
 * path for the device does): a phone that reconnects joins again, with what it has.
 */
export class PictureSender {
  private readonly options: PictureSenderOptions;
  private readonly phones = new Map<string, Phone>();
  private pictures: SlidePictures | undefined;
  private onShow = 1;
  /** Slides a phone asked for again (`picture-again`), in the order asked, sent before the rest. */
  private again: number[] = [];
  /** Slides that could not be drawn in this set, so they are not tried again and again. */
  private failed = new Set<number>();
  private paused = false;
  private closed = false;

  // The sending runs as one loop, which sleeps when there is nothing it may send and is woken by
  // anything that could change that. `kicked` remembers a wake that came while the loop was busy,
  // so the loop looks again rather than sleeping through it. `busy` is true from a wake until the
  // loop sleeps again with nothing to do, which is what `idle()` waits for.
  private running = false;
  private kicked = false;
  private busy = false;
  private wake: (() => void) | undefined;
  private idlers: (() => void)[] = [];

  constructor(options: PictureSenderOptions) {
    this.options = options;
  }

  /**
   * Presenting has started (or a phone said hello during a presentation whose pictures were not
   * made yet): send `pictures`, a new set, from slide `onShow`. Any set before it is dropped, a
   * picture of it half sent included; the phone throws that away when the new set is announced.
   */
  start(pictures: SlidePictures, onShow: number): void {
    this.pictures?.stop();
    this.pictures = pictures;
    this.onShow = onShow;
    this.again = [];
    this.failed = new Set();
    for (const phone of this.phones.values()) {
      phone.told = false;
      phone.has = new Set();
    }
    this.kick();
  }

  /** Presenting has ended: nothing more is sent, and the pictures stop being drawn. */
  stop(): void {
    this.pictures?.stop();
    this.pictures = undefined;
    this.kick();
  }

  /** The slide on show changed, while presenting: it, and the few after it, go next. */
  showing(slide: number): void {
    this.onShow = slide;
    this.kick();
  }

  /**
   * A phone has said `hello` and been welcomed. `mtu` is its link's, from BlueZ. `pictures` is what
   * its hello said it has (docs/remote.md, `hello`): the slides of that set it has whole, as ranges
   * from and to, both included. They are not sent again if the set is the one being sent now.
   */
  phoneJoined(connection: string, mtu: number, pictures?: { set: string; have: [number, number][] }): void {
    const has = new Set<number>();
    if (pictures !== undefined && this.pictures !== undefined && pictures.set === this.pictures.set) {
      for (const [from, to] of pictures.have) for (let slide = Math.max(1, from); slide <= Math.min(to, this.pictures.slides); slide++) has.add(slide);
    }
    this.phones.set(connection, { mtu, sent: 0, acked: 0, told: false, has });
    this.kick();
  }

  /** A phone's connection closed: it no longer holds the sending back. */
  phoneLeft(connection: string): void {
    this.phones.delete(connection);
    this.kick();
  }

  /**
   * A phone's `ack`: how many chunks it has received on this connection, counting every picture.
   *
   * A phone counts from when it subscribed, and this sender from its `hello`, so the phone's count
   * can run ahead by the few chunks sent in between. That is never more than a window's worth, so
   * at worst the link carries that many extra chunks once; a count beyond what was sent is taken
   * as all of them.
   */
  ack(connection: string, chunks: number): void {
    const phone = this.phones.get(connection);
    if (phone === undefined) return;
    phone.acked = Math.max(phone.acked, Math.min(chunks, phone.sent));
    this.kick();
  }

  /** A phone's `picture-again`: its chunks of `slide` did not join up into a picture. */
  pictureAgain(connection: string, slide: number): void {
    this.phones.get(connection)?.has.delete(slide);
    this.failed.delete(slide);
    if (!this.again.includes(slide)) this.again.push(slide);
    this.kick();
  }

  /**
   * Holds every chunk and `pictures` message back, until `resume`: while burfdeck's window asks the
   * presenter whether to allow a new phone, nothing at all goes to any phone (docs/remote.md,
   * "Allowing a phone"), since BlueZ would send it to the new phone too. A picture paused half way
   * carries on from where it stopped.
   */
  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.kick();
  }

  /** Waits until there is nothing more to send for now (for the tests). */
  idle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => this.idlers.push(resolve));
  }

  /** Stops for good, when the Bluetooth service closes. */
  close(): void {
    this.closed = true;
    this.stop();
  }

  // --- The loop ---

  private kick(): void {
    this.busy = true;
    this.kicked = true;
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
    if (!this.running) {
      this.running = true;
      void this.run();
    }
  }

  /**
   * Sleeps until kicked, or not at all when kicked since it last slept. With `idle`, says first
   * that there is nothing to do.
   */
  private sleep(idle: boolean): Promise<void> {
    if (this.kicked) {
      this.kicked = false;
      return Promise.resolve();
    }
    const woken = new Promise<void>((resolve) => {
      this.wake = () => {
        this.kicked = false;
        resolve();
      };
    });
    if (idle) {
      this.busy = false;
      for (const resolve of this.idlers.splice(0)) resolve();
    }
    return woken;
  }

  /** The next slide some phone lacks: the one on show, those asked for again, the next few, the rest from the start. */
  private nextSlide(pictures: SlidePictures): number | undefined {
    const phones = [...this.phones.values()];
    const wanted = (slide: number): boolean => slide >= 1 && slide <= pictures.slides && !this.failed.has(slide) && phones.some((phone) => !phone.has.has(slide));
    const order = [this.onShow, ...this.again];
    for (let slide = this.onShow + 1; slide <= this.onShow + AHEAD; slide++) order.push(slide);
    for (let slide = 1; slide <= pictures.slides; slide++) order.push(slide);
    return order.find(wanted);
  }

  private async run(): Promise<void> {
    while (!this.closed) {
      const pictures = this.pictures;
      if (pictures === undefined || this.paused || this.phones.size === 0) {
        await this.sleep(true);
        continue;
      }
      if ([...this.phones.values()].some((phone) => !phone.told)) {
        // Every phone hears every State message, so one `pictures` tells them all; a phone that
        // had it already sees the same set name and keeps what it has.
        const told = [...this.phones.values()];
        try {
          await this.options.sendState({ type: "pictures", set: pictures.set, slides: pictures.slides, width: pictures.width, height: pictures.height, format: "jpeg" });
        } catch (error) {
          this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
          await this.retry();
          continue;
        }
        if (this.pictures === pictures) for (const phone of told) phone.told = true;
        continue;
      }
      const slide = this.nextSlide(pictures);
      if (slide === undefined) {
        await this.sleep(true);
        continue;
      }
      let jpeg: Uint8Array;
      try {
        jpeg = await pictures.picture(slide);
      } catch (error) {
        this.failed.add(slide);
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)), slide);
        continue;
      }
      if (this.pictures !== pictures) continue;
      if ((await this.send(pictures, slide, jpeg)) === "failed") await this.retry();
    }
    this.busy = false;
    for (const resolve of this.idlers.splice(0)) resolve();
  }

  /**
   * Waits after Bluetooth refused to send: a second, or less if anything changes. Not trying again
   * at once, since a link that refuses one notification usually refuses the next.
   */
  private async retry(): Promise<void> {
    setTimeout(() => this.kick(), RETRY).unref();
    await this.sleep(false);
  }

  /**
   * Sends one picture's chunks, pacing them by the acknowledgements. Credits the picture to the
   * phones that were told of its set before its first chunk and are still connected after its
   * last. Answers whether it was sent, stopped (every phone left, or another set started or
   * presenting ended), or failed (a chunk could not be sent, or the link is too small).
   */
  private async send(pictures: SlidePictures, slide: number, jpeg: Uint8Array): Promise<"sent" | "stopped" | "failed"> {
    const receiving = new Set([...this.phones.values()].filter((phone) => phone.told));
    let at = 0;
    for (let index = 0; at < jpeg.length || index === 0; index++) {
      // Wait for room in the window, and while paused.
      for (;;) {
        if (this.pictures !== pictures || this.phones.size === 0 || this.closed) return "stopped";
        const behind = Math.max(...[...this.phones.values()].map((phone) => phone.sent - phone.acked));
        if (!this.paused && behind < WINDOW) break;
        await this.sleep(false);
      }
      // Sized to the smallest link among the phones connected now. A phone joining half way may
      // make the chunks smaller from then on; the phone only joins them, so sizes may differ.
      //
      // Each chunk is one notification, so it must fit what BlueZ sends in one, which is less
      // than the MTU it reports with the phone's writes. Sized to that MTU less 3, as this was
      // first, every chunk reached a paired Pixel 2 bytes short and every picture was damaged;
      // notificationRoom in remote/framing.ts says where in BlueZ the 2 bytes went.
      const mtu = Math.min(...[...this.phones.values()].map((phone) => phone.mtu));
      const size = notificationRoom(mtu) - CHUNK_HEADER;
      if (size < 1) {
        this.options.onError?.(new Error(`A phone's Bluetooth link is too small to carry pictures (MTU ${mtu}).`), slide);
        return "failed";
      }
      const bytes = jpeg.subarray(at, at + size);
      const last = at + bytes.length >= jpeg.length;
      try {
        await this.options.sendChunk(pictureChunk(slide, index, last, bytes));
      } catch (error) {
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)), slide);
        return "failed";
      }
      for (const phone of this.phones.values()) phone.sent++;
      at += bytes.length;
      if (last) break;
    }
    for (const phone of receiving) if ([...this.phones.values()].includes(phone)) phone.has.add(slide);
    this.again = this.again.filter((again) => again !== slide);
    return "sent";
  }
}
