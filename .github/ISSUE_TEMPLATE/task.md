---
name: Task
about: One unit of implementation. Closes with one pull request.
title: ''
labels: ''
type: Task
---

**&lt;surface&gt;: concrete statement of the work.**

<!--
Prefix the title with the surface: engine: · format: · app: · theme: · mcp: · nvim: · ci: · docs:
Set as fields, not here: issue type = Task, Teams (exactly one), Status, Priority, Size, Sprint,
parent feature, blockedBy / blocking. See docs/work_breakdown.md.

Do not restate the feature's user story or the epic's motivation — agents read upward.
-->

## Why

**Fill this only if this task has no parent.** A standalone task needs its own motivation; a task
under a feature does not — delete this section.

## The work

What changes and where. Name the packages and files you expect to touch — `format`, `engine`,
`server`, `mcp`, the nvim plugin, the Electron app, a theme or layout folder.

## Done when

- [ ]
- [ ] the tests for this layer — unit tests for reading files and for the split rules, a picture
      test for anything that changes where text breaks, an end-to-end test for a screen of the app

## References

Anything outside this repo that the work depends on — a Penpot board, a library's documentation, a
recorded decision. Say what each link is **for**, not just where it points, because these rot first.

Repo-internal references are paths (`docs/mvp-plan.md`), never github.com links.

Whether an agent can use a reference depends on having a path to the bytes, not on the medium — it
reads images, PDFs and public URLs directly, Penpot only through a browser tab a person has open,
and recordings not at all. If the work needs something an unattended agent cannot reach, say so
plainly here, or export it into the repo.

<!-- ─────────── plan below this line · everything above is human-authored ─────────── -->
