# How do we break work down, and what may an agent pick up?

This describes the shape of our issues: what the levels are, how to decide which level a piece of
work belongs at, and how an agent works out what it is allowed to pick up.

The board is outcrop-solutions project 6, "BurfDeck MVP". Its issues are filed in the private
development repository, `outcrop-solutions/burfdeck-dev`, where all the work happens; the public
repository, `outcrop-solutions/burfdeck`, receives releases only (`CLAUDE.md`, "Two
repositories"). An issue someone files on the public repository goes on the same board.

It exists because four questions keep coming back with different answers unless they are written
down. Where does a piece of work go when the thing that caused it has already shipped? How does an
unattended agent tell a container apart from real work? Where does the board's configuration live?
And what do we do with technical debt that belongs to no live feature?

## The model in one page

**Two attributes, three levels.**

```
Teams       (project field)      Engine · App · Theme & Design · Assistant · Platform · Mobile
Labels      (cross-cutting)      Accessibility · Testing · QA · security · Technical Debt · Spike · …
──────────────────────────────────────────────────────────────────────────────────────────────
Epic        (issue)              a system we are building.  Closes when it ships.
  Feature   (issue)              a vertical slice someone can use.  Closes when it works.
    Task    (issue)              one unit of implementation.  Closes with one pull request.

Bug         (issue)              something is broken.  Sits at whichever level it belongs:
                                 usually its own work item, sometimes with tasks beneath it.
```

The rule that decides between a level and an attribute:

> **Does it have a definition of done and eventually close? It is an issue.
> Does it describe what something *is*? It is a field or a label.**

`Engine` never closes, so it is a field. `Accessibility` never closes, so it is a label.
"The live loop" closes when it ships, so it is an issue.

## The levels

### Epic

A system. "Fit and spill." "The live loop." It has a clear outcome and a date it finished.

An epic is a **delivery, not a category**. This distinction does more work than any other rule here,
because almost every awkward question about hierarchy comes from treating an epic as a category. If
you want to ask "show me all fitting work ever," that is a label and a search, not a parent
issue.

The issue type is `Epic`. There is deliberately no `User Story` type: a user story is a *format*
("as a X I want Y so that Z"), not a level, and it belongs where work is independently valuable —
which for us is the **Feature**. Writing a feature as a user story is encouraged; typing an issue as
one is not a thing.

### Feature

A vertical slice somebody can use. The test is that you can finish this sentence:

> **"Someone can now ___."**

- "An author can now watch a page spill onto a second screen as they type" — a feature.
- "The split function's list of item heights" — you cannot finish the sentence. That is a task.
- "Text handling" — you cannot finish it, and it never closes. That is a label, if anything.

Features are **vertical**: one feature reaches through every surface it needs — the file format,
the engine, the app, tests, docs. They do **not nest**. If you reach for a sub-feature you have
found either a task or two features.

### Task

One unit of implementation, producing one pull request. Tasks are where a feature splits across
surfaces, and where parallel work happens.

### Bug

Something is broken. A bug is not a fourth level — it sits at whichever level it belongs, which is
**usually its own work item** and occasionally a container with tasks beneath it, when the fix spans
surfaces that different teams own.

So structurally a bug behaves like a Feature: it can be a leaf or a container, and it carries **one
or more teams**. What differs is the body. **A bug gets no user story** — its context is the defect,
not somebody's want, and three things carry it:

- **how to reproduce** — numbered steps, with expected and actual
- **the cause** — the file and the mechanism, filled in once it is known. This is the part that
  stops the same bug being fixed twice in two places
- **the fix** — what changes and where

A bug whose fix splits across two teams gets tasks, and each task carries its own single team, same
as a feature. A bug carrying two teams and no tasks is fine too: it means one agent will touch two
surfaces in one pull request.

## Decomposition rules

**One concern per task.** If the title needs "and", split it.

**Split by surface and say so in the title** — `format:`, `engine:`, `app:`, `theme:`, `mcp:`,
`nvim:`, `ci:`, `docs:`.
The split is then visible in a board list without opening anything.

**Tests are part of done, not a separate task.** Unit tests ship with the code they cover;
end-to-end tests ship with the screen they exercise; anything that changes where text breaks ships
with a picture test of the pages it affects. A task called "write the tests for X" is the one that gets deferred to next
sprint and then forever, and it turns a feature's acceptance criteria into somebody else's backlog
item.

**Do not restate the parent.** A small feature is its own work item. A lone task underneath it that
repeats its title is pure overhead, and it costs you something real — see the dispatch rules below,
which treat a feature with no children as workable.

**Size a task by the dispatch unit.** A task is what one agent takes into one worktree and finishes
in one run. If you would not hand it to an unattended agent overnight, it is too big or too vague.
Split it or specify it. This is not a style preference: an oversized task is the one that comes back
half-done with a question parked on the issue.

The same rule cuts the other way, and it is the more common mistake: **do not split by code
structure.** Two checks that read the same page front matter are two checks but one task — same
module, same patterns, one sitting. Splitting them produces two pull requests that conflict
with each other in the same file. Split by what one run accomplishes, not by how the code is
organised.

### One deliverable too big to read at once: one pull request, not a stack

The decomposition rules above are about *tracking*, and tracking and reviewing want different sizes.
A feature can be genuinely one deliverable — one thing a person can now do, one coherent design — and
still be far too much code to read in one go. Splitting it into tasks only to make the review smaller
solves a review problem on the board, and costs what every split costs: bodies to keep in step,
cross-references that drift, and a reader who has to reassemble the design from six places.

**Open one pull request into `main`.** Write its description in the order a person should read
the change, with a plain explanation of each part, and the mechanical changes (renames, lockfiles,
generated files) gathered into one short paragraph at the end. A review-guide run that writes this
for you is planned, once a board server serves this board.

**Stacked pull requests are not used**, because GitHub links a pull request to the issue it closes only when the pull request targets the
default branch. Every layer above the bottom one was invisible from the issue, the closing keyword
landed on the wrong layer, and every merge into the default branch had to be carried up through each
layer by hand.

**If one pull request is still too much, the deliverable is probably not one deliverable.** Split
the *issue*, by what one run can finish and a person can judge on its own.

**Containment is not sequence.** Hierarchy says what belongs to what, not what comes first. Tasks
inside a feature usually have an order — the split function before the view that shows its
screens — and that
order goes in GitHub's **native dependency fields** (`blockedBy` / `blocking`, with `relatesTo` for
a looser link), never in body text. They are queryable, they render in the UI, and an agent can read
them without parsing prose. A tree that encodes a plan cannot survive the plan changing.

