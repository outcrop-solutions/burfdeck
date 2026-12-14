# Spill test: lines that lead into a list

The cast:

- **The app** (the standard calls it the *host*): what the person uses, such as Claude, ChatGPT or a code editor. The model lives here.
- **The server:** a small program that sits in front of one system, such as GitHub or a database, and offers actions on it.
- **The connector** (the *client*): the piece inside the app that talks to one server. One per server.

The whole round trip:

1. You type: “Move issue 1387 to the backlog.”
2. The app sends your sentence and the tool menu to the model.
3. The model replies: use `move_card`, number 1387, to Backlog.
4. The app sends that to the server over HTTP, after asking you if it is set to.
5. The server checks its rules and makes the change in GitHub.
6. The result goes back to the app, which hands it to the model.
7. The model answers you in plain English.

What a server offers:

- **Tools:** Actions. The model decides to use them. Move a card, send a message, run a query.
- **Resources:** Things to read. The app decides. A file, or our repository's guides.
- **Prompts:** Ready-made requests. The person decides. “Review this pull request” from a menu.
