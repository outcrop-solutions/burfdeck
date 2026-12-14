#!/bin/sh
# Exports a deck as a PDF (one page per screen) and/or PNG pictures (one per screen):
# `pnpm export examples/mcp-lecture --pdf lecture.pdf --png lecture-pictures`.
# It builds everything first, so it always exports with the code as it is now. See
# apps/desktop/src/export.ts.
set -eu
pnpm -s build
exec node apps/desktop/dist/node/export-cli.js "$@"
