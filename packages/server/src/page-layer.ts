// The layer burfdeck draws in the demo browser's page: a demo's marks (`mark-page` steps, and `mark`
// steps while the page is on show), fixed to the part of the page they mark (summary, section 11,
// "Demos"; docs/file-formats.md, section 9, "Marks").
//
// Why in the page itself, and not over the room's copy of it: the room sees a picture of the page
// that Chrome sends whenever it changes, and the presenter sees the real Chrome. A mark drawn over
// the picture would be missing from the presenter's Chrome, and would have to be moved by hand every
// time the page scrolled, with the picture always a moment behind. Drawn in the page, both see the
// same mark, and the browser itself keeps it on its text as the page scrolls or reflows.
//
// What it must never do is change the page. So everything is drawn in one element, added at the end
// of the page's <html> when the first mark is drawn, with its styles inside a shadow root (a part of
// the page the page's own styles cannot reach, and whose styles cannot reach the page):
//
// - It takes no room. The element is positioned absolutely at the page's top-left corner, 0 by 0
//   pixels, so nothing in the page moves; what is drawn in it is positioned too. Nothing drawn is
//   let past the edge of the browser's window (or of the marked part, when that is out of sight),
//   because anything sticking out past the page's edge would make the page scroll further, and a
//   new scroll bar would narrow the page and reflow it.
// - It takes no clicks. Nothing in it reacts to the mouse (`pointer-events: none`), so a click on a
//   mark lands on the page under it, as if the mark were not there.
// - It is built from elements, styles set one property at a time and a stylesheet made in code,
//   never from HTML text, a <style> tag or a style attribute, because GitHub and many other sites
//   forbid those to scripts (their content security policy and Trusted Types), and the layer must
//   work on exactly those sites.
//
// The marks are placed from where their text is, again on every frame while there are any: one
// frame's work is a few measurements, and it is what keeps a mark on its text when the page reflows
// (a window resized, an image loaded above it) or when the text is in a part of the page that
// scrolls on its own. Scrolling the page as a whole needs nothing: the layer scrolls with the page.
//
// The layer is general: the marks are one thing drawn in it, and the phone remote's pointer is
// another. `addPart` takes anything with a `place` function, which is called on every frame with
// where the page's top-left corner is on the screen and what part of the page is in sight.
//
// The pointer, unlike a mark, belongs to the window rather than to the page: the phone says where it
// is as a fraction of what the room sees, so it stays put when the page scrolls under it. It is
// drawn in the page for the same reason the marks are: the room's copy of the page is a picture
// Chrome sends whenever the page changes, so a dot drawn in the page is in the very next picture,
// and the presenter sees it in the real Chrome too. A dot drawn by the room's window over the
// picture would be missing from the presenter's Chrome. So the room's window draws no dot of its
// own over the demo browser (issue 235), and the server sends each position here instead (demos.ts,
// `pointer`).
//
// The lines the presenter draws from the phone (issue 242) are drawn here for the same reason, and
// are fixed to the window as the dot is: a freehand line has nothing in the page to hold on to. So
// when the page moves under them (it scrolls, or the window changes size) they would sit over the
// wrong thing, and they are taken away instead. A new page in the tab starts with none.
import { POINTER_SILENCE, type PointerAt, type PointerStyle } from "@burfdeck/desktop/protocol";
import type { DemoStep, Marks } from "@burfdeck/format";
import type { DemoBrowser } from "./demo-browser.js";

/** How marks look in a web page, from the theme's `[marks]`: the values the page script is given. */
export interface PageMarkLook {
  style: Marks["mark"]["style"];
  /** The mark's colour where what is under it is dark, and where it is light. */
  colour: string;
  colourOnLight: string;
  /** The line's thickness for `box` and `underline`, in the page's own pixels. */
  thickness: number;
  effect: Marks["mark"]["effect"];
  seconds: number;
  placement: Marks["callout"]["placement"];
  calloutColour: string;
  calloutBackground: string;
}

/**
 * The look of a theme's marks in a web page. Everything is the theme's but the thickness, which the
 * theme gives in pixels on a 1920 by 1080 slide. A web page's text does not grow with the screen as
 * a slide's does, and is about three quarters of a slide's size, so the line is drawn three
 * quarters as thick: the theme's 4 is the 3 pixels the approved design draws round a page's
 * heading. Never under 1 pixel, which would not show.
 */
export function pageMarkLook(marks: Marks): PageMarkLook {
  return {
    style: marks.mark.style,
    colour: marks.mark.colour,
    colourOnLight: marks.mark.colourOnLight,
    thickness: Math.max(1, marks.mark.thickness * 0.75),
    effect: marks.mark.effect,
    seconds: marks.mark.seconds,
    placement: marks.callout.placement,
    calloutColour: marks.callout.colour,
    calloutBackground: marks.callout.background,
  };
}

/** One mark to draw: the part of the page a CSS selector names, or a piece of text on it. */
export interface PageMark {
  /** Which step it is, from 0 in the demo: the same step run again replaces its mark rather than adding one. */
  id: number;
  selector?: string;
  text?: string;
  /** The words the room reads beside the mark. */
  callout?: string;
}

/**
 * How long the page looks for what a mark names before saying it is not there, in milliseconds. A
 * mark step often comes straight after the step that opened the page, whose parts may still be
 * arriving; a page that is there finds its mark at once, so only a mark that is really missing waits.
 */
export const FIND_WAIT = 3000;

/**
 * The expression that draws `mark` in the page on show, for Chrome to run in it. It answers
 * `{ found: boolean }`. The layer's script comes first, so the expression works even in a page that
 * somehow missed it (the script itself does nothing a second time in one page).
 */
