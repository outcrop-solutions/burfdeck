// The slide pictures reaching a phone through the remote's service: made when presenting starts,
// announced with `pictures`, sent in chunks the phone acknowledges, and held back while another
// phone is asked about. The pictures are drawn by a stand-in here; drawing them for real is tested
// in remote-pictures.test.ts and packages/server.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OpenDeck } from "../assistant.js";
import type { DrawnSlide } from "../remote-pictures.js";
import { remotePictures } from "./pictures.js";
import { RemoteService } from "./service.js";
import { StandInTransport, type StandInPhone } from "./stand-in.js";
import { TestDeck, TestPhones } from "./test-doubles.js";

const DECK: OpenDeck = { folder: "/decks/cells", server: "ws://127.0.0.1:7330/" };
const SLIDES = 3;
/** How long each picture is: 1,200 bytes unless a test says otherwise. */
let length = 1200;
/** Each picture is `length` bytes that start with its slide's number, so a joined picture shows which it is, and a lost byte shows. */
const jpegOf = (slide: number): Uint8Array => Uint8Array.from({ length }, (_, at) => (slide + at) % 256);

let transport: StandInTransport;
let phones: TestPhones;
let deck: TestDeck | undefined;
let service: RemoteService;
const drawn: number[] = [];
let opened = 0;
let closed = 0;

const settle = async (): Promise<void> => {
  for (let round = 0; round < 20; round++) await new Promise((done) => setTimeout(done, 0));
};

/** The pictures the phone has joined, by slide, from the chunks it received (docs/remote.md, "A chunk"). */
function joined(phone: StandInPhone): Map<number, Uint8Array> {
  const parts = new Map<number, Uint8Array[]>();
  const whole = new Map<number, Uint8Array>();
  for (const chunk of phone.pictures) {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const slide = view.getUint16(0, true);
    const header = view.getUint16(2, true);
    const list = parts.get(slide) ?? [];
    list[header & 0x7fff] = chunk.subarray(4);
    parts.set(slide, list);
    if ((header & 0x8000) !== 0) whole.set(slide, new Uint8Array(Buffer.concat(list)));
  }
  return whole;
}

beforeEach(async () => {
  transport = new StandInTransport();
  phones = new TestPhones();
  drawn.length = 0;
  length = 1200;
  opened = 0;
  closed = 0;
  service = new RemoteService({
    transport,
    phones,
    version: "0.3.0",
    link: (open) => (deck = new TestDeck(open, "Cell biology 1")),
    pictures: (channel) =>
      remotePictures(channel, {
        drawer: () => {
          opened++;
          return Promise.resolve({
            draw: (slide): Promise<DrawnSlide> => {
              drawn.push(slide);
              return Promise.resolve({ slides: SLIDES, width: 720, height: 405, jpeg: jpegOf(slide) });
            },
            close: () => {
              closed++;
            },
          });
        },
      }),
    refuseDelay: 10,
  });
  await service.use(DECK);
});

afterEach(async () => {
  await service.close();
});

const presenting = (on: boolean): void =>
  deck?.change({ type: "presenting", presenting: on, presenterView: on, blank: false, build: null, video: null, demo: null });

describe("slide pictures through the remote's service", () => {
  it("are made when presenting starts with a phone welcomed, announced, then sent from the slide on show", async () => {
    phones.allowedList.add("AA:BB:CC:DD:EE:01");
    const phone = transport.connect("AA:BB:CC:DD:EE:01", "Pixel 10 Pro", 517);
    phone.write({ type: "hello", protocol: 1, phone: "0000000000000001" });
    await settle();
    expect(opened).toBe(0);

    deck?.change({ type: "slide", slide: 2, slides: SLIDES, page: "middle", number: 2, title: "Middle", screen: 1, screens: 1, cues: "", notes: "", demos: [], videos: 0 });
    presenting(true);
    await settle();
    const announced = phone.read("pictures");
    expect(announced).toHaveLength(1);
    expect(announced[0]).toMatchObject({ slides: SLIDES, width: 720, height: 405, format: "jpeg" });
    // The slide on show was drawn first.
    expect(drawn[0]).toBe(2);
    // Three pictures of 1,200 bytes at 508 bytes a chunk: three chunks each, nine in all, well
    // inside the 48 the sender may have unacknowledged.
    const pictures = joined(phone);
    expect([...pictures.keys()].sort()).toEqual([1, 2, 3]);
    for (const [slide, jpeg] of pictures) expect(jpeg).toEqual(jpegOf(slide));
    expect(phone.pictures[0]?.[0]).toBe(2);
    phone.write({ type: "ack", chunks: 9 });

    presenting(false);
    await settle();
    expect(closed).toBe(1);
  });

  it("reach a paired phone whole though its writes report a larger MTU than its notifications carry", async () => {
    // What a Pixel 10 Pro showed once paired: BlueZ reported MTU 518 with its writes, but each
    // notification reached it cut to 513 bytes. The stand-in cuts them the same way. Sized by the
    // MTU less 3, as the chunks first were, every chunk lost its last 2 bytes and so did the
    // slide's 17,787-byte JPEG at every chunk's end.
    length = 17787;
    phones.allowedList.add("AA:BB:CC:DD:EE:01");
    const phone = transport.connect("AA:BB:CC:DD:EE:01", "Pixel 10 Pro", 518);
    expect(phone.write({ type: "hello", protocol: 1, phone: "0000000000000001" })).toBe("ok");
    await settle();
    presenting(true);
    for (let round = 0; round < 20 && joined(phone).size < SLIDES; round++) {
      await settle();
      phone.write({ type: "ack", chunks: phone.pictures.length });
    }
    const pictures = joined(phone);
    expect(pictures.size).toBe(SLIDES);
    for (const [slide, jpeg] of pictures) expect(jpeg).toEqual(jpegOf(slide));
    for (const chunk of phone.pictures) expect(chunk.length).toBeLessThanOrEqual(512);
  });

  it("are not made for a presentation with no phone, until one is welcomed", async () => {
    presenting(true);
    await settle();
    expect(opened).toBe(0);
    phones.allowedList.add("AA:BB:CC:DD:EE:01");
    const phone = transport.connect("AA:BB:CC:DD:EE:01", "Pixel 10 Pro", 517);
    phone.write({ type: "hello", protocol: 1, phone: "0000000000000001" });
    await settle();
    expect(opened).toBe(1);
    expect(joined(phone).size).toBe(SLIDES);
  });

  it("wait while another phone is asked about, and go on once the presenter answers", async () => {
    phones.allowedList.add("AA:BB:CC:DD:EE:01");
    const phone = transport.connect("AA:BB:CC:DD:EE:01", "Pixel 10 Pro", 517);
    phone.write({ type: "hello", protocol: 1, phone: "0000000000000001" });
    await settle();
    const stranger = transport.connect("AA:BB:CC:DD:EE:02", "Someone's phone", 517);
    stranger.write({ type: "hello", protocol: 1, phone: "0000000000000002" });
    await settle();
    presenting(true);
    await settle();
    expect(phone.pictures).toHaveLength(0);
    expect(phone.read("pictures")).toHaveLength(0);
    deck?.answerPhone("AA:BB:CC:DD:EE:02", false);
    await settle();
    expect(phone.read("pictures")).toHaveLength(1);
    expect(joined(phone).size).toBe(SLIDES);
  });
});
