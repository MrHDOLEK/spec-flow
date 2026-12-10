---
id: SF-9
title: Close what runs and tests start
step: done
status: done
mode: subagents
worktree: dedicated
auto: true
branch: SF-9
repo: spec-flow-SF-9
vault: Tickets/SF-9-close-what-runs-and-tests-start
created: 2026-12-10
updated: 2026-12-10
tags: [spec/SF-9, step/done, branch/SF-9, status/done]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-9 — Close what runs and tests start

## Summary

On 2026-12-09 the owner stopped 32 orphaned processes by hand, and a worktree close of SF-4 left a half-deleted folder.
Now a test file that leaks a process fails and names it, a sweep stops the leftovers of a killed worker, and the Rex side block's watch ends with its run.
The worktree close refuses a busy, prunable or half-removed worktree by rules W1 to W9, and `spec-run install` stops the recorded ssh agents of dead runs.

## Shipped

- `a3175f3` feat: stop what runs and tests start, and close worktrees by rule W1 to W9
- `bb3a0b5` docs: record the SF-9 gate results
- `0be2a70` fix: read a copy of the run store in install --check (build round 4, after CI on Linux; G10, G11 and G11b ran again and passed)
- the test guard and sweep in `src/test-temp-root.setup.ts`, `watch --until-end`, the closer in `src/adapters/version-history/worktree-place.ts` and the service `src/machine-upkeep/leftover-processes`, on the branch `SF-9`, pull request #12
- CI: pipeline 48488711381 success, holds `0be2a70` · pipeline 48484308185 failed on `bb3a0b5` (fixed by `0be2a70`) · pushed by the session, 2026-12-10