export function markExpression(mark: PageMark, look: PageMarkLook, wait = FIND_WAIT): string {
  return `${PAGE_LAYER}\nwindow.__burfdeckLayer.mark(${JSON.stringify(mark)}, ${JSON.stringify(look)}, ${wait})`;
}

/** The expression that takes every mark off the page on show. */
export const CLEAR_MARKS = "window.__burfdeckLayer?.clearMarks()";

/**
 * Draws demo step `index`'s mark (a `mark-page` step, or a `mark` step) in the page `browser` shows,
 * beside any marks already there, and answers whether what it names was found. A page that went
 * away before answering (a link followed meanwhile) found nothing.
 */
export async function markOnPage(browser: DemoBrowser, index: number, step: DemoStep, look: PageMarkLook): Promise<boolean> {
  const mark: PageMark = {
    id: index,
    ...(step.markPage !== undefined ? { selector: step.markPage } : { text: step.mark ?? "" }),
    ...(step.callout === undefined ? {} : { callout: step.callout }),
  };
  const answer = await browser.evaluate(markExpression(mark, look)).catch(() => undefined);
  return typeof answer === "object" && answer !== null && (answer as { found?: unknown }).found === true;
}

/** Takes every mark off the page `browser` shows, if it is running; a page gone already has none. */
export async function clearPageMarks(browser: DemoBrowser | undefined): Promise<void> {
  if (browser?.running !== true) return;
  await browser.evaluate(CLEAR_MARKS).catch(() => undefined);
}

/** How the pointer looks in a web page: the values the page script is given. */
export interface PagePointerLook {
  /** The dot's colour, as `#RRGGBB`. */
  colour: string;
  /** The dot's width, in pixels on a 1920 by 1080 screen; the page scales it to its window. */
  size: number;
  /** How long the trail behind the dot lasts, in milliseconds; 0 for none. */
  trail: number;
}

/**
 * The pointer's look: the theme's starting look (`[marks]`), with whatever the presenter last chose
 * on the phone (`style`) in its place. The phone's size is a fraction between the theme's smallest
 * and largest dot, and its colour one of the theme's five, by name.
 *
 * The size is not made smaller for a web page as a mark's line is: the dot belongs to the window,
 * not to the page's text, so it is scaled to the window as a slide is, and is the same size in the
 * room whether the slide, the terminal or the browser is on show.
 */
export function pagePointerLook(marks: Marks, style?: PointerStyle): PagePointerLook {
  const pointer = marks.pointer;
  const fraction = Math.min(1, Math.max(0, style?.size ?? pointer.size));
  return {
    colour: pointer.colours[style?.colour ?? pointer.colour],
    size: pointer.sizeMin + fraction * (pointer.sizeMax - pointer.sizeMin),
    trail: Math.min(2000, Math.max(0, style?.trail ?? pointer.trail)),
  };
}

/**
 * The expression that moves the pointer in the page on show, with its look: one position, or
 * several in the order they came (a line's positions are each a piece of the line, so none is
 * dropped while the page is busy). The look goes with every position rather than once: a link
 * followed in the page starts a new page, whose layer knows nothing of the old one's look, and the
 * next position then brings the look with it. Setting the same look again costs the page nothing.
 * Nothing happens in a page without the layer (Chrome's own error page, for one).
 */
export function pointerExpression(at: PointerAt | readonly PointerAt[], look: PagePointerLook): string {
  const all = (Array.isArray(at) ? at : [at]) as readonly PointerAt[];
  const positions = all.map((each) => ({ kind: each.kind, stroke: each.stroke, x: each.x, y: each.y }));
  return `((layer) => { if (layer) { layer.pointerStyle(${JSON.stringify(look)}); for (const at of ${JSON.stringify(positions)}) layer.pointer(at); } })(window.__burfdeckLayer)`;
}

/** The expression that takes away the lines drawn from the phone, in the page on show. */
export const CLEAR_DRAWING = "window.__burfdeckLayer?.clearDrawing()";

/** Takes the phone's lines off the page `browser` shows, if it is running; a page gone already has none. */
export async function clearPageDrawing(browser: DemoBrowser | undefined): Promise<void> {
  if (browser?.running !== true) return;
  await browser.evaluate(CLEAR_DRAWING).catch(() => undefined);
}

/**
 * The layer's script. Chrome runs it in every page the demo browser shows, before the page's own
 * scripts (demo-browser.ts), so a page opened by a link or a step has it too; it builds nothing until
 * something is drawn. It is plain JavaScript in a string because it runs in the page, not here;
 * page-layer.test.ts runs it in a real Chrome.
 *
 * Finding text: the page's text is read as the room sees it, with every run of spaces and line
 * breaks as one space (a page's HTML is full of line breaks that show as spaces), and curly quotes
 * the same as straight ones, since a demo.toml is typed with straight ones and web pages often show
 * curly ones. The first match that is on show is marked: a page often has hidden copies of its
 * text (a menu for small screens), and marking one of those would draw nothing.
 *
 * Its colour: whichever of the theme's two mark colours stands out more against the background
 * under the mark, the first colour found going out from the marked part through the parts around it;
 * white when none has one, as a browser draws a page.
 */
