// What a presenting window does when the assistant tools press one of its keys from outside (the
// `presenting_action` tool), worked out from what the window knows, without touching the window.
// Kept apart from present.ts, as demo-keys.ts is, so the choices can be tested without a window.
//
// Why this exists: a lecturer may drive the presentation from a phone or tablet, through the
// assistant tools' address, rather than from the laptop's keyboard. Moving between slides the
// server does itself. Blanking, demos, videos and the timing plan cannot be done that way, because
// only the presenting windows know whether the screen is blank, which demo was shown last, and which
// videos the screen on show holds. So the server hands the key to one window (the presenter view
// when it is open), and the window does what the key does there, then tells the other window as
// it does for a key pressed by hand.
//
// The press follows the keyboard as closely as it can, with three differences that come from not
// being at the keyboard:
//
// - Blanking works over a demo too. At the keyboard B there reaches the demo's shell, since the
//   presenter may be typing; from outside nothing is typed into the shell, so there is no clash.
// - `close` leaves the demo browser for the demo's terminal, as the presenter view's button does.
//   At the keyboard that is Ctrl ] in Chrome, which a window cannot press.
// - Every press answers with a sentence saying what happened, or why nothing did (no demo on this
//   page, the last step already on the input line), so the person holding the phone, who may not
//   be able to see the presenter view, knows.
//
// A press that can never work in this presentation (the timing plan when the slides are presented
// alone, or when the deck has no plan) is refused, and the tool answers it as an error. Anything
// that depends only on where the lecture is answers with a note instead, as show_slide does at the
// deck's last slide.
import type { DemoInfo, PresentingAction } from "../protocol.js";

/** What the window knows that a press depends on. */
export interface Situation {
  /** Which presenting window is being asked. */
  role: "audience" | "presenter";
  /** The room's screen is blanked. */
  blank: boolean;
  /** The demo on show in place of the slide, if any. */
  demo?: Pick<DemoInfo, "name" | "title" | "step" | "steps" | "browsing">;
  /** The video on show in place of the slide, by its address, if any. */
  video?: string;
  /** The video on show is paused. */
  paused: boolean;
  /** The demos the page on show names, in order. */
  demosOnPage: Pick<DemoInfo, "name" | "title">[];
  /** Which of those was shown last, by its place in the list; D goes on to the one after. */
  lastDemo?: number;
  /** The videos on the screen on show, in page order. */
  videos: string[];
  /** Which of those was played last; V goes on to the one after. */
  lastVideo?: number;
  /** The deck has a timing plan (only the presenter view keeps it). */
  timing: boolean;
  /** The presenter view shows the timing plan now, in place of the next screen. */
  planShown: boolean;
}

/** What the window should do, with the sentence it answers with. */
export type Press =
  | { kind: "blank"; blank: boolean; note: string }
  | { kind: "plan"; note: string }
  | { kind: "demo"; name: string; note: string }
  | { kind: "video"; url: string; index: number; note: string }
  | { kind: "pause"; paused: boolean; note: string }
  | { kind: "close-demo"; note: string }
  | { kind: "close-browser"; note: string }
  | { kind: "close-video"; note: string }
  | { kind: "step"; index: number; note: string }
  | { kind: "run"; name: string; note: string }
  | { kind: "nothing"; note: string }
  | { kind: "refused"; note: string };

/** A demo step in a few words: the command it puts on the input line, what it opens, or what it marks. */
function stepText(step: DemoInfo["steps"][number] | undefined): string {
  if (step?.run !== undefined) return `\`${step.run}\``;
  if (step?.open !== undefined) return `open ${step.open} in the demo browser`;
  if (step?.showBrowser === true) return "show the demo browser again";
  if (step?.mark !== undefined) return `mark "${step.mark}"`;
  if (step?.markPage !== undefined) return `mark the part of the page \`${step.markPage}\` names`;
  return "an empty step";
}

