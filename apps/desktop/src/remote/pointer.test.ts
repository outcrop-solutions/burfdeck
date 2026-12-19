// The pointer's 8-byte packets and the rule for packets arriving late (docs/remote.md, "The
// pointer and drawing"), and the pointer's look as a phone sets it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { POINTER_SILENCE, type PointerAt } from "../protocol.js";
import { pointerStyleFrom, STARTING_POINTER_STYLE } from "./contract.js";
import { newer, PointerFilter, readPointer, writePointer } from "./pointer.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("pointer packets", () => {
  it("reads the contract's example: packet 513, pointing 25% across and halfway down", () => {
    const packet = readPointer(new Uint8Array([0x01, 0x02, 0x01, 0x00, 0x00, 0x40, 0x00, 0x80]));
    expect(packet).toMatchObject({ sequence: 513, kind: "point", stroke: 0 });
    expect(packet?.x).toBeCloseTo(16384 / 65535, 6);
    expect(packet?.y).toBeCloseTo(32768 / 65535, 6);
  });

  it("writes what it reads", () => {
    const bytes = writePointer({ sequence: 65535, kind: "draw", stroke: 7, x: 1, y: 0 });
    expect([...bytes]).toEqual([0xff, 0xff, 0x02, 0x07, 0xff, 0xff, 0x00, 0x00]);
    expect(readPointer(bytes)).toEqual({ sequence: 65535, kind: "draw", stroke: 7, x: 1, y: 0 });
  });

  it("refuses a packet of the wrong length or an unknown kind", () => {
    expect(readPointer(new Uint8Array(7))).toBeUndefined();
    expect(readPointer(new Uint8Array([0, 0, 4, 0, 0, 0, 0, 0]))).toBeUndefined();
  });
});

describe("newer", () => {
  it("is one to 32767 ahead, counting round past 65535", () => {
    expect(newer(11, 10)).toBe(true);
    expect(newer(10, 10)).toBe(false);
    expect(newer(9, 10)).toBe(false);
    expect(newer(0, 65535)).toBe(true);
    expect(newer(65535, 0)).toBe(false);
    expect(newer(10 + 32767, 10)).toBe(true);
    expect(newer(10 + 32768, 10)).toBe(false);
  });
});

describe("PointerFilter", () => {
  it("takes the first packet, then only newer ones", () => {
    const passed: PointerAt[] = [];
    const filter = new PointerFilter((at) => passed.push(at));
    expect(filter.take({ sequence: 40000, kind: "point", stroke: 0, x: 0.5, y: 0.5 })).toBe(true);
    expect(filter.take({ sequence: 39999, kind: "point", stroke: 0, x: 0.1, y: 0.1 })).toBe(false);
    expect(filter.take({ sequence: 40001, kind: "point", stroke: 0, x: 0.6, y: 0.5 })).toBe(true);
    expect(passed.map((at) => at.x)).toEqual([0.5, 0.6]);
    filter.stop();
  });

  it("hides the dot after 500 ms with no packet, and not before", () => {
    vi.useFakeTimers();
    const passed: PointerAt[] = [];
    const filter = new PointerFilter((at) => passed.push(at));
    filter.take({ sequence: 1, kind: "point", stroke: 0, x: 0.3, y: 0.3 });
    vi.advanceTimersByTime(POINTER_SILENCE - 1);
    filter.take({ sequence: 2, kind: "point", stroke: 0, x: 0.3, y: 0.3 });
    vi.advanceTimersByTime(POINTER_SILENCE - 1);
    expect(passed.map((at) => at.kind)).toEqual(["point", "point"]);
    vi.advanceTimersByTime(1);
    expect(passed.map((at) => at.kind)).toEqual(["point", "point", "off"]);
  });

  it("ends a line the phone stopped drawing mid-way, and still hides the dot after a lift", () => {
    vi.useFakeTimers();
    const passed: PointerAt[] = [];
    const filter = new PointerFilter((at) => passed.push(at));
    filter.take({ sequence: 1, kind: "draw", stroke: 4, x: 0.3, y: 0.3 });
    // A gap shorter than the silence passes nothing of its own: the line goes on when the pen does.
    vi.advanceTimersByTime(POINTER_SILENCE - 100);
    filter.take({ sequence: 2, kind: "draw", stroke: 4, x: 0.4, y: 0.3 });
    vi.advanceTimersByTime(POINTER_SILENCE);
    expect(passed.map((at) => at.kind)).toEqual(["draw", "draw", "off"]);
    filter.take({ sequence: 3, kind: "lift", stroke: 4, x: 0.5, y: 0.3 });
    vi.advanceTimersByTime(POINTER_SILENCE);
    expect(passed.map((at) => at.kind)).toEqual(["draw", "draw", "off", "lift", "off"]);
  });

  it("needs no hiding once the phone turned the pointer off itself", () => {
    vi.useFakeTimers();
    const passed: PointerAt[] = [];
    const filter = new PointerFilter((at) => passed.push(at));
    filter.take({ sequence: 1, kind: "point", stroke: 0, x: 0.3, y: 0.3 });
    filter.take({ sequence: 2, kind: "off", stroke: 0, x: 0, y: 0 });
    vi.advanceTimersByTime(POINTER_SILENCE * 2);
    expect(passed.map((at) => at.kind)).toEqual(["point", "off"]);
  });

  it("hides the dot of a phone that has gone, and takes its next first packet whatever its number", () => {
    const passed: PointerAt[] = [];
    const filter = new PointerFilter((at) => passed.push(at));
    filter.take({ sequence: 500, kind: "point", stroke: 0, x: 0.3, y: 0.3 });
    filter.stop();
    expect(passed.at(-1)?.kind).toBe("off");
    expect(filter.take({ sequence: 3, kind: "point", stroke: 0, x: 0.2, y: 0.2 })).toBe(true);
    filter.stop();
  });
});

describe("pointerStyleFrom", () => {
  it("brings a size or trail out of range into it", () => {
    expect(pointerStyleFrom({ size: 4, trail: -20, colour: "red" }, STARTING_POINTER_STYLE)).toEqual({ size: 1, trail: 0, colour: "red" });
    expect(pointerStyleFrom({ size: -1, trail: 99999, colour: "white" }, STARTING_POINTER_STYLE)).toEqual({ size: 0, trail: 2000, colour: "white" });
  });

  it("leaves the colour as it was for one it does not know, and any field left out", () => {
    const now = { size: 0.7, trail: 150, colour: "green" as const };
    expect(pointerStyleFrom({ colour: "purple" }, now)).toEqual(now);
    expect(pointerStyleFrom({ size: "big" }, now)).toEqual(now);
    expect(pointerStyleFrom({ trail: 300.4 }, now)).toEqual({ ...now, trail: 300 });
  });
});
