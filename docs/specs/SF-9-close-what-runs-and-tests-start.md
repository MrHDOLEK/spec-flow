---
id: SF-9
title: Close what runs and tests start
step: developer
status: doing
mode: subagents
worktree: dedicated
auto: true
branch: SF-9
repo: spec-flow-SF-9
vault: Tickets/SF-9-close-what-runs-and-tests-start
created: 2026-12-10
updated: 2026-12-10
tags: [spec/SF-9, step/developer, branch/SF-9, status/doing]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-9 — Close what runs and tests start

## Summary

No process and no worktree stays behind after a run or a test of the spec flow. A leaking test file fails, and the side block's watch ends with its run. The worktree close refuses a busy or half-removed worktree. `spec-run install` stops the recorded children of dead runs.

## Plan

**Delivers:** no plan item, the spec file is the plan (`docs/specs/README.md:11`) · **Built by:** orchestrator over 4 agents, one per slice S1 to S4 · **Extra file:** contract, [SF-9-close-what-runs-and-tests-start.contract.md](SF-9-close-what-runs-and-tests-start.contract.md) · **ADR:** none. Nothing here is expensive to reverse. The new place `leftover-processes` joins the map by *Change a check* case 2, with the `AGENTS.md` line in the same commit (R2).
**Mechanism:** Vitest runs the setup file once per test file with `isolate` on, so each file has its own root and `owner.json`. The ssh-agent records outlive a run in the state folder, and `stopStale` at the next run open and `spec-run install` consume them. `git worktree remove` drops its entry even when the delete fails, so W9 reads the folder, never the entry.

**Order:** S1 commits `startedAt` and the stop helper first. S2 and S4 branch from that commit. S3 starts at once. The slice that merges second with specs SF-7 and SF-8 follows the merge rule of the analyst's note.

**Out, added by the architect:** `spec-run`'s slice worktrees with changes stay (A1). For the slice close, W6, W8 and W9 stay out. It gets the holder check only (finding 6).

- [x] 1. S1: run `npm test`, kill one fork worker by the S1 worktree path, count the leftover ssh-agents in this log, stop each by PID — Q2
- [x] 2. S1: `startedAt(pid)` in `#lib/spawned-programs` with `LC_ALL=C` and `TZ=UTC`, and the stop helper `matching-programs.fixture.ts` — F8, A3 · proved by `nix-shell --run "npm test -- -t 'matching processes'"` (3) and `-t 'start instant'` (5)
- [x] 3. S1: `src/leaked-processes.fixture.ts`, the guard and the sweep of siblings with a dead owner — C2, C3, A3, Q5 · proved by `-t 'test process guard'` (7) and `-t 'test root sweep'` (9)
- [x] 4. S1: `src/test-temp-root.setup.ts` writes `owner.json`, sweeps at the start, guards in `afterAll` — C2, C3 · proved by G2 and G3
- [x] 5. S2: `HostStandIn.stop()` on the stop helper, registered with `onTestFinished` — C1 · proved by `-t 'hosts: stop ends a stand-in that loops and ignores TERM'` (1)
- [x] 6. S2: `vault-flow.test.ts:305` gets a `herdr-app` stand-in and expects `--until-end` — C4, C5 · proved by `-t 'hosts: a run inside Rex'` (1)
- [x] 7. S2: `watch --until-end` without `--actor`, three empty reads, help text; `rexSideBlock` passes `--until-end` — C5, Q3 · proved by `-t 'watch: --until-end'` (4) and `-t 'hosts: inside Rex the run opens one side block'` (1)
- [x] 8. S3: `worktreeBusy` with `lsof -n -P -Fpcn`, `fd` and `comm` in the fallback, holders with commands — W2, W3, W4 · proved by `-t 'worktree busy'` (11)
- [x] 9. S3: `worktreeClose` with W1 on a failing status, W5, W6, W8, W9 (A4) and K3; `removeWorkingCopy` refuses a held slice — W1, W5 to W9, A4 · proved by `-t 'worktree close:'` (9)
- [x] 10. S4: `ssh-agent-stand-in.fixture.ts` out of `actor-ssh-agent.test.ts`, its cleanup by the stand-in root — C1 · proved by `-t 'ssh agent: the cleanup stops a -D -a stand-in'` (1) and `-t 'ssh agent:'` (11: the 9 of today in `actor-ssh-agent.test.ts` and `local-run-wiring.test.ts`, and 2 new)
- [x] 11. S4: the port `RecordedChildren` and the service `leftover-processes`, live keys only after a dead owner — C7, R1, A2 · proved by `-t 'leftover processes'` (6)
- [x] 12. S4: records gain `key` and `ownerStartedAt`; one owner check for `stopStale` and `RecordedSshAgents`; the hand-made record of `ssh agent: an agent whose run PID now names another process is stale` (`actor-ssh-agent.test.ts:193`) gains `ownerStartedAt: 0`, so its case stays a known, different instant — C7, Q7, F8 · proved by `-t 'recorded ssh agents'` (8)
- [x] 13. S4: `leftover-processes.root.ts` and its call in `installedMachine` — C7, Q4, A2, A5 · proved by `-t 'leftover report'` (8)
- [x] 14. S4: `MACHINE_UPKEEP` gains `leftover-processes` and `AGENTS.md` gains its lines, in one commit — R2 · proved by `-t 'cruiser wiring'` (1), `-t 'frozen list matches AGENTS.md'` (1), `-t 'boundary samples'` (all pass) and `vale AGENTS.md README.md`
- [x] 15. Join: write the gate probes into the contract file and run each once — A7 · proved by G2, G3, G7, G8, G9, G10, G11, G11b

