// The phone remote's service, over the stand-in transport (stand-in.ts) and a stand-in deck: every
// message both ways, the question "Allow this phone?", and the pointer, without Bluetooth. What the
// deck's server does with the commands is tested against a real server in
// packages/server/src/remote.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenDeck } from "../assistant.js";
import type { LectureState } from "./contract.js";
import type { PictureChannel, PictureEvents } from "./picture-seam.js";
import { RemoteService } from "./service.js";
import { StandInTransport, type StandInPhone } from "./stand-in.js";
import { TestDeck, TestPhones } from "./test-doubles.js";

/** Records what the service tells the picture sender, and keeps its channel. */
class TestPictures implements PictureEvents {
  readonly events: unknown[] = [];
  constructor(readonly channel: PictureChannel) {}
  phoneJoined(phone: string, mtu: number, have?: unknown): void {
    this.events.push(["joined", phone, mtu, have]);
  }
  ack(phone: string, chunks: number): void {
    this.events.push(["ack", phone, chunks]);
  }
  pictureAgain(phone: string, slide: number): void {
    this.events.push(["again", phone, slide]);
  }
  phoneLeft(phone: string): void {
    this.events.push(["left", phone]);
  }
  lecture(part: LectureState): void {
    this.events.push(["lecture", part.type]);
  }
  pause(): void {
    this.events.push(["pause"]);
  }
  resume(): void {
    this.events.push(["resume"]);
  }
  close(): void {
    this.events.push(["close"]);
  }
}

const PIXEL = "4C:2E:5E:11:A0:3B";
const OTHER = "AA:BB:CC:DD:EE:01";
// What a Pixel 10 Pro showed pairing for the first time: it connected under a private address
// (random, its two highest bits 01) and was known by its identity address once paired.
const PRIVATE = "4C:CB:AD:B4:36:DD";
const IDENTITY = "04:C8:B0:D4:33:87";
/** How long the service holds a hello for a phone's address to settle, in these tests. */
const SETTLE_WAIT = 40;
const DECK: OpenDeck = { folder: "/decks/cells", server: "ws://127.0.0.1:7330/" };

let transport: StandInTransport;
let phones: TestPhones;
let decks: TestDeck[];
let pictures: TestPictures | undefined;
let service: RemoteService;

/** Lets the service's queued work run. */
const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index++) await Promise.resolve();
  await new Promise((done) => setTimeout(done, 0));
};

const hello = (phone: StandInPhone, id: string, extra: object = {}): void => {
  expect(phone.write({ type: "hello", protocol: 1, app: "0.3.0", phone: id, ...extra })).toBe("ok");
};

beforeEach(async () => {
  transport = new StandInTransport("jp-laptop");
  phones = new TestPhones();
  decks = [];
  pictures = undefined;
  service = new RemoteService({
    transport,
    phones,
    version: "0.3.0",
    link: (deck) => {
      const made = new TestDeck(deck, deck.folder === DECK.folder ? "Cell biology 1" : "Another deck");
      decks.push(made);
      return made;
    },
    pictures: (channel) => (pictures = new TestPictures(channel)),
    refuseDelay: 10,
    settleWait: SETTLE_WAIT,
  });
  await service.use(DECK);
});

afterEach(async () => {
  await service.close();
  vi.useRealTimers();
});

const deck = (): TestDeck => {
  const last = decks.at(-1);
  if (last === undefined) throw new Error("No deck was linked.");
  return last;
};

describe("offering the service", () => {
  it("is offered while a deck is open, and taken away with every phone's connection when none is", async () => {
    expect(transport.started).toBe(true);
    const phone = transport.connect(PIXEL, "Pixel 10 Pro");
    await service.use(undefined);
    expect(transport.started).toBe(false);
    expect(phone.connected).toBe(false);
    expect(deck().closed).toBe(true);
  });

  it("tells the windows when Bluetooth is off, and when it is on again", () => {
    transport.set({ bluetooth: "off", problem: "Bluetooth is turned off." });
    expect(deck().lastStatus).toEqual({ bluetooth: "off", problem: "Bluetooth is turned off.", phones: [] });
    transport.set({ bluetooth: "on" });
    expect(deck().lastStatus).toEqual({ bluetooth: "on", phones: [] });
  });
});

