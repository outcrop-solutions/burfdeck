#!/bin/sh
# Opens the window on a deck: `pnpm app examples/mcp-lecture [page]`.
#
# This starts the server with the window (scripts/serve.sh, --window). The window shows the page
# on show's screens side by side; the arrow keys move between pages; it follows typing in nvim and
# any change to the deck's files. Closing the window stops the server.
#
# With no deck, `pnpm app` opens the app as the AppImage does: on the no-project screen, where a
# deck is opened, the sample copied, or a recent deck picked. The app then runs its own server
# (apps/desktop/src/home.ts).
set -eu
if [ "$#" -eq 0 ]; then
  pnpm -s build
  exec pnpm -s --filter @burfdeck/desktop exec electron dist/app/main.js
fi
exec sh scripts/serve.sh "$@" --window
