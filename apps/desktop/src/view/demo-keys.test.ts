// Which keys step a live demo and which scroll its terminal: a clicker's plain Page Down and Page
// Up must always step, and Shift with them must scroll back instead (issue 206).
import { describe, expect, it } from "vitest";
import { demoKey, scrollKey } from "./demo-keys.js";

/** A key press, as much of one as the two functions read. */
const press = (key: string, held: { shift?: boolean; ctrl?: boolean; alt?: boolean; code?: string } = {}): KeyboardEvent =>
  ({ key, code: held.code ?? "", shiftKey: held.shift === true, ctrlKey: held.ctrl === true, altKey: held.alt === true, metaKey: false }) as KeyboardEvent;

describe("a live demo's keys", () => {
  it("steps on plain Page Down and Page Up, as a clicker sends them, and never scrolls on them", () => {
    expect(demoKey(press("PageDown"))).toBe("next-step");
    expect(demoKey(press("PageUp"))).toBe("previous-step");
    expect(scrollKey(press("PageDown"))).toBeUndefined();
    expect(scrollKey(press("PageUp"))).toBeUndefined();
  });

  it("scrolls a screen on Shift Page Up and Shift Page Down, rather than stepping", () => {
    expect(demoKey(press("PageUp", { shift: true }))).toBeUndefined();
    expect(demoKey(press("PageDown", { shift: true }))).toBeUndefined();
    expect(scrollKey(press("PageUp", { shift: true }))).toEqual({ pages: -1 });
    expect(scrollKey(press("PageDown", { shift: true }))).toEqual({ pages: 1 });
  });

  it("scrolls a line on Shift ↑ and Shift ↓, and leaves the plain arrows to the shell", () => {
    expect(scrollKey(press("ArrowUp", { shift: true }))).toEqual({ lines: -1 });
    expect(scrollKey(press("ArrowDown", { shift: true }))).toEqual({ lines: 1 });
    expect(scrollKey(press("ArrowUp"))).toBeUndefined();
    expect(demoKey(press("ArrowUp", { shift: true }))).toBeUndefined();
  });

  it("leaves Ctrl Shift and Alt Shift with the arrows to the shell", () => {
    expect(scrollKey(press("ArrowUp", { shift: true, ctrl: true }))).toBeUndefined();
    expect(scrollKey(press("ArrowDown", { shift: true, alt: true }))).toBeUndefined();
  });

  it("still goes back to the slide on Ctrl ], and to the browser on Ctrl Shift B", () => {
    expect(demoKey(press("]", { ctrl: true, code: "BracketRight" }))).toBe("back");
    expect(demoKey(press("B", { ctrl: true, shift: true, code: "KeyB" }))).toBe("show-browser");
  });
});