## Attributes

### Teams

A project field, **multi-select**. It answers one question: *who does this work?*

| option | who |
|---|---|
| `Engine` | the `format` and `engine` packages and the local server: reading pages, themes and layouts, the checks, fitting, splitting, refitting as you type |
| `App` | the Electron app: the nvim panel, the slide panel, switcher, filmstrip, fit report, presenter view, export |
| `Theme & Design` | Penpot, the layout sets, the burfdeck theme's files, fonts and backgrounds, and turning the Penpot tokens into theme files |
| `Assistant` | the MCP server and its tools |
| `Platform` | CI, the nvim plugin's packaging, the AppImage, repository tooling |
| `Mobile` | the Android remote app (`apps/android`): connecting over Bluetooth, the pointer, notes and steps on the phone |

Because it is assignment rather than categorisation, **how many values an item carries follows from
whether it does work, and how much**:

| level | Teams |
|---|---|
| Epic | **none** — a container does no work, so no team owns it |
| Feature | one or more — every team that contributes to the slice |
| Bug | one or more — like a feature, because a fix can span surfaces |
| Task | **exactly one** — one agent, one worktree, one surface |

The rule that makes this consistent is the same one that governs everything else here: *a container
holds no work of its own.* An epic has no team for the same reason it has no pull request.

A feature carrying several teams is what makes the board useful — "what is the Engine team working
on" is a **filter** on features, not a group-by, and a filter reads a multi-select field cleanly. But
two teams on a feature is still worth a second look: if the slice splits naturally per surface, two
features ship independently and one does not.

### Labels as cross-cutting concerns

`Accessibility`, `Testing`, `QA`, `security`, `dependencies`, `Technical Debt`, `Spike`,
`Manual Review`, plus GitHub's defaults (`bug`, `documentation`, …). These are the "areas" of the
system.

They are deliberately labels rather than a single-select field, because they are genuinely
multi-valued: one feature can be both an accessibility and a security concern, and forcing a choice
would make both views wrong.

Two more labels are not areas but signals to the dispatcher: `Needs Answer` and `Human Only`. Both
are explained under "How an agent finds work it may pick up".

