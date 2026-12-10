---
id: SF-3
title: Analyst discovery conversation and agent panels in Herdr
step: qa
status: blocked
mode: run
worktree: dedicated
branch: SF-3
repo: spec-flow
vault: Tickets/SF-3-analyst-discovery-conversation-and-agent-panels-in-herdr
created: 2026-12-09
updated: 2026-12-09
tags: [spec/SF-3, step/qa, branch/SF-3, status/blocked]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-3 — Analyst discovery conversation and agent panels in Herdr

## Summary

The analyst draws out a rough need through open questions in `ask_owner`, up to 10 per spec, and `spec-run new "<need>"` starts that conversation at once.
In Herdr, each agent gets a visible pane, and the run gives the focus back after each placement.

## Plan

**Delivers:** no plan item; the spec file is the plan · **Built by:** orchestrator over 3 agents, one per slice A, B and C at once ("The run over 3 agents, one per slice, at once", owner, 2026-12-09) · **Extra file:** contract, [SF-3 contract](SF-3-analyst-discovery-conversation-and-agent-panels-in-herdr.contract.md) · **ADR:** [ADR_0007](../ADR/ADR_0007.md) proposed
**Mechanism:** the analyst's note holds the discovery count: one `discovery answered: <ID>` log line per answer, counted by `ask_owner` over the whole note, kept when the run store goes. Herdr owns each agent pane: the labels `herdr.space` and `herdr.tab` place it in the run's tab, and it closes when `spec-run watch --until-end` exits with the agent's row.

Slices and the files each owns:

| Slice                  | Tasks | Owns                                                                                                                                                                                                                                                                               |
| ---------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A `discovery-question` | 1–6   | `src/core/process-engine/values/human-questions.ts`, spec flow `values`, `api/actor-operations.ts`, `operators/ask-owner.ts`, `operators/run-control.ts`, `src/bridges/terminal-view/`, `src/command-line/run-server-routes/`, the research and coding hosts, `prompts/`, `skill/` |
| B `new-starts-run`     | 8–9   | `src/command-line/commands/new.ts`, `spec-flow-parts.ts`, `src/cli.ts`, the `newSpec` stubs in the command tests, `README.md`                                                                                                                                                      |
| C `herdr-panes`        | 10–11 | `src/adapters/terminal-panels/`, one new test in `src/run-continuity/run-control.test.ts`                                                                                                                                                                                          |

**S1, slice A `discovery-question`: tasks 1–6**

**S2, slice B `new-starts-run`: tasks 8–9**

**S3, slice C `herdr-panes`: tasks 10–11**

The developer's `## Work` names each slice's files, the files it must not touch, its guardrails and the proof of each task.

- [x] 1. A — Schema and engine types accept a discovery question; refuse `recommended` without options and options without `recommended` (Done 3) — D3 · proved by `ask_owner refuses recommended on a discovery question`
- [x] 2. A — Only the analyst in its work phase asks one; the 11th of the spec is refused, counted from the marks of the whole note (Done 2, 5) — D2 · proved by `ask_owner refuses a discovery question outside the analyst's work`, `ask_owner refuses the eleventh discovery question`
- [x] 3. A — The operator writes the `other` answer line and the mark, keeps the live round open, refuses a discovery question that the policy hands to an agent, and lets a floor question wait (Done 1, 4, 14) — D2 · proved by `a discovery answer logs its own line and keeps the live round open`, `under auto a discovery question is refused unless the floor holds it`
- [x] 4. A — The line channel, the view dialog and `attach` ask for words at once (Done 6) — D3 · proved by `line channel asks words at once for a discovery question`, `dialog asks words at once for a discovery question`, `attach takes words for a discovery question` (the route and the mark); "at once" for attach by the dialog test, because attach shows prompts through `RequestDialog` (`src/command-line/commands/attach.ts:12`)
- [x] 5. A — A stored row that waits on a discovery question decodes and resumes (Done 7, 13) — D2 · proved by `a row with a discovery question resumes`, `stored names`, `resumes the owner copies`
- [x] 6. A — The analyst's brief gets *Discovery*, adapted from `brainstorming-source/SKILL.txt`; `prompts/base.md`, `prompts/references/actor-operations.md`, `skill/` and the tool description name discovery questions; `skill/SKILL.md:222` names the work-phase exception and points to ADR_0007; `prompts/brainstorming-license.md` holds the whole `LICENSE.txt` — D3, D4 · proved by `profile briefs`, `operations`, `markdownlint-cli2`
- [x] 7. Orchestrator — after slice A is in, delete `brainstorming-source/` — D4 · proved by `git status --porcelain brainstorming-source` printing nothing
- [x] 8. B — `FlowParts.newSpec` returns the ID; `new` runs the spec with the run view unless `--no-start` (Done 8, 9) — ADR_0007 · proved by `new starts the run of the spec it opened`, `new --no-start only opens the spec`, `new: a project hook with ask-the-owner lines opens the spec, then refuses the run with their list and exits 1` (X2, owner, 2026-12-09); "with the run view" (`'new'` in `RUN_VIEW_COMMANDS`, `src/cli.ts:147`) by gate row 1 only
- [x] 9. B — `README.md`: `new` starts the run, Herdr panes, the notice line — ADR_0007 · proved by `vale AGENTS.md README.md`, `markdownlint-cli2`
- [x] 10. C — The Herdr panel call gets the labels of the run's tab; a missing window, `hc` or `herdr-app` falls back with one warning per run; Rex stays (Done 10, 12, 15) — D1 · proved by `hosts: inside Herdr each agent's pane opens in the run's tab and moves no focus`, `hosts: without a Herdr window the panel runs in the background with one warning per run`, `hosts: without hc on PATH the run warns once`, `hosts: inside Rex the run opens one side block that runs spec-run watch`
- [x] 11. C — The run places the panes of two agents that start at once one after the other (Done 11) — D1 · proved by `run control places agent panes one after the other`

