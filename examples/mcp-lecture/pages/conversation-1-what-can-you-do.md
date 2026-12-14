# Conversation 1: “What can you do?”

```json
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
```

**Three parts:** a name, a description, and the inputs it needs.

The description is written in plain English because the reader is the model.
