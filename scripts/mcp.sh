#!/bin/sh
# Starts the assistant tools for a deck, as an MCP server over stdio: what Claude Code runs
# (docs/assistant.md). `sh <burfdeck>/scripts/mcp.sh <deck folder> [--port <port>]`.
#
# It can be started from anywhere, such as the author's own deck repository: the deck's folder is
# taken relative to where it is started, and everything else happens in the burfdeck repository.
# It builds first, so the tools always run the code as it is now. stdout carries the MCP protocol
# and nothing else, so the build's output goes to stderr, where Claude Code keeps it as a log.
set -eu
deck="${1:?Name a deck folder: sh scripts/mcp.sh <deck folder> [--port <port>]}"
shift
if [ ! -f "$deck/deck.toml" ]; then
  echo "There is no deck.toml in $deck." >&2
  exit 1
fi
deck="$(cd "$deck" && pwd)"
cd "$(dirname "$0")/.."
pnpm -s build >&2
exec node packages/mcp/dist/cli.js "$deck" "$@"
