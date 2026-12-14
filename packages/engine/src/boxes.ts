// Draws and fits the boxes of a layout other than the title and the box that flows: a title
// page's kicker and subtitle, a picture's caption, a pull quote, title-body's callout and
// "Curious?" line, and a figure's picture (issue 89; docs/file-formats.md, section 4, "What
// happens when a box's content is too big").
//
// Every one of these shrinks rather than spills: it steps down through its own sizes until its
// content fits its box, and if it does not fit even at the smallest size, it is drawn at that size
// and reported on the line where the page writes the box. "Fits" means no word runs past the box's
// edge, the content is no taller than the box, and, when the theme gives one, no more lines than
// its `max-lines`. Many of these boxes sit in rows as tall as their content, so they can only run
// out of lines, never of height; their growing takes room from the text below, which is why they
// are fitted before the text is measured.
//
// A figure is not text. Its picture is drawn as large as the box allows, keeping its proportions,
// and never cropped, so it needs no steps. "As large as the box allows" includes enlarging a
// picture smaller than its box: on full-image the picture is meant to fill the slide, and one
// that only ever shrank would sit in the middle of a 1920-wide slide at its own 1600 pixels.
import type { Box } from "@burfdeck/format";
import { fontsReady, roomOf, sizeAt, type TextStyle } from "./draw.js";
import { applyStep, drawItems, headingTextStyle, setRoom, type DrawOptions, type FlowStyles, type HeadingLook } from "./fit.js";
import { picturesDecoded, takeShape } from "./stills.js";

/**
 * How a box's text looks, and how many lines it may take before it counts as too long; and, when
 * the theme says, how headings inside it look and what follows each number of a numbered list.
 */
export interface BoxStyle extends TextStyle {
  maxLines?: number;
  heading?: HeadingLook;
  numberSuffix?: string;
}

/** A box that does not fit even at its smallest size, and the line where the page writes it. */
export interface BoxProblem {
  code: "box-too-long";
  message: string;
  line: number;
}

export interface BoxFit {
  /** The step the box is drawn at: the first that fits, or the smallest. */
  step: number;
  fits: boolean;
  problem?: BoxProblem;
}

/** A box's style as drawItems needs it: the text style, with the body's spacing between items. */
function asFlow(style: BoxStyle, flow: FlowStyles): FlowStyles {
  return {
    body: style,
    code: style,
    gap: flow.gap,
    indent: flow.indent,
    ...(style.heading === undefined ? {} : { heading: style.heading }),
    ...(style.numberSuffix === undefined ? {} : { numberSuffix: style.numberSuffix }),
  };
}

/**
 * Draws `content` into `element` at `step`, replacing what was there. A figure's picture is drawn
 * as large as its box allows, keeping its proportions: centred, never cropped.
 *
 * The picture element is made exactly the size of the picture as drawn, not the size of the box
 * with the picture shrunk inside it, so that the theme's `radius` rounds the picture's own corners
 * (draw.ts has the rules). The picture used to fill the box and be fitted inside it by
 * `object-fit: contain`; a rounded corner then rounded the empty margin beside a picture of another
 * shape, and the picture itself kept square corners. Its size needs its shape, which is known only
 * once it has loaded, so the shape is set then (`knowShape`); until then it is drawn as before.
 */
export function drawBox(element: HTMLElement, content: Box, style: BoxStyle, flow: FlowStyles, step: number, options: DrawOptions = {}): HTMLElement {
  const styles = asFlow(style, flow);
  const drawn = drawItems(element, content.items, styles, options);
  applyStep(drawn, styles, step);
  if (element.dataset.role === "figure") {
    setRoom(drawn, roomOf(element).height);
    // Every wrapper between the box and the picture takes the box's whole size, so the picture can.
    for (const wrapper of [drawn, ...drawn.querySelectorAll<HTMLElement>("[data-part], [data-item], [data-item] > p")]) {
      Object.assign(wrapper.style, { width: "100%", height: "100%" });
    }
    for (const picture of drawn.querySelectorAll("img")) {
      // The picture's parent is the room it is fitted into and centred in.
      if (picture.parentElement !== null) picture.parentElement.dataset.pictureRoom = "";
      picture.dataset.fitted = "";
      knowShape(picture);
    }
  }
  return drawn;
}

/**
 * Gives a figure's picture its shape (its width over its height) as soon as it is known: now, for
 * a picture the page has already loaded, or when it loads, for one still coming (a video's still is
 * made after the page is drawn). An SVG with a viewBox but no width or height takes the viewBox's
 * shape: Chromium reports it 300 pixels wide at that shape. A picture that reports no size at all
 * keeps being drawn the old way, filling the box with the picture fitted inside it.
 */
function knowShape(picture: HTMLImageElement): void {
  if (picture.complete) takeShape(picture);
  picture.addEventListener("load", () => takeShape(picture));
}

/**
 * Draws `content` into `element` and steps it down until it fits, leaving it drawn at the step
 * chosen. Fails if the style's font has not been loaded into the page.
 */
export async function fitBox(element: HTMLElement, content: Box, style: BoxStyle, flow: FlowStyles, options: DrawOptions = {}): Promise<BoxFit> {
  await fontsReady(element.ownerDocument, [style, headingTextStyle(style, style.heading)].filter((each) => each !== undefined));
  const drawn = drawBox(element, content, style, flow, 0, options);
  await picturesDecoded(drawn);
  if (element.dataset.role === "figure") {
    // Drawn again now that the picture's size is known, so it is scaled to the box, and waited for
    // once more, so the redrawn picture has its shape (and its fitted size) when this returns.
    await picturesDecoded(drawBox(element, content, style, flow, 0, options));
    return { step: 0, fits: true };
  }

  const styles = asFlow(style, flow);
  const measure = (step: number): { fits: boolean; lines: number; size: number } => {
    applyStep(drawn, styles, step);
    const size = sizeAt(style, step);
    const lines = [...drawn.querySelectorAll<HTMLElement>("[data-item]")].reduce(
      (sum, item) => sum + Math.round(item.getBoundingClientRect().height / (sizeAt(style, step) * style.lineHeight)),
      0,
    );
    const tooWide = element.scrollWidth > element.clientWidth + 0.5;
    // Heights are compared exactly, not as the whole pixels scrollHeight and clientHeight give.
    // Those are rounded separately: a one-line kicker 28.8 pixels tall (24 pixels at a line height
    // of 1.2), in a row sized to it, read as 30 pixels of content in a 29-pixel box, so a box that
    // fitted exactly was reported as not fitting at any size.
    // A box on a panel has padding, which its text may not reach into: the room is inside it.
    const { padding } = roomOf(element);
    const tooTall = drawn.getBoundingClientRect().height > element.getBoundingClientRect().height - padding.top - padding.bottom + 0.5;
    const tooManyLines = style.maxLines !== undefined && lines > style.maxLines;
    return { fits: !tooWide && !tooTall && !tooManyLines, lines, size };
  };

  for (let step = 0; step < style.sizes.length; step++) {
    if (measure(step).fits) return { step, fits: true };
  }
  const step = style.sizes.length - 1;
  const result = measure(step);
  const why =
    style.maxLines !== undefined && result.lines > style.maxLines
      ? `takes ${result.lines} lines, more than the ${style.maxLines} the theme allows,`
      : "does not fit its space";
  return {
    step,
    fits: false,
    problem: {
      code: "box-too-long",
      message: `The \`${content.name}\` box ${why} even at ${result.size}px, the smallest size the theme allows.`,
      line: content.line,
    },
  };
}