If you find yourself wanting a label and an epic with the same name, **create the label and skip the
epic**.

## Examples

`Teams` is shown per item, because that is how it is set — it is not a grouping the tree hangs from.

```
Epic     Fit and spill                                                    Teams: —
  Feature  an author watches a long page spill onto a second screen      Teams: Engine
    Task     engine: measure item heights in Chromium, step sizes down    Teams: Engine
    Task     engine: the split function and its keep-together rules       Teams: Engine
  Feature  a spilled page's later screens say "(continued)"               Teams: Engine
                                                          ← small: no tasks at all

Feature  an author picks a page type and the slide restyles             Teams: Engine
                                                          ← no epic, no tasks

Feature  an assistant checks a deck and sees which pages spilled          Teams: Assistant, Engine
  Task     engine: the fit report as data, per page and layout set        Teams: Engine
  Task     mcp: the check_deck tool                                       Teams: Assistant

Feature  an author exports the handout as an A4 PDF                       Teams: App

Task     ci: build the AppImage on every push to main                     Teams: Platform
                                                          ← standalone: no feature, no epic
```

Five things to notice.

The "(continued)" feature has **no tasks** — it is one agent's work, so it *is* the work item, and
the dispatch rules pick it up because its sub-issue count is zero.

The page-type and export features have **no epic**. Not everything belongs to a system being built;
demanding an epic would only manufacture containers to satisfy the shape of the tree.

The assistant feature carries **two teams**, and its tasks carry one each. That is the shape that
makes a multi-select field worth having — and it is still a single feature, because a report nobody
can ask for and a tool with nothing to report are not independently useful.

The CI item is a **standalone task** with no parent at all. Not everything needs a feature above it.

The `Fit and spill` epic carries **no team**, and it splits by surface at the task level — never
into a "measuring" sub-epic and a "splitting" sub-epic, which would be slices that deliver nothing on
their own.

## A worked example: shared work and dependencies

Some features need work that several other features depend on. That shared slice is a
**foundational feature** — it does not pass the "someone can now" test, and it is the one allowed
exception, because burying it inside one feature would leave the others depending on a task in
somebody else's issue.

```
Epic   Layout sets
  Feature  foundations: layout sets in the format and the engine   Teams: Engine
    Task     decide how a theme names its sets and per-set styles
    Task     engine: read and fit any set, with tests
  Feature  an author sees a page as A4 paper                       Teams: Theme & Design   ← leaf
  Feature  an author sees a page on a phone                        Teams: Theme & Design   ← leaf
```

The two set features are `blockedBy` the foundations feature — set in GitHub's native dependency
field, not written into any body.

Four things this illustrates. The two set features are **leaves** — each is one agent's work once
its picture tests are part of it, so neither needs tasks. The engine work is **one task even though
it is reading and fitting**, because they share a module and a sitting. The naming decision is a
**task, not a feature**, because its output is a decision rather than a capability; if it is
genuinely unsettled, label it `Spike` and let its output be the answer. And the dependency order
lives in the native `blockedBy` field, not in the tree and not in prose.

## What goes in the body, and what does not

These issues are read by people — including live, in a planning call — and by agents, which pay for
every token. Both audiences want the same thing: the point first, and no duplication.

**If it is a field, it does not go in the body.**

| native — never in the body | body only |
|---|---|
| issue type, `Teams`, Status, Priority, Size, Sprint | the one-line statement |
| parent and sub-issues | the problem and why it matters |
| `blockedBy` · `blocking` · `relatesTo` | the user story |
| labels, assignees, linked pull requests | acceptance criteria (checkboxes) |
| | out of scope, open decisions |
| | the implementation and the plan |

Agents read fields over the API with no parsing at all, and people see them rendered beside the
issue. Copying them into prose creates two sources that drift.

Order the body by **decreasing value per token**, so a person opening it mid-meeting and an agent
with a budget both get the point and can stop reading. One bold sentence, then why, then what done
looks like, then detail, then anything archival.

### Each item carries what its ancestors don't supply

Issues are linked, so an agent working a task reads `parent` upward until there is no parent — at
most two hops, each a cheap API call. **Nothing is copied downward.** An epic's motivation is not
repeated in its features; a feature's user story is not repeated in its tasks.

