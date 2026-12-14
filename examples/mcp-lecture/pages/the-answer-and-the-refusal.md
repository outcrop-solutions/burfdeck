# The answer, and the refusal

**When it works**

```json
{ "result": { "content": [{ "type": "text", "text": "Moved #1387 to Backlog." }] } }
```

**When the model asks to move the card to Done**

```json
{ "result": { "isError": true, "content": [{ "type": "text",
    "text": "Done follows a merge: merging a pull request that says it closes
             the issue closes it, and the card follows" }] } }
```

A refusal is also plain text. The model reads it and explains it to you, or tries something else.

::: curious
This message format is called JSON-RPC. The full standard is at modelcontextprotocol.io.
:::

::: notes
The refusal sentence is the server's real one. The success text and the exact wrapper were not captured: paste the real ones from rehearsal.
:::
