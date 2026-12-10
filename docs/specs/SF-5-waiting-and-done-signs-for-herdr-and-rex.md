---
id: SF-5
title: Waiting and done signs for Herdr and Rex
step: done
status: done
mode: run
worktree: dedicated
branch: SF-5
repo: spec-flow
vault: Tickets/SF-5-waiting-and-done-signs-for-herdr-and-rex
created: 2026-12-09
updated: 2026-12-10
tags: [spec/SF-5, step/done, branch/docs-ak-close-sf-3-and-sf-5, status/done]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 MD034 -->

# SF-5 — Waiting and done signs for Herdr and Rex

## Summary

The owner runs specs in Herdr or Rex and looks at other panes, so a waiting question or an agent's end went unseen.
A local run now reports its state to Herdr and Rex: `blocked` while it waits for the owner, `done` after an actor or a slice ends, and an end state for 2 s.
The window's own settings play the sound. `serve`, `attach` and the watch panes stay as they were.

## Shipped

- `fe45c4b` - SF-5 Waiting and done signs for Herdr and Rex (#10)
- The owner merged [pull request #10](https://github.com/MrHDOLEK/spec-flow/pull/10) into `main` on 2026-12-09 at 23:07, before this close. It squashes the branch `SF-5` up to `39ae69a`.
- CI: pipeline 48416778936 success, holds `fe45c4b` · pull request run 48416157964 success · pushed by the owner's merge, 2026-12-09 23:07

Rows 1 to 7 need Herdr, Rex or a pty. qa ran rows 9 and 10 on the uncommitted tree of `9addc64` with the node of `shell.nix`, outside nix-shell. The CI tests job runs them in nix-shell, green in the runs above.

| Behaviour                                                                                                                                                                                                         | Where                                          | Command                                                                                                                                                                                                                                                               | Result                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1. A question sets `blocked`: the blocked sound plays once, the sidebar shows the pane `blocked`, the toast or sidebar shows `<ID> analyst: 1 question` as text; after the answer it shows `working`              | Herdr pane, another pane focused; owner starts | `nix-shell --run 'perl -e "alarm 600; exec @ARGV" node scripts/status-signs-gate.ts'`                                                                                                                                                                                 | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 2. A permission prompt sets `blocked` kind permission: the blocked sound plays; after 1 minute the run prints the `permission-prompt` stop and the blocked sound plays again before the pane returns to the shell | same run as row 1; owner starts                | same as row 1                                                                                                                                                                                                                                                         | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 3. The analyst's hand-on sets `done`: the done sound plays once, and the sidebar shows `done` before `working`                                                                                                    | same run as row 1; owner starts                | same as row 1                                                                                                                                                                                                                                                         | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 4. Resume sets `working`; at the run's end the done sound plays before the pane returns to the shell; exit code 0                                                                                                 | Herdr pane; owner starts                       | `nix-shell --run 'perl -e "alarm 600; exec @ARGV" node scripts/status-signs-gate.ts --resume <ID>'`                                                                                                                                                                   | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 5. Rows 1 to 4 in Rex: Rex shows its blocked and done signs at the same moments                                                                                                                                   | Rex block; owner starts                        | the commands of rows 1 and 4                                                                                                                                                                                                                                          | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 6. A terminal that does not answer the query gets no report: prints `exit 0`, then only `7501;?` lines                                                                                                            | this Mac, any terminal; owner starts (pty)     | `nix-shell --run 'perl -e "alarm 600; exec @ARGV" script -q "$TMPDIR/signs.log" node scripts/status-signs-gate.ts --no-prompts </dev/null >/dev/null; echo "exit $?"; grep -oE "7501;[?]\|7501;state=[a-z]*(:app=[a-z-]*)?" "$TMPDIR/signs.log"'`                     | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 7. With `PI_PROGRAM_STATUS=1` the reports come in order: `exit 0`, then `7501;state=working:app=spec-run` first, `7501;state=done:app=spec-run` after it, `7501;state=clear` last, no `7501;?`                    | this Mac, any terminal; owner starts (pty)     | `PI_PROGRAM_STATUS=1 nix-shell --run 'perl -e "alarm 600; exec @ARGV" script -q "$TMPDIR/signs.log" node scripts/status-signs-gate.ts --no-prompts </dev/null >/dev/null; echo "exit $?"; grep -oE "7501;[?]\|7501;state=[a-z]*(:app=[a-z-]*)?" "$TMPDIR/signs.log"'` | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 8. A stdout that is not a TTY gets no byte of a report: prints `0`                                                                                                                                                | this Mac                                       | `nix-shell --run 'perl -e "alarm 600; exec @ARGV" node scripts/status-signs-gate.ts --no-prompts </dev/null \| grep -c 7501'`                                                                                                                                         | ⏭ not run — "Pozamykaj bo sa zmerdzowane", owner, 2026-12-10                                                  |
| 9. Replays keep their traces                                                                                                                                                                                      | this Mac                                       | `nix-shell --run "npm test -- -t 'replay 13'"`                                                                                                                                                                                                                        | ✅ exit 0, 79 passed, 4 files, qa outside nix-shell                                                           |
| 10. The tests-only promises (D6): final review, loop limit, agent count; slices; watch panes; no secret in `msg`; no state under `serve`; no own sound                                                            | this Mac                                       | `nix-shell --run "npm test -- -t 'state signs'"` and `nix-shell --run "npm test -- -t 'a panel per agent opens in Rex or Herdr'"`                                                                                                                                     | ✅ exit 0, 19 passed: the 17 `state signs:` tests, the panel test and the stand-in test, qa outside nix-shell |

## Decisions

- D1 How does the state reach the terminal? → an optional `showState?` on `HumanChannel` and `ExecutionView`, written by pi-tui as OSC 7501 · [ADR_0008](../ADR/ADR_0008.md)
- D2 Which end sets `done`? → an actor's hand-on, a slice's end, and the end of close and the post-mortem · [ADR_0008](../ADR/ADR_0008.md)
- D3 What does a failed run report? → `error`, with the reason · [ADR_0008](../ADR/ADR_0008.md)
- D4 How does the gate make each moment happen? → a stand-in agent and a gate script around the real `spec-run start`
- D5 Does the gate script stay? → no, it goes after qa's rows pass
- D6 Do six promises rest on tests alone? → yes, test rows
- D7 How long does the end state stand? → 2 s before the view closes · [ADR_0008](../ADR/ADR_0008.md)
- D8 Does a hang-up give a sign? → no, and a suspension with the terminal open sets `blocked` · [ADR_0008](../ADR/ADR_0008.md)
- P1 Who builds? → one implementer
- DV1 How is `app: 'spec-run'` proved? → gate rows 6 and 7 grep the `app` field
- DV2 What does a waiting permission show? → the tool only, such as `SF-5 developer: Bash`

## Open

- Gate rows 1 to 8 did not run: the signs in Herdr and Rex, a silent terminal, the `app` field on a pty and a pipe. The owner closed without them. qa's stand-in of row 8 outside nix-shell printed `0`. → no spec yet
- Task 9 is not done. `scripts/status-signs-gate.ts`, the `signs` option in `src/adapters/coding-agent/scripted-claude.fixture.ts` and the test `scripted claude: the signs option asks one question and one Bash call` are still on `main`. D5 removes them after gate rows 1 to 8 pass. → no spec yet
- No test sees `app: 'spec-run'` in `runTerminal` (`src/command-line/start-up/process-wiring.root.ts:123`). Only gate row 7 does, and it did not run. → no spec yet
- Seen by qa: no test names the promise "no own sound". The change adds no bell byte. → dropped, row 10 holds it by D6

Working notes: `git show c39a210:docs/specs/SF-5-waiting-and-done-signs-for-herdr-and-rex.md` · vault `Tickets/SF-5-waiting-and-done-signs-for-herdr-and-rex/`

## Log

- 2026-12-09 19:32 — spec opened on `SF-5`
- 2026-12-09 19:35 — analyst started
- 2026-12-09 19:41 — analyst done: - **Scope:** the local run reports its state to Herdr and Rex. A question, a permission prompt or a human-gate stop
- 2026-12-09 19:52 — blocks: Q1 a: add read places ~/.local/share/herdr-core, ~/Applications/Herdr.app, ~/.config/herdr-app and host www.superlogical.com to the researcher's profile, then spec-run resume SF-5 to rerun the researcher's work
- 2026-12-09 20:13 — resumed after blocks
- 2026-12-09 20:23 — researcher done: - **The way to report:** pi-tui 1.8.0, which the view already uses, has `Terminal.setProgramStatus` (`terminal.d.ts:49-52`). It writes OSC 7501 itself: `state=…[:app=…][:kind=…][:msg=<base64>]`, `msg` cut to 2048 bytes, root record only. No raw write beside the view and no `hc` command is needed. `hc` has no state command.
- 2026-12-09 20:54 — architect failed: Claude Code returned an error result: API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)
- 2026-12-09 21:02 — architect done: - **How:** `RunControl` keeps one program state in `StatusSigns`, folded by the rule `programStateOf`: blocked, then working, then done. It sends each change through the optional engine member `HumanChannel.showState?`. `ViewChannel` and `TerminalView` redact it and hand it to pi-tui's `setProgramStatus`, which writes OSC 7501 only to a terminal that answers the query.
- 2026-12-09 22:53 — developer done: - **What shipped (in the tree, not committed):** a local run reports one program state to the terminal through `HumanChannel.showState?`. pi-tui writes it as OSC 7501 to Herdr and Rex: `working`; `blocked` while a question or a permission waits; `done` at a hand-on past its gates, a slice's end, or the end of close and the post-mortem; at the end `done`, `blocked` or `error`, held 2 s after the claim is released. A waiting permission names the tool only (DV2 a). Tasks 1 to 8 ticked; task 9 waits for qa's rows.
- 2026-12-09 23:03 — gate-step: rows 1-8 and the verification waiting on the owner: the commit plus the hook's nix-shell verification (QA1), scripts/status-signs-gate.ts in Herdr and Rex (QA2, QA3), the script -q pty runs of rows 6 and 7 (QA4), row 8 in nix-shell (QA5)
- 2026-12-10 08:10 — close stopped: page not written: Knowledge/Tickets/SF-5.md did not read back
- 2026-12-10 08:11 — closed
