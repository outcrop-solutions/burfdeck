// The assistant tools (summary, section 12): an MCP server that checks a deck and draws its
// screens, by asking a burfdeck server. cli.ts runs it over stdio for Claude Code; http.ts serves
// it over HTTP from inside the app.
export { DeckConnection, type ConnectionOptions, type Picture } from "./connection.js";
export { pageTypesText } from "./page-types-text.js";
export { reportText } from "./report-text.js";
export { createTools } from "./tools.js";
export { GUIDE_NAMES, guideText, splitGuide, type Guide, type GuideName, type Section } from "./guides.js";
export { INSTRUCTIONS } from "./instructions.js";
export { allowed, serveTools } from "./http.js";
export { AppDecks, OneDeck, type Decks } from "./which-deck.js";
