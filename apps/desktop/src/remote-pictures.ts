// The phone remote's pictures of every slide: how the app's main process gets them from a deck's
// server (docs/remote.md, "Slide pictures"; issue 231). picture-sender.ts sends them to the phone.
//
// A phone shows a picture of the slide on show, so the presenter can see it while facing the
// room. It cannot draw the slide itself: whether text fits, and so where a page spills onto a
// second screen, is decided only by the measurer, Electron's own Chromium (CLAUDE.md, the four
// rules), and a phone's browser would break the lines differently. So the measurer draws each
// slide, as it does for `pnpm export` and the assistant's `render_slide`, and the phone is sent
// the pictures.
//
// They are made once per presentation, when presenting starts (or when the first phone says
// hello during a presentation, if none was connected when it started). A deck is not edited while
// it is presented, so they are never made again for an edit.
//
// How they are made. The Bluetooth service lives in the app's main process, one for the whole
// laptop, while each open deck has its own server, which drives that deck's measurer. So the main
// process asks the server, over the same WebSocket the window and the assistant tools use, for
// one slide at a time (`remote-picture` in protocol.ts), and the server has its measurer draw it
// 720 pixels wide as a JPEG. One at a time rather than all at once because the slide on show must
// reach the phone first: asking for the whole deck in one message would hold that one back until
// the last slide was drawn, several seconds for a long lecture.
//
// The slide on show is drawn first, and the answer says how many slides there are and their size,
// which the phone must be told before any picture is sent. The rest are then drawn in the
// background, one after another, the next few slides first; a picture the sender wants before its
// turn is drawn at once. Drawing is about 85 ms a slide and sending one over Bluetooth about half
// a second, so the drawing stays well ahead of the sending.
import type { ClientMessage, ServerMessage } from "./protocol.js";

/** One slide drawn for the phone: the JPEG, its size, and how many slides the deck has in all. */
export interface DrawnSlide {
  slides: number;
  width: number;
  height: number;
  jpeg: Uint8Array;
}

/** Draws one slide for the phone, by the number its footer shows (from 1). */
export type DrawSlide = (slide: number) => Promise<DrawnSlide>;

/** One presentation's set of pictures, as the sender needs them. */
export interface SlidePictures {
  /** Names this set, for the phone: a new one each time presenting starts (docs/remote.md, `pictures`). */
  readonly set: string;
  /** How many slides, so how many pictures, numbered from 1 as the footers number them. */
  readonly slides: number;
  /** Each picture's size in pixels. */
  readonly width: number;
  readonly height: number;
  /** Slide `slide`'s JPEG: at once if drawn, or as soon as it is. Rejects when it could not be drawn. */
  picture(slide: number): Promise<Uint8Array>;
  /** Stops drawing in the background, when presenting ends. Pictures already drawn stay. */
  stop(): void;
}

/** How many slides after the one on show are drawn before the rest (and sent before them). */
export const AHEAD = 3;

/**
 * A new set name: eight letters and digits at random. It only has to differ from the set a phone
 * kept from an earlier presentation, so that the phone throws that set away rather than showing
 * old pictures for a deck that has since been edited.
 */
export function newSetName(): string {
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => letters[byte % letters.length]).join("");
}

/**
 * Starts making a presentation's pictures: draws `first` (the slide on show) and answers once it
 * is drawn, then draws every other slide in the background, the `AHEAD` after `first` before the
 * rest. Rejects when the first cannot be drawn, which means the deck's server cannot draw at all.
 */
export async function makeSlidePictures(draw: DrawSlide, first: number): Promise<SlidePictures> {
  const opening = await draw(first);
  const { slides, width, height } = opening;
  const made = new Map<number, Promise<Uint8Array>>([[first, Promise.resolve(opening.jpeg)]]);
  const start = (slide: number): Promise<Uint8Array> => {
    const making = draw(slide).then((drawn) => drawn.jpeg);
    // Nobody may be waiting for a picture drawn ahead; its failure is said when it is asked for.
    making.catch(() => undefined);
    made.set(slide, making);
    return making;
  };
  const queue: number[] = [];
  for (let slide = first + 1; slide <= Math.min(slides, first + AHEAD); slide++) queue.push(slide);
  for (let slide = 1; slide <= slides; slide++) if (!queue.includes(slide) && slide !== first) queue.push(slide);
  let stopped = false;
  void (async () => {
    // One at a time, so a page the author types meanwhile waits for at most one picture.
    for (let slide = queue.shift(); slide !== undefined && !stopped; slide = queue.shift()) {
      await (made.get(slide) ?? start(slide)).catch(() => undefined);
    }
  })();
  return {
    set: newSetName(),
    slides,
    width,
    height,
    picture(slide) {
      if (!Number.isInteger(slide) || slide < 1 || slide > slides) return Promise.reject(new Error(`There is no slide ${slide}; the deck has ${slides}.`));
      return made.get(slide) ?? start(slide);
    },
    stop() {
      stopped = true;
    },
  };
}

/** A connection to a deck's server for drawing its slides' pictures, and how to close it. */
export interface PictureDrawer {
  draw: DrawSlide;
  close(): void;
}

/**
 * Connects to a deck's server at `url` (ws://127.0.0.1:<port>/, as `OpenDeck.server` in
 * assistant.ts gives it) to draw its slides for the phone, in `layoutSet` or, without one, the set
 * the deck is viewed and presented in.
 *
 * It opens a connection of its own rather than sharing one with the rest of the remote: a picture
 * is some 40 KB of text in one message, and on a connection of its own it never holds up a
 * message saying the slide changed.
 */
export function drawFromServer(url: string, layoutSet?: string): Promise<PictureDrawer> {
  return new Promise((connected, failed) => {
    const socket = new WebSocket(url);
    const waiting = new Map<number, { resolve: (drawn: DrawnSlide) => void; reject: (error: Error) => void }>();
    let next = 1;
    const fail = (error: Error): void => {
      for (const pending of waiting.values()) pending.reject(error);
      waiting.clear();
    };
    socket.addEventListener("open", () => {
      connected({
        draw(slide) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("The deck's burfdeck server has closed."));
          const id = next++;
          const message: ClientMessage = { type: "remote-picture", id, slide, ...(layoutSet === undefined ? {} : { layoutSet }) };
          const answer = new Promise<DrawnSlide>((resolve, reject) => waiting.set(id, { resolve, reject }));
          socket.send(JSON.stringify(message));
          return answer;
        },
        close() {
          socket.close();
        },
      });
    });
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      // The server also sends this connection everything it sends a window (the deck, pages as
      // they are typed); only the answers matter here.
      if (message.type === "remote-picture") {
        waiting.get(message.id)?.resolve({ slides: message.slides, width: message.width, height: message.height, jpeg: Buffer.from(message.jpeg, "base64") });
        waiting.delete(message.id);
      } else if (message.type === "error" && message.id !== undefined && waiting.has(message.id)) {
        waiting.get(message.id)?.reject(new Error(message.message));
        waiting.delete(message.id);
      }
    });
    // A connection that never opened fails the promise; one that closes later fails the pictures
    // still being drawn. (Rejecting a promise already answered does nothing.)
    socket.addEventListener("close", () => {
      failed(new Error(`No burfdeck server answered at ${url}.`));
      fail(new Error("The deck's burfdeck server has closed."));
    });
  });
}
