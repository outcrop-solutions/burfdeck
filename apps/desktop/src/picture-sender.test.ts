// The picture sender, with stand-in phones in place of Bluetooth: each stand-in receives every
// chunk and State message, as BlueZ hands every notification to every phone subscribed, joins the
// chunks back into pictures as the phone app does, and acknowledges when the test says so.
import { describe, expect, it } from "vitest";
import { pictureChunk, PictureSender, WINDOW, type PicturesMessage } from "./picture-sender.js";
import { notificationRoom } from "./remote/framing.js";
import type { SlidePictures } from "./remote-pictures.js";

/** A JPEG stand-in for slide `slide`: `length` bytes that say which slide they are. */
const bytesOf = (slide: number, length: number): Uint8Array => Uint8Array.from({ length }, (_, at) => (slide * 7 + at) % 256);

/** A set of `slides` pictures of `length` bytes each, all drawn already. */
function picturesOf(slides: number, length = 1000, set = "set1"): SlidePictures & { stopped: boolean } {
  return {
    set,
    slides,
    width: 720,
    height: 405,
    stopped: false,
    picture: (slide) => Promise.resolve(bytesOf(slide, length)),
    stop() {
      this.stopped = true;
    },
  };
}

/** One stand-in phone: what it was sent, and the pictures it joined. */
class Phone {
  readonly states: PicturesMessage[] = [];
  /** Every chunk's header, in order: [slide, index, last]. */
  readonly headers: [number, number, boolean][] = [];
  readonly pictures = new Map<number, Uint8Array>();
  received = 0;
  private building: { slide: number; next: number; parts: Uint8Array[] } | undefined;

  constructor(
    readonly name: string,
    readonly mtu: number,
  ) {}

  state(message: PicturesMessage): void {
    this.states.push(message);
  }

  chunk(chunk: Uint8Array): void {
    this.received++;
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const slide = view.getUint16(0, true);
    const word = view.getUint16(2, true);
    const index = word & 0x7fff;
    const last = (word & 0x8000) !== 0;
    this.headers.push([slide, index, last]);
    // Never longer than BlueZ sends whole in one notification (remote/framing.ts, notificationRoom).
    expect(chunk.length).toBeLessThanOrEqual(notificationRoom(this.mtu));
    // Chunks before any `pictures` message are thrown away; so is a picture whose start was missed.
    if (this.states.length === 0) return;
    if (index === 0) this.building = { slide, next: 0, parts: [] };
    if (this.building === undefined || this.building.slide !== slide || this.building.next !== index) {
      this.building = undefined;
      return;
    }
    this.building.parts.push(chunk.subarray(4));
    this.building.next++;
    if (last) {
      const whole = new Uint8Array(this.building.parts.reduce((sum, part) => sum + part.length, 0));
      let at = 0;
      for (const part of this.building.parts) {
        whole.set(part, at);
        at += part.length;
      }
      this.pictures.set(slide, whole);
      this.building = undefined;
    }
  }

  /** The slides of each picture started, in the order they were started. */
  started(): number[] {
    return this.headers.filter(([, index]) => index === 0).map(([slide]) => slide);
  }
}

/** A sender with stand-in phones; `phones` receive everything sent while they are joined. */
function harness(): { sender: PictureSender; phones: Phone[]; join: (phone: Phone, have?: { set: string; have: [number, number][] }) => void; ackAll: (phone: Phone) => void; errors: [string, number][] } {
  const phones: Phone[] = [];
  const errors: [string, number][] = [];
  const sender = new PictureSender({
    sendState: (message) => {
      for (const phone of phones) phone.state(message);
    },
    sendChunk: (chunk) => {
      for (const phone of phones) phone.chunk(chunk);
    },
    onError: (error, slide) => errors.push([error.message, slide ?? 0]),
  });
  return {
    sender,
    phones,
    errors,
    join(phone, have) {
      phones.push(phone);
      sender.phoneJoined(phone.name, phone.mtu, have);
    },
    ackAll(phone) {
      sender.ack(phone.name, phone.received);
    },
  };
}