| situation | problem / why | user story | implementation |
|---|:---:|:---:|:---:|
| Epic | yes | — | — |
| Feature under an epic, with tasks | — | yes | — |
| Feature under an epic, no tasks | — | yes | yes |
| Feature with no epic, with tasks | yes | yes | — |
| Feature with no epic, no tasks | yes | yes | yes |
| Task under a feature | — | — | yes |
| Standalone task, no parent | yes | — | yes |

A **Bug** carries its own shape instead: reproduction, cause and fix, never a user story. A bug with
tasks beneath it keeps the reproduction and the cause; its tasks carry the implementation.

A standalone task gets a why but no user story — it is not a user-facing capability, and writing
"as a maintainer I want the AppImage built on every push" would be theatre.

Two consequences worth building around. **Reading up has to tolerate a chain of one**, because a
standalone task is self-contained by design and a feature with no epic is common. And **every
level's bold one-liner must stand alone**, because that is what keeps a task legible to someone who
has not climbed the chain — "engine: the split function and its keep-together rules" is enough to know
what it is.

The trade this makes knowingly: a task read in isolation has no motivation in it. That is correct —
you discuss features in planning, not tasks — but it is the thing to watch when a tool starts
summarising work back to people.

### References, and what makes an issue self-sufficient

**An item plus its ancestors is the complete brief.** Whoever implements it — person or agent —
should need nothing that is not reachable from that chain. If something else is required, the issue
is defective, and the fix is to add the reference rather than expect the implementer to go hunting.

So when the work depends on something outside the repo — a Penpot board, a library's documentation,
a recorded decision — **the body carries a link to it.** Not a description of it, which would
duplicate and drift, and not nothing, which leaves the implementer guessing.

Two details that matter more than they look:

**Say what the link is for.** "Penpot — the text-image layout's spec card and wireframe"
beats a bare URL, because when the link rots a reader still knows what they lost and what to go
looking for. Links to third-party tools rot faster than anything else in an issue.

**Internal references are repo paths, external ones are URLs.** `docs/mvp-plan.md`, never a
github.com link to a file in this repo — an agent already has the checkout, and a path survives a
branch rename. Reserve URLs for things that genuinely live elsewhere.

**And one consequence for unattended work.** What an agent can use is not a question of medium —
it is whether it has a path to the bytes.

| reference | reachable by an agent? |
|---|---|
| repo paths, public documentation URLs, other issues | yes, directly |
| an image or PDF committed to the repo | yes — agents read images and PDFs |
| an image attached to an issue in burfdeck-dev, which is private | yes, but only via an authenticated fetch (`gh api`) |
| a Penpot design | only through the Penpot MCP server, which works through a browser tab a person has open on the right page — so not unattended. Export the frames as images into the issue or the repo instead |
| a recording, or a doc in an authenticated third-party tool | no, without an integration for that tool |

So a design-dependent task is not inherently human-only — it is dispatchable once the design is
somewhere the agent can read it. **If a reference type turns out to be load-bearing for work you
want running unattended, make it reachable rather than excluding the work.**

Until that access exists, a task that genuinely cannot be built without looking at an unreachable
reference carries the **`Human Only`** label, which keeps it out of dispatch — see below. The failure
mode otherwise is an overnight agent parking a question at 3am asking what the design looks like.

### Templates

`.github/ISSUE_TEMPLATE/` holds one per type: `epic.md`, `feature.md`, `task.md`, `bug.md`. There is
no fifth for the leaf-feature case — it is the feature template with its optional `## The work`
section filled in.

Each template's front matter carries a `type:` key (`Epic`, `Feature`, `Task`, `Bug`). GitHub
resolves that display name to the real issue type, so choosing a template sets the
type as well as the body. It can only resolve to a type the organisation has; all four exist in
outcrop-solutions.

Two limits. Templates are served **only from the default branch**, so a change to one does nothing
until it reaches `main`. And `Teams` cannot come from a template at all — it is a project field, not
an issue field, so it is set after the issue joins the project.

