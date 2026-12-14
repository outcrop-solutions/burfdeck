---
type: title-body-side
---
# Any agent can connect: it's MCP

- **The app serves its tools while it is open**, over MCP, the open standard AI agents use to reach tools
- **Nothing is built for one assistant.** An agent that speaks MCP connects as it is
- **We use it with Claude Code**, listed under `/mcp` like any server
- **Nine tools:** three look at the deck, six drive what you see

::: callout
BurfDeck brings the tools. You bring the assistant you already use.
:::

::: notes
MCP, the Model Context Protocol, is the open standard assistants use to call tools outside themselves. While the BurfDeck app is open, it serves its tools as an ordinary MCP server, at an address on your own computer that only programs on that computer can reach. An agent connects to that address, so it works with the agent you already have rather than one we chose. Claude Code is the one we use and have tested; any other agent that speaks MCP over HTTP should connect the same way. Close the app and the tools go with it.
:::
