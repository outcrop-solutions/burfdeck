// Bullets that come in one at a time while presenting, on a page with `build: true` (summary,
// section 11, "Transitions, builds, video and sound").
//
// A build never moves the text. The page is fitted and split with every bullet showing, exactly as
// in the editor's window and in an export; presenting then hides the bullets still to come in
// place, keeping their room, and shows them one by one. Taking a bullet out of the page until it
// arrived would let the others close up and grow, change what fits on the screen, and so move
// where the page splits, which only the drawn page may decide.
//
// Everything here works on a screen already drawn by the engine: each item the engine draws is an
// element marked with its kind, its depth in a list and its line in the page file.
import type { BuildStyle } from "@burfdeck/format";

/** How bullets come in when the theme says nothing: a short fade. */
export const DEFAULT_BUILD: BuildStyle = { effect: "fade", seconds: 0.35 };

/**
 * A drawn screen's builds, in the order the page is written: each a top-level bullet with the
 * sub-bullets and paragraphs under it. Across boxes the order is the page file's, not the order the
 * layout draws its boxes in, so a callout written after the list comes in after it. A sub-bullet
 * whose own bullet is on an earlier screen of a spilled page is a build of its own.
 */
export function buildsOf(canvas: HTMLElement): HTMLElement[][] {
  const builds: HTMLElement[][] = [];
  for (const box of canvas.querySelectorAll<HTMLElement>("[data-box]")) {
    let current: HTMLElement[] | undefined;
    for (const item of box.querySelectorAll<HTMLElement>("[data-burfdeck-item]")) {
      const depth = Number(item.dataset.depth ?? "0");
      if (item.dataset.kind === "bullet") {
        if (depth <= 1 || current === undefined) builds.push((current = [item]));
        else current.push(item);
      } else if (depth > 0 && current !== undefined) {
        // A paragraph inside a bullet comes with it.
        current.push(item);
      } else {
        current = undefined;
      }
    }
  }
  const lineOf = (build: HTMLElement[]): number => Number(build[0]?.dataset.sourceLine ?? "0");
  return builds.sort((a, b) => lineOf(a) - lineOf(b));
}

/**
 * Shows the first `shown` of a screen's builds and hides the rest in place; with `shown`
 * undefined, all of them. `arriving`, the build just shown, comes in as the theme says. In the
 * presenter view (`dim`) the bullets still to come are drawn faint rather than hidden, so the
 * presenter sees what is coming while the room does not.
 */
export function showBuilds(
  builds: HTMLElement[][],
  shown: number | undefined,
  options: { style: BuildStyle; canvasWidth: number; arriving?: number; dim?: boolean },
): void {
  builds.forEach((build, index) => {
    const waiting = shown !== undefined && index >= shown;
    for (const element of build) {
      if (waiting && options.dim === true) element.style.opacity = "0.3";
      else if (waiting) element.style.visibility = "hidden";
      else if (index === options.arriving) arrive(element, options.style, options.canvasWidth);
    }
  });
}

/**
 * Plays a bullet's arrival. Only its look changes (its opacity, and where it is drawn while it
 * moves), never its place in the page, so nothing else on the screen moves with it.
 */
function arrive(element: HTMLElement, style: BuildStyle, canvasWidth: number): void {
  const frames: Keyframe[] | undefined =
    style.effect === "fade"
      ? [{ opacity: 0 }, { opacity: 1 }]
      : style.effect === "rise"
        ? [
            { opacity: 0, transform: "translateY(0.6em)" },
            { opacity: 1, transform: "none" },
          ]
        : style.effect === "fly"
          ? // A whole canvas's width to the left starts it off the slide, wherever its box is.
            [{ transform: `translateX(${-canvasWidth}px)` }, { transform: "none" }]
          : undefined;
  if (frames === undefined || style.seconds <= 0) return;
  element.animate(frames, { duration: style.seconds * 1000, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
}
