// How one screen gives way to the next in the room's window while presenting (summary, section 11,
// "Transitions, builds, video and sound").
//
// The theme decides the transition, never the page: one for the deck, and any a layout has of its
// own, so section pages can arrive differently. Only the room's window plays it. The presenter view
// changes at once, because the presenter reads it at a glance.
//
// A transition moves whole drawn screens, never what is on them, so it cannot change what fits.
//
// Which transition a move plays is `transitionFor` in @burfdeck/format: the arriving screen's going
// forward, and going back the one that brought the screen being left, played in reverse, so ←
// undoes → exactly.
import type { TransitionStyle } from "@burfdeck/format";

/** The layout a framed screen was drawn in, from its canvas. */
export function layoutOf(frame: Element | undefined): string | undefined {
  return frame?.querySelector<HTMLElement>("[data-burfdeck='canvas']")?.dataset.layout;
}

/**
 * The transitions that uncover the next screen inside a growing shape, as a film's wipes do: the
 * screen before stays still underneath, and only the edge between them moves.
 *
 *   - `wipe`: a straight edge sweeping across, left to right;
 *   - `clock`: a hand sweeping round from twelve o'clock, clockwise;
 *   - `iris`: a circle opening from the middle until it passes the corners.
 *
 * A straight edge and a circle are clip paths, which the browser can animate between. A sweeping
 * angle is not: the clock is a mask, a cone of colour up to an angle held in a custom property,
 * which Chromium animates once told the property is an angle.
 */
function revealOf(effect: TransitionStyle["effect"]): { frames: Keyframe[]; style: Partial<CSSStyleDeclaration>; easing: string } | undefined {
  if (effect === "wipe") return { frames: [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], style: {}, easing: "linear" };
  // A radius of 71% of the box's diagonal scale reaches past its corners.
  if (effect === "iris") return { frames: [{ clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(72% at 50% 50%)" }], style: {}, easing: "cubic-bezier(0.4, 0, 0.2, 1)" };
  if (effect === "clock") {
    registerSweep();
    return {
      frames: [{ [SWEEP]: "0deg" }, { [SWEEP]: "360deg" }],
      style: { maskImage: `conic-gradient(#000 var(${SWEEP}), transparent var(${SWEEP}))` },
      easing: "linear",
    };
  }
  return undefined;
}

/** The angle the clock wipe has swept to, animated by the browser once it knows it is an angle. */
const SWEEP = "--burfdeck-sweep";
let sweepRegistered = false;
function registerSweep(): void {
  if (sweepRegistered) return;
  sweepRegistered = true;
  try {
    CSS.registerProperty({ name: SWEEP, syntax: "<angle>", inherits: false, initialValue: "0deg" });
  } catch {
    // Already registered: by an earlier window in the same page, say.
  }
}

/**
 * Puts `next` on the stage in place of what is there, as `transition` says. Both screens sit in
 * the same place on the stage while it plays, and the old one is removed when it ends. A move made
 * while one is still playing finishes that one at once, so a lecturer pressing quickly is never
 * left waiting for screens to catch up.
 */
export function swapScreens(stage: HTMLElement, next: HTMLElement, transition: TransitionStyle | undefined, backward: boolean): void {
  // Anything still leaving from a transition cut short goes now; the screen last put on goes next.
  const shown = [...stage.children].at(-1);
  const previous = shown instanceof HTMLElement && shown.classList.contains("frame") ? shown : undefined;
  if (previous === undefined || transition === undefined || transition.effect === "none" || transition.seconds <= 0) {
    stage.replaceChildren(next);
    return;
  }
  for (const animation of previous.getAnimations()) animation.finish();
  stage.replaceChildren(previous, next);
  const timing: KeyframeAnimationOptions = { duration: transition.seconds * 1000, easing: "cubic-bezier(0.4, 0, 0.2, 1)" };
  let playing: Animation;
  const reveal = revealOf(transition.effect);
  if (reveal !== undefined) {
    // Going forward the next screen is uncovered inside a growing shape; going back the screen
    // being left is covered again, the same shape shrinking over the one returned to, so ← plays
    // → exactly in reverse. The screen being left is lifted above for that, and stays the one
    // underneath in the stage's order, so a quick next move still finds the right screen on show.
    const target = backward ? previous : next;
    if (backward) previous.style.zIndex = "1";
    Object.assign(target.style, reveal.style);
    // Held at its end until the shape is dropped, so the screen is never hidden for a frame between.
    playing = target.animate(reveal.frames, { ...timing, easing: reveal.easing, fill: "forwards", ...(backward ? { direction: "reverse" } : {}) });
    // The shape and the animation holding it are dropped once played: the screen then shows whole
    // with nothing on it, rather than carrying a finished animation into its own move away.
    const clear = (): void => {
      for (const property of Object.keys(reveal.style)) target.style.removeProperty(property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
      playing.cancel();
    };
    void playing.finished.then(clear, clear);
  } else if (transition.effect === "fade") {
    playing = next.animate([{ opacity: 0 }, { opacity: 1 }], timing);
  } else {
    // A whole window's width, so the screens leave and arrive at the window's edges even when the
    // slide does not fill it (a 4:3 projector showing a 16:9 deck).
    const from = backward ? -1 : 1;
    playing = next.animate([{ transform: `translateX(${from * 100}vw)` }, { transform: "none" }], timing);
    previous.animate([{ transform: "none" }, { transform: `translateX(${-from * 100}vw)` }], { ...timing, fill: "forwards" });
  }
  // Removed when done, or at once if the stage moved on meanwhile: a cut-short transition is
  // finished by the next move, which already took the old screen off the stage.
  void playing.finished.then(
    () => previous.remove(),
    () => previous.remove(),
  );
}
