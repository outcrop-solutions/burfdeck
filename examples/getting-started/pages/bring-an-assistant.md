# Bring an assistant

- An assistant such as Claude Code changes a deck **the way you do**: by editing its files
- **BurfDeck serves tools while it is open**: they check the deck and show any slide as the room sees it
- Connect Claude Code once, as below, then ask: "Check the deck." "Show me slide 4."

```sh
claude mcp add --transport http burfdeck http://127.0.0.1:7331/mcp
```

::: callout
Every change it makes is in a file, so `git diff` shows exactly what it did.
:::

::: notes
BurfDeck serves its tools only on this computer, at that address, and only while the app is open, so open it first. In Claude Code, /mcp should then list burfdeck as connected. To connect everyone who works on a deck instead, put a file named .mcp.json at the top of its repository with the same address: "What is BurfDeck?" has a page showing the whole file. Any other assistant that speaks MCP over HTTP is given the same address in its own settings.
:::
