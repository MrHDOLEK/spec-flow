---
id: SF-8
title: Run names and pane titles
step: qa
status: blocked
mode: subagents
worktree: dedicated
auto: true
branch: SF-8
repo: spec-flow-SF-8
vault: Tickets/SF-8-run-names-and-pane-titles
created: 2026-12-10
updated: 2026-12-11
tags: [spec/SF-8, step/qa, branch/SF-8, status/blocked]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-8 — Run names and pane titles

## Summary

The owner names a run with `/rename <words>`, and every terminal of the run shows its role, its spec ID and that name, such as `developer 2 · SF-8 · <name>`. Today every pane reads `spec-run`, and `/tell developer 2` never reaches slice S2 alone.

## Plan

**Delivers:** no plan item (the repository has no plans), the owner's design version 4, spec B · **Built by:** orchestrator over 3 agents (S1, S2, S3) · **Extra file:** contract, `SF-8-run-names-and-pane-titles.contract.md` · **ADR:** none of its own. SF-7's `ADR_0011` names `/rename` and the role names of `tell`, and SF-8 merges after SF-7.
**Mechanism:** The run row keeps `runName`, and a resume reads it back. The kept Rex label lives only in the run process. `runClosed` runs once, from `release` or from `endChildren` at a hang-up. It waits for a rename in flight no longer than the close bound. A kill leaves both names, and the next run's leftover rule cleans the Rex label. No host call is retried, and each host warns once per run.

### Tasks

Three slices touch different files. Each slice runs its own tests, scoped to a file. The type check and the full verification run after the join (task 12). Every count below is scoped to the file it names, and was counted with `npm test -- <file> -t '<name>'` after the round 4 fixes. A count in brackets is the count on the base `ae83c66`.

Order: S1 lands task 1 in the shared base before S3 starts task 10. The leftover rule of S3 splits a label at `TITLE_SEPARATOR`, which task 1 adds. The other tasks start at once.

**S1 Names and roles** owns these files:

- `src/processes/spec-flow/values/run-names.ts` and `pane-roles.ts` (both new), with their tests
- `values/run-snapshot.ts`, `owner-command-texts.ts`, `shown-places.ts`, `index.ts`, and `api/index.ts`
- `operators/owner-commands.ts`, `operators/run-control.ts`, `io/run-machine.port.ts`
- `src/command-line/commands/watch.ts` and `watch.test.ts`
- `src/run-continuity/run-control.test.ts`, `told-words.test.ts`, `stored-names.test.ts`

- [x] 1. The name rule and the titles: `runNameOf`, `runTitle`, `paneTitle`, `TITLE_SEPARATOR`, `runName?` in `RunSnapshot`. Owner's design. Proof: `npm test -- src/processes/spec-flow/values/run-names.test.ts -t 'run names:'`, 6 passed.
- [x] 2. The roles and the parser: `paneRole`, `rowRole`, `storedKeyOf`. `rowRole` names a row of the view from the row that `ProgressRows` keeps: a lane gives `developer <n>`, and the step `critique` gives `critic of <stage>`. The three views take it from `FOLLOWED_RUN_TEXTS` and `ANSWERED_RUN_TEXTS` in `src/command-line/start-up/run-view-texts.ts`. Owner's design. Proof: `npm test -- src/processes/spec-flow/values/pane-roles.test.ts -t 'pane roles:'`, 6 passed, and `npm test -- src/run-continuity/run-names-wiring.test.ts -t 'view roles wiring:'`, 1 passed. Also `npm test -- src/cli-terminal.test.ts -t 'view roles on a terminal:'`, 1 passed, which runs `watch` through `viewTexts`.
- [x] 3. `/rename` in `ownerCommand` and `RunControl.rename`, with the redactor refusal and the help line. The open always sends `runTitle(specId, runName)` through `showTitle?` and `nameShown`, also with no name, and so does each rename. Both chain on `#hostCalls`. Q2, A1. Proof: `npm test -- src/run-continuity/run-control.test.ts -t 'owner rename:'`, 14 passed, and `npm test -- src/run-continuity/stored-names.test.ts -t 'stored names'`, 23 passed (22).
- [x] 4. The role label in `#showStep` and the parser in `/tell`. Owner's design. Proof: `npm test -- src/run-continuity/told-words.test.ts -t 'tell roles:'`, 4 passed.
- [x] 5. `watch --title <role>` and the title poll every `RUN_CHECK_MS`, with or without `--until-end`. A failed row read leaves the title and stops no watch. A row read starts only after the last one has ended. By SF-9's rule, a failed status read counts as a check with no row, so `--until-end` ends after 3 of them. The seam: the tests pass a stand-in view factory to `watchProgress` and check the `title` events it gets. S2 owns the OSC sequence. R1. Proof: `npm test -- src/command-line/commands/watch.test.ts -t 'watch title:'`, 5 passed, and the whole file, 15 passed (9).

