// The burfdeck server (server.ts): keeps a deck's pages in memory, refits the page being edited
// with the measurer, and sends the result to the window and nvim over a WebSocket.
export { DEFAULT_PORT, messageText, startServer } from "./server.js";
export type { Server, ServerOptions } from "./server.js";