Each test runs as `nix-shell --run "npm test -- -t '<name>'"`. `<sf3>` is `/Users/mrhdolek/Development/spec-flow-SF-3/bin/spec-run`, because `~/.local/bin/spec-run` points to the `spec-flow` checkout. `<vault>` is `$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Manager`. The owner starts rows 1 to 4 in one scratch repository on its default branch. Done 11 reads, after D1: the panes open one at a time, and the focus never leaves the owner's pane.

| Behaviour                                                                 | Where                                                                    | Command                                                                                                                                                                           | Result |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `new` starts the run, and typed discovery answers land in the note        | owner: Herdr pane, scratch repo, `<sf3> new "<need>"`, two typed answers | `grep -c ' — discovery answered: ' "<vault>/Tickets/<folder>/01-analyst.md"` prints 2 or more                                                                                     | —      |
| the run is on the branch `<ID>`                                           | owner: same run                                                          | `git -C <scratch> branch --show-current` prints `<ID>`                                                                                                                            | —      |
| each running agent has a pane in the run's tab, and the focus never moves | owner: a second pane of the same tab, started before row 1               | `zsh herdr-gate.zsh <run's HC_TERMINAL_ID> 600`, the block of the contract's section 5, prints `green`                                                                            | —      |
| Rex panels as today                                                       | owner: Rex pane, scratch repo                                            | `<sf3> new "<need>"` opens the side block and a panel below it                                                                                                                    | —      |
| `--no-start` only opens the spec                                          | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'new --no-start only opens the spec'"`                                                                                                           | —      |
| other actors and phases are refused                                       | this Mac, test (stand-in: the real tool server)                          | `nix-shell --run "npm test -- -t 'ask_owner refuses a discovery question outside the analyst'"`                                                                                   | —      |
| the mix rules hold                                                        | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'ask_owner refuses recommended on a discovery question'"`                                                                                        | —      |
| under `auto` a discovery question is refused, and a floor question waits  | this Mac, test (stand-in: the policy)                                    | `nix-shell --run "npm test -- -t 'under auto a discovery question is refused unless the floor holds it'"`                                                                         | —      |
| the 11th discovery question is refused                                    | this Mac, test (stand-in: a note with 10 marks)                          | `nix-shell --run "npm test -- -t 'ask_owner refuses the eleventh discovery question'"`                                                                                            | —      |
| a suspended discovery question is asked again at the resume               | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'a row with a discovery question resumes'"`                                                                                                      | —      |
| two agents at once are placed one after the other                         | this Mac, test (stand-in: the machine)                                   | `nix-shell --run "npm test -- -t 'run control places agent panes one after the other'"`                                                                                           | —      |
| no window or no `hc`: one warning, the agent runs in the background       | this Mac, test (stand-in: failing programs)                              | `nix-shell --run "npm test -- -t 'hosts: without a Herdr window the panel runs in the background with one warning per run'"`, `-t 'hosts: without hc on PATH the run warns once'` | —      |
| stored rows resume, and closed questions stay as today                    | this Mac                                                                 | `nix-shell --run "npm test -- -t 'stored names'"`, `-t 'resumes the owner copies'`, `-t 'replay 13d'`                                                                             | —      |
| a discovery answer leaves the live owner round open                       | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'a discovery answer logs its own line and keeps the live round open'"`                                                                           | —      |
| the whole change passes the checks                                        | this Mac                                                                 | the verification command of the project hook                                                                                                                                      | —      |

Accepted untested (owner, P2, 2026-12-09): the layout of 6 or more panes in one tab, and an older binary that cannot resume a row waiting on a discovery question.

## Log

- 2026-12-09 18:33 — spec opened on `SF-3`
- 2026-12-09 18:35 — analyst started
- 2026-12-09 18:40 — analyst done: - The owner settled scope and approach in the brainstorming of 2026-12-09, and Q1 and Q2 after the critic.
- 2026-12-09 19:13 — researcher done: - No plan names this. ADR_0001 `:142` already promises a panel per actor and slice in Herdr; the code gives a background terminal. The ADR of SF-3 records the new `new` path and the open question.
- 2026-12-09 19:51 — architect done: - The owner answered D1 to D4, P1 and P2 on 2026-12-09. AQ0 to AQ2 were probes and a copy that the owner ran.
- 2026-12-09 20:54 — developer failed: Claude Code returned an error result: API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)
- 2026-12-09 21:33 — stalled: none
- 2026-12-09 22:01 — resumed after stalled
- 2026-12-09 22:19 — blocks: Task 4's proof `attach takes words for a discovery question` still fails on `listen EPERM`: the owner chose X1=B (sandbox.network.allowLocalBinding: true), but this session's sandbox does not have it yet. Set it, then resume; the developer runs the proof, a reverted mutation and the full verification. Other round-1 findings are settled.
- 2026-12-09 22:33 — resumed after blocks
- 2026-12-09 22:53 — developer done: ### What shipped
- 2026-12-09 23:03 — gate-step: rows 1-4 waiting on the owner: <sf3> new "<need>" in a Herdr pane with zsh herdr-gate.zsh <HC_TERMINAL_ID> 600 beside it (rows 1-3: grep -c ' — discovery answered: ' on 01-analyst.md, git branch --show-current), and <sf3> new "<need>" in a Rex pane (row 4)
