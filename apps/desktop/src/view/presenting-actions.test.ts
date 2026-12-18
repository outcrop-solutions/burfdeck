// What a presenting window does with a key pressed from outside, by the assistant tools: the same
// as the keyboard, with a sentence saying what happened, and a refusal only for what can never
// work in this presentation.
import { describe, expect, it } from "vitest";
import { press, type Situation } from "./presenting-actions.js";

/** A presenter view on a plain slide: not blank, no demo, no video, no timing plan. */
const on = (changes: Partial<Situation> = {}): Situation => ({
  role: "presenter",
  blank: false,
  paused: false,
  demosOnPage: [],
  videos: [],
  timing: false,
  planShown: false,
  ...changes,
});

const demo = (name: string, step = 0, browsing = false): NonNullable<Situation["demo"]> => ({
  name,
  title: `The ${name} demo`,
  step,
  steps: [{ run: "git status" }, { open: "https://github.com" }, { run: "git log" }],
  browsing,
});

describe("a presenting window's key pressed from outside", () => {
  it("blanks the room's screen and brings it back, saying what is on show again", () => {
    expect(press("blank", on())).toEqual({ kind: "blank", blank: true, note: "The room's screen is blank. blank again brings it back." });
    expect(press("blank", on({ blank: true }))).toMatchObject({ kind: "blank", blank: false, note: "The room's screen is back, showing the slide." });
    expect(press("blank", on({ blank: true, video: "clip.mp4" })).note).toBe("The room's screen is back, showing the video.");
  });

  it("blanks over a demo too, which the keyboard leaves to the demo's shell", () => {
    expect(press("blank", on({ demo: demo("git") }))).toMatchObject({ kind: "blank", blank: true });
  });

  it("shows and hides the timing plan, and refuses where there can be none", () => {
    expect(press("timing", on({ timing: true }))).toMatchObject({ kind: "plan", note: expect.stringMatching(/^The presenter view shows the timing plan/) as unknown });
    expect(press("timing", on({ timing: true, planShown: true }))).toMatchObject({ kind: "plan", note: expect.stringMatching(/shows the next slide again/) as unknown });
    expect(press("timing", on())).toEqual({ kind: "refused", note: "This deck has no timing plan ([timing] in deck.toml), so there is nothing to show." });
    expect(press("timing", on({ role: "audience", timing: true }))).toMatchObject({ kind: "refused", note: expect.stringMatching(/no presenter view/) as unknown });
  });

  it("goes round the page's demos in turn, as D does, and says when the page has none", () => {
    const demosOnPage = [
      { name: "git", title: "Git" },
      { name: "gh", title: "GitHub" },
    ];
    expect(press("demo", on({ demosOnPage }))).toEqual({ kind: "demo", name: "git", note: 'Showing the demo "Git" (1 of 2 on this page) in place of the slide. close goes back to the slide.' });
    expect(press("demo", on({ demosOnPage, lastDemo: 0 }))).toMatchObject({ kind: "demo", name: "gh" });
    expect(press("demo", on({ demosOnPage, lastDemo: 1 }))).toMatchObject({ kind: "demo", name: "git" });
    expect(press("demo", on())).toEqual({ kind: "nothing", note: "This slide's page has no live demos." });
    // The page's only demo, already on show: nothing to go round to.
    expect(press("demo", on({ demosOnPage: [{ name: "git", title: "Git" }], lastDemo: 0, demo: demo("git") })).kind).toBe("nothing");
  });

  it("plays the slide's videos in turn, as V does, but not over a demo or another video", () => {
    expect(press("video", on({ videos: ["a.mp4", "b.mp4"] }))).toEqual({
      kind: "video",
      url: "a.mp4",
      index: 0,
      note: "Playing the slide's video (1 of 2 on this slide) in place of the slide. pause pauses it; close goes back to the slide.",
    });
    expect(press("video", on({ videos: ["a.mp4", "b.mp4"], lastVideo: 0 }))).toMatchObject({ kind: "video", url: "b.mp4", index: 1 });
    expect(press("video", on())).toEqual({ kind: "nothing", note: "This slide has no video." });
    expect(press("video", on({ videos: ["a.mp4"], demo: demo("git") })).kind).toBe("nothing");
    expect(press("video", on({ videos: ["a.mp4"], video: "a.mp4" })).kind).toBe("nothing");
  });

  it("pauses the video playing and plays it on, and says when none is", () => {
    expect(press("pause", on({ video: "a.mp4" }))).toMatchObject({ kind: "pause", paused: true });
    expect(press("pause", on({ video: "a.mp4", paused: true }))).toEqual({ kind: "pause", paused: false, note: "The video plays on." });
    expect(press("pause", on())).toEqual({ kind: "nothing", note: "No video is playing." });
  });

  it("closes the demo browser first, then the demo, or the video, and says when the slide is already on show", () => {
    expect(press("close", on({ demo: demo("git", 1, true) })).kind).toBe("close-browser");
    expect(press("close", on({ demo: demo("git") }))).toMatchObject({ kind: "close-demo", note: expect.stringMatching(/^Back to the slide from the demo "The git demo"/) as unknown });
    expect(press("close", on({ video: "a.mp4" }))).toEqual({ kind: "close-video", note: "Back to the slide from the video." });
    expect(press("close", on())).toEqual({ kind: "nothing", note: "Nothing to close: the slide is on show." });
  });

  it("steps a demo on and back, as Page Down and Page Up do, never past either end", () => {
    expect(press("demo-next-step", on({ demo: demo("git", 0) }))).toEqual({
      kind: "step",
      index: 1,
      note: "Step 2 of 3 is on the demo's input line: open https://github.com in the demo browser. demo-run-step runs it.",
    });
    expect(press("demo-previous-step", on({ demo: demo("git", 2) }))).toMatchObject({ kind: "step", index: 1 });
    expect(press("demo-next-step", on({ demo: demo("git", 2) })).kind).toBe("nothing");
    expect(press("demo-previous-step", on({ demo: demo("git", 0) })).kind).toBe("nothing");
    expect(press("demo-next-step", on())).toMatchObject({ kind: "nothing", note: expect.stringMatching(/^No demo is on show/) as unknown });
  });

  it("says the browser moves with the steps while it is on show", () => {
    expect(press("demo-next-step", on({ demo: demo("git", 0, true) })).note).toBe("Step 2 of 3 is on show in the demo browser: https://github.com.");
    expect(press("demo-next-step", on({ demo: demo("git", 1, true) })).note).toBe("Back to the demo's terminal, with step 3 of 3 on its input line: `git log`. demo-run-step runs it.");
  });

  it("runs the step on the input line, as Enter does, and only in the demo's terminal", () => {
    expect(press("demo-run-step", on({ demo: demo("git", 2) }))).toEqual({
      kind: "run",
      name: "git",
      note: 'Pressed Enter in the demo "The git demo", with step 3 of 3 on its input line: `git log`. demo-next-step puts the next one there.',
    });
    // A step that opens a web page is run too: Enter opens it in the demo browser.
    expect(press("demo-run-step", on({ demo: demo("git", 1) }))).toMatchObject({ kind: "run", note: expect.stringMatching(/open https:\/\/github\.com in the demo browser/) as unknown });
    expect(press("demo-run-step", on())).toMatchObject({ kind: "nothing", note: expect.stringMatching(/^No demo is on show/) as unknown });
    // With the browser on show, a command would run unseen behind it; a page step opens in it.
    expect(press("demo-run-step", on({ demo: demo("git", 0, true) }))).toMatchObject({ kind: "nothing", note: expect.stringMatching(/^The demo browser is on show/) as unknown });
    expect(press("demo-run-step", on({ demo: demo("git", 1, true) }))).toMatchObject({ kind: "run" });
    expect(press("demo-run-step", on({ demo: demo("git", -1) }))).toMatchObject({ kind: "nothing", note: expect.stringMatching(/demo-next-step puts the first one there/) as unknown });
  });
});
