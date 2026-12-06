# Formats — the note, the index, the summary, the spec

What each file in the two places looks like. The run's operations write them (`actor-operations.md`); the loop that fills them is in `SKILL.md`.

## An actor note

```markdown
---
ticket: PRJ-28
actor: architect              # analyst|researcher|architect|developer|qa
critic: hard                  # hard|balanced|none (qa)
---
`#spec/PRJ-28` · `#actor/architect`

# Architect — how

## Work
## Clarify
## Critique
## Feedback
## Log
```

The four sections are the loop, in order; qa's note has no `## Critique`. The note's `## Log` says which steps
ended (*work written*, *clarify answered*, *critique settled*, *feedback written*);
a re-run continues at the first step whose line is missing, so a stop at clarify
resumes at clarify. The log also holds *work started*, *critic started* and *limit extended*, which the run counts
for the loop limits. The run also logs *boundary critic started* and *boundary critic ended* in the architect's note,
around each boundary critic. No limit counts them.

## The index

```markdown
---
id: PRJ-28
title: Retry failed webhooks
step: architect               # analyst|researcher|architect|developer|qa|done
status: blocked               # todo|doing|blocked|done
mode: run                     # run; session|subagents in the session flow
auto: true                    # no line when off
branch: feature/webhook-retry
repo: myapp
spec: docs/specs/PRJ-28-retry-failed-webhooks.md
created: 2026-10-12
updated: 2026-10-13
tags: [spec/PRJ-28, step/architect, branch/feature-webhook-retry, status/blocked]
---
<!-- spec-card -->
`#spec/PRJ-28` · `#step/architect` · `#branch/feature-webhook-retry` · repo `myapp`

# PRJ-28 — Retry failed webhooks

- [[Tickets/PRJ-28-retry-failed-webhooks/summary|summary]] · [[Tickets/PRJ-28-retry-failed-webhooks/01-analyst|01-analyst]] · [[Tickets/PRJ-28-retry-failed-webhooks/02-researcher|02-researcher]] · [[Tickets/PRJ-28-retry-failed-webhooks/03-architect|03-architect]] · [[Tickets/PRJ-28-retry-failed-webhooks/04-developer|04-developer]] · [[Tickets/PRJ-28-retry-failed-webhooks/05-qa|05-qa]] · [[Tickets/PRJ-28-retry-failed-webhooks/postmortem|postmortem]]
- spec: `docs/specs/PRJ-28-retry-failed-webhooks.md`

## Log
```

## The summary

The owner's page. Every section is short and in plain words; the long form is in
the actor's note. Each actor fills its own sections and leaves the others; the run
rewrites *Where it stands*. `## Decisions` takes every answered question, whichever
actor asked it (a developer's QD, qa's QA-Q), a line each, written when the answer
is recorded.

````markdown
# PRJ-28 — Retry failed webhooks

## Where it stands
architect · blocked — 3 decisions waiting on the owner (2026-10-13 14:02)

## Why
<analyst: the problem, for whom, what done looks like — three lines>

## What
<analyst: what is delivered, what is out — then the researcher's *Constraints*:
what binds it, what already exists>

## How
<architect: one paragraph>

```mermaid
flowchart LR
  <the process this change implements — the flow of the thing, not of the work>
```

## Decisions
- **D1 — <the question>** → **A, <option>** — <owner, 2026-10-13>
  - for: <…> · against: <…>
  - lost: B — <why>
- ADR: [ADR_0012](../ADR/ADR_0012.md) — proposed

## Final review
<only with `auto`: qa's list for the owner, as `SKILL.md`'s *Auto* says>
````

## The knowledge page

One short English page per closed ticket, at `Knowledge/Tickets/<ID>.md`. `knowledge_write` writes it at close (`briefs/close.md`, step 2), and a later close never overwrites it. Its `id:` is the spec's ID, and its last line links the ticket folder's `_index` as `notes`, both from `spec_context`.

```markdown
---
id: PRJ-28
title: "Retry failed webhooks"
repo: "[[myapp]]"
date: 2026-10-14
topics:
  - "[[Webhooks]]"
related:
  - "[[PRJ-12]]"
---

# PRJ-28 — Retry failed webhooks

## What was done
<two or three lines>

## Decisions
- <the question> → <the answer>

## Open
- <what stays open> → <the plan item or spec that holds it>

## Next time
<optional: one line a later ticket can use>

[[Tickets/PRJ-28-retry-failed-webhooks/_index|notes]]
```