| Behaviour                                                                                                                                                                                                                                                         | Where                                           | Command                                                                                                                                                                                                                                        | Result                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| G1. The whole check passes, with the replays 13a to 13d and `stored names` · passes on exit 0                                                                                                                                                                     | this Mac, worktree                              | the hook's verification command                                                                                                                                                                                                                | ✅ exit 0, 2205 tests at `0be2a70` (round 4); CI run 48488711381 success on `0be2a70`                             |
| G2. A file that leaks a TERM-ignoring process fails, names it, and leaves none · passes on `exit 1`, a count of 1 or more, and an empty `pgrep`                                                                                                                   | this Mac, worktree                              | `nix-shell --run 'npx vitest run src/zz-leak-probe.test.ts' > "$S/g2.log" 2>&1; echo "exit $?"; /usr/bin/grep -c zz-leak-probe-child "$S/g2.log"; /usr/bin/pgrep -f zz-leak-probe-child`                                                       | ✅ exit 1, count 1; the guard named and stopped the child; empty `pgrep`                                          |
| G3. A killed worker's leftover stops at the next file of the same run · passes when it prints the child PID, `pkill exit 0`, a green second run and an empty last `pgrep`                                                                                         | this Mac, worktree                              | `nix-shell --run 'bash "$S/g3.sh"'`                                                                                                                                                                                                            | ✅ the child outlived the killed worker; `pkill exit 0`; second run 16 of 16; empty `pgrep`                       |
| G4. No test runs the owner's `herdr-app` · passes on green tests and `not called`                                                                                                                                                                                 | this Mac, worktree                              | `PATH="$S/tracer:$PATH" nix-shell --run 'npx vitest run src/run-continuity/vault-flow.test.ts'; /bin/test ! -e "$S/tracer/called" && echo "not called"`                                                                                        | ✅ 13 of 13 green, `not called`                                                                                   |
| G5. A whole-run watch with no row ends by itself · passes on `exit 0` in about 6 s                                                                                                                                                                                | this Mac, worktree                              | `nix-shell --run 'HOME="$S/home" perl -e "alarm 30; exec @ARGV" node src/cli.ts watch ZZ-1 --until-end; echo "exit $?"'`                                                                                                                       | ✅ exit 0 in 7.3 s                                                                                                |
| G6. The Rex side block and its watch end with the run · passes on `0` and an empty `pgrep`                                                                                                                                                                        | ⏸ the owner, in Rex, after the next real run    | `rex block ls --json \| /usr/bin/grep -c '"spec-run-<ID>"'; /usr/bin/pgrep -f 'watch <ID>'`                                                                                                                                                    | ⏭ not run — "2 accept", owner, 2026-12-10. `## Open` names the run that holds it                                  |
| G7. An open file refuses the close as `<pid> (tail)`; a `555` subfolder gives `half removed:`, and a second close refuses and keeps every file                                                                                                                    | this Mac, worktree                              | `nix-shell --run 'node "$S/close-probe.mjs" open-file'`; `nix-shell --run 'node "$S/close-probe.mjs" half'`                                                                                                                                    | ✅ `in use by 534 (tail)`; `half removed:`; second close refused; file lists equal                                |
| G8. `install --check` names a dead run's agent, stops nothing and changes no file in the state folder, with no store · passes on a `leftover process:` line with the PID, two empty `diff`s and a live agent in `ps`                                              | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home"'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home"'`; `/bin/ps -p <pid>`; then `/bin/kill <pid>`                                                                                    | ✅ `leftover process: 2567 … run 2565, key ZZ-9`; both diffs empty; the agent stayed alive                        |
| G9. `install --check` on a home with no state folder creates no state folder · passes when both lists read `- no state folder`                                                                                                                                    | this Mac, worktree                              | `mkdir "$S/empty"`; `nix-shell --run 'bash "$S/state-check.sh" "$S/empty"'`                                                                                                                                                                    | ✅ both lists `- no state folder`; diffs empty                                                                    |
| G10. A dead owner with a live key is no leftover, and a store without side files keeps every file · passes on no `leftover process:` line and two empty `diff`s                                                                                                   | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home2" live-key'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home2"'`; then `/bin/kill <pid>`                                                                                             | ✅ no `leftover process:` line; both diffs empty                                                                  |
| G11. The same while a holder keeps the side files of the store open · passes when the list before holds `spec-run.db-shm` and `spec-run.db-wal`, no `leftover process:` line shows, the `diff` of the names is empty and the line of `spec-run.db` stays the same | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home3" live-key'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home3" hold'`; then `/bin/kill <pid>`                                                                                        | ✅ `-shm` and `-wal` present; no `leftover process:` line; names diff empty; `spec-run.db` unchanged              |
| G11b. The same with a WAL store that has no side files · passes when the list before holds no `spec-run.db-shm` and no `spec-run.db-wal`, no `leftover process:` line shows and both `diff`s are empty                                                            | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home5" live-key'`; `/usr/bin/sqlite3 "$S/home5/.local/state/spec-run/spec-run.db" 'PRAGMA journal_mode=WAL;'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home5"'`; then `/bin/kill <pid>` | ✅ no side files; no `leftover process:` line; both diffs empty                                                   |
| G12. `install` stops a dead run's agent · passes on a `leftover process stopped:` line and an empty `ps`                                                                                                                                                          | ⏸ the owner: `install` sets up the scratch home | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home4"'`; `nix-shell --run 'HOME="$S/home4" SPEC_RUN_MANAGED_SETTINGS="$S/home4/none" node /Users/mrhdolek/Development/spec-flow-SF-9/src/cli.ts install'; /bin/ps -p <pid>`                   | ⏭ not run — "2 accept", owner, 2026-12-10. The test `leftover report: install stops each leftover` holds the stop |
| G13. `install` never touches a live run · passes when neither names a process of the live run and the run goes on                                                                                                                                                 | ⏸ the owner, with a live run in another pane    | `nix-shell --run 'node /Users/mrhdolek/Development/spec-flow-SF-9/src/cli.ts install --check'`, then the same with `install`                                                                                                                   | ⏭ not run — "2 accept", owner, 2026-12-10. `## Open` names the run that holds it                                  |
| G14. No closer runs `--force` · passes on no output                                                                                                                                                                                                               | this Mac, worktree                              | `/usr/bin/grep -rn -e '--force' src/adapters/version-history`                                                                                                                                                                                  | ✅ no output                                                                                                      |

