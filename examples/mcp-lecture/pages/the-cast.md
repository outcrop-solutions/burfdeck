# The cast

Person ↔ **App** (with the model inside) ↔ MCP server ↔ GitHub

- **The app** (the standard calls it the *host*): what the person uses, such as Claude, ChatGPT or a code editor. The model lives here.
- **The server:** a small program that sits in front of one system, such as GitHub or a database, and offers actions on it.
- **The connector** (the *client*): the piece inside the app that talks to one server. One per server.
