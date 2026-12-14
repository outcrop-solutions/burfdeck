---
name: Epic
about: A system we are building. Closes when it ships.
title: ''
labels: ''
type: Epic
---

**One sentence: what this system is.**

<!--
Set these as fields, not in the body: issue type = Epic, Teams = (none — an epic does no
work), Status = Umbrella Item, Priority, Size, Sprint. Dependencies go in blockedBy /
blocking, not here. See docs/work_breakdown.md.

Check it against the standing rules in CLAUDE.md: the files are the only source of truth,
computed screens are never written into a page, presenting never needs the network, and pages
never override the theme.
-->

## The problem

In human terms. What is missing for an author, and when it bites — writing a lecture the night
before, presenting in a hall with no network, handing an assistant a deck to fix. Two or three
short paragraphs.

## Why the obvious approach doesn't work

The constraint that forces a less obvious design — text has to be measured in the thing that draws
it, the files have to stay the only copy, a page can never be styled on its own. Skip this only if
there genuinely wasn't one; it is the section that carries the reasoning and the easiest one to
leave out.

## What we are building

## Out of scope

What this deliberately does not cover, so nobody has to guess later. `docs/mvp-plan.md` lists what
waits until after the first version; say if this epic pulls any of it forward.

## Open decisions

Questions that need a person, with the trade-off each way. Not a parking lot — if it is decided,
move it up into the body.

## Acceptance

Outcome-level, not file-level. What is true when this epic closes.

- [ ]

## References

Anything outside this repo that the work depends on — a Penpot board, a library's documentation, a
recorded decision. Say what each link is **for**, not just where it points, because these rot first.

Repo-internal references are paths (`docs/project-summary.md`), never github.com links.

Whether an agent can use a reference depends on having a path to the bytes, not on the medium — it
reads images, PDFs and public URLs directly, Penpot only through a browser tab a person has open,
and recordings not at all. If the work needs something an unattended agent cannot reach, say so
plainly here, or export it into the repo.

## Research record

Optional, and last on purpose. What was verified by running it, and — stated plainly — what was
not verified, so nobody builds on an assumption by accident.
