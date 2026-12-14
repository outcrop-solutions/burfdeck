// Which screen each presenting window goes on (issue 161), with screens made up by hand. The
// setups are the ones an author meets: a laptop and a monitor, set up either way round, with the
// burfdeck window on either; two monitors; one screen.
import { describe, expect, it } from "vitest";
import { type Display, displayOf, placePresenting } from "./displays.js";
import { presentingArgs, presentingPlatform } from "./measure.js";

// A laptop's panel and a monitor to its right, as a desktop would lay them out.
const laptop: Display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1200 }, internal: true };
const monitor: Display = { id: 2, bounds: { x: 1920, y: 0, width: 3840, height: 1080 }, internal: false };
/** The screen as the burfdeck window's page sees it: its usable corner (below a top panel) and size. */
const seenOn = (display: Display) => ({ x: display.bounds.x, y: display.bounds.y + 32, width: display.bounds.width, height: display.bounds.height });
const ids = ({ audience, presenter }: { audience: Display; presenter?: Display }) => ({ audience: audience.id, presenter: presenter?.id });

describe("placePresenting", () => {
  it("puts the presenter view where the burfdeck window is, and the audience on the other screen", () => {
    // The report: the laptop primary and the window on it; then the monitor primary.
    expect(ids(placePresenting([laptop, monitor], laptop.id, { from: seenOn(laptop) }))).toEqual({ audience: 2, presenter: 1 });
    expect(ids(placePresenting([laptop, monitor], monitor.id, { from: seenOn(laptop) }))).toEqual({ audience: 2, presenter: 1 });
    // The window moved to the monitor: the presenter view follows it there.
    expect(ids(placePresenting([laptop, monitor], laptop.id, { from: seenOn(monitor) }))).toEqual({ audience: 1, presenter: 2 });
  });

  it("without the window's screen, keeps the presenter view on the laptop and the audience on the monitor, either primary", () => {
    expect(ids(placePresenting([laptop, monitor], laptop.id))).toEqual({ audience: 2, presenter: 1 });
    expect(ids(placePresenting([monitor, laptop], monitor.id))).toEqual({ audience: 2, presenter: 1 });
  });

  it("with two monitors, sends the audience to the one the window is not on, and otherwise away from the primary", () => {
    const left: Display = { id: 3, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, internal: false };
    const right: Display = { id: 4, bounds: { x: 2560, y: 0, width: 1920, height: 1080 }, internal: false };
    expect(ids(placePresenting([left, right], left.id, { from: seenOn(right) }))).toEqual({ audience: 3, presenter: 4 });
    expect(ids(placePresenting([left, right], left.id))).toEqual({ audience: 4, presenter: 3 });
    expect(ids(placePresenting([left, right], right.id))).toEqual({ audience: 3, presenter: 4 });
  });

  it("prefers a monitor to the laptop for the audience when the window is on a third screen", () => {
    const second: Display = { id: 5, bounds: { x: 5760, y: 0, width: 1920, height: 1080 }, internal: false };
    // The second monitor is primary, and the laptop listed first: the monitor still wins.
    expect(ids(placePresenting([laptop, monitor, second], second.id, { from: seenOn(monitor) }))).toEqual({ audience: 5, presenter: 2 });
  });

  it("puts the audience on the screen --display names, and the presenter view elsewhere, the laptop first", () => {
    expect(ids(placePresenting([laptop, monitor], laptop.id, { display: 2 }))).toEqual({ audience: 2, presenter: 1 });
    // Named the author's own screen: the presenter view moves to the other.
    expect(ids(placePresenting([laptop, monitor], laptop.id, { display: 1, from: seenOn(laptop) }))).toEqual({ audience: 1, presenter: 2 });
    // With three screens and the author's named, the presenter view goes to the laptop's own panel.
    const second: Display = { id: 5, bounds: { x: 5760, y: 0, width: 1920, height: 1080 }, internal: false };
    expect(ids(placePresenting([monitor, second, laptop], monitor.id, { display: 1, from: seenOn(monitor) }))).toEqual({ audience: 2, presenter: 1 });
    // A number with no screen behind it is ignored.
    expect(ids(placePresenting([laptop, monitor], laptop.id, { display: 7 }))).toEqual({ audience: 2, presenter: 1 });
  });

  it("with one screen, shows the audience's window only, or both on it when the presenter view is asked for", () => {
    expect(ids(placePresenting([monitor], monitor.id, { from: seenOn(monitor) }))).toEqual({ audience: 2, presenter: undefined });
    expect(ids(placePresenting([monitor], monitor.id, { presenter: true }))).toEqual({ audience: 2, presenter: 2 });
  });

  it("puts the slides alone on the author's own screen when asked for them only, or on the screen --display names", () => {
    expect(ids(placePresenting([laptop, monitor], laptop.id, { from: seenOn(laptop), slidesOnly: true }))).toEqual({ audience: 1, presenter: undefined });
    expect(ids(placePresenting([laptop, monitor], laptop.id, { from: seenOn(monitor), slidesOnly: true }))).toEqual({ audience: 2, presenter: undefined });
    expect(ids(placePresenting([laptop, monitor], laptop.id, { from: seenOn(laptop), display: 2, slidesOnly: true }))).toEqual({ audience: 2, presenter: undefined });
    // Asking for the presenter view as well changes nothing: the slides only means no presenter view.
    expect(ids(placePresenting([monitor], monitor.id, { presenter: true, slidesOnly: true }))).toEqual({ audience: 2, presenter: undefined });
  });

  it("refuses to place anything with no screen at all", () => {
    expect(() => placePresenting([], 1)).toThrow(/no screen/);
  });
});