Before the rows: `S=$(mktemp -d /tmp/sf9.XXXX); export S`, in `/Users/mrhdolek/Development/spec-flow-SF-9`. The commands and probes are in `## Work` of the architect's note and in the contract file, section 6.

| Behaviour                                                                                                                                                                                                                                                         | Where                                           | Command                                                                                                                                                                                                                                        | Result |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| G1. The whole check passes, with the replays 13a to 13d and `stored names` · passes on exit 0                                                                                                                                                                     | this Mac, worktree                              | the hook's verification command                                                                                                                                                                                                                | —      |
| G2. A file that leaks a TERM-ignoring process fails, names it, and leaves none · passes on `exit 1`, a count of 1 or more, and an empty `pgrep`                                                                                                                   | this Mac, worktree                              | `nix-shell --run 'npx vitest run src/zz-leak-probe.test.ts' > "$S/g2.log" 2>&1; echo "exit $?"; /usr/bin/grep -c zz-leak-probe-child "$S/g2.log"; /usr/bin/pgrep -f zz-leak-probe-child`                                                       | —      |
| G3. A killed worker's leftover stops at the next file of the same run · passes when it prints the child PID, `pkill exit 0`, a green second run and an empty last `pgrep`                                                                                         | this Mac, worktree                              | `nix-shell --run 'bash "$S/g3.sh"'`                                                                                                                                                                                                            | —      |
| G4. No test runs the owner's `herdr-app` · passes on green tests and `not called`                                                                                                                                                                                 | this Mac, worktree                              | `PATH="$S/tracer:$PATH" nix-shell --run 'npx vitest run src/run-continuity/vault-flow.test.ts'; /bin/test ! -e "$S/tracer/called" && echo "not called"`                                                                                        | —      |
| G5. A whole-run watch with no row ends by itself · passes on `exit 0` in about 6 s                                                                                                                                                                                | this Mac, worktree                              | `nix-shell --run 'HOME="$S/home" perl -e "alarm 30; exec @ARGV" node src/cli.ts watch ZZ-1 --until-end; echo "exit $?"'`                                                                                                                       | —      |
| G6. The Rex side block and its watch end with the run · passes on `0` and an empty `pgrep`                                                                                                                                                                        | ⏸ the owner, in Rex, after the next real run    | `rex block ls --json \| /usr/bin/grep -c '"spec-run-<ID>"'; /usr/bin/pgrep -f 'watch <ID>'`                                                                                                                                                    | —      |
| G7. An open file refuses the close as `<pid> (tail)`; a `555` subfolder gives `half removed:`, and a second close refuses and keeps every file                                                                                                                    | this Mac, worktree                              | `nix-shell --run 'node "$S/close-probe.mjs" open-file'`; `nix-shell --run 'node "$S/close-probe.mjs" half'`                                                                                                                                    | —      |
| G8. `install --check` names a dead run's agent, stops nothing and changes no file in the state folder, with no store · passes on a `leftover process:` line with the PID, two empty `diff`s and a live agent in `ps`                                              | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home"'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home"'`; `/bin/ps -p <pid>`; then `/bin/kill <pid>`                                                                                    | —      |
| G9. `install --check` on a home with no state folder creates no state folder · passes when both lists read `- no state folder`                                                                                                                                    | this Mac, worktree                              | `mkdir "$S/empty"`; `nix-shell --run 'bash "$S/state-check.sh" "$S/empty"'`                                                                                                                                                                    | —      |
| G10. A dead owner with a live key is no leftover, and a store without side files keeps every file · passes on no `leftover process:` line and two empty `diff`s                                                                                                   | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home2" live-key'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home2"'`; then `/bin/kill <pid>`                                                                                             | —      |
| G11. The same while a holder keeps the side files of the store open · passes when the list before holds `spec-run.db-shm` and `spec-run.db-wal`, no `leftover process:` line shows, the `diff` of the names is empty and the line of `spec-run.db` stays the same | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home3" live-key'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home3" hold'`; then `/bin/kill <pid>`                                                                                        | —      |
| G11b. The same with a WAL store that has no side files · passes when the list before holds no `spec-run.db-shm` and no `spec-run.db-wal`, no `leftover process:` line shows and both `diff`s are empty                                                            | this Mac, worktree                              | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home5" live-key'`; `/usr/bin/sqlite3 "$S/home5/.local/state/spec-run/spec-run.db" 'PRAGMA journal_mode=WAL;'`; `nix-shell --run 'bash "$S/state-check.sh" "$S/home5"'`; then `/bin/kill <pid>` | —      |
| G12. `install` stops a dead run's agent · passes on a `leftover process stopped:` line and an empty `ps`                                                                                                                                                          | ⏸ the owner: `install` sets up the scratch home | `nix-shell --run 'node "$S/agent-probe.mjs" "$S/home4"'`; `nix-shell --run 'HOME="$S/home4" SPEC_RUN_MANAGED_SETTINGS="$S/home4/none" node /Users/mrhdolek/Development/spec-flow-SF-9/src/cli.ts install'; /bin/ps -p <pid>`                   | —      |
| G13. `install` never touches a live run · passes when neither names a process of the live run and the run goes on                                                                                                                                                 | ⏸ the owner, with a live run in another pane    | `nix-shell --run 'node /Users/mrhdolek/Development/spec-flow-SF-9/src/cli.ts install --check'`, then the same with `install`                                                                                                                   | —      |
| G14. No closer runs `--force` · passes on no output                                                                                                                                                                                                               | this Mac, worktree                              | `/usr/bin/grep -rn -e '--force' src/adapters/version-history`                                                                                                                                                                                  | —      |

## Log

- 2026-12-10 00:24 — spec opened on `SF-9`
- 2026-12-10 00:26 — analyst started
- 2026-12-10 00:37 — analyst done: C1 to C7 with W1 to W9, testable Done lines, Q3 to Q7 assumed
- 2026-12-10 00:57 — researcher done: first row before side block, install builds no store, W9 path from repo, K1 to K7 constraints
- 2026-12-10 01:31 — architect done: 4 slices, 15 tasks, 14 gate rows, A3 keeps C3, no ADR
