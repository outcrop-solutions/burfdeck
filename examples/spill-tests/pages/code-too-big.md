# Spill test: a code block too big for any screen

A code block too long for any screen is split between its lines, never cut off:

```json
// 1. You type: “Move issue 1387 to the backlog.”
// 2. The app sends your sentence and the tool menu to the model.
// 3. The model replies: use move_card, number 1387, to Backlog.
// 4. The app sends that to the server over HTTP, after asking you if it is set to.
// 5. The server checks its rules and makes the change in GitHub.
// 6. The result goes back to the app, which hands it to the model.
// 7. The model answers you in plain English.

{ "name": "move_card",
  "description": "Move a card to another column by hand. ... Never In progress,
                  In review, Ready to Merge or Done. Refused on a closed issue
                  or while a run is working on it.",
  "inputSchema": {
    "properties": {
      "number": { "type": "integer", "description": "The issue number." },
      "to":     { "type": "string",
                  "description": "The column to move it to, by name." } },
    "required": ["number", "to"] } }

POST https://your-server.example/mcp

{ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
  "params": { "name": "move_card",
              "arguments": { "number": 1387, "to": "Backlog" } } }

{ "result": { "content": [{ "type": "text", "text": "Moved #1387 to Backlog." }] } }

{ "result": { "isError": true, "content": [{ "type": "text",
    "text": "Done follows a merge: merging a pull request that says it closes
             the issue closes it, and the card follows" }] } }
```
