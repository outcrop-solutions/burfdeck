#!/bin/sh
# Runs the engine's tests, picture tests included, the way GitHub's machines run them:
# `pnpm test:ubuntu [more vitest arguments]`.
#
# Why: the reference pictures are made on a developer's machine, and GitHub's Ubuntu machines
# smooth the edges of letters a little differently, so a picture can pass here and fail there.
# CI runs only in the public repository, on a promoted release, so finding out there costs a
# release. This runs the same tests in Playwright's own Ubuntu 24.04 image, at the Playwright
# version this repository uses, with the CI variable set, so the comparison is GitHub's
# (vitest.config.ts says how it differs). On the first run in GitHub, this image gave every one
# of the 61 failing pictures exactly the same count of differing pixels as GitHub did.
#
# Only the engine's tests run (the `browser` project): the app's tests start Electron, whose
# behaviour in a container says nothing about GitHub's machines.
#
# It works on a copy of the working tree, as it is now (committed or not, ignored files left out),
# so the container's install never touches this checkout's node_modules. When a picture fails,
# the copy is kept and its path printed: the pictures drawn there, and their differences from the
# references, are in its .vitest/attachments/. Needs Docker; the first run downloads the image.
set -eu
cd "$(dirname "$0")/.."

playwright="$(node -p "require('./package.json').devDependencies.playwright")"
pnpm_version="$(node -p "require('./package.json').packageManager.split('@')[1].split('+')[0]")"
image="mcr.microsoft.com/playwright:v$playwright-noble"

work="$(mktemp -d)"
git ls-files -z --cached --others --exclude-standard | tar --null --ignore-failed-read -T - -cf - 2>/dev/null | tar -xf - -C "$work"

status=0
docker run --rm -e CI=true -v "$work:/repo" -w /repo "$image" sh -c "
  npm install --global --silent pnpm@$pnpm_version >/dev/null 2>&1
  pnpm install --frozen-lockfile --ignore-scripts --reporter=silent
  pnpm exec vitest run --project browser $*
  result=\$?
  chown -R $(id -u):$(id -g) /repo
  exit \$result
" || status=$?

if [ "$status" -eq 0 ]; then
  rm -rf "$work"
else
  echo >&2
  echo "Kept the copy the tests ran on: $work (the pictures are in its .vitest/attachments/)." >&2
fi
exit "$status"