## Decisions

- Q1 Are W6 to W8 enough while the SF-4 half delete stays unproven? → yes, build them now (owner)
- Q2 Are the backstop, the guard and the sweep enough for the `hc run --bg` orphan? → yes (owner)
- Q3 What ends a `--until-end` watch without `--actor`? → only the run stop and three reads with no row
- Q4 C7 with no state folder or a failed store? → no report and no file, or one line `leftover check skipped`
- Q5 The guard on a failing `ps`? → fail the file with the error
- Q6 A short-lived holder of a worktree? → the named refusal is enough
- Q7 The key of a record? → a new field `key`, the owner only without it
- R1 The second mark of an orphan? → `LiveExecutions`, every key that is not over
- R2 An ADR for the new place `leftover-processes`? → no, *Change a check* case 2 by ADR_0002 D12
- A1 A slice worktree with changes that `spec-run` keeps? → out of SF-9
- A2 How does `install --check` create no file? → it reads the live keys only after a dead owner and only when the store exists, and always from a copy of the store and its `-wal` and `-journal` (build round 4, after CI on Linux)
- A3 Whom does the sweep stop? → only siblings with a dead recorded owner
- A4 Where does a later close look for a half folder? → the `repo` argument and the naming rule
- A5 The exit code of `install` for leftovers? → `--check` exits 1 when it names one, `install` when a stop fails
- A6 to A8 → the Rex side block in a scratch `HOME` is an accepted case; the gate probes lived in the contract; four agents, one per slice
- Build: two start instants up to 5 s apart are the same start; a failed stop keeps the record and the socket
- The owner accepted every answer at the final review: "2 accept", 2026-12-10

## Open

- G6, G12 and G13 did not run: the Rex side block at the next run, `install` on a scratch home, and `install` beside a live run. → the owner's next real run
- A non-root `lsof` does not see a holder that root or a service owns, such as `mds` or `fseventsd`. → no spec yet
- The agent of a killed or suspended spec run waits for `stopStale` at the next open (R1). → no spec yet
- Records written before this change have no `ownerStartedAt`, so they never go stale on a reused PID. → no spec yet
- An `rmSync` error in `stopRecordedAgent` escapes `install` as a stack trace. → no spec yet
- A hot journal or `CREATE TABLE IF NOT EXISTS` can still write the store during `install --check`. → no spec yet
- `watch` counts a failed read as no row, and its reads can overlap under a busy lock. → no spec yet
- Duplicated test helpers, and no unit test for the `cli.ts` call of `install`. → no spec yet
- `spec-run` keeps a slice worktree with changes (A1). → AG-12 holds the slice close of the skill flow; `spec-run` has no spec yet
- In a scratch home, `install --check` still reads the real 1Password CLI path and the real vault path. → no spec yet

Working notes: `git show b7c2d87:docs/specs/SF-9-close-what-runs-and-tests-start.md` · vault `Tickets/SF-9-close-what-runs-and-tests-start/`

## Log

- 2026-12-10 00:24 — spec opened on `SF-9`
- 2026-12-10 00:26 — analyst started
- 2026-12-10 00:37 — analyst done: C1 to C7 with W1 to W9, testable Done lines, Q3 to Q7 assumed
- 2026-12-10 00:57 — researcher done: first row before side block, install builds no store, W9 path from repo, K1 to K7 constraints
- 2026-12-10 01:31 — architect done: 4 slices, 15 tasks, 14 gate rows, A3 keeps C3, no ADR
- 2026-12-10 02:59 — developer done: a3175f3, three review rounds, probes passed, CI waits for the push
- 2026-12-10 02:59 — gate started
- 2026-12-10 03:08 — final review: waiting on the owner
- 2026-12-10 07:10 — final review accepted: 2 accept
- 2026-12-10 07:11 — closed
- 2026-12-10 07:12 — CI red on Linux after close: round 4, `install --check` reads a copy of the store
- 2026-12-10 07:44 — round 4 committed `0be2a70`, CI run 48488711381 success
