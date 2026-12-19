// The remote's JSON framing (docs/remote.md, "How a JSON message is written"), checked against the
// contract's own examples, so the phone app and burfdeck read the same bytes the same way.
import { describe, expect, it } from "vitest";
import { FrameReader, MessageNumbers, frames, notificationFrames, notificationRoom } from "./framing.js";

const bytes = (frame: Uint8Array): number[] => [...frame];

describe("frames", () => {
  it("writes the contract's one-frame example: header 0x05, then the text", () => {
    const [frame, ...rest] = frames({ type: "press", action: "blank" }, 5, 517);
    expect(rest).toHaveLength(0);
    expect(bytes(frame ?? new Uint8Array()).slice(0, 8)).toEqual([0x05, 0x7b, 0x22, 0x74, 0x79, 0x70, 0x65, 0x22]);
  });

  it("splits the contract's 1,200-byte slide message at MTU 517 into 511, 511 and 178 bytes, headed 0x86, 0x86, 0x06", () => {
    // A message whose JSON is exactly 1,200 bytes long.
    const padding = 1200 - JSON.stringify({ type: "slide", notes: "" }).length;
    const message = { type: "slide", notes: "x".repeat(padding) };
    expect(JSON.stringify(message)).toHaveLength(1200);
    const written = notificationFrames(message, 6, 517);
    expect(written.map((frame) => frame.length - 1)).toEqual([511, 511, 178]);
    expect(written.map((frame) => frame[0])).toEqual([0x86, 0x86, 0x06]);
  });

  it("fills a write to the MTU less 3, as the phone does: 513 bytes of text at MTU 517", () => {
    const written = frames({ type: "hello", padding: "x".repeat(1000) }, 0, 517);
    expect(written[0]).toHaveLength(514);
  });

  it("fits every frame in the smallest link, MTU 23: 19 bytes of text each", () => {
    const written = frames({ type: "note", text: "There is no demo on this slide." }, 0, 23);
    expect(written.length).toBeGreaterThan(1);
    for (const frame of written) expect(frame.length).toBeLessThanOrEqual(20);
  });

  it("never makes a notification longer than BlueZ sends whole: the MTU less 5, and never over 512", () => {
    // What a paired Pixel 10 Pro reported: writes said 518, and each notification sized to 518
    // less 3 arrived 2 bytes short.
    expect(notificationRoom(518)).toBe(512);
    expect(notificationRoom(517)).toBe(512);
    expect(notificationRoom(247)).toBe(242);
    expect(notificationRoom(23)).toBe(18);
    const notes = "y".repeat(5000);
    for (const mtu of [23, 185, 247, 517, 518]) {
      for (const frame of notificationFrames({ type: "slide", notes }, 1, mtu)) expect(frame.length).toBeLessThanOrEqual(Math.min(mtu - 5, 512));
    }
  });

  it("numbers messages 0 to 127 and round to 0 again, from 0 on a new connection", () => {
    const numbers = new MessageNumbers();
    const taken = Array.from({ length: 130 }, () => numbers.take());
    expect(taken.slice(0, 3)).toEqual([0, 1, 2]);
    expect(taken.slice(126, 130)).toEqual([126, 127, 0, 1]);
    numbers.reset();
    expect(numbers.take()).toBe(0);
  });
});

describe("FrameReader", () => {
  it("reads a message of one frame", () => {
    const reader = new FrameReader();
    const [frame] = frames({ type: "go", move: "next" }, 0, 517);
    expect(reader.receive(frame ?? new Uint8Array())).toEqual({ kind: "message", message: { type: "go", move: "next" } });
  });

  it("joins a message of several frames, including a letter cut in two between frames", () => {
    const reader = new FrameReader();
    // At MTU 23 each frame holds 19 bytes; "→" is three bytes, so somewhere a frame ends inside one.
    const notes = "Water → the side with more dissolved in it. Égalité. ".repeat(8);
    const written = frames({ type: "slide", notes }, 3, 23);
    const got = written.map((frame) => reader.receive(frame));
    expect(got.slice(0, -1).every((each) => each.kind === "partial")).toBe(true);
    expect(got.at(-1)).toEqual({ kind: "message", message: { type: "slide", notes } });
  });

  it("throws away a message cut short when the next one starts, and reads the next", () => {
    const reader = new FrameReader();
    const first = frames({ type: "slide", notes: "y".repeat(100) }, 7, 23);
    const second = frames({ type: "go", move: "previous" }, 8, 517);
    // Only the first two frames of message 7 arrive.
    reader.receive(first[0] ?? new Uint8Array());
    reader.receive(first[1] ?? new Uint8Array());
    expect(reader.building).toBe(true);
    expect(reader.receive(second[0] ?? new Uint8Array())).toEqual({ kind: "message", message: { type: "go", move: "previous" } });
    expect(reader.dropped).toBe(1);
    expect(reader.building).toBe(false);
  });

  it("says a message that is not JSON is broken, and reads the next one", () => {
    const reader = new FrameReader();
    expect(reader.receive(new Uint8Array([0x01, 0x7b, 0x7b]))).toMatchObject({ kind: "broken" });
    expect(reader.receive(new Uint8Array([0x00]))).toMatchObject({ kind: "broken" });
    expect(reader.receive(new Uint8Array())).toMatchObject({ kind: "broken" });
    const [frame] = frames({ type: "clear-drawing" }, 2, 517);
    expect(reader.receive(frame ?? new Uint8Array())).toEqual({ kind: "message", message: { type: "clear-drawing" } });
  });
});
