---
type: code
---
# Connecting takes one file

```text
$ cat .mcp.json
{
  "mcpServers": {
    "burfdeck": {
      "type": "http",
      "url": "http://127.0.0.1:7331/mcp"
    }
  }
}
```

::: notes
This is all of it, for Claude Code: a file named .mcp.json at the top of the repository the deck lives in, naming the address the BurfDeck app serves its tools at. It has no paths in it, so it works for everyone who clones the deck, and it goes into git with the slides. Open BurfDeck first, because the tools are there only while the app is open; Claude Code asks once whether to trust the server, then lists burfdeck under /mcp as connected. Another agent that speaks MCP over HTTP is given the same address in its own settings.
:::