export const PAGE_LAYER = String.raw`(() => {
  if (window.__burfdeckLayer !== undefined) return;
  const SVG = "http://www.w3.org/2000/svg";
  const FONT = '"Atkinson Hyperlegible Next", system-ui, sans-serif';

  // ── The layer: one element at the end of <html>, drawn in by parts placed every frame. ──
  let host;
  let root;
  const parts = [];
  let frame;
  const ensure = () => {
    if (host === undefined) {
      host = document.createElement("burfdeck-layer");
      host.setAttribute("aria-hidden", "true");
      for (const [name, value] of [["all", "initial"], ["position", "absolute"], ["left", "0"], ["top", "0"], ["width", "0"], ["height", "0"], ["overflow", "visible"], ["pointer-events", "none"], ["z-index", "2147483647"], ["display", "block"]]) {
        host.style.setProperty(name, value, "important");
      }
      root = host.attachShadow({ mode: "open" });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync([
        ":host { all: initial; }",
        "* { pointer-events: none; }",
        ".piece, .badge, .words, .tail { position: absolute; left: 0; top: 0; margin: 0; box-sizing: border-box; }",
        "svg.piece { display: block; overflow: visible; }",
        ".badge { width: 18px; height: 18px; border-radius: 999px; font: 800 11px/18px " + FONT + "; text-align: center; }",
        ".words { display: flex; align-items: center; gap: 8px; width: max-content; max-width: 320px; min-height: 36px; padding: 7px 12px 7px 7px; border-radius: 8px; font: 700 14px/19px " + FONT + "; }",
        ".words.under { font-size: 15px; line-height: 21px; }",
        ".words .number { flex: none; width: 22px; height: 22px; border-radius: 999px; font: 700 12px/22px " + FONT + "; text-align: center; }",
        ".tail { width: 20px; height: 9px; clip-path: polygon(50% 0, 100% 100%, 0 100%); }",
        // The pointer's own part of the layer: the browser's window, fixed to it, with nothing let
        // past its edges (so a dot at the edge never makes the page scroll further).
        ".screen { position: fixed; left: 0; top: 0; width: 0; height: 0; overflow: hidden; contain: strict; }",
        ".dot { position: absolute; left: 0; top: 0; border-radius: 50%; }",
        // The phone's lines: on the window as the dot is, under the dot.
        ".ink { position: fixed; left: 0; top: 0; width: 0; height: 0; overflow: hidden; contain: strict; }",
        ".ink svg { display: block; width: 100%; height: 100%; overflow: hidden; }",
      ].join("\n"));
      root.adoptedStyleSheets = [sheet];
    }
    // A page that rebuilds its whole document (a few do on navigating within themselves) drops it.
    if (!host.isConnected) document.documentElement.append(host);
    return root;
  };
  /** The screen the page is seen through, without its scroll bars. */
  const viewport = () => {
    const seen = window.visualViewport;
    return { left: 0, top: 0, right: seen ? seen.width : innerWidth, bottom: seen ? seen.height : innerHeight };
  };
  const placeAll = () => {
    if (host === undefined || parts.length === 0) return;
    if (!host.isConnected) document.documentElement.append(host);
    // Where the page's top-left corner is on the screen: a place on the screen, less this, is the
    // same place in the layer.
    const origin = host.getBoundingClientRect();
    const view = viewport();
    for (const part of parts) part.place(origin, view);
  };
  const tick = () => {
    frame = undefined;
    if (parts.length === 0) return;
    placeAll();
    frame = requestAnimationFrame(tick);
  };
  const addPart = (part) => {
    ensure();
    if (!parts.includes(part)) parts.push(part);
    placeAll();
    if (frame === undefined) frame = requestAnimationFrame(tick);
  };
  const removePart = (part) => {
    const at = parts.indexOf(part);
    if (at !== -1) parts.splice(at, 1);
  };

  // ── Drawing helpers ──
  /** Puts an element at a place in the layer, and sizes it; written only when it changed. */
  const put = (element, x, y, width, height) => {
    const key = x + "," + y + "," + width + "," + height;
    if (element.burfdeckAt === key) return;
    element.burfdeckAt = key;
    element.style.setProperty("transform", "translate(" + x + "px, " + y + "px)");
    if (width !== undefined) {
      element.style.setProperty("width", width + "px");
      element.style.setProperty("height", height + "px");
    }
  };
  const svg = (name, attributes) => {
    const made = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
    return made;
  };
  const box = (left, top, right, bottom) => ({ left, top, right, bottom });
  /** A box cut back to fit inside another. */
  const within = (inner, outer) => box(Math.max(inner.left, outer.left), Math.max(inner.top, outer.top), Math.min(inner.right, outer.right), Math.min(inner.bottom, outer.bottom));
  const union = (a, b) => box(Math.min(a.left, b.left), Math.min(a.top, b.top), Math.max(a.right, b.right), Math.max(a.bottom, b.bottom));
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  // ── Colours ──
  const parse = (text) => {
    const found = /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\)/.exec(text);
    if (found === null) return undefined;
    const alpha = found[4] === undefined ? 1 : found[4].endsWith("%") ? parseFloat(found[4]) / 100 : parseFloat(found[4]);
    return { r: +found[1], g: +found[2], b: +found[3], alpha };
  };
  const hex = (text) => ({ r: parseInt(text.slice(1, 3), 16), g: parseInt(text.slice(3, 5), 16), b: parseInt(text.slice(5, 7), 16), alpha: 1 });
  const luminance = ({ r, g, b }) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (a, b) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };
  const backgroundOf = (element) => {
    for (let at = element; at; at = at.parentElement) {
      const colour = parse(getComputedStyle(at).backgroundColor);
      if (colour !== undefined && colour.alpha >= 0.5) return colour;
    }
    return { r: 255, g: 255, b: 255, alpha: 1 };
  };

  // ── Finding what a mark names ──
  const shown = (element) => element !== null && (typeof element.checkVisibility !== "function" || element.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  const SKIPPED = new Set(["script", "style", "noscript", "template", "head", "title"]);
  const same = (text) => text.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"');
  const findElement = (selector) => {
    let all;
    try {
      all = document.querySelectorAll(selector);
    } catch {
      return undefined;
    }
    for (const element of all) if (shown(element) && rectsOf(element).length > 0) return element;
    return undefined;
  };
  const findText = (wanted) => {
    const needle = same(wanted.replace(/\s+/g, " ").trim());
    if (needle === "") return undefined;
    // The page's text, as one string with each run of spaces as one, and where each letter came from.
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.nodeType === 1 ? (SKIPPED.has(node.localName) || node === host ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
    });
    let text = "";
    const from = [];
    let space = true;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const data = node.data;
      for (let at = 0; at < data.length; at++) {
        if (/\s/.test(data[at])) {
          if (space) continue;
          space = true;
          text += " ";
        } else {
          space = false;
          text += data[at];
        }
        from.push(node, at);
      }
    }
    text = same(text);
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
      const end = at + needle.length - 1;
      const range = document.createRange();
      range.setStart(from[at * 2], from[at * 2 + 1]);
      range.setEnd(from[end * 2], from[end * 2 + 1] + 1);
      if (shown(range.startContainer.parentElement) && rectsOf(range).length > 0) return range;
    }
    return undefined;
  };
  /** Where a marked part is on the screen: one box for an element, one a line for text. */
  const rectsOf = (target) => {
    if (target instanceof Element) {
      const whole = target.getBoundingClientRect();
      return whole.width > 0 || whole.height > 0 ? [box(whole.left, whole.top, whole.right, whole.bottom)] : [];
    }
    const lines = [];
    for (const piece of target.getClientRects()) {
      if (piece.width === 0 || piece.height === 0) continue;
      const line = lines.find((each) => Math.min(each.bottom, piece.bottom) - Math.max(each.top, piece.top) > 0.5 * Math.min(each.bottom - each.top, piece.height));
      if (line === undefined) lines.push(box(piece.left, piece.top, piece.right, piece.bottom));
      else Object.assign(line, union(line, piece));
    }
    return lines.sort((a, b) => a.top - b.top);
  };
  const elementOf = (target) => (target instanceof Element ? target : target.startContainer.parentElement);
  /** Whether what a mark found is still in the page as it was found. */
  const still = (mark) => {
    if (mark.target === undefined) return false;
    if (mark.target instanceof Element) return mark.target.isConnected;
    const range = mark.target;
    return !range.collapsed && range.startContainer.isConnected && range.endContainer.isConnected && same(range.toString().replace(/\s+/g, " ").trim()) === mark.needle;
  };

  // ── The marks ──
  const marks = [];
  /** How the mark's outline sits round what it marks, in pixels: the approved design's. */
  const AROUND = { x: 8, y: 5, radius: 6 };
  /** Brings a new piece of a mark in, as the theme says: at once, fading in, or drawn on as a pen would. */
  const comeIn = (element, line, look) => {
    const duration = look.seconds * 1000;
    if (look.effect === "appear" || !(duration > 0)) return;
    if (look.effect === "fade") element.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: "ease-out" });
    else if (line !== undefined) line.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration, easing: "ease-in-out" });
    else element.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration, easing: "ease-in-out" });
  };
  const newPiece = (mark) => {
    const look = mark.look;
    const thickness = look.thickness;
    if (look.style === "highlighter") {
      const wash = document.createElement("div");
      wash.className = "piece";
      for (const [name, value] of [["background", mark.colour], ["opacity", "0.35"], ["border-radius", "3px"]]) wash.style.setProperty(name, value);
      return { element: wash };
    }
    const drawing = svg("svg", { class: "piece" });
    const line =
      look.style === "box"
        ? svg("rect", { rx: AROUND.radius, fill: "none", stroke: mark.colour, "stroke-width": thickness, pathLength: 1 })
        : svg("line", { stroke: mark.colour, "stroke-width": thickness, pathLength: 1 });
    // Measured as 1 long, so a dash the whole length, moved from off to on, draws it.
    line.style.setProperty("stroke-dasharray", "1");
    drawing.append(line);
    return { element: drawing, line };
  };
  /** Puts a mark's pieces on its text's lines, as they are now. Answers its outline on the screen. */
  const placeMark = (mark, origin, view) => {
    if (!still(mark) && Date.now() >= mark.lookAgain) {
      // The page replaced what was marked (a page rebuilds parts of itself as it updates): found
      // again, no more often than twice a second, since reading a large page takes a moment.
      mark.target = mark.find();
      mark.lookAgain = Date.now() + 500;
    }
    const rects = mark.target === undefined ? [] : rectsOf(mark.target);
    while (mark.pieces.length > rects.length) mark.pieces.pop().element.remove();
    while (mark.pieces.length < rects.length) {
      const piece = newPiece(mark);
      root.append(piece.element);
      if (mark.fresh) comeIn(piece.element, piece.line, mark.look);
      mark.pieces.push(piece);
    }
    mark.fresh = false;
    const t = mark.look.thickness;
    let outline;
    rects.forEach((rect, index) => {
      const piece = mark.pieces[index];
      // Cut back to the screen, or to the part itself where it is off the screen: never past the
      // page's edge, where it would make the page scroll further.
      const bounds = union(view, rect);
      if (mark.look.style === "box") {
        const around = within(box(rect.left - AROUND.x - t / 2, rect.top - AROUND.y - t / 2, rect.right + AROUND.x + t / 2, rect.bottom + AROUND.y + t / 2), bounds);
        const width = around.right - around.left;
        const height = around.bottom - around.top;
        put(piece.element, around.left - origin.left, around.top - origin.top, width, height);
        for (const [name, value] of [["x", t / 2], ["y", t / 2], ["width", Math.max(0, width - t)], ["height", Math.max(0, height - t)]]) piece.line.setAttribute(name, String(value));
        outline = outline === undefined ? around : union(outline, around);
      } else if (mark.look.style === "underline") {
        const under = within(box(rect.left, rect.bottom + 2, rect.right, rect.bottom + 2 + t), bounds);
        const width = under.right - under.left;
        put(piece.element, under.left - origin.left, under.top - origin.top, width, t);
        for (const [name, value] of [["x1", 0], ["y1", t / 2], ["x2", width], ["y2", t / 2]]) piece.line.setAttribute(name, String(value));
        outline = outline === undefined ? union(rect, under) : union(outline, union(rect, under));
      } else {
        const wash = within(box(rect.left - 2, rect.top - 1, rect.right + 2, rect.bottom + 1), bounds);
        put(piece.element, wash.left - origin.left, wash.top - origin.top, wash.right - wash.left, wash.bottom - wash.top);
        outline = outline === undefined ? wash : union(outline, wash);
      }
    });
    return outline;
  };
  /** A callout's words: the number, and the words beside it, on the theme's panel. */
  const newWords = (mark, under) => {
    const words = document.createElement("div");
    words.className = under ? "words under" : "words";
    words.style.setProperty("background", mark.look.calloutBackground);
    words.style.setProperty("color", mark.look.calloutColour);
    const number = document.createElement("span");
    number.className = "number";
    number.style.setProperty("background", mark.look.calloutColour);
    number.style.setProperty("color", mark.look.calloutBackground);
    const text = document.createElement("span");
    text.textContent = mark.callout;
    words.append(number, text);
    root.append(words);
    if (mark.look.effect !== "appear" && mark.look.seconds > 0) words.animate([{ opacity: 0 }, { opacity: 1 }], { duration: mark.look.seconds * 1000, easing: "ease-out" });
    return words;
  };
  const drop = (element) => {
    element?.remove();
    return undefined;
  };
  const marksPart = {
    place: (origin, view) => {
      const outlines = marks.map((mark) => placeMark(mark, origin, view));
      // The callouts, numbered in the order their marks came in. "margin": a number badge on each
      // mark's top-right corner, and its words level with the mark at the screen's edge, on
      // whichever side of the mark has more room, moved down past any callout already there so
      // none covers another. "under": the newest
      // mark's words alone, in a bubble under it pointing up at it; earlier marks keep their
      // outline, and their words go.
      const taken = [];
      let number = 0;
      marks.forEach((mark, index) => {
        if (mark.callout === undefined) return;
        number += 1;
        const outline = outlines[index];
        const under = mark.look.placement === "under";
        const showing = outline !== undefined && (!under || index === marks.length - 1);
        if (!showing) {
          mark.badge = drop(mark.badge);
          mark.words = drop(mark.words);
          mark.tail = drop(mark.tail);
          return;
        }
        mark.words ??= newWords(mark, under);
        mark.words.firstChild.textContent = String(number);
        const width = mark.words.offsetWidth;
        const height = mark.words.offsetHeight;
        const bounds = union(box(view.left + 8, view.top + 8, view.right - 8, view.bottom - 8), outline);
        let x;
        let y;
        if (under) {
          mark.badge = drop(mark.badge);
          if (mark.tail === undefined) {
            mark.tail = document.createElement("div");
            mark.tail.className = "tail";
            mark.tail.style.setProperty("background", mark.look.calloutBackground);
            root.append(mark.tail);
          }
          x = Math.max(bounds.left, Math.min(outline.left + 6, bounds.right - width));
          y = outline.bottom + 10;
          put(mark.tail, Math.max(bounds.left, Math.min(outline.left + 26, bounds.right - 20)) - origin.left, y - 9 - origin.top);
        } else {
          mark.tail = drop(mark.tail);
          if (mark.badge === undefined) {
            mark.badge = document.createElement("div");
            mark.badge.className = "badge";
            mark.badge.style.setProperty("background", mark.look.calloutBackground);
            mark.badge.style.setProperty("color", mark.look.calloutColour);
            root.append(mark.badge);
          }
          mark.badge.textContent = String(number);
          const around = union(view, outline);
          put(mark.badge, Math.min(outline.right - 9, around.right - 18) - origin.left, Math.max(outline.top - 9, around.top) - origin.top);
          const right = view.right - outline.right;
          const left = outline.left - view.left;
          // Against the screen's edge, where a page's margin usually is, so the words cover as
          // little of the page as they can; never over their own mark.
          if (right >= width + 32 || right >= left) x = Math.max(outline.right + 16, view.right - 16 - width);
          else x = Math.min(outline.left - 16 - width, view.left + 16);
          y = (outline.top + outline.bottom) / 2 - height / 2;
          // Clear of the callouts already placed, moved down past each in turn.
          for (let moved = true; moved; ) {
            moved = false;
            for (const other of taken) {
              if (overlaps(box(x, y, x + width, y + height), other)) {
                y = other.bottom + 8;
                moved = true;
              }
            }
          }
        }
        x = Math.max(bounds.left, Math.min(x, bounds.right - width));
        y = Math.max(bounds.top, Math.min(y, bounds.bottom - height));
        taken.push(box(x, y, x + width, y + height));
        put(mark.words, x - origin.left, y - origin.top);
      });
    },
  };
  const removeMark = (mark) => {
    for (const piece of mark.pieces) piece.element.remove();
    drop(mark.badge);
    drop(mark.words);
    drop(mark.tail);
  };
  const clearMarks = () => {
    for (const mark of marks.splice(0)) removeMark(mark);
    removePart(marksPart);
  };
  /**
   * Draws a mark, beside any already drawn, and answers whether what it names was found. Looks
   * again every tenth of a second for up to "wait" milliseconds, for a page still arriving.
   */
  const mark = async (spec, look, wait) => {
    const needle = spec.text === undefined ? undefined : same(spec.text.replace(/\s+/g, " ").trim());
    const find = spec.selector !== undefined ? () => findElement(spec.selector) : () => findText(spec.text ?? "");
    let target = find();
    for (const until = Date.now() + (wait ?? 0); target === undefined && Date.now() < until; target = find()) {
      await new Promise((done) => setTimeout(done, 100));
    }
    // The same step run again: its mark is drawn afresh, in its place among the others.
    const before = marks.findIndex((each) => each.id === spec.id);
    if (before !== -1) removeMark(marks.splice(before, 1)[0]);
    if (target === undefined) {
      if (marks.length === 0) removePart(marksPart);
      else addPart(marksPart);
      return { found: false };
    }
    const start = elementOf(target);
    const under = look.style === "highlighter" || !(target instanceof Element) ? start : (start.parentElement ?? start);
    const background = backgroundOf(under);
    const colour = contrast(hex(look.colour), background) >= contrast(hex(look.colourOnLight), background) ? look.colour : look.colourOnLight;
    const made = { id: spec.id, find, needle, target, look, colour, callout: spec.callout, pieces: [], fresh: true, lookAgain: 0 };
    marks.splice(before === -1 ? marks.length : before, 0, made);
    // Out of sight, it is brought into view, so the room sees what the presenter marked.
    const lines = rectsOf(target);
    const view = viewport();
    if (lines.length > 0 && !lines.every((line) => line.top >= view.top && line.bottom <= view.bottom && line.left >= view.left && line.right <= view.right)) {
      start?.scrollIntoView({ block: "center", inline: "nearest" });
    }
    addPart(marksPart);
    return { found: true };
  };

  // ── The phone's pointer ──
  // The approved design's dot (Penpot, "Phone remote", "Pointer looks"), drawn as the presenting
  // windows draw it over a slide (apps/desktop/src/view/pointer-layer.ts), so the room sees one
  // pointer whatever is on show: the colour, ringed in white with a thin dark edge outside the
  // white, so every one of the five colours shows on a light page, a dark one and one in the same
  // colour; a soft glow of its colour; and a trail of smaller, fainter beads behind it.
  const RING = "#FFFDF8";
  const EDGE = "#141114";
  /**
   * How long the dot stays with no position from the phone. The phone sends at least every tenth
   * of a second while its pointer is on, so silence this long means it has gone (out of range,
   * asleep), and a dot left on the room's screen would be stuck there. The presenting windows and
   * the remote service use the same figure (POINTER_SILENCE), so no surface keeps a dot longer.
   */
  const SILENCE = ${POINTER_SILENCE};
  /**
   * How quickly the dot catches up with the newest position: about two thirds of the way in this
   * many milliseconds, however often frames come. Positions arrive from the phone's Bluetooth link
   * unevenly, sometimes two together after a wait; drawn exactly where each says, the dot stutters.
   * Moving part of the way on each frame, it glides. The presenting windows use the same figure.
   */
  const GLIDE_MS = 35;
  /** The most beads a trail is drawn with: a fast sweep with a two-second trail stops here. */
  const MOST_BEADS = 80;
  const pointerLook = { colour: "#E0383E", size: 40, trail: 300 };
  let screen;
  let dot;
  const beads = [];
  /** Where the phone says the dot is, as fractions of the window; undefined while it is off. */
  let wanted;
  /** Where the dot is drawn, in pixels of the window, moving towards "wanted". */
  let drawn;
  /** When a position last came, and when the dot was last drawn. */
  let heard = 0;
  let lastDrawn = 0;
  /** Where the dot was drawn on recent frames, and when, newest last: what the trail follows. */
  const history = [];
  /** How far the pointer's screen has been moved to sit on the window (see placePointer). */
  let shift = { x: 0, y: 0 };
  const pointerOff = () => {
    wanted = undefined;
    drawn = undefined;
    history.length = 0;
    // A line ends when the pointer goes: positions for the same line after a silence start a new
    // piece of it, rather than a straight jump from where it stopped.
    pen = undefined;
    if (screen !== undefined) screen.style.setProperty("display", "none");
    removePart(pointerPart);
  };
  /** The dot's look, worked out again only when its colour or its width on the screen changes. */
  let styledFor;
  const styleDot = (width) => {
    const key = pointerLook.colour + "," + width;
    if (styledFor === key) return;
    styledFor = key;
    // The ring about a ninth of the dot's width and the edge a twentieth, never so thin they vanish
    // on a small dot; the glow drawn round the edge, behind both.
    const ring = Math.max(2, width * 0.11);
    const edge = Math.max(1.25, width * 0.055);
    dot.style.setProperty("background", pointerLook.colour);
    dot.style.setProperty("box-shadow", "0 0 0 " + ring + "px " + RING + ", 0 0 0 " + (ring + edge) + "px " + EDGE + ", 0 0 " + width * 0.6 + "px " + (ring + edge) + "px " + pointerLook.colour + "73");
    for (const each of beads) each.style.setProperty("background", pointerLook.colour);
  };
  /**
   * The trail: beads of the dot's colour along the path it took in the last "trail" milliseconds,
   * a little more than a dot's width apart, the newest a whole space behind the dot (so none hides
   * under it), nearly as large as the dot and over half opaque, the oldest a third of its size and
   * all but gone. Spaced by distance rather than one a frame, so a slow movement does not pile beads
   * into a smear and a fast one is still a line of beads. The presenting windows draw it the same.
   */
  const placeTrail = (now, size) => {
    let used = 0;
    if (pointerLook.trail > 0 && history.length > 1) {
      const spacing = Math.max(3, size * 1.05);
      let left = spacing;
      walk: for (let index = history.length - 1; index > 0; index--) {
        const from = history[index];
        const to = history[index - 1];
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        let along = 0;
        while (length - along >= left) {
          along += left;
          left = spacing;
          const part = along / length;
          // 1 for a bead laid just now, 0 for one as old as the trail lasts.
          const fresh = 1 - (now - (from.t + (to.t - from.t) * part)) / pointerLook.trail;
          if (fresh <= 0 || used === MOST_BEADS) break walk;
          if (used === beads.length) {
            const bead = document.createElement("div");
            bead.className = "dot";
            bead.style.setProperty("background", pointerLook.colour);
            beads.push(bead);
            screen.insertBefore(bead, dot);
          }
          const bead = beads[used++];
          const across = size * (0.3 + 0.55 * fresh);
          bead.style.setProperty("visibility", "visible");
          bead.style.setProperty("opacity", String(0.08 + 0.5 * fresh * fresh));
          put(bead, from.x + (to.x - from.x) * part - across / 2, from.y + (to.y - from.y) * part - across / 2, across, across);
        }
        left -= length - along;
      }
    }
    for (let index = used; index < beads.length; index++) beads[index].style.setProperty("visibility", "hidden");
  };
  const placePointer = (origin, view) => {
    const now = performance.now();
    if (wanted === undefined || now - heard > SILENCE) {
      pointerOff();
      return;
    }
    if (screen === undefined) {
      screen = document.createElement("div");
      screen.className = "screen";
      dot = document.createElement("div");
      dot.className = "dot";
      screen.append(dot);
    }
    if (!screen.isConnected) root.append(screen);
    screen.style.setProperty("display", "block");
    const width = view.right - view.left;
    const height = view.bottom - view.top;
    shift = pin(screen, shift, view);
    // The theme's size is for a 1920 by 1080 screen: scaled to this window as a slide is fitted.
    const size = pointerLook.size * Math.min(width / 1920, height / 1080);
    styleDot(size);
    const target = { x: wanted.x * width, y: wanted.y * height };
    if (drawn === undefined) drawn = target;
    else {
      const part = 1 - Math.exp(-Math.max(0, now - lastDrawn) / GLIDE_MS);
      drawn = { x: drawn.x + (target.x - drawn.x) * part, y: drawn.y + (target.y - drawn.y) * part };
    }
    lastDrawn = now;
    history.push({ x: drawn.x, y: drawn.y, t: now });
    // Kept just past the trail's length, so the trail's oldest bead can be found between two places.
    while (history.length > 2 && history[1].t < now - pointerLook.trail) history.shift();
    put(dot, drawn.x - size / 2, drawn.y - size / 2, size, size);
    placeTrail(now, size);
  };
  /**
   * Puts a part that belongs to the window (the pointer's screen, the lines) on the window, and
   * answers how far it had to be moved. Fixed to the window, it should sit there already; a page
   * that transforms its own <html> pins fixed parts to the page instead, so the part is moved by
   * whatever is left over.
   */
  const pin = (element, moved, view) => {
    const at = element.getBoundingClientRect();
    const next = { x: moved.x + view.left - at.left, y: moved.y + view.top - at.top };
    put(element, next.x, next.y, view.right - view.left, view.bottom - view.top);
    return next;
  };
  const pointerPart = { place: (origin, view) => placePointer(origin, view) };

  // ── Lines drawn from the phone ──
  // Held down, the phone's Pointer key draws: each line is the pointer's positions while it was held,
  // in the pointer's colour, with a faint dark edge a little wider than the line so it shows on a
  // light page and a dark one, and round ends and corners (the approved design's "Room screen /
  // Drawing from the phone"). Drawn as the presenting windows draw them over a slide
  // (apps/desktop/src/view/pointer-layer.ts), so a line looks the same whatever is on show.
  const INK_EDGE = "rgba(26, 23, 26, 0.35)";
  /** The lines, oldest first: each its line number, colour, width and points (fractions of the window). */
  const strokes = [];
  /** The line being drawn now, or undefined. */
  let pen;
  let ink;
  let inkEdges;
  let inkLines;
  let inkShift = { x: 0, y: 0 };
  /**
   * A line's width on a 1920 by 1080 screen: a quarter of the dot's, so it is clearly thinner than
   * the dot at the pen's tip and grows and shrinks with the size the presenter chose for it.
   */
  const lineWidth = (dotSize) => dotSize * 0.25;
  /** The faint edge's width: the line's, and a quarter of it again on each side, at least a pixel. */
  const edgeWidth = (width) => width + 2 * Math.max(1, width * 0.25);
  /**
   * A line's points as an SVG path: through the middle of each pair of points with a gentle curve,
   * so the corners between positions 16 ms apart do not show. The last point may be the dot's own
   * place, so the line being drawn ends under the dot rather than a little ahead of it.
   */
  const pathOf = (points, last) => {
    const all = last === undefined ? points : [...points.slice(0, -1), last];
    if (all.length === 0) return "";
    let d = "M" + all[0].x.toFixed(1) + " " + all[0].y.toFixed(1);
    if (all.length === 1) return d + "l0.01 0";
    for (let at = 1; at < all.length - 1; at++) {
      const here = all[at];
      const next = all[at + 1];
      d += "Q" + here.x.toFixed(1) + " " + here.y.toFixed(1) + " " + ((here.x + next.x) / 2).toFixed(1) + " " + ((here.y + next.y) / 2).toFixed(1);
    }
    const end = all[all.length - 1];
    return d + "L" + end.x.toFixed(1) + " " + end.y.toFixed(1);
  };
  const placeInk = (origin, view) => {
    if (strokes.length === 0) {
      removePart(inkPart);
      return;
    }
    if (ink === undefined) {
      ink = document.createElement("div");
      ink.className = "ink";
      const drawing = svg("svg", {});
      inkEdges = svg("g", { fill: "none", stroke: INK_EDGE, "stroke-linecap": "round", "stroke-linejoin": "round" });
      inkLines = svg("g", { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
      // Every edge under every line, so a line drawn across another does not cut it with its edge.
      drawing.append(inkEdges, inkLines);
      ink.append(drawing);
    }
    // Under the pointer's dot, which is put in the layer before or after it.
    if (!ink.isConnected) root.insertBefore(ink, screen !== undefined && screen.isConnected ? screen : null);
    ink.style.setProperty("display", "block");
    inkShift = pin(ink, inkShift, view);
    const width = view.right - view.left;
    const height = view.bottom - view.top;
    const scale = Math.min(width / 1920, height / 1080);
    for (const line of strokes) {
      if (line.edge === undefined) {
        line.edge = svg("path", {});
        line.path = svg("path", { stroke: line.colour });
        inkEdges.append(line.edge);
        inkLines.append(line.path);
      }
      // The line being drawn ends under the dot, wherever the dot has glided to by now.
      const tip = line === pen && drawn !== undefined ? drawn : undefined;
      const key = width + "," + height + "," + line.points.length + (tip === undefined ? "" : "," + tip.x + "," + tip.y);
      if (line.drawnFor === key) continue;
      line.drawnFor = key;
      const d = pathOf(line.points.map((point) => ({ x: point.x * width, y: point.y * height })), tip);
      const across = lineWidth(line.size) * scale;
      line.edge.setAttribute("d", d);
      line.edge.setAttribute("stroke-width", String(edgeWidth(across)));
      line.path.setAttribute("d", d);
      line.path.setAttribute("stroke-width", String(across));
    }
  };
  const inkPart = { place: (origin, view) => placeInk(origin, view) };
  /** Takes every line away: the phone's Clear, a new demo step, or the page moving under them. */
  const clearDrawing = () => {
    strokes.length = 0;
    pen = undefined;
    if (ink !== undefined) {
      inkEdges.replaceChildren();
      inkLines.replaceChildren();
      ink.style.setProperty("display", "none");
    }
    removePart(inkPart);
  };
  // The page moving under the lines takes them away: a scroll of the page or of any part of it
  // (caught on its way down, since a part's own scroll does not reach the window otherwise), and
  // the window changing size, which reflows the page.
  addEventListener("scroll", () => {
    if (strokes.length > 0) clearDrawing();
  }, { capture: true, passive: true });
  addEventListener("resize", () => {
    if (strokes.length > 0) clearDrawing();
  }, { passive: true });
  /**
   * The pen at x, y (fractions of the window): "draw" carries line "stroke" on to there, starting
   * it if it is not the line being drawn; "lift" ends it there. A lift for a line not being drawn
   * draws nothing, since every position of that line went missing.
   */
  const penAt = (kind, stroke, x, y) => {
    if (pen === undefined || pen.stroke !== stroke) {
      pen = undefined;
      if (kind !== "draw") return;
      pen = { stroke, colour: pointerLook.colour, size: pointerLook.size, points: [] };
      strokes.push(pen);
    }
    const last = pen.points[pen.points.length - 1];
    if (last === undefined || last.x !== x || last.y !== y) pen.points.push({ x, y });
    if (kind === "lift") pen = undefined;
    if (!parts.includes(inkPart)) addPart(inkPart);
  };
  /**
   * Moves the pointer: "at" is the phone's, with x and y as fractions of the window, 0 to 1 across
   * and down. "point" shows the dot there; "off" hides it at once. "draw" shows it there too and
   * carries line "at.stroke" on to it; "lift" shows it there and ends that line. Any other kind
   * ends the line being drawn, so a lift that went missing never leaves a line waiting to be joined
   * to a later one.
   */
  const pointer = (at) => {
    if (at === null || typeof at !== "object" || (at.kind !== "point" && at.kind !== "draw" && at.kind !== "lift")) {
      pointerOff();
      return;
    }
    const fraction = (value) => (typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);
    wanted = { x: fraction(at.x), y: fraction(at.y) };
    heard = performance.now();
    if (at.kind === "point") pen = undefined;
    else penAt(at.kind, typeof at.stroke === "number" ? at.stroke : 0, wanted.x, wanted.y);
    // Drawn by the layer on each frame, not here on each position: positions come about as often as
    // frames do, and drawing on both would do the work twice. Only a dot not yet shown is drawn now.
    if (!parts.includes(pointerPart)) addPart(pointerPart);
  };
  /** Changes how the pointer looks: its colour, its width on a 1920 by 1080 screen, and its trail in milliseconds. */
  const pointerStyle = (look) => {
    if (look === null || typeof look !== "object") return;
    if (typeof look.colour === "string" && /^#[0-9a-fA-F]{6}$/.test(look.colour)) pointerLook.colour = look.colour;
    if (typeof look.size === "number" && look.size > 0) pointerLook.size = look.size;
    if (typeof look.trail === "number" && look.trail >= 0) pointerLook.trail = look.trail;
  };

  Object.defineProperty(window, "__burfdeckLayer", { value: Object.freeze({ mark, clearMarks, pointer, pointerStyle, clearDrawing }), enumerable: false });
})();`;
