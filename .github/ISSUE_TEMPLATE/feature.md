---
name: Feature
about: A vertical slice someone can use. Closes when it works end to end.
title: ''
labels: ''
type: Feature
---

**As a &lt;lecturer / deck author / theme designer / assistant&gt;, I want &lt;action&gt;, so that &lt;outcome&gt;.**

<!--
Set as fields, not here: issue type = Feature, Teams (one or more of Engine, App,
Theme & Design, Assistant, Platform), Status, Priority, Size, Sprint, parent epic if it has
one, blockedBy / blocking. See docs/work_breakdown.md.

Each item carries what its ancestors don't supply. The two conditional sections below say when
to fill them. Do not copy anything from a parent — agents read upward.
-->

## Why

**Fill this only if this feature has no parent epic.** The problem in human terms and what breaks
without it. With an epic above, delete this section — the epic carries it.

## Done when

Testable criteria, including the end-to-end expectation. Tests are part of done, not a follow-up.
If the feature changes where text splits, say which layout sets it was checked in and add a picture
test; if it touches files on disk, say what happens when nvim and an assistant edit the same page.

- [ ]
- [ ]

## Out of scope

## The work

**Fill this only if this feature has no tasks** — i.e. it is one agent's job and is therefore the
work item itself. What changes, and where. With tasks beneath it, delete this section.

## References

Anything outside this repo that the work depends on — a Penpot board, a library's documentation, a
recorded decision. Say what each link is **for**, not just where it points, because these rot first.

Repo-internal references are paths (`docs/mvp-plan.md`), never github.com links.

Whether an agent can use a reference depends on having a path to the bytes, not on the medium — it
reads images, PDFs and public URLs directly, Penpot only through a browser tab a person has open,
and recordings not at all. If the work needs something an unattended agent cannot reach, say so
plainly here, or export it into the repo.

<!-- ─────────── plan below this line · everything above is human-authored ─────────── -->