**S2 Title view and gate stand-in** owns these files:

- `src/core/process-engine/values/view-events.ts` and `io/human-channel.port.ts`
- `src/bridges/terminal-view/view-channel.ts`, `terminal-view.ts`, the line view, and `terminal-view.test.ts`
- `src/command-line/run-server-routes/remote-owner.ts`, and its tests in `src/run-continuity/run-server.root.test.ts`
- `src/run-continuity/serialized-keys.test.ts`, which gets the stored form of the `title` kind
- `README.md`
- `src/adapters/coding-agent/scripted-claude.fixture.ts`, `scripted-claude.test.ts`, and `scripts/run-names-gate.ts` (new)

- [x] 6. The view event `title`, `showTitle?` and `ViewChannel.showTitle`. `TerminalView` passes the redacted text to `setTitle`, and sets an empty title at close if it set one. The line view ignores the event. `RemoteOwnerTerminal` keeps the last title and replays it. Owner's design. Proof: `npm test -- src/bridges/terminal-view/terminal-view.test.ts -t 'title view:'`, 4 passed. Also `npm test -- src/run-continuity/run-server.root.test.ts -t 'title view:'`, 1 passed. Also `npm test -- src/run-continuity/serialized-keys.test.ts -t 'view event'`, 28 passed (26).
- [x] 7. `README.md`: `/rename` and the role names of `/tell` at `:233` and `:363-365`, what Herdr and Rex get at `:425-426`, and the limits of A1 and A4. Done 18. Proof: `vale AGENTS.md README.md` and `markdownlint-cli2`, 0 errors, and gate row 12.
- [x] 8. The gate stand-in. `scriptedClaude` gets a `holdSeconds` option that holds each turn. `scripts/run-names-gate.ts` grows from `scripts/status-signs-gate.ts`: a plan with slices S1 and S2, the names `REX_*`, `HC_*` and `TERM_PROGRAM` kept, and the options `--resume <ID>`, `--no-hold`, `--row <ID>` and `--serve`. The gate. Proof: `npm test -- src/adapters/coding-agent/scripted-claude.test.ts -t 'scripted claude'`, 3 passed (2).

**S3 Hosts** owns these files:

- `src/adapters/terminal-panels/terminal-hosts.ts`, `terminal-hosts.test.ts`, `host-stand-in.fixture.ts`
- `src/command-line/start-up/local-run-machine.ts` and `process-wiring.root.ts`
- `src/run-continuity/vault-flow.test.ts`, whose Rex call forms at `:313-319` change
- `src/run-continuity/run-names-wiring.test.ts` (new)

- [x] 9. `StepPlace.label` and `--title <label>` before `--until-end` in `herdrPanel` and `rexPanel`. Every Rex call starts with `--autostart=false` and passes the session value of A3. A label passes after `--`. R1, A3, A5. Proof: `npm test -- src/adapters/terminal-panels/terminal-hosts.test.ts -t 'hosts:'`, 15 passed, and `npm test -- src/run-continuity/vault-flow.test.ts -t 'hosts:'`, 1 passed, both with the new call forms.
- [x] 10. `runNamed` and `runClosed` as the contract's R9 and R10 say: the one listing, the pane rename with `JSON.stringify` and only for a listed pane, the Rex read, rename and check, the wait for a rename in flight, the close bound, the option `renames`, one warning per host. A1, A2, A4. Proof: `npm test -- src/adapters/terminal-panels/terminal-hosts.test.ts -t 'host names:'`, 16 passed.
- [x] 11. `LocalRunMachine.nameShown`, `runClosed` in `release` and beside the steps of `endChildren`, and `renames: viewShown` at `process-wiring.root.ts:200`. A2. Proof: `npm test -- src/run-continuity/run-names-wiring.test.ts -t 'host names wiring:'`, 4 passed.

After the slices:

