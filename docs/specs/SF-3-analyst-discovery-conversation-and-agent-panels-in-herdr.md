---
id: SF-3
title: Analyst discovery conversation and agent panels in Herdr
step: done
status: done
mode: run
worktree: dedicated
branch: SF-3
repo: spec-flow
vault: Tickets/SF-3-analyst-discovery-conversation-and-agent-panels-in-herdr
created: 2026-12-09
updated: 2026-12-10
tags: [spec/SF-3, step/done, branch/docs-ak-close-sf-3-and-sf-5, status/done]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 MD033 -->

# SF-3 — Analyst discovery conversation and agent panels in Herdr

## Summary

A rough need got one round of closed questions, so its why, done and out stayed vague, and in Herdr the agents ran out of sight.
The analyst now draws out the need through discovery questions in `ask_owner`, up to 10 per spec, and `spec-run new "<need>"` starts that conversation at once.
In Herdr, each agent gets a pane in the run's tab, and the focus never moves.

## Shipped

- `35d5be2` - SF-3 Analyst discovery conversation and agent panels in Herdr (#9)
- The owner merged [pull request #9](https://github.com/MrHDOLEK/spec-flow/pull/9) into `main` on 2026-12-09 at 23:07, before this close. It squashes the branch `SF-3` up to `3d7e190`.
- CI: pipeline 48416778936 success, holds `35d5be2` (the push of `fe45c4b`) · 48416694171, the push of `35d5be2`, cancelled · pull request run 48410292437 success · pushed by the owner's merge, 2026-12-09 23:07

qa ran rows 5 to 13 on `3d7e190` with vitest outside nix-shell: exit 0, 78 passed, 0 failed. The CI tests job runs them in nix-shell, green in the runs above. `<sf3>` was `/Users/mrhdolek/Development/spec-flow-SF-3/bin/spec-run`, and `<vault>` the folder of the vault `Manager`.

| Behaviour                                                                 | Where                                                                    | Command                                                                                                                                                                           | Result                                                                   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `new` starts the run, and typed discovery answers land in the note        | owner: Herdr pane, scratch repo, `<sf3> new "<need>"`, two typed answers | `grep -c ' — discovery answered: ' "<vault>/Tickets/<folder>/01-analyst.md"` prints 2 or more                                                                                     | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10             |
| the run is on the branch `<ID>`                                           | owner: same run                                                          | `git -C <scratch> branch --show-current` prints `<ID>`                                                                                                                            | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10             |
| each running agent has a pane in the run's tab, and the focus never moves | owner: a second pane of the same tab, started before row 1               | `zsh herdr-gate.zsh <run's HC_TERMINAL_ID> 600`, the block of the contract's section 5, prints `green`                                                                            | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10             |
| Rex panels as today                                                       | owner: Rex pane, scratch repo                                            | `<sf3> new "<need>"` opens the side block and a panel below it                                                                                                                    | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10             |
| `--no-start` only opens the spec                                          | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'new --no-start only opens the spec'"`                                                                                                           | ✅ passed (`new.test.ts:64`), qa                                         |
| other actors and phases are refused                                       | this Mac, test (stand-in: the real tool server)                          | `nix-shell --run "npm test -- -t 'ask_owner refuses a discovery question outside the analyst'"`                                                                                   | ✅ passed (`discovery-questions.test.ts:75`), qa                         |
| the mix rules hold                                                        | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'ask_owner refuses recommended on a discovery question'"`                                                                                        | ✅ passed (`discovery-questions.test.ts:51`), qa                         |
| under `auto` a discovery question is refused, and a floor question waits  | this Mac, test (stand-in: the policy)                                    | `nix-shell --run "npm test -- -t 'under auto a discovery question is refused unless the floor holds it'"`                                                                         | ✅ passed (`discovery-questions.test.ts:171`), qa                        |
| the 11th discovery question is refused                                    | this Mac, test (stand-in: a note with 10 marks)                          | `nix-shell --run "npm test -- -t 'ask_owner refuses the eleventh discovery question'"`                                                                                            | ✅ passed (`discovery-questions.test.ts:112`), qa                        |
| a suspended discovery question is asked again at the resume               | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'a row with a discovery question resumes'"`                                                                                                      | ✅ passed (`discovery-questions.test.ts:197`), qa                        |
| two agents at once are placed one after the other                         | this Mac, test (stand-in: the machine)                                   | `nix-shell --run "npm test -- -t 'run control places agent panes one after the other'"`                                                                                           | ✅ passed (`run-control.test.ts:369`), qa                                |
| no window or no `hc`: one warning, the agent runs in the background       | this Mac, test (stand-in: failing programs)                              | `nix-shell --run "npm test -- -t 'hosts: without a Herdr window the panel runs in the background with one warning per run'"`, `-t 'hosts: without hc on PATH the run warns once'` | ✅ both passed (`terminal-hosts.test.ts:229`, `:245`), qa                |
| stored rows resume, and closed questions stay as today                    | this Mac                                                                 | `nix-shell --run "npm test -- -t 'stored names'"`, `-t 'resumes the owner copies'`, `-t 'replay 13d'`                                                                             | ✅ stored names 22, resumes the owner copies 3, replay 13d 25 passed, qa |
| a discovery answer leaves the live owner round open                       | this Mac, test                                                           | `nix-shell --run "npm test -- -t 'a discovery answer logs its own line and keeps the live round open'"`                                                                           | ✅ passed (`discovery-questions.test.ts:136`), qa                        |
| the whole change passes the checks                                        | this Mac                                                                 | the verification command of the project hook                                                                                                                                      | ✅ the owner's run in nix-shell on `3d7e190` ended `exit 0` (X4)         |

## Decisions

- D1 How does the run show an agent's pane in Herdr? → the labels `herdr.space` and `herdr.tab`, and the focus never moves · [ADR_0007](../ADR/ADR_0007.md)
- D2 How does the note mark a discovery answer? → its own log line `discovery answered: <ID>`, counted over the whole analyst note · [ADR_0007](../ADR/ADR_0007.md)
- D3 What is a question with no options called? → a discovery question · [ADR_0007](../ADR/ADR_0007.md)
- D4 Where does the brainstorming text come from? → superpowers 7.0.2, adapted, with its whole MIT license in `prompts/brainstorming-license.md` · [ADR_0007](../ADR/ADR_0007.md)
- Q2 How many discovery questions? → at most 10 per spec · [ADR_0007](../ADR/ADR_0007.md)
- P1 Who builds? → the run over 3 agents, one per slice, at once
- X2 What does plain `new` do over a hook with placeholder lines? → exit 1, with the opened text and the refusal

## Open

- Gate rows 1 to 4 did not run: discovery answers in a Herdr run, the run's branch, the pane probe and Rex panels. The owner closed without them. The probe is section 5 of the contract, in `git show 58e8018:docs/specs/SF-3-analyst-discovery-conversation-and-agent-panels-in-herdr.contract.md` → no spec yet
- Seen by qa: plain `new` prints `next: spec-run start <ID>` and then starts that run itself (`src/processes/spec-flow/values/spec-opening-texts.ts:134`, shared with `spec_new`) → no spec yet
- Seen by the reviewer (note 7): no test covers a `resume --auto` whose policy hands a waiting discovery question to an agent → no spec yet
- Accepted untested by the owner (P2): six or more panes in one tab, and an older binary that resumes a row waiting on a discovery question → [ADR_0007](../ADR/ADR_0007.md), *Consequences*

Working notes: `git show 58e8018:docs/specs/SF-3-analyst-discovery-conversation-and-agent-panels-in-herdr.md` · vault `Tickets/SF-3-analyst-discovery-conversation-and-agent-panels-in-herdr/`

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
- 2026-12-10 08:04 — closed
