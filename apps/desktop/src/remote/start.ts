// Starts the phone remote in the app's main process (main.ts): the service (service.ts) over
// BlueZ (bluez.ts), acting on the deck in the window used last, through that deck's server
// (deck-link.ts), with the phones allowed kept in burfdeck's settings folder (phones.ts), and the
// slide pictures sent as presenting starts (pictures.ts).
//
// BURFDECK_REMOTE=off leaves it out. The app's tests set it (vitest.config.ts), since every app they
// start would otherwise offer a Bluetooth service on the developer's laptop, and the registration
// test (bluez.test.ts) checks BlueZ on its own.
import type { OpenDeck } from "../assistant.js";
import { BluezTransport } from "./bluez.js";
import { DeckLink } from "./deck-link.js";
import { PhoneFile } from "./phones.js";
import type { PictureSenderMaker } from "./picture-seam.js";
import { remotePictures } from "./pictures.js";
import { RemoteService } from "./service.js";

export interface Remote {
  /** The decks open changed, or another deck's window was used: the remote follows the one used last. */
  decksChanged(): void;
  close(): Promise<void>;
}

export function startRemote(options: {
  /** burfdeck's settings folder, where remote-phones.json is kept. */
  settings: string;
  version: string;
  /** The decks open, the one whose window was used last first (as the assistant tools are given them). */
  decks: () => OpenDeck[];
  env: NodeJS.ProcessEnv;
  /** The slide pictures' sender; remotePictures (pictures.ts) unless given. */
  pictures?: PictureSenderMaker;
}): Remote | undefined {
  if (options.env.BURFDECK_REMOTE === "off") return undefined;
  const service = new RemoteService({
    transport: new BluezTransport(),
    phones: new PhoneFile(options.settings),
    version: options.version,
    link: (deck) => new DeckLink(deck),
    pictures: options.pictures ?? ((channel) => remotePictures(channel, { onError: (error, slide) => console.error(`burfdeck: the phone remote's picture${slide === undefined ? "s" : ` of slide ${slide}`}:`, error.message) })),
  });
  // One change at a time: a deck closing and another focused at once must not race.
  let changing = Promise.resolve();
  const follow = (): void => {
    changing = changing.then(() => service.use(options.decks()[0])).catch((error: unknown) => console.error("burfdeck: the phone remote:", error));
  };
  follow();
  return {
    decksChanged: follow,
    close: async () => {
      await changing;
      await service.close();
    },
  };
}
