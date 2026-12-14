#!/bin/sh
# Presents a deck full screen: `pnpm present examples/mcp-lecture [page] [--display <number>]`.
#
# This starts the server with a presenting window (scripts/serve.sh, --present): one screen at a
# time, on a display other than the main one when there is one (a projector), or on display
# number <number> (from 1). The arrows move by screen, B blanks, G and a page number go to a
# page, Esc ends, which stops the server too. See apps/desktop/src/view/present.ts.
set -eu
exec sh scripts/serve.sh "$@" --present