- `knowledge_write` sets `repo:` from the repository, so the file may leave it out. `related` is optional.
- A topic or repository name matches `^[A-Za-z0-9]([A-Za-z0-9 +._-]*[A-Za-z0-9+])?$`, and a name on the list keeps its case.
- `Knowledge/Topics/<name>.md` holds `#topic`, and `Knowledge/Repos/<name>.md` holds `#repo`.
- `Knowledge/Knowledge.base` is the table, and its source is `config/obsidian-vault/Knowledge.base`.
- Obsidian's built-in graph draws the links. Its first settings come from `config/obsidian-vault/graph.json`, and the owner's view changes them after that.

| How a page leaves or changes                                                                     | What happens                                                                                                                               |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Written at close                                                                                 | Stays, also if a later step fails. No later close overwrites it.                                                                           |
| Refused, and the file is at fault: a field, a section, the link, a topic name                    | `page refused:`. Close corrects the page and calls again. The third refusal stops as the next row says.                                    |
| Write fails: silent vault, lost write, the repository's name, the ticket's ID, no git repository | `page not written:`. Close stops with `close-stopped` before step 3. The record, ADR and extra file are untouched.                         |
| A note fails after the page is written                                                           | `note not written:`, with the note's path. Close stops the same way. The page stands, and the next run keeps it and adds the note.         |
| Owner edits it                                                                                   | Kept. An illegal topic or repository adds no note.                                                                                         |
| Owner empties it                                                                                 | Reads like a silent vault, so a rerun of that ticket's close stops with `page not written:`.                                               |
| Owner deletes it                                                                                 | Stays gone until a rerun of that ticket's close, which writes it again. A page that links to it keeps the link until the owner removes it. |
| Spec abandoned with no close                                                                     | No page. The ticket folder still holds the notes.                                                                                          |

## The repository layout

```text
docs/specs/
├── README.md                  # what this folder is + the project hook
├── <ID>-<slug>.md             # the spec: the plan and the log while open, the final record after
└── <ID>-<slug>.contract.md    # optional, and only while the change is being built
```

The **extra file** is one of two, never both: `.contract.md` when the change has a
surface somebody else calls, or `.architecture.md` when it moves a boundary. The
architect writes it, the developer builds against it, close deletes it.

## The spec

Frontmatter is written once by `spec_new`; `step`, `status`, `updated` and `tags`
are the fields the run rewrites. `mode: run` marks a spec of the run, and the session
flow writes `session` or `subagents`. `auto: true` sits under `mode` while `auto` is on. `worktree: dedicated` sits there
for a spec whose worktree the flow made.

```markdown
---
id: PRJ-28
title: Retry failed webhooks
step: architect
status: blocked
mode: run
branch: feature/webhook-retry
repo: myapp
vault: Tickets/PRJ-28-retry-failed-webhooks
created: 2026-10-12
updated: 2026-10-13
tags: [spec/PRJ-28, step/architect, branch/feature-webhook-retry, status/blocked]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# PRJ-28 — Retry failed webhooks

## Summary
<analyst: one or two lines — what this delivers, and why>

## Plan
**Delivers:** `docs/plans/<plan>.md` §<item> · **Built by:** <one implementer | orchestrator over n agents, <how>> ("<the owner's words>", owner, <date>) · **Extra file:** <contract | architecture | none> · **ADR:** [ADR_0012](../ADR/ADR_0012.md) proposed | none
**Mechanism:** <who retries, who buffers failures, what state outlives a request — the contract the change leans on outside its own lines> | none

- [ ] 1. <task> — D1 · proved by `<test>`
- [ ] 2. <task> — D2 · proved by `<test>`

| Behaviour | Where | Command | Result |
|---|---|---|---|
| <what a user of the product sees> | <a place from the hook> | `<command>` | — |

## Log
- 2026-10-12 10:00 — spec opened on `feature/webhook-retry`
```

The architect writes `## Plan`, the developer ticks the tasks, qa fills *Result*
with what the command printed. At close `## Plan` becomes `## Shipped` and the
decisions come in as a line each: that is the final record, about forty lines.

## The ADR

One file per decision, `docs/ADR/ADR_<n>.md`. The architect files it as *proposed*, and close accepts it.

```markdown
# ADR_<n>: <the decision>

- **Status:** proposed
- **Date:** <date>
- **Spec:** [<ID>](<path of the spec>)
- **Diagram:** [<name>](<path>), only when there is one

## Context
<the analyst's why and the researcher's constraints>

## Decision
<the owner's answers>

## Alternatives
<the options that lost, with what each gives and costs>

## Consequences
<what the critic found and the owner accepted>
```