/** What pressing `action` in a window in `situation` does. */
export function press(action: PresentingAction, situation: Situation): Press {
  const { demo } = situation;
  switch (action) {
    case "blank": {
      if (!situation.blank) return { kind: "blank", blank: true, note: "The room's screen is blank. blank again brings it back." };
      const showing = demo !== undefined ? `the demo "${demo.title}"` : situation.video !== undefined ? "the video" : "the slide";
      return { kind: "blank", blank: false, note: `The room's screen is back, showing ${showing}.` };
    }
    case "timing":
      if (situation.role !== "presenter") return { kind: "refused", note: "The slides are being presented alone, with no presenter view, so there is no timing plan to show." };
      if (!situation.timing) return { kind: "refused", note: "This deck has no timing plan ([timing] in deck.toml), so there is nothing to show." };
      return situation.planShown
        ? { kind: "plan", note: "The presenter view shows the next slide again, in place of the timing plan." }
        : { kind: "plan", note: "The presenter view shows the timing plan in place of the next slide. timing again hides it." };
    case "demo": {
      const count = situation.demosOnPage.length;
      if (count === 0) return { kind: "nothing", note: "This slide's page has no live demos." };
      // The one after the demo shown last, round to the first again, as D does.
      const next = ((situation.lastDemo ?? -1) + 1) % count;
      const chosen = situation.demosOnPage[next];
      if (chosen === undefined) return { kind: "nothing", note: "This slide's page has no live demos." };
      if (demo?.name === chosen.name) return { kind: "nothing", note: `The demo "${chosen.title}" is already on show, and it is this page's only one.` };
      const of = count > 1 ? ` (${next + 1} of ${count} on this page)` : "";
      return { kind: "demo", name: chosen.name, note: `Showing the demo "${chosen.title}"${of} in place of the slide. close goes back to the slide.` };
    }
    case "video": {
      // At the keyboard, V inside a demo is typed into its shell; from outside, it says why not.
      if (demo !== undefined) return { kind: "nothing", note: `The demo "${demo.title}" is on show: close it first, then play the video.` };
      if (situation.video !== undefined) return { kind: "nothing", note: "A video is already playing: close goes back to the slide, and video then plays the next one." };
      const count = situation.videos.length;
      if (count === 0) return { kind: "nothing", note: "This slide has no video." };
      const next = ((situation.lastVideo ?? -1) + 1) % count;
      const url = situation.videos[next];
      if (url === undefined) return { kind: "nothing", note: "This slide has no video." };
      const of = count > 1 ? ` (${next + 1} of ${count} on this slide)` : "";
      return { kind: "video", url, index: next, note: `Playing the slide's video${of} in place of the slide. pause pauses it; close goes back to the slide.` };
    }
    case "pause":
      if (situation.video === undefined) return { kind: "nothing", note: "No video is playing." };
      return situation.paused ? { kind: "pause", paused: false, note: "The video plays on." } : { kind: "pause", paused: true, note: "The video is paused. pause again plays it on." };
    case "close":
      if (demo?.browsing === true) return { kind: "close-browser", note: `Closed the demo browser: the demo "${demo.title}" shows its terminal again.` };
      if (demo !== undefined) return { kind: "close-demo", note: `Back to the slide from the demo "${demo.title}". Its terminal carries on, for going back to.` };
      if (situation.video !== undefined) return { kind: "close-video", note: "Back to the slide from the video." };
      return { kind: "nothing", note: "Nothing to close: the slide is on show." };
    case "demo-next-step":
    case "demo-previous-step": {
      if (demo === undefined) return { kind: "nothing", note: "No demo is on show, so there is no step to put on its input line. demo shows this page's next demo." };
      const count = demo.steps.length;
      if (count === 0) return { kind: "nothing", note: `The demo "${demo.title}" has no steps.` };
      // As Page Down and Page Up do: the step after or before the one on the input line, never
      // past either end.
      const index = action === "demo-next-step" ? demo.step + 1 : Math.max(0, demo.step - 1);
      if (index >= count) return { kind: "nothing", note: `The demo's last step (${count} of ${count}) is already on its input line.` };
      if (index === demo.step) return { kind: "nothing", note: "The demo's first step is already on its input line." };
      const next = demo.steps[index];
      // With the demo browser on show, the browser moves with the steps (the server's DemoRoom.step).
      if (demo.browsing && next?.open !== undefined) return { kind: "step", index, note: `Step ${index + 1} of ${count} is on show in the demo browser: ${next.open}.` };
      if (demo.browsing && next?.run !== undefined) {
        return { kind: "step", index, note: `Back to the demo's terminal, with step ${index + 1} of ${count} on its input line: ${stepText(next)}. demo-run-step runs it.` };
      }
      return { kind: "step", index, note: `Step ${index + 1} of ${count} is on the demo's input line: ${stepText(next)}. demo-run-step runs it.` };
    }
    case "demo-run-step": {
      // Enter, as the presenter presses it on the demo's terminal: whatever is on the input line
      // runs, which is the step put there unless the presenter has typed over it since. A step that
      // opens a web page opens it in the demo browser instead, as Enter does.
      if (demo === undefined) return { kind: "nothing", note: "No demo is on show, so there is no step to run. demo shows this page's next demo." };
      const step = demo.steps[demo.step];
      // In the browser, Enter can only mean the browser's own step: a command typed in the hidden
      // terminal would run where nobody can see it.
      if (demo.browsing && step?.run !== undefined) return { kind: "nothing", note: `The demo browser is on show for "${demo.title}": close goes back to its terminal, where demo-run-step runs the step on the input line.` };
      if (step === undefined) return { kind: "nothing", note: `No step of the demo "${demo.title}" is on its input line. demo-next-step puts the first one there.` };
      return {
        kind: "run",
        name: demo.name,
        note: `Pressed Enter in the demo "${demo.title}", with step ${demo.step + 1} of ${demo.steps.length} on its input line: ${stepText(step)}. demo-next-step puts the next one there.`,
      };
    }
  }
}
