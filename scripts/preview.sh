#!/bin/sh
# Draws every screen of a deck as pictures you can flip through: `pnpm preview examples/spill-tests`.
#
# The pictures are drawn by the engine in the same Chromium its tests use, so they show exactly
# where the engine splits each page. They go to preview/<deck name>/ (which git ignores), with an
# index.html that shows them one at a time. See packages/engine/src/deck-preview.ts.
set -eu
deck="${1:?Name a deck folder, for example: pnpm preview examples/spill-tests}"
deck="${deck%/}"
if [ ! -f "$deck/deck.toml" ]; then
  echo "There is no deck.toml in $deck." >&2
  exit 1
fi
# Start from an empty folder: a page that once split into more screens than it does now would
# otherwise leave its old pictures lying beside the new ones.
rm -rf "preview/$(basename "$deck")"
BURFDECK_PREVIEW="$deck" vitest run --project preview
echo "Open preview/$(basename "$deck")/index.html to flip through the screens."
