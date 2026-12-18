// Runs the server from the command line:
//
//   pnpm serve <deck folder> [page] [--port <port>]           the server alone, for nvim
//   pnpm app <deck folder> [page]                             the server and the window
//   pnpm present <deck folder> [page] [--display <number>] [--presenter | --slides-only]
//                                                             the server and the deck, presented,
//                                                             with the presenter view on another
//                                                             display (or anyway, with --presenter;
//                                                             never, with --slides-only)
//
// Stops on Ctrl-C, or when the window (or, presenting alone, the presentation) is closed. From
// the window, P presents the deck from the page on show, in a window of its own.
import { openWindow } from "@burfdeck/desktop";
import { startServer } from "./server.js";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const plain = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--port" && args[index - 1] !== "--display");
const [deck, page] = plain;
if (deck === undefined) {
  console.error("Name a deck folder: pnpm serve <deck folder> [page] [--port <port>] [--window]");
  process.exit(1);
}

const port = flag("--port");
const display = flag("--display");
const presentOn = {
  ...(display === undefined ? {} : { display: Number(display) }),
  ...(args.includes("--presenter") ? { presenter: true } : {}),
  ...(args.includes("--slides-only") ? { slidesOnly: true } : {}),
};
let url = "";
const server = await startServer({
  deck,
  ...(page === undefined ? {} : { page }),
  ...(port === undefined ? {} : { port: Number(port) }),
  // P in the window: a presenting window, which stops by itself when the presentation ends.
  // Ctrl P asks for the presenter view whatever --presenter said; Shift P, for none.
  present: (from, screen, slidesOnly, presenter) =>
    openWindow(url, { page: from, ...presentOn, ...(screen === undefined ? {} : { from: screen }), ...(slidesOnly === true ? { slidesOnly } : {}), ...(presenter === true ? { presenter } : {}) }),
});
url = server.url;
console.log(`burfdeck is serving ${deck} at ${server.url}`);

let stopping = false;
const stop = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  await server.close();
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
// Started by the app itself (apps/desktop/src/home.ts), with a channel to it: when the app ends,
// however it ends, the channel closes, and the server stops with it.
process.on("disconnect", () => void stop());

if (args.includes("--window")) {
  // The window, with the author's nvim beside the slide, on the page asked for.
  const window = openWindow(server.url, undefined, { deck, ...(page === undefined ? {} : { page }) });
  window.on("exit", () => void stop());
} else if (args.includes("--present")) {
  const presentation = openWindow(server.url, { ...(page === undefined ? {} : { page }), ...presentOn });
  presentation.on("exit", () => void stop());
}