describe("displayOf", () => {
  it("finds the screen holding the window's usable corner, of the size it reports", () => {
    expect(displayOf([laptop, monitor], seenOn(monitor))?.id).toBe(2);
    expect(displayOf([laptop, monitor], seenOn(laptop))?.id).toBe(1);
  });

  it("tells mirrored screens, which share a corner, apart by their size", () => {
    const mirror: Display = { id: 6, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, internal: false };
    expect(displayOf([laptop, mirror], seenOn(mirror))?.id).toBe(6);
    expect(displayOf([laptop, mirror], seenOn(laptop))?.id).toBe(1);
  });

  it("falls back to the screen holding the corner, then to the only screen of that size", () => {
    expect(displayOf([laptop, monitor], { x: 2000, y: 10, width: 1280, height: 720 })?.id).toBe(2);
    expect(displayOf([laptop, monitor], { x: -5000, y: 0, width: 3840, height: 1080 })?.id).toBe(2);
  });

  it("gives nothing when no screen fits", () => {
    expect(displayOf([laptop, monitor], { x: -5000, y: 0, width: 800, height: 600 })).toBeUndefined();
  });
});

describe("presentingPlatform", () => {
  it("runs the presenting windows under XWayland on a Wayland desktop that has it, where they can be placed", () => {
    expect(presentingPlatform({ WAYLAND_DISPLAY: "wayland-1", DISPLAY: ":0" })).toEqual(["--ozone-platform=x11"]);
  });

  it("adds nothing on an X11 desktop, or on Wayland with no XWayland", () => {
    expect(presentingPlatform({ DISPLAY: ":0" })).toEqual([]);
    expect(presentingPlatform({ WAYLAND_DISPLAY: "wayland-1" })).toEqual([]);
    expect(presentingPlatform({ WAYLAND_DISPLAY: "wayland-1", DISPLAY: "" })).toEqual([]);
    expect(presentingPlatform({})).toEqual([]);
  });
});

describe("presentingArgs", () => {
  it("passes the asking window's screen to the presenting process, in whole pixels", () => {
    expect(presentingArgs({ page: "intro", from: { x: -1920, y: 32.4, width: 1920, height: 1200 } })).toEqual(["--present", "--page=intro", "--from-screen=-1920,32,1920,1200"]);
    expect(presentingArgs({ display: 2, presenter: true })).toEqual(["--present", "--display=2", "--presenter"]);
    expect(presentingArgs({ page: "intro", slidesOnly: true })).toEqual(["--present", "--page=intro", "--slides-only"]);
  });
});