- [x] 12. Join S1 to S3 and run the verification command of `docs/specs/README.md`. Proof: the verification command, exit 0.
- [x] 13. After SF-7 merges, rebase on `main` and make the joins. `rename` becomes a row of the command table with `bare: 'never'`. The owner's answer "5 tak" of 2026-12-10 to Q1 b replaces the standing answer to Q3: only a line that is just `status` or just `help` runs without `/`. So the owner types `/rename <words>`, and a bare `rename fix login` goes to the desk. `forward` and `tellTo` take `storedKeyOf`, and `whoText` takes `rowRole`. If SF-9 merged first, the title poll and its run-stop poll share one row read in `watch.ts`. Merge order. Proof: `npm test -- src/run-continuity/run-control.test.ts -t 'owner rename:'`, 14 passed, and the verification command, exit 0.
- [ ] 14. After qa's gate rows pass, remove `scripts/run-names-gate.ts` and the `holdSeconds` option with its test. The gate. Proof: `npm test -- src/adapters/coding-agent/scripted-claude.test.ts -t 'scripted claude'`, 2 passed, and `npm run knip`, exit 0.

**Merge order.** The branch `SF-8` carries both specs, by the owner's decision of 2026-12-10. SF-7 closes first and opens no pull request of its own. SF-8's close opens the one pull request and removes the shared worktree.

### Gate

The gate stand-in runs a scratch spec `ZZ-<n>` through every actor, with slices S1 and S2 and the architect's critic. Its configuration turns the desk off, so no plain line starts a desk turn. `--no-hold` runs each turn at once. By default each turn holds 20 s, so the owner can type and look. Every command runs from the worktree root, and the commands are in the block below the table. A row the owner starts says so.

**Verification:** the verification command of `docs/specs/README.md` ran whole at 0d8bd90, the last code commit, and exited 0 with 268 files and 2421 tests (`SF-8_full_verify.log`). The commits up to f418720 change only spec text and the gate script, and after f418720 the type check and lint exit 0. The SF-11 merge 2a23df7 came after these rows and changes code in 41 files. No row of this qa and no verification ran on it.

