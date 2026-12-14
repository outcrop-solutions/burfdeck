# What lives in `.claude/`?

This folder holds configuration for AI coding agents working in this repository — the ones a
person runs by hand and the ones the Paseo dispatcher starts with nobody watching. The main
guide for both is `CLAUDE.md` at the root of the repository; this folder holds what is too
specific to load every time.

## What is here now

Only this note. The packages exist but hold only placeholders (issue 2), so there are no
path-scoped rules to write yet.

Worktree setup now exists: `paseo.json` at the root runs `scripts/worktree-setup.sh` in each new
worktree, which copies `.claude/settings.local.json` from the main checkout and installs the
packages (CLAUDE.md, "Common Commands").

## What will be added, and when

**Rules** (`.claude/rules/*.md`) for each package once it has real code: the `engine`
(measuring only in Chromium, the split rules), the Electron app, the nvim plugin. A rule file
loads only when an agent opens a file its `paths:` matches, so Electron patterns never cost an
engine task anything. Never turn one into an `@` import in `CLAUDE.md` — that loads it every
time and saves nothing.

**Commands** (`.claude/commands/*.md`) — the ones Paseo dispatches, such as `plan-unattended`
(plan one named issue), `build-unattended` (build one planned issue and open a pull request) and
`review-guide` (write a reading guide for that pull request), plus the interactive ones a
person runs, such as `plan-issue` and `get-issue`.

They are deliberately **not** written yet: each one reads and moves cards through a board server,
and the one there is serves another project's board, not this one. A command written against it
today would plan, claim and move that project's issues while working in this repository. They
come once a server serves this board.

**Settings** (`.claude/settings.json`) — permissions and hooks, when there are scripts to allow.