describe("allowing a phone", () => {
  it("welcomes a phone allowed before, and sends it everything in the contract's order", async () => {
    phones.allowedList.add(PIXEL);
    const phone = transport.connect(PIXEL, "Pixel 10 Pro");
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    expect(phone.states.map((message) => message.type)).toEqual(["welcome", "pointer-style", "deck", "slide", "presenting", "demo", "timing"]);
    expect(phone.states[0]).toEqual({ type: "welcome", phone: "9f3c1a7e5b2d4c80", protocol: 1, burfdeck: "0.3.0", computer: "jp-laptop" });
    // Before the deck's theme is known, burfdeck's defaults.
    expect(phone.read("pointer-style")[0]).toEqual({ type: "pointer-style", size: 0.5, trail: 300, colour: "red" });
    expect(phone.read("deck")[0]).toEqual({ type: "deck", title: "Cell biology 1" });
    expect(deck().lastStatus?.phones).toEqual([{ address: PIXEL, name: "Pixel 10 Pro", state: "allowed" }]);
  });

  it("asks about a new phone, holds everything back from every phone meanwhile, and welcomes it once allowed", async () => {
    phones.allowedList.add(OTHER);
    const other = transport.connect(OTHER, "Old phone");
    hello(other, "0000000000000001");
    await settle();
    const before = other.states.length;

    const phone = transport.connect(PIXEL, "Pixel 10 Pro");
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    expect(phone.states).toEqual([{ type: "access", phone: "9f3c1a7e5b2d4c80", state: "asking" }]);
    expect(deck().lastStatus?.asking).toEqual({ address: PIXEL, name: "Pixel 10 Pro" });

    // The slide changes while asking: nobody is told, since a notification reaches every phone.
    deck().change({ type: "presenting", presenting: true, presenterView: true, blank: true, build: null, video: null, demo: null });
    expect(other.states.length).toBe(before + 1); // only the access message, addressed to the new phone
    expect(pictures?.events).toContainEqual(["pause"]);
    await pictures?.channel.sendChunk(new Uint8Array([1, 0, 0, 0x80, 0xff]));
    expect(other.pictures).toHaveLength(0);
    // Nor may the waiting phone press anything.
    expect(phone.write({ type: "press", action: "blank" })).toBe("not-authorized");
    expect(deck().acted).toEqual([]);

    deck().answerPhone(PIXEL, true);
    await settle();
    expect(phones.allowedList.has(PIXEL)).toBe(true);
    expect(phone.read("welcome")).toHaveLength(1);
    // Everything held back is sent again, as it is now, to every phone.
    expect(phone.read("presenting").at(-1)).toMatchObject({ presenting: true, blank: true });
    expect(other.read("presenting").at(-1)).toMatchObject({ presenting: true, blank: true });
    expect(deck().lastStatus?.asking).toBeUndefined();
    expect(pictures?.events).toContainEqual(["resume"]);
    await pictures?.channel.sendChunk(new Uint8Array([1, 0, 0, 0x80, 0xff]));
    expect(other.pictures).toHaveLength(1);
  });

  it("refuses: says so, sends the phone away, and sends it away again on reconnecting until burfdeck closes", async () => {
    const phone = transport.connect(PIXEL, "Pixel 10 Pro");
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    deck().answerPhone(PIXEL, false);
    await settle();
    expect(phone.read("access").at(-1)).toEqual({ type: "access", phone: "9f3c1a7e5b2d4c80", state: "refused" });
    await new Promise((done) => setTimeout(done, 30));
    expect(phone.connected).toBe(false);
    expect(phones.allowedList.has(PIXEL)).toBe(false);

    const again = transport.connect(PIXEL, "Pixel 10 Pro");
    await settle();
    expect(again.connected).toBe(false);
  });

  it("refuses every write but hello from a phone not allowed, and drops its pointer", () => {
    const phone = transport.connect(PIXEL, "Pixel 10 Pro");
    expect(phone.write({ type: "go", move: "next" })).toBe("not-authorized");
    phone.point({ sequence: 1, kind: "point", stroke: 0, x: 0.5, y: 0.5 });
    expect(deck().pointers).toEqual([]);
    expect(deck().acted).toEqual([]);
  });

  it("stops holding back when the phone being asked about leaves", async () => {
    phones.allowedList.add(OTHER);
    const other = transport.connect(OTHER, "Old phone");
    hello(other, "0000000000000001");
    const phone = transport.connect(PIXEL, "Pixel 10 Pro");
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    transport.drop(phone);
    expect(deck().lastStatus?.asking).toBeUndefined();
    deck().change({ type: "deck", title: "Renamed" });
    expect(other.read("deck").at(-1)).toEqual({ type: "deck", title: "Renamed" });
  });

  it("tells a phone on another version of the contract which side to update", async () => {
    const old = transport.connect(PIXEL, "Pixel 10 Pro");
    hello(old, "0000000000000002", { protocol: 0 });
    await settle();
    expect(old.read("access")).toEqual([{ type: "access", phone: "0000000000000002", state: "update-phone", protocol: 1 }]);
    const newer = transport.connect(OTHER, "New phone");
    hello(newer, "0000000000000003", { protocol: 2 });
    await settle();
    expect(newer.read("access").at(-1)).toEqual({ type: "access", phone: "0000000000000003", state: "update-burfdeck", protocol: 1 });
    expect(deck().lastStatus?.asking).toBeUndefined();
  });

  it("reads a hello of many frames on the smallest link", async () => {
    phones.allowedList.add(PIXEL);
    const phone = transport.connect(PIXEL, "Pixel 10 Pro", 23);
    hello(phone, "9f3c1a7e5b2d4c80", { pictures: { set: "m4k2q9", have: [[1, 12], [15, 15]] } });
    expect(phone.answers.length).toBeGreaterThan(1);
    expect(phone.answers.every((answer) => answer === "ok")).toBe(true);
    await settle();
    expect(phone.read("welcome")).toHaveLength(1);
    expect(pictures?.events).toContainEqual(["joined", phone.link.id, 23, { set: "m4k2q9", have: [[1, 12], [15, 15]] }]);
    // What it is sent is framed for its MTU too.
    expect(transport.stateFrames.every((frame) => frame.length <= 20)).toBe(true);
  });
});

