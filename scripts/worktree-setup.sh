#!/bin/sh
# Gets a fresh worktree ready to build, the moment Paseo creates it (`paseo.json` calls this).
#
# A worktree is a second copy of the repository that git makes from the same history. It starts
# with only the committed files, so the installed packages in `node_modules` are missing, and so
# are personal settings git deliberately leaves out. Without this, the first `pnpm check` in a
# new worktree fails before it checks anything.
#
# This runs inside the new worktree. "The main checkout" below is the original clone, found
# through git rather than written in, so it works wherever the repository lives.
set -eu

MAIN="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
echo "[worktree setup] main checkout: $MAIN"

# Personal Claude Code permissions, so agents in this worktree do not ask again for what was
# already allowed in the main checkout. Copied, not linked: an agent approving something here
# should not quietly change the main checkout's settings.
if [ -f "$MAIN/.claude/settings.local.json" ]; then
  mkdir -p .claude
  cp "$MAIN/.claude/settings.local.json" .claude/settings.local.json
  echo "[worktree setup] copied .claude/settings.local.json"
fi

# Installs packages exactly as the lockfile lists them, as CI does.
pnpm install --frozen-lockfile

# The Chromium the engine's tests run in. It goes into the user's cache, shared by every worktree,
# so after the first worktree this only checks it is there.
pnpm test:install
echo "[worktree setup] complete"
