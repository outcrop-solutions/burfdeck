// The phone remote's slide pictures (issue 231), drawn by the real measurer through the server, as
// the app's main process will ask for them: a picture for every screen of the deck, spilled
// screens included, then sent through the picture sender to a stand-in phone.
//
// The deck is a copy of the spill-test deck with the sample project's layouts and theme, so its
// pages spill as they do in the app, and the paper set exists to ask for.
import { startMeasurer, type Measurer } from "@burfdeck/desktop";
import { PictureSender } from "@burfdeck/desktop/picture-sender";
import type { ServerMessage } from "@burfdeck/desktop/protocol";
import { drawFromServer, makeSlidePictures } from "@burfdeck/desktop/remote-pictures";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Server } from "./server.js";
import { Client } from "./test-client.js";

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

let measurer: Measurer | undefined;
let server: Server | undefined;
let project = "";
const open: Client[] = [];

beforeAll(async () => {
  measurer = await startMeasurer();
  project = await mkdtemp(join(tmpdir(), "burfdeck-remote-"));
  for (const part of ["layouts", "themes", "spill-tests"]) await cp(join(EXAMPLES, part), join(project, part), { recursive: true });
  server = await startServer({ deck: join(project, "spill-tests"), port: 0, measurer });
}, 120_000);

afterAll(async () => {
  for (const client of open) client.close();
  await server?.close();
  await measurer?.close();
  await rm(project, { recursive: true, force: true });
});

const connect = async (): Promise<Client> => {
  if (server === undefined) throw new Error("No server.");
  const client = await Client.connect(server.url);
  open.push(client);
  return client;
};

const answerTo =
  (id: number) =>
  (message: ServerMessage): message is Extract<ServerMessage, { type: "remote-picture" | "error" }> =>
    (message.type === "remote-picture" || message.type === "error") && message.id === id;

/** A JPEG's width and height, from its frame header. */
function jpegSize(jpeg: Buffer): [number, number] {
  expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8]);
  for (let at = 2; at < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) {
    const marker = jpeg[at + 1] ?? 0;
    if (marker === 0xc0 || marker === 0xc2) return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
  }
  throw new Error("No frame header.");
}

describe("the phone remote's pictures", () => {
  it("draws every slide of the deck, a spilled page's later screens included, 720 pixels wide", async () => {
    const client = await connect();
    // How many screens each page has on slides, from the fit report check_deck gives.
    client.send({ type: "report", id: 1 });
    const report = await client.next((message): message is Extract<ServerMessage, { type: "report" }> => message.type === "report" && message.id === 1, 0, 60_000);
    const screens = report.pages.reduce((sum, page) => sum + page.screens, 0);
    expect(report.pages.some((page) => page.screens > 1)).toBe(true);

    const pictures: Buffer[] = [];
    for (let slide = 1; slide <= screens; slide++) {
      client.send({ type: "remote-picture", id: 100 + slide, slide });
      const answer = await client.next(answerTo(100 + slide), 0, 30_000);
      if (answer.type === "error") throw new Error(answer.message);
      expect(answer).toMatchObject({ slide, slides: screens, layoutSet: "presentation", width: 720, height: 405 });
      const jpeg = Buffer.from(answer.jpeg, "base64");
      expect(jpegSize(jpeg)).toEqual([720, 405]);
      // Not blank: an empty slide compresses to a few kilobytes.
      expect(jpeg.length).toBeGreaterThan(8_000);
      pictures.push(jpeg);
    }
    // Every slide is a picture of its own, a spilled page's second screen not a copy of its first.
    expect(new Set(pictures.map((picture) => picture.toString("base64"))).size).toBe(screens);

    client.send({ type: "remote-picture", id: 99, slide: screens + 1 });
    expect(await client.next(answerTo(99), 0, 30_000)).toMatchObject({ type: "error", message: `The deck has ${screens} slides in the presentation layout set; there is no slide ${screens + 1}.` });
  }, 120_000);

  it("draws another layout set when asked, at its own height for 720 pixels wide", async () => {
    const client = await connect();
    client.send({ type: "remote-picture", id: 1, slide: 1, layoutSet: "paper" });
    const answer = await client.next(answerTo(1), 0, 30_000);
    if (answer.type === "error") throw new Error(answer.message);
    // An A4 page, 794 by 1123, drawn 720 wide.
    expect(answer.width).toBe(720);
    expect(Math.abs(answer.height - (1123 * 720) / 794)).toBeLessThan(1);
    expect(jpegSize(Buffer.from(answer.jpeg, "base64"))).toEqual([answer.width, answer.height]);
  }, 60_000);

  it("reaches a phone whole, from the slide on show, through the app's way of asking and the sender", async () => {
    if (server === undefined) throw new Error("No server.");
    const drawer = await drawFromServer(server.url);
    try {
      const pictures = await makeSlidePictures(drawer.draw, 3);
      expect(pictures.set).toMatch(/^[a-z0-9]{8}$/);

      // A stand-in phone at the MTU the research phone was granted: it joins the chunks back into
      // pictures, and acknowledges every 16 and at each picture's end, as the phone app does.
      const received = new Map<number, Buffer>();
      const order: number[] = [];
      let parts: Buffer[] = [];
      let count = 0;
      let told: unknown;
      const sender: PictureSender = new PictureSender({
        sendState: (message) => {
          told = message;
        },
        sendChunk: (chunk) => {
          const bytes = Buffer.from(chunk);
          count++;
          const slide = bytes.readUInt16LE(0);
          const word = bytes.readUInt16LE(2);
          if ((word & 0x7fff) === 0) {
            parts = [];
            order.push(slide);
          }
          parts.push(bytes.subarray(4));
          expect(bytes.length).toBeLessThanOrEqual(514);
          const last = (word & 0x8000) !== 0;
          if (last) received.set(slide, Buffer.concat(parts));
          if (last || count % 16 === 0) queueMicrotask(() => sender.ack("pixel", count));
        },
      });
      sender.phoneJoined("pixel", 517);
      sender.start(pictures, 3);
      for (let wait = 0; received.size < pictures.slides && wait < 600; wait++) await new Promise((resolve) => setTimeout(resolve, 100));
      await sender.idle();
      sender.close();

      expect(told).toEqual({ type: "pictures", set: pictures.set, slides: pictures.slides, width: 720, height: 405, format: "jpeg" });
      expect(order.slice(0, 4)).toEqual([3, 4, 5, 6]);
      expect([...received.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: pictures.slides }, (_, at) => at + 1));
      for (const [slide, jpeg] of received) expect(jpeg.equals(Buffer.from(await pictures.picture(slide)))).toBe(true);
    } finally {
      drawer.close();
    }
  }, 120_000);
});