describe("a phone pairing for the first time", () => {
  it("is asked about and written down under its identity address, not the private one it connected under, and known on reconnecting", async () => {
    const phone = transport.connect(PRIVATE, "Pixel 10 Pro", 517, false);
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    // Pairing has not ended: nobody is asked yet, under an address the phone will not use again.
    expect(phone.states).toEqual([]);
    expect(deck().lastStatus?.asking).toBeUndefined();

    transport.pair(phone, IDENTITY);
    await settle();
    expect(phone.states).toEqual([{ type: "access", phone: "9f3c1a7e5b2d4c80", state: "asking" }]);
    expect(deck().lastStatus?.asking).toEqual({ address: IDENTITY, name: "Pixel 10 Pro" });
    deck().answerPhone(IDENTITY, true);
    await settle();
    expect([...phones.allowedList]).toEqual([IDENTITY]);
    expect(phone.read("welcome")).toHaveLength(1);

    // Next time, Linux recognises the phone's new private address from the key pairing gave it,
    // and BlueZ gives the identity address from the start: it is welcomed with no question.
    transport.drop(phone);
    const again = transport.connect(IDENTITY, "Pixel 10 Pro");
    hello(again, "9f3c1a7e5b2d4c80");
    await settle();
    expect(again.read("access")).toEqual([]);
    expect(again.read("welcome")).toHaveLength(1);
  });

  it("welcomes a phone allowed before once its identity address is known, with no question", async () => {
    phones.allowedList.add(IDENTITY);
    const phone = transport.connect(PRIVATE, "Pixel 10 Pro", 517, false);
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    expect(phone.states).toEqual([]);
    transport.pair(phone, IDENTITY);
    await settle();
    expect(phone.states.map((message) => message.type)).toEqual(["welcome", "pointer-style", "deck", "slide", "presenting", "demo", "timing"]);
  });

  it("goes ahead under the address it has when pairing gives no identity in time, and moves the line to the identity address if it comes later", async () => {
    const phone = transport.connect(PRIVATE, "Pixel 10 Pro", 517, false);
    hello(phone, "9f3c1a7e5b2d4c80");
    await new Promise((done) => setTimeout(done, SETTLE_WAIT * 2));
    await settle();
    expect(deck().lastStatus?.asking).toEqual({ address: PRIVATE, name: "Pixel 10 Pro" });
    deck().answerPhone(PRIVATE, true);
    await settle();
    expect([...phones.allowedList]).toEqual([PRIVATE]);

    transport.pair(phone, IDENTITY);
    await settle();
    expect([...phones.allowedList]).toEqual([IDENTITY]);
    expect(deck().lastStatus?.phones).toEqual([{ address: IDENTITY, name: "Pixel 10 Pro", state: "allowed" }]);
  });

  it("takes the answer to a question put under the private address, and writes down the identity address it has since", async () => {
    const phone = transport.connect(PRIVATE, "Pixel 10 Pro", 517, false);
    hello(phone, "9f3c1a7e5b2d4c80");
    await new Promise((done) => setTimeout(done, SETTLE_WAIT * 2));
    await settle();
    transport.pair(phone, IDENTITY);
    await settle();
    // The window may still show the question as it was first put.
    deck().answerPhone(PRIVATE, true);
    await settle();
    expect([...phones.allowedList]).toEqual([IDENTITY]);
    expect(phone.read("welcome")).toHaveLength(1);
  });

  it("asks nothing about a phone that leaves before pairing ends", async () => {
    const phone = transport.connect(PRIVATE, "Pixel 10 Pro", 517, false);
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    transport.drop(phone);
    await new Promise((done) => setTimeout(done, SETTLE_WAIT * 2));
    await settle();
    expect(deck().lastStatus?.asking).toBeUndefined();
    expect(transport.stateFrames).toEqual([]);
  });
});