The conditional sections state their own condition ("fill this only if this feature has no parent
epic"), so whoever fills one in — person or agent — does not have to remember the table above.

**Everything a person writes sits above a marker line:**

```
<!-- ─────────── plan below this line · everything above is human-authored ─────────── -->
```

Planning runs append beneath it rather than replacing the body. That matters because the motivation
is the part that gets lost, and overwriting a human's framing with a generated paraphrase is exactly
how it gets lost.

## How an agent finds work it may pick up

Workability is **derived, not declared**. There is no "ready for an agent" field, because a field
someone has to remember to set will be wrong within a week.

**And it is not one question.** There is a rule for *building* something and a rule for *planning*
it. A planning run starts from different statuses, needs no plan (it writes one), and may work ahead
of the sprint — applying the build rule to it is circular, because it would be refused for not having
the plan it was about to produce. Five conditions are universal and three vary.

Universal — these hold for every kind of work an agent does:

| condition | why |
|---|---|
| open | a closed issue is not work. Nothing to plan either |
| `subIssues.totalCount` = 0 | it is a leaf — it *is* the work, not a container. Its children get planned and built, not it |
| `issueType` not `Epic` | containers are never workable, even before they have children |
| no `Needs Answer` label | blocked on a decision from a person. **Re-planning one of these just re-derives the same question.** The label comes off when somebody answers, in writing, on the issue — so the next run can read what was decided |
| no `Human Only` label | an agent cannot do this one at all — see below |

Per kind of work:

| condition | to plan it | to build it |
|---|---|---|
| `Status` | `Backlog` or `Planning` | `Ready`, `Next in Line` or `In progress` |
| a plan in the body | no — this run writes it | **yes**, `## Implementation Plan` |
| `Sprint` | current, then the next ones, then unassigned | **current only** |

Three of those are easy to get wrong in the same direction, so each has a sentence:

**`Status` is a set on each side, and `In progress` being buildable is the part that surprises.**
`Next in Line` is a higher-priority lane that also requires an approved plan, so `In progress` is
reached from it or from `Ready` depending on the workload. And a build **resumes** from
`In progress`: a run can stop to ask a question and continue once somebody answers, so work already
begun is a starting point rather than evidence somebody else has it. What holds a parked run back is
the **`Needs Answer` label**, not the status. `Planning` means a planning run is in flight, the
planning analogue of `In progress`, and it is accepted as an input too so a run that died can be
picked up again.

**"A plan" means the `## Implementation Plan` heading and nothing looser.** Accept a looser
heading, such as `## Summary`, and an issue can reach `Ready` with nothing more than a
description, which a builder then implements against.

**Building is pinned to the current sprint and planning is not**, because the two mistakes are not
equally bad: implementing ahead merges a change into a sprint that never started, while planning
ahead is thrown away cheaply if the priorities move. If the current sprint runs out of buildable
work, the answer is to pull work into the sprint — not to let a build reach forward.

`Teams` is not a workability condition — it is how a caller *chooses among* workable items. A
dispatcher asking for Engine work filters on it; a dispatcher asking for anything available ignores
it.

**Where this rule is enforced.** The aim is one implementation of these tables, inside a board
server, that every tool that claims, dispatches or reports on work runs — so "workable" means the
same thing everywhere and a refusal names every failing condition, not just the first. No server
serves this board yet. **Until one does, these rules are convention here**: they hold because the
person or agent reading this follows them, and nothing stops a card being dragged anywhere.

Three more conventions such a server would enforce, and that hold here by hand until then: `In review` means there is a linked pull request; nothing moves to `Ready` without a plan
in the body; and nothing but a merge moves a card to `Done`.

**`totalCount` counts closed children too, and that is a trap.** Abandon a sub-issue — split the
work differently, decide it was over-decomposed — and closing it is not enough: the parent still
reports a non-zero sub-issue count and is never workable, with nothing on the board to show why.
**Remove the sub-issue link as well as closing it.** The closed issue keeps its own comment
explaining the decision, which is where that record belongs; the parent goes back to being a leaf.

Expect **leaf features to be common**, not exceptional. Once tests fold into the work that needs
them and surfaces are not over-split, a great many features turn out to be one agent's job and carry
no tasks at all. That is why the leaf test is on sub-issue count rather than on issue type — a
workable item may be a `Task`, a `Feature` or a `Bug`.

**The rule that keeps the derivation honest: a container holds no work of its own.** If you are
doing work directly on an issue that has children, that work should be a child. Otherwise "zero
sub-issues" stops meaning "this is the work."

### `Human Only`, and why the flag exists

Workability is derived, which is its strength and its hazard: **anything that satisfies those
conditions will be dispatched.** Some work cannot be done by an agent at all, and without a marker it
looks exactly like work that can. An agent claims it, gets as far as discovering it cannot finish,
parks a question on the issue and stops — which costs a night and leaves the issue stuck in
`In progress`. The label is cheaper than that discovery.

**Use it where an agent genuinely cannot succeed:**

- a decision only an owner can make
- a signature, an approval, or an account sign-up
- a purchase — a domain, or a paid service if one is ever needed
- work whose only input is a reference no agent can reach — a recording, or a tool we hold no
  credential for (see the reachability table above)
- anything in the physical world — presenting on a real projector, printing the A4 handout,
  judging whether a real lecture's splits look right

**Do not use it for "this is hard", or "I would rather do this one myself", or "this needs a decision
before it can start".** The last of those is what `Status` is for. A flag that comes to mean *I did
not feel like delegating this* stops carrying information, and then the dispatcher is excluding the
wrong things.

**It is not the same as `Needs Answer`, and the difference changes what a dispatcher should do.**

| | `Needs Answer` | `Human Only` |
|---|---|---|
| who applies it | usually an agent, having parked a question | a person, deliberately |
| how long it lasts | **transient** — dispatchable again once answered | **intrinsic** — never becomes dispatchable |
| what a dispatcher should do | surface it so somebody unblocks it | never show it in a queue |

Treating them the same is how a parked question gets buried: a dispatcher that silently hides both
loses the one that was waiting for a person to spend thirty seconds on it.

**It does not mean "do not plan".** Planning a `Human Only` issue is still worth doing — the plan
tells the person what to do, in what order, and what done looks like. Only *dispatch* is excluded.

## Containers in a sprint

A container's `Status` is `Umbrella Item`, and that is not a type masquerading as a status — for a
container, workflow state is genuinely meaningless. Its progress is `Sub-issues progress`, read from
its children.

Putting umbrella items in a sprint is how the board shows which features are in play. That is the
intended use.

Sprints are two weeks long, start on a Monday, and are named after lesser-known Star Wars characters. The first, "Sprint 1 -- Nien
Nunb", begins on Monday 7 December 2026.

## Technical debt

Debt is labelled `Technical Debt` and carries a `Teams` value. **It gets no parent**, and in
particular it is not parented to the feature that caused it — that is backward-looking archaeology.
The useful question is not "which feature created this" but "who has to deal with it," and `Teams`
plus the label answers it.

Debt gets a parent only when **the debt itself** is large enough to need one — replacing the split
algorithm would earn an epic; "this function has no test" does not.

A single `Technical Debt` parent issue does not work: GitHub caps sub-issues at 100 per parent,
and it fills up. The label plus a board view filtered on it does the same job — which is what the
label was for all along.

## When new work arrives and the epic has closed

Say "The live loop" shipped and closed, and now there is a new requirement.

**Do not reopen the epic.** A closed epic's one lasting value is the record of what shipped and when.
An epic that reopens three times has no closure date that means anything.

**Do not keep epics open forever.** Same loss, plus you hit the hard 100-sub-issue wall.

Instead, choose by size:

- **A single feature** → it stands alone. `Teams`, labels, no epic. This is the common case for
  anything after a system ships.
- **A body of work** → a new epic. "Layout sets: a tablet set", "Themes: sharing between
  projects." Scoped, closable, with its own date.

## Where the board's configuration lives

**On the board itself.** The project is `outcrop-solutions` project 6, "BurfDeck MVP", and its fields
are:

| field | values |
|---|---|
| `Status` | Umbrella Item, Backlog, Planning, Ready, Next in Line, In progress, In review, Ready to Merge, Done |
| `Priority` | Emergency, High, Medium, Low |
| `Size` | XS, S, M, L, XL, XXL, XXXL |
| `Teams` | Engine, App, Theme & Design, Assistant, Platform |
| `Severity`, `Estimate` | look their options up on the board |
| `Sprint` | two-week iterations, named after lesser-known Star Wars characters |

**No file in this repository holds a project, field or option id**, and none should. Ids copied
into commands and scripts each have to be found by hand whenever the board changes, and they
drift. The plan is a board server that looks every field and option up **by name** when it starts
and hands them out, with every command reading and moving cards through its tools — so renaming a
status becomes a change on the board and a server restart, with nothing in the repository to edit.

**Until then, do not use the `mcp__devops__*` tools from this repository** — they act on another
project's board, not this one. When a person asks for board work here, use `gh` against
`outcrop-solutions/burfdeck-dev` and project 6, looking fields up by name at the time rather than
writing ids down.