/**
 * Acknowledges everything for every phone until nothing more is sent. The stand-ins take each
 * chunk at once, so the sender has sent all it may as soon as a timer's turn comes.
 */
async function drain(sender: PictureSender, phones: Phone[], ack: (phone: Phone) => void): Promise<void> {
  for (let round = 0; round < 1000; round++) {
    await settle();
    const before = phones.map((phone) => phone.received);
    for (const phone of phones) ack(phone);
    await settle();
    if (phones.every((phone, at) => phone.received === before[at])) return sender.idle();
  }
  throw new Error("Never finished.");
}

/** Waits until the sender has sent all it may for now (the window is full, or it has nothing). */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("a chunk's header", () => {
  it("names the slide and the chunk, lowest byte first, with the top bit on the last chunk", () => {
    // docs/remote.md's example: slide 12, chunk 3, and its last chunk, number 97.
    expect([...pictureChunk(12, 3, false, Uint8Array.of(0xff, 0xd8))]).toEqual([0x0c, 0x00, 0x03, 0x00, 0xff, 0xd8]);
    expect([...pictureChunk(12, 97, true, Uint8Array.of(0xd9))]).toEqual([0x0c, 0x00, 0x61, 0x80, 0xd9]);
    expect([...pictureChunk(300, 0x7fff, true, new Uint8Array())]).toEqual([0x2c, 0x01, 0xff, 0xff]);
  });
});