| #   | Behaviour                                         | Where                                     | Command                                            | Passes when                                                                                                                                                                                                                                                                                                                                            | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------- | ----------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Done 2 (reply), 3, 4 (41 characters, `·`), 6      | this Mac, line channel, owner starts      | 1                                                  | Exactly these ten lines, in order: `run name: none`, `/rename <words>: a name of 1 to 40 characters for this run`, `name refused: longer than 40 characters`, the usage, `name refused: holds ·`, the usage, `renamed: ZZ-<n> · fix login`, `run name: fix login`, the usage, `/rename <words>: a name for this run, shown in the title of each pane`  | ⏸ final review: the commands of 1 below the table: `nix-shell --run 'perl -e "alarm 600; exec @ARGV" node scripts/run-names-gate.ts' 2>&1 \| tee /tmp/run-names-row1.log`, the six lines, Ctrl+C, then the `/usr/bin/grep -E`. stand-in: a pseudo-terminal on stdin (ZZ-2) printed the ten lines in order. Stand-in again at 3e86d76, not the row: the same pseudo-terminal driver (ZZ-3) printed the ten lines in order, and the gate ended with exit 1 after the SIGINT in place of Ctrl+C |
| 2   | Done 10, the row part                             | this Mac                                  | 2                                                  | It prints `runName: fix login`                                                                                                                                                                                                                                                                                                                         | ✅ prints `runName: fix login` (ZZ-2, the run of the row 1 stand-in), exit 0. Again at 3e86d76: `--row ZZ-3`, the run of the row 1 stand-in, printed `runName: fix login`, exit 0                                                                                                                                                                                                                                                                                                            |
| 3   | Done 1, 2, 15 (Herdr), and the focus stays        | Herdr pane, owner starts                  | 3                                                  | Title `ZZ-<n>`, then `ZZ-<n> · fix login`. The shots show the same header, and an unnamed one after the end. `focused_pane` is the same three times. No dialog opens                                                                                                                                                                                   | ⏸ final review: in Herdr pane 1, `nix-shell --run 'node scripts/run-names-gate.ts'`, then the commands of 3 below the table in pane 2                                                                                                                                                                                                                                                                                                                                                        |
| 4a  | Done 7, 8, 9, 12, 13, the critic                  | the run of row 3, owner starts            | 4a                                                 | During the hold of the architect's critic, the list and the shot show `critic of architect · ZZ-<n> · fix login` as a title and as a pane header. `/tell critic of architect fix X` replies `told architect-critic, waiting for its next tool call`. After `/rename other name`, the list reads `critic of architect · ZZ-<n> · other name` within 4 s | ⏸ final review: the commands of 4a below the table, during the hold of the architect's critic in the row 3 run                                                                                                                                                                                                                                                                                                                                                                               |
| 4b  | Done 7, 8, 9, 12, 13, slice S2                    | the run of row 3, owner starts            | 4b                                                 | During the hold of S2, the list and the shot show `developer 2 · ZZ-<n> · other name` as a title and as a pane header. `/tell developer 2 fix X` replies `told S2, waiting for its next tool call`                                                                                                                                                     | ⏸ final review: the commands of 4b below the table, during the hold of S2 in the row 3 run                                                                                                                                                                                                                                                                                                                                                                                                   |
| 5   | Done 16 and 10 (Herdr)                            | Herdr pane, owner starts                  | 5                                                  | The header is unnamed after Ctrl+C, with no dialog. The first title after the resume is `ZZ-<n> · fix login`, so row 5 runs before 4a                                                                                                                                                                                                                  | ⏸ final review: Ctrl+C in the row 3 run during a hold, then `nix-shell --run 'node scripts/run-names-gate.ts --resume ZZ-<n>'` and the commands of 5 below the table                                                                                                                                                                                                                                                                                                                         |
| 6   | Done 14, 15 (Rex), the Must not on the side block | Rex terminal, owner starts                | 6                                                  | `REX_SESSION` and its form are recorded. The label reads `ZZ-<n> · fix login`. A block `spec-run-ZZ-<n>-S2` opens below the side block after `/rename <words>`. The earlier label is back after the end                                                                                                                                                | ⏸ final review: in a Rex terminal, the commands of 6 below the table: `env \| grep '^REX_'`, `rex --autostart=false session inspect --json`, `rex --autostart=false block ls --json`                                                                                                                                                                                                                                                                                                         |
| 7   | Done 16 (Rex)                                     | Rex terminal, owner starts                | 7                                                  | After Ctrl+C in a gate run after `/rename <words>`, the earlier label is back                                                                                                                                                                                                                                                                          | ⏸ final review: in a Rex terminal, Ctrl+C in a gate run after `/rename <words>`, then `rex --autostart=false session inspect --json`                                                                                                                                                                                                                                                                                                                                                         |
| 8   | A4, both end orders                               | two tabs of one Rex session, owner starts | 8                                                  | A gate run and `/rename <words>` in each tab. First pass, the first run ends first: while the second runs, the label is its own title. Second pass, the second run ends first: the label is the server's label for the rest of the first run. After both passes, the label is the server's label, never a run title                                    | ⏸ final review: in two tabs of one Rex session, a gate run and `/rename <words>` in each, both end orders, then `rex --autostart=false session inspect --json` after each end                                                                                                                                                                                                                                                                                                                |
| 9   | Done 11, and the Must not under `serve`           | two Herdr panes, owner starts             | 9                                                  | The attach title is `ZZ-<n> · fix login`, and the serve pane header keeps its name                                                                                                                                                                                                                                                                     | ⏸ final review: in Herdr pane 1, `nix-shell --run 'node scripts/run-names-gate.ts --serve'`, then the commands of 9 below the table in pane 2                                                                                                                                                                                                                                                                                                                                                |
| 10  | The replays and the stored names stay             | this Mac                                  | 10                                                 | The replays: the passed count that qa records on `ae83c66` before the change, 0 failed. Stored names: 23 passed                                                                                                                                                                                                                                        | ✅ replays 79 passed, 0 failed, as on ae83c66 (79 passed). Stored names 23 passed                                                                                                                                                                                                                                                                                                                                                                                                            |
| 11  | The promises of A6, held by tests, with Done 17   | this Mac                                  | 11                                                 | Each command passes with the count it names, 0 failed                                                                                                                                                                                                                                                                                                  | ✅ 6, 6, 14, 4, 16 and 4 passed, 0 failed                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 12  | Done 18                                           | this Mac                                  | 12                                                 | 5 or more, against 1 at `ae83c66` (`README.md:105`)                                                                                                                                                                                                                                                                                                    | ✅ prints 9, against 1 at ae83c66                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 13  | The whole change builds                           | this Mac                                  | the verification command of `docs/specs/README.md` | exit 0                                                                                                                                                                                                                                                                                                                                                 | ✅ exit 0 at 0d8bd90: 268 files, 2421 tests                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

The commands:

