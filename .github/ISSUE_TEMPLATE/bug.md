---
name: Bug
about: Something is broken. Usually its own work item; sometimes needs tasks beneath it.
title: ''
labels: 'bug'
type: Bug
---

**One sentence: what is broken, from the outside.**

<!--
Set as fields, not here: issue type = Bug, Teams (one or more — two is fine when the fix spans
packages), Status, Priority, Size, Sprint, blockedBy / blocking. See docs/work_breakdown.md.

A bug does NOT get a user story. Its context is the defect itself: how to reproduce it, what is
causing it, and how it will be fixed.
-->

## How to reproduce

Numbered steps someone else can follow, with what they should see and what they see instead.
Name the layout set (presentation, paper or phone), the page type, and the smallest page that shows
it — attach or paste that page, so the split can be reproduced exactly.

1.
2.

**Expected:**
**Actual:**

## Cause

Fill this once it is known; leave it empty while the bug is only reported. Name the file and the
mechanism, not just the symptom — this is the part that stops the same bug being fixed twice in two
places.

## The fix

What changes, and where. If the fix spans two packages and splits across teams, give this bug
**tasks** instead and let each task carry its own single team.

## Done when

- [ ] the reproduction above no longer reproduces
- [ ] a test that fails before the fix and passes after it

## References

Anything outside this repo that matters — a picture of the wrong split, a screen recording of the
failure. Say what each link is **for**. Repo-internal references are paths, never github.com links.

<!-- ─────────── plan below this line · everything above is human-authored ─────────── -->