describe("a welcomed phone", () => {
  let phone: StandInPhone;
  beforeEach(async () => {
    phones.allowedList.add(PIXEL);
    phone = transport.connect(PIXEL, "Pixel 10 Pro");
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
  });

  it("passes go, start, stop and press to the deck, in order", async () => {
    const commands = [
      { type: "go", move: "next" },
      { type: "go", move: "previous" },
      { type: "go", slide: 15 },
      { type: "start-presenting", slide: 4 },
      { type: "press", action: "demo-run-step" },
      { type: "stop-presenting" },
    ];
    for (const command of commands) expect(phone.write(command)).toBe("ok");
    await settle();
    expect(deck().acted).toEqual(commands);
  });

  it("sends a note when a command did nothing, and none when it did something", async () => {
    phone.write({ type: "go", move: "next" });
    await settle();
    expect(phone.read("note")).toEqual([]);
    deck().answer = "This is already the deck's last slide.";
    phone.write({ type: "go", move: "next" });
    await settle();
    expect(phone.read("note")).toEqual([{ type: "note", text: "This is already the deck's last slide." }]);
  });

  it("sends each part of the lecture as it changes", () => {
    deck().change({ type: "slide", slide: 2, slides: 3, page: "intro", number: 1, title: "Intro", screen: 2, screens: 2, cues: "- Ask", notes: "", demos: [], videos: 0 });
    deck().change({ type: "timing", timing: { sections: 4, section: "Part 2: Tools", index: 2, left: 312, late: 180 } });
    expect(phone.read("slide").at(-1)).toMatchObject({ slide: 2, screen: 2, cues: "- Ask" });
    expect(phone.read("timing").at(-1)).toEqual({ type: "timing", timing: { sections: 4, section: "Part 2: Tools", index: 2, left: 312, late: 180 } });
    expect(pictures?.events).toContainEqual(["lecture", "slide"]);
  });

  it("frames a long message so that every frame reaches a phone whose notifications carry less than its writes report", async () => {
    // A paired Pixel 10 Pro: its writes report MTU 518, and BlueZ cuts each notification to it
    // at 513 bytes (the stand-in does the same). Frames sized by the MTU less 3 lost 2 bytes each,
    // and a slide with long notes never read.
    const pixel = transport.connect(OTHER, "Pixel 10 Pro", 518);
    phones.allowedList.add(OTHER);
    hello(pixel, "0000000000000002");
    await settle();
    const notes = "Speaker notes, long enough to need several frames. ".repeat(80);
    deck().change({ type: "slide", slide: 2, slides: 3, page: "intro", number: 1, title: "Intro", screen: 1, screens: 1, cues: "", notes, demos: [], videos: 0 });
    expect(pixel.read("slide").at(-1)).toMatchObject({ slide: 2, notes });
    expect(phone.read("slide").at(-1)).toMatchObject({ slide: 2, notes });
  });

  it("follows the deck in the window used last, telling the phone the new deck first", async () => {
    await service.use({ folder: "/decks/other", server: "ws://127.0.0.1:7340/" });
    expect(decks[0]?.closed).toBe(true);
    const sent = phone.states.slice(-5).map((message) => message.type);
    expect(sent).toEqual(["deck", "slide", "presenting", "demo", "timing"]);
    expect(phone.read("deck").at(-1)).toEqual({ type: "deck", title: "Another deck" });
    // The new deck's windows are told how the remote stands.
    expect(deck().lastStatus?.phones).toHaveLength(1);
  });

  it("sets the pointer's look, brought into range, for the windows and every phone", async () => {
    const second = transport.connect(OTHER, "Tablet");
    phones.allowedList.add(OTHER);
    hello(second, "0000000000000009");
    await settle();
    phone.write({ type: "pointer-style", size: 3, trail: 5000, colour: "amber" });
    expect(deck().styles.at(-1)).toEqual({ size: 1, trail: 2000, colour: "amber" });
    expect(second.read("pointer-style").at(-1)).toEqual({ type: "pointer-style", size: 1, trail: 2000, colour: "amber" });
    phone.write({ type: "pointer-style", size: 0.2, colour: "mauve" });
    expect(deck().styles.at(-1)).toEqual({ size: 0.2, trail: 2000, colour: "amber" });
    // A phone welcomed later is sent the look set last, not the starting one.
    const third = transport.connect("AA:BB:CC:DD:EE:03", "Third");
    phones.allowedList.add("AA:BB:CC:DD:EE:03");
    hello(third, "0000000000000010");
    await settle();
    expect(third.read("pointer-style")[0]).toEqual({ type: "pointer-style", size: 0.2, trail: 2000, colour: "amber" });
  });

  it("starts the pointer's look from the deck's theme, follows the theme until a phone chooses, and keeps the choice on another deck", async () => {
    deck().themeLook({ size: 0.25, trail: 800, colour: "green" });
    expect(phone.read("pointer-style").at(-1)).toEqual({ type: "pointer-style", size: 0.25, trail: 800, colour: "green" });
    // The windows draw the theme's look themselves, so they are not told it.
    expect(deck().styles).toEqual([]);
    phone.write({ type: "pointer-style", colour: "white" });
    expect(deck().styles.at(-1)).toEqual({ size: 0.25, trail: 800, colour: "white" });
    // The theme edited after the phone chose: the phone's choice stands.
    deck().themeLook({ size: 1, trail: 0, colour: "amber" });
    expect(phone.read("pointer-style").at(-1)).toEqual({ type: "pointer-style", size: 0.25, trail: 800, colour: "white" });
    // Another deck's windows are told the choice, which they have never heard.
    await service.use({ folder: "/decks/other", server: "ws://127.0.0.1:7340/" });
    expect(decks.at(-1)?.styles).toEqual([{ size: 0.25, trail: 800, colour: "white" }]);
  });

  it("passes the pointer on at once, newest first, and hides it when the phone leaves", () => {
    phone.point({ sequence: 10, kind: "point", stroke: 0, x: 0.25, y: 0.5 });
    phone.point({ sequence: 9, kind: "point", stroke: 0, x: 0.9, y: 0.9 });
    phone.point({ sequence: 11, kind: "draw", stroke: 3, x: 0.3, y: 0.5 });
    expect(deck().pointers.map((at) => [at.kind, at.stroke, Math.round(at.x * 100)])).toEqual([
      ["point", 0, 25],
      ["draw", 3, 30],
    ]);
    transport.drop(phone);
    expect(deck().pointers.at(-1)?.kind).toBe("off");
    expect(pictures?.events).toContainEqual(["left", phone.link.id]);
  });

  it("passes ack and picture-again to the picture sender, and its chunks to every phone", async () => {
    phone.write({ type: "ack", chunks: 160 });
    phone.write({ type: "picture-again", slide: 7 });
    expect(pictures?.events).toContainEqual(["ack", phone.link.id, 160]);
    expect(pictures?.events).toContainEqual(["again", phone.link.id, 7]);
    expect(pictures?.events).toContainEqual(["joined", phone.link.id, 517, undefined]);
    expect(pictures?.channel.deck()).toEqual(DECK);
    await pictures?.channel.sendChunk(new Uint8Array([12, 0, 0x61, 0x80, 0xff]));
    expect(phone.pictures).toHaveLength(1);
    pictures?.channel.sendState({ type: "pictures", set: "m4k2q9", slides: 31, width: 720, height: 405, format: "jpeg" });
    expect(phone.read("pictures")).toHaveLength(1);
  });

  it("ignores a message of a type it does not know", () => {
    expect(phone.write({ type: "dance" })).toBe("ok");
    expect(phone.writeFrame(new Uint8Array([0x05, 0x7b]))).toBe("ok");
    expect(deck().acted).toEqual([]);
  });

  it("passes the phone's Clear on to the windows, as its own message rather than a key", () => {
    expect(phone.write({ type: "clear-drawing" })).toBe("ok");
    expect(deck().clears).toBe(1);
    expect(deck().acted).toEqual([]);
  });

  it("is welcomed afresh on saying hello again", async () => {
    const before = phone.read("welcome").length;
    hello(phone, "9f3c1a7e5b2d4c80");
    await settle();
    expect(phone.read("welcome")).toHaveLength(before + 1);
  });
});