```bash
# 1, type the six lines below during the first held turn, then Ctrl+C after the replies
nix-shell --run 'perl -e "alarm 600; exec @ARGV" node scripts/run-names-gate.ts' 2>&1 | tee /tmp/run-names-row1.log
/rename
/rename xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
/rename a · b
/rename fix login
/rename
help
/usr/bin/grep -E '^(/rename <words>|renamed: |run name: |name refused: )' /tmp/run-names-row1.log
# 2, with the ID that row 1 prints
nix-shell --run 'node scripts/run-names-gate.ts --row ZZ-<n>'
# 3, pane 1, then pane 2 before the rename, after `/rename fix login` and after the end
nix-shell --run 'node scripts/run-names-gate.ts'
hc get <run terminal> --json | jq -r .title
herdr-app status | jq .focused_pane
herdr-app shot
# 4a, during the hold of the architect's critic: list, shot, type the two lines in the run pane, then list again within 4 s
hc ls --label spec=ZZ-<n> --json | jq -r '.[].title'
herdr-app shot
/tell critic of architect fix X
/rename other name
hc ls --label spec=ZZ-<n> --json | jq -r '.[].title'
# 4b, during the hold of S2: list, shot, then type the line in the run pane
hc ls --label spec=ZZ-<n> --json | jq -r '.[].title'
herdr-app shot
/tell developer 2 fix X
# 5, Ctrl+C in the run of row 3 during a hold, then
herdr-app shot
nix-shell --run 'node scripts/run-names-gate.ts --resume ZZ-<n>'
hc get <run terminal> --json | jq -r .title
# 6, before the run, after `/rename <words>` and the next panel, after the end
env | grep '^REX_'
rex --autostart=false session inspect --json
rex --autostart=false block ls --json
# 7, Ctrl+C in a gate run after `/rename <words>`, then
rex --autostart=false session inspect --json
# 8, a gate run and `/rename <words>` in each tab, two passes with the two end orders, after each end
rex --autostart=false session inspect --json
# 9, pane 1, then in pane 2 the attach line it prints, `/rename fix login` there, then
nix-shell --run 'node scripts/run-names-gate.ts --serve'
hc get <attach terminal> --json | jq -r .title
herdr-app shot
# 10
nix-shell --run "npm test -- src/run-continuity -t 'replay 13'"
nix-shell --run "npm test -- src/run-continuity/stored-names.test.ts -t 'stored names'"
# 11: 6, 6, 14, 4, 16, 4 passed
nix-shell --run "npm test -- src/processes/spec-flow/values/run-names.test.ts -t 'run names:'"
nix-shell --run "npm test -- src/processes/spec-flow/values/pane-roles.test.ts -t 'pane roles:'"
nix-shell --run "npm test -- src/run-continuity/run-control.test.ts -t 'owner rename:'"
nix-shell --run "npm test -- src/run-continuity/told-words.test.ts -t 'tell roles:'"
nix-shell --run "npm test -- src/adapters/terminal-panels/terminal-hosts.test.ts -t 'host names:'"
nix-shell --run "npm test -- src/run-continuity/run-names-wiring.test.ts -t 'host names wiring:'"
# 12
/usr/bin/grep -c -E 'rename|developer 2|critic of' README.md
```

`rtk rewrite` was run on the qa forms. The `nix-shell` forms exit 1, so RTK leaves them. `grep` exits 3, so rows 1 and 12 use `/usr/bin/grep`. Row 1 goes red in that form when a reply line is missing or out of order. Row 12 goes red without the new README lines.

Each line of the summary's `## What` against the table:

- `/rename` with its rule and help line: rows 1, 11, and task 13.
- `runName` in the row: rows 2, 5, 10.
- OSC titles on the run pane and the agent panes: rows 3, 4a, 4b, 5, 9.
- The Herdr `pane.rename` of a local run with its own view: rows 3, 5, 9.
- The Rex session rename through `$REX_BLOCK`: rows 6, 7, 8.
- The role names and their parser for `/tell`: rows 4a, 4b, 11.
- The README lines: row 12.
- Done 17: row 11, by the tests `host names: a failed pane.rename or session rename warns once and ends no step` and `host names wiring: a failed rename ends no step of the run` (A6).
- Out lines need no row. The Rex labels stay: row 6.

## Log

- 2026-12-10 00:23 — spec opened on `SF-8`
- 2026-12-10 00:25 — analyst started
- 2026-12-10 00:41 — analyst done: /rename, role-first titles, 18 Done lines, merges after SF-7 through ADR_0011; Q3 bare rename asked again
- 2026-12-10 01:01 — researcher done: no earlier Herdr pane name, REX_SESSION likely set, one herdr-app ls per run kept
- 2026-12-10 01:29 — architect done: 3 slices, 14 tasks, 13 gate rows, A1 to A7 assumed, no own ADR
- 2026-12-10 10:47 — owner: SF-7 continues on the SF-8 branch with SF-8. SF-7's gate rows run here in the shared qa. Every command names the ID, such as `/spec SF-8`
- 2026-12-10 10:54 — developer done: 2493757, tasks 1-13 built over 6 rounds, verification exit 0 at 0d8bd90 (2421 tests); row 5 before 4a, task 14 after the gate rows
- 2026-12-10 16:16 — final review: waiting on the owner
- 2026-12-11 00:02 — final review: waiting on the owner
