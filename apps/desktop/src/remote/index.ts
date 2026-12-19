// The phone remote's parts, for the server's tests, which drive the remote against a real deck
// server (packages/server/src/remote.test.ts). The app itself starts the remote with start.ts.
export { DeckLink } from "./deck-link.js";
export { PhoneFile } from "./phones.js";
export { RemoteService } from "./service.js";
export { StandInTransport, type StandInPhone } from "./stand-in.js";
