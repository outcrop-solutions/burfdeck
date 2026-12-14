"""A small MCP server over a made-up project board, for the lecture's demo page.

It stands in for the real server the lecture was given with, which moved cards on a real GitHub
board. That one needs the network and an account; this one runs in a sandbox with neither, so the
demo works in any lecture hall. What it shows is the same: a menu of tools the model reads, a
request to use one, the answer, and a refusal that comes from the server's own rules.

It speaks MCP over standard input and output: one JSON-RPC message a line, as an MCP host such as
Claude Code talks to a local server. It uses nothing but Python's own library.

The board is kept in board.json beside it, so a card moved by one request is still moved for the
next. The demo's container starts with the board as it was built; Reset in the presenter view puts
it back.
"""

import json
import sys
from pathlib import Path

BOARD = Path(__file__).with_name("board.json")

# Columns a card may be moved to by hand. The rest follow the work itself, as on the real board.
BY_HAND = ["Backlog", "Planning", "Ready"]
WHY_NOT = {
    "Done": "Done follows a merge: merging a pull request that says it closes the issue closes it, and the card follows",
    "In progress": "In progress follows the work: a card moves there when someone starts on it",
    "In review": "In review follows the work: a card moves there when its pull request is opened",
    "Ready to Merge": "Ready to Merge follows the review: a card moves there when its pull request is approved",
}

TOOLS = [
    {
        "name": "list_cards",
        "description": "List the cards in one column of the board.",
        "inputSchema": {
            "type": "object",
            "properties": {"column": {"type": "string", "description": "The column, by name."}},
            "required": ["column"],
        },
    },
    {
        "name": "move_card",
        "description": "Move a card to another column by hand: Backlog, Planning or Ready. "
        "Never In progress, In review, Ready to Merge or Done.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "number": {"type": "integer", "description": "The issue number."},
                "to": {"type": "string", "description": "The column to move it to, by name."},
            },
            "required": ["number", "to"],
        },
    },
]


def text(words, error=False):
    """A tool's answer: plain text, which the model reads and explains to the person asking."""
    result = {"content": [{"type": "text", "text": words}]}
    if error:
        result["isError"] = True
    return result


def call(name, arguments):
    board = json.loads(BOARD.read_text())
    if name == "list_cards":
        column = arguments.get("column", "")
        cards = [card for card in board if card["column"] == column]
        if not cards:
            return text(f"Nothing is in {column}.")
        return text("\n".join(f"#{card['number']} {card['title']}" for card in cards))
    if name == "move_card":
        number, to = arguments.get("number"), arguments.get("to", "")
        card = next((card for card in board if card["number"] == number), None)
        if card is None:
            return text(f"There is no card #{number}.", error=True)
        if to in WHY_NOT:
            return text(WHY_NOT[to], error=True)
        if to not in BY_HAND:
            return text(f"There is no column {to}. The columns are {', '.join(BY_HAND)}.", error=True)
        card["column"] = to
        BOARD.write_text(json.dumps(board, indent=2) + "\n")
        return text(f"Moved #{number} to {to}.")
    return text(f"There is no tool {name}.", error=True)


def answer(message):
    method, params = message.get("method"), message.get("params", {})
    if method == "initialize":
        return {
            "protocolVersion": params.get("protocolVersion", "2025-06-18"),
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "board", "version": "1.0"},
        }
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        return call(params.get("name"), params.get("arguments", {}))
    return None


for line in sys.stdin:
    if not line.strip():
        continue
    message = json.loads(line)
    if "id" not in message:
        continue  # A notification, such as "initialized": nothing is sent back.
    result = answer(message)
    reply = {"jsonrpc": "2.0", "id": message["id"]}
    if result is None:
        reply["error"] = {"code": -32601, "message": f"Unknown method {message.get('method')}"}
    else:
        reply["result"] = result
    print(json.dumps(reply), flush=True)
