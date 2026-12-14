# Conversation 2: “Do this one”

```
POST https://your-server.example/mcp

{ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
  "params": { "name": "move_card",
              "arguments": { "number": 1387, "to": "Backlog" } } }
```

**Read three things:** which tool, which issue, which column.

The greyed-out fields (`jsonrpc`, `id`) are bookkeeping.