describe("the picture sender", () => {
  it("says which set is coming first, then sends every picture whole, the slide on show and the next three before the rest", async () => {
    const { sender, phones, join, ackAll } = harness();
    const phone = new Phone("pixel", 109); // 100 bytes of picture a chunk: 109, less 5 for Bluetooth, less 4 for the header
    join(phone);
    sender.start(picturesOf(10), 5);
    await drain(sender, phones, ackAll);

    expect(phone.states).toEqual([{ type: "pictures", set: "set1", slides: 10, width: 720, height: 405, format: "jpeg" }]);
    expect(phone.started()).toEqual([5, 6, 7, 8, 1, 2, 3, 4, 9, 10]);
    // 1000 bytes in chunks of 100: ten chunks each, numbered 0 to 9, only the tenth marked last,
    // and never two pictures mixed.
    for (let picture = 0; picture < 10; picture++) {
      const chunks = phone.headers.slice(picture * 10, picture * 10 + 10);
      expect(chunks.map(([, index]) => index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(chunks.map(([, , last]) => last)).toEqual([false, false, false, false, false, false, false, false, false, true]);
      expect(new Set(chunks.map(([slide]) => slide)).size).toBe(1);
    }
    for (let slide = 1; slide <= 10; slide++) expect(phone.pictures.get(slide)).toEqual(bytesOf(slide, 1000));
  });

  it("sizes the chunks to the smallest link among the phones", async () => {
    const { sender, phones, join, ackAll } = harness();
    join(new Phone("big", 517));
    join(new Phone("small", 59)); // 50 bytes of picture a chunk
    sender.start(picturesOf(1, 120), 1);
    await drain(sender, phones, ackAll);
    expect(phones[0]?.headers).toEqual([
      [1, 0, false],
      [1, 1, false],
      [1, 2, true],
    ]);
    expect(phones[1]?.pictures.get(1)).toEqual(bytesOf(1, 120));
  });

  it("fits every chunk in one notification as BlueZ sends it: 508 bytes of picture at the MTU of 518 a Pixel reported", async () => {
    const { sender, phones, join, ackAll } = harness();
    join(new Phone("pixel", 518));
    sender.start(picturesOf(1, 17787), 1);
    await drain(sender, phones, ackAll);
    // 17,787 bytes, the size of the slide the Pixel received damaged: 35 chunks of 508, then 7.
    expect(phones[0]?.headers).toHaveLength(36);
    expect(phones[0]?.pictures.get(1)).toEqual(bytesOf(1, 17787));
  });

  it("sends the slide now on show and the few after it next when the presenter moves, after finishing the picture under way", async () => {
    const { sender, phones, join, ackAll } = harness();
    const phone = new Phone("pixel", 109);
    join(phone);
    sender.start(picturesOf(20), 1);
    // Let slide 1 and part of slide 2 through: 15 chunks, then the phone acknowledges them.
    await settle();
    expect(phone.received).toBe(WINDOW);
    sender.ack(phone.name, 15);
    await settle();
    sender.showing(14);
    await drain(sender, phones, ackAll);
    // Slides 1 to 4 had gone out before the move (48 + 15 chunks is the sixth chunk of slide 7):
    // slide 7 is finished, then 14 to 17, then the rest from the start.
    expect(phone.started()).toEqual([1, 2, 3, 4, 5, 6, 7, 14, 15, 16, 17, 8, 9, 10, 11, 12, 13, 18, 19, 20]);
    expect(phone.pictures.size).toBe(20);
  });

  it("never has more than 48 chunks unacknowledged", async () => {
    const { sender, join } = harness();
    const phone = new Phone("pixel", 109);
    join(phone);
    sender.start(picturesOf(20), 1);
    await settle();
    expect(phone.received).toBe(48);
    // The phone acknowledges 16: 16 more may go.
    sender.ack(phone.name, 16);
    await settle();
    expect(phone.received).toBe(64);
    // An acknowledgement never counts back, and one beyond what was sent counts as all of it.
    sender.ack(phone.name, 10);
    await settle();
    expect(phone.received).toBe(64);
    sender.ack(phone.name, 1000);
    await settle();
    expect(phone.received).toBe(112);
  });

  it("counts the window against the phone furthest behind", async () => {
    const { sender, join } = harness();
    const quick = new Phone("quick", 109);
    const slow = new Phone("slow", 109);
    join(quick);
    join(slow);
    sender.start(picturesOf(10), 1);
    await settle();
    expect(quick.received).toBe(48);
    sender.ack(quick.name, 48);
    await settle();
    // The quick phone has everything acknowledged, but the slow one has acknowledged nothing.
    expect(quick.received).toBe(48);
    sender.ack(slow.name, 32);
    await settle();
    expect(quick.received).toBe(80);
    // The slow phone leaves: only the quick one holds the sending back now.
    sender.phoneLeft(slow.name);
    sender.ack(quick.name, 80);
    await settle();
    expect(quick.received).toBe(100);
  });

  it("skips the slides a reconnecting phone has of the same set, and none of another set", async () => {
    const { sender, phones, join, ackAll } = harness();
    const pictures = picturesOf(8);
    sender.start(pictures, 1);
    const back = new Phone("back", 109);
    join(back, { set: "set1", have: [[1, 3], [5, 5], [7, 99]] });
    await drain(sender, phones, ackAll);
    expect(back.started()).toEqual([4, 6]);

    const { sender: other, phones: others, join: joinOther, ackAll: ackOther } = harness();
    other.start(picturesOf(3, 1000, "set2"), 1);
    const stale = new Phone("stale", 109);
    joinOther(stale, { set: "set1", have: [[1, 3]] });
    await drain(other, others, ackOther);
    expect(stale.started()).toEqual([1, 2, 3]);
  });

  it("sends nothing to a phone that has everything, and sends a picture again when asked", async () => {
    const { sender, phones, join, ackAll } = harness();
    sender.start(picturesOf(6), 1);
    const phone = new Phone("pixel", 109);
    join(phone, { set: "set1", have: [[1, 6]] });
    await drain(sender, phones, ackAll);
    expect(phone.states).toHaveLength(1);
    expect(phone.received).toBe(0);
    sender.pictureAgain(phone.name, 4);
    await drain(sender, phones, ackAll);
    expect(phone.started()).toEqual([4]);
  });

  it("puts a picture asked for again ahead of all but the slide on show", async () => {
    const { sender, phones, join, ackAll } = harness();
    const phone = new Phone("pixel", 109);
    join(phone);
    sender.start(picturesOf(12), 1);
    await settle(); // slides 1 to 4 whole, and most of 5
    sender.pictureAgain(phone.name, 2);
    sender.showing(9);
    await drain(sender, phones, ackAll);
    expect(phone.started()).toEqual([1, 2, 3, 4, 5, 9, 2, 10, 11, 12, 6, 7, 8]);
  });

  it("tells a phone that joins half way through a picture about the set once that picture ends, and sends it that picture later", async () => {
    const { sender, phones, join } = harness();
    const a = new Phone("a", 109);
    join(a);
    sender.start(picturesOf(3, 3000), 1); // 30 chunks a picture
    await settle(); // the window's 48 chunks: all of slide 1, and 18 of slide 2
    const b = new Phone("b", 109);
    join(b);
    sender.ack(a.name, 48);
    await settle();
    // b saw the rest of slide 2 before it was told of the set, so it threw those away; it is told
    // of the set after slide 2's last chunk, before slide 3's first.
    expect(b.states).toHaveLength(1);
    expect(b.headers[0]).toEqual([2, 18, false]);
    expect(b.pictures.has(2)).toBe(false);
    await drain(sender, phones, (phone) => sender.ack(phone.name, phone.received));
    // Then the slide on show and the rest, for b, which a receives too.
    expect(a.started()).toEqual([1, 2, 1, 2, 3]);
    expect([...b.pictures.keys()].sort()).toEqual([1, 2, 3]);
    expect(a.states).toHaveLength(2); // the same set, said again for b: a keeps what it has
  });

  it("starts a new set each time presenting starts, dropping the old one's picture under way", async () => {
    const { sender, phones, join, ackAll } = harness();
    const phone = new Phone("pixel", 109);
    join(phone);
    const old = picturesOf(5, 3000, "old");
    sender.start(old, 1);
    await settle(); // 48 chunks: slide 1, and 18 of slide 2
    sender.start(picturesOf(2, 1000, "new"), 2);
    expect(old.stopped).toBe(true);
    await drain(sender, phones, ackAll);
    expect(phone.states.map((state) => state.set)).toEqual(["old", "new"]);
    // After the new set's message, its slide 2 first, then slide 1.
    const fromNew = phone.headers.slice(48);
    expect(fromNew.filter(([, index]) => index === 0).map(([slide]) => slide)).toEqual([2, 1]);
  });

  it("holds everything back while paused, and carries on the picture where it stopped", async () => {
    const { sender, phones, join, ackAll } = harness();
    const phone = new Phone("pixel", 109);
    join(phone);
    sender.pause();
    sender.start(picturesOf(3), 1);
    await settle();
    expect(phone.states).toHaveLength(0);
    expect(phone.received).toBe(0);
    sender.resume();
    await settle();
    expect(phone.received).toBe(30);
    sender.pause();
    sender.ack(phone.name, 30);
    await settle();
    expect(phone.received).toBe(30);
    sender.resume();
    await drain(sender, phones, ackAll);
    expect(phone.pictures.size).toBe(3);
  });

  it("sends nothing when no phone is connected, or presenting has ended", async () => {
    const { sender, phones, join, ackAll } = harness();
    sender.start(picturesOf(3), 1);
    await settle();
    sender.stop();
    const phone = new Phone("pixel", 109);
    join(phone);
    await drain(sender, phones, ackAll);
    expect(phone.states).toHaveLength(0);
    expect(phone.received).toBe(0);
  });

  it("skips a picture that could not be drawn, and says why", async () => {
    const { sender, phones, join, ackAll, errors } = harness();
    const pictures = picturesOf(3);
    pictures.picture = (slide) => (slide === 2 ? Promise.reject(new Error("The measurer stopped.")) : Promise.resolve(bytesOf(slide, 1000)));
    const phone = new Phone("pixel", 109);
    join(phone);
    sender.start(pictures, 1);
    await drain(sender, phones, ackAll);
    expect(phone.started()).toEqual([1, 3]);
    expect(errors).toEqual([["The measurer stopped.", 2]]);
  });
});
