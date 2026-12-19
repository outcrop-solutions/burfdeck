// The slide pictures, wired into the phone remote's service (docs/remote.md, "Slide pictures").
//
// The pictures are made by remote-pictures.ts and sent, paced by the phones' acknowledgements, by
// picture-sender.ts (issue 231). Neither knows when presenting starts or which slide is on show;
// the service does, from the deck's server. This file is the few lines between them: it turns the
// parts of the lecture the service hears about (picture-seam.ts, `lecture`) into the sender's
// start, stop and showing, and passes the phones' messages straight on.
//
// Pictures are made only while presenting, and only once some phone has been welcomed: a deck
// presented with no phone near would otherwise keep the measurer busy drawing every slide for
// nobody. A phone welcomed in the middle of a presentation starts them then (docs/remote.md: "or
// when a phone first says hello during a presentation whose pictures have not been made").
import { PictureSender } from "../picture-sender.js";
import { drawFromServer, makeSlidePictures, type PictureDrawer } from "../remote-pictures.js";
import type { LectureState } from "./contract.js";
import type { PictureChannel, PictureEvents } from "./picture-seam.js";

export interface PicturesOptions {
  /** Opens a way to draw a deck's slides; drawFromServer unless given (the tests' stand-in). */
  drawer?: (server: string) => Promise<PictureDrawer>;
  /** Told when a picture could not be made or sent. */
  onError?: (error: Error, slide?: number) => void;
}

/** The pictures for the remote's service: a PictureSender, started and stopped as presenting does. */
export function remotePictures(channel: PictureChannel, options: PicturesOptions = {}): PictureEvents & { sender: PictureSender } {
  const sender = new PictureSender({
    sendState: (message) => channel.sendState(message),
    sendChunk: (chunk) => channel.sendChunk(chunk),
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  });
  const open = options.drawer ?? ((server: string) => drawFromServer(server));
  const phones = new Set<string>();
  let presenting = false;
  let slide = 1;
  /** The presentation whose pictures are being made, counted so a late answer for an earlier one is thrown away. */
  let making = 0;
  let started = false;
  let drawer: PictureDrawer | undefined;
  /** The server of the deck being presented, to tell another deck from a new title for the same one. */
  let deckServer: string | undefined;

  const stop = (): void => {
    making++;
    started = false;
    sender.stop();
    drawer?.close();
    drawer = undefined;
  };

  /** Starts making and sending this presentation's pictures, if it is time to and they are not on their way. */
  const begin = (): void => {
    const deck = channel.deck();
    if (!presenting || started || phones.size === 0 || deck === undefined) return;
    started = true;
    deckServer = deck.server;
    const ticket = ++making;
    void (async () => {
      let opened: PictureDrawer | undefined;
      try {
        opened = await open(deck.server);
        if (ticket !== making) {
          opened.close();
          return;
        }
        drawer = opened;
        const pictures = await makeSlidePictures(opened.draw, slide);
        if (ticket !== making) {
          pictures.stop();
          return;
        }
        sender.start(pictures, slide);
      } catch (error) {
        if (ticket !== making) return;
        started = false;
        opened?.close();
        options.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    })();
  };

  return {
    sender,
    phoneJoined(connection, mtu, pictures) {
      phones.add(connection);
      sender.phoneJoined(connection, mtu, pictures);
      begin();
    },
    phoneLeft(connection) {
      phones.delete(connection);
      sender.phoneLeft(connection);
    },
    ack: (connection, chunks) => sender.ack(connection, chunks),
    pictureAgain: (connection, slide) => sender.pictureAgain(connection, slide),
    pause: () => sender.pause(),
    resume: () => sender.resume(),
    lecture(part: LectureState) {
      if (part.type === "deck") {
        // Another deck: its own presenting and slide messages follow, and start it afresh. A deck
        // message for the same deck (its title edited) changes nothing.
        if (channel.deck()?.server !== deckServer) {
          presenting = false;
          deckServer = undefined;
          stop();
        }
      } else if (part.type === "slide") {
        slide = part.slide;
        if (started) sender.showing(slide);
      } else if (part.type === "presenting" && part.presenting !== presenting) {
        presenting = part.presenting;
        if (presenting) begin();
        else stop();
      }
    },
    close() {
      stop();
      sender.close();
    },
  };
}
