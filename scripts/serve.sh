#!/bin/sh
# Runs the burfdeck server on a deck: `pnpm serve examples/mcp-lecture [page] [--port <port>]`.
# `pnpm app` runs the same with the window (--window). It builds everything first, so it always
# runs the code as it is now. See packages/server/src/server.ts.
set -eu
deck="${1:?Name a deck folder, for example: pnpm serve examples/mcp-lecture}"
if [ ! -f "$deck/deck.toml" ]; then
  echo "There is no deck.toml in $deck." >&2
  exit 1
fi
pnpm -s build
exec node packages/server/dist/cli.js "$@"
