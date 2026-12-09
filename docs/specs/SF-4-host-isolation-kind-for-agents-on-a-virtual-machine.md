---
id: SF-4
title: Host isolation kind for agents on a virtual machine
step: done
status: done
mode: run
worktree: dedicated
branch: SF-4
repo: spec-flow
vault: Tickets/SF-4-host-isolation-kind-for-agents-on-a-virtual-machine
created: 2026-12-09
updated: 2026-12-09
tags: [spec/SF-4, step/done, branch/SF-4, status/done]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-4 — Host isolation kind for agents on a virtual machine

## Summary

On a virtual machine the machine itself is the isolation boundary, but `spec-run` did not run there. `sandbox.kind` took only `local` and `docker`, and `mastra-agent` refused a machine with no seatbelt and no bubblewrap.
The new isolation kind `host` is set once per machine in the user file. Every agent then runs with no OS sandbox, as the user who started `spec-run`. A profile's own kind in the user file wins.
A write tool call outside the run's folder asks the owner in every mode. The run refuses `host` as root or under sudo, and `docker` on `claude-code`. The owner accepts that an allowed shell command runs unconfined.

## Shipped

- `cb41f26` feat: host isolation kind for agents on a virtual machine
- The top-level `sandbox.kind: local | host` in `~/.config/spec-run/config.yaml`, on branch `SF-4`, [PR #8](https://github.com/MrHDOLEK/spec-flow/pull/8), merged by the owner
- CI: pipeline 48409439551 success, holds `cb41f26` · pushed by the session, 2026-12-09

| Behaviour                                                                                                                                                                | Where                                                  | Command                                                                                                       | Result                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| G1 Machine `host` in the user file, no profile kind: all 10 profiles run `host` (1 passed)                                                                               | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: the machine kind reaches every profile that names none'"`     | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G2 A profile kind in the user file wins over the machine kind (1 passed)                                                                                                 | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: a profile kind from the user file wins'"`                     | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G3 A repository file that names either kind fails with `repository files may only narrow`; no environment variable sets a kind (1 passed)                                | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: a repository file or the environment cannot set a kind'"`     | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G4 `host` with uid 0 or `SUDO_USER` refuses before the first turn, on both runners and in research (1 passed)                                                            | this Mac, test with stand-in machine facts             | `nix-shell --run "npm test -- -t 'host: refuses as root or under sudo before the first turn'"`                | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G5 `docker` on a `claude-code` profile refuses before the first turn, naming the profile and the runner (1 passed)                                                       | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: docker on claude-code refuses before the first turn'"`        | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G6 `claude-code` under `host` starts with the SDK sandbox off; `local` keeps it on (1 passed)                                                                            | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: claude-code starts with the SDK sandbox off'"`                        | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G7 `mastra-agent` under `host` runs a shell command with no OS sandbox and refuses a write to `{git}/hooks`; detection never runs (1 passed)                             | this Mac, test with a stand-in detection of `none`     | `nix-shell --run "npm test -- -t 'host: mastra starts with no OS sandbox and keeps its write denies'"`        | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G8 Under `host`, a write tool outside the run's folder asks under `ask`, `auto` and `boundary`, also through a symlink in `{worktree}` that points out (1 passed)        | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: a write tool outside the run.s folder asks the owner in every mode'"` | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G9 Under `host`, a write inside the run's folder gets today's verdict; under `local` no host check runs (1 passed)                                                       | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: a write inside the run.s folder keeps the allow list verdict'"`       | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G10 Under `host`, a `deny` rule, a `Read` of a `denyRead` path and an `Edit` into a repository's `denyWrite` path all refuse (1 passed)                                  | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: deny, denyRead and denyWrite still refuse'"`                          | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G11 Research under `host` runs with no OS sandbox and still refuses writes and shell calls (1 passed)                                                                    | this Mac, test                                         | `nix-shell --run "npm test -- -t 'research: host changes the kind only'"`                                     | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G12 A launch under `host`, or with a profile kind that differs from the machine's, writes one note line with the kind and its origin; none under the defaults (1 passed) | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: each launch writes one line with the kind and its origin'"`           | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G13 `spec-run access` shows each profile's kind and its origin (1 passed)                                                                                                | this Mac, test                                         | `nix-shell --run "npm test -- -t 'access: names the sandbox kind and its origin'"`                            | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G14 `config/schema.json` holds `host` and the machine setting (1 passed)                                                                                                 | this Mac, test                                         | `nix-shell --run "npm test -- -t 'config: schema.json is current'"`                                           | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G15 Must not: `local` still refuses a machine with no isolation (1 passed)                                                                                               | this Mac, test                                         | `nix-shell --run "npm test -- -t 'mastra agent: the local sandbox refuses a machine with no isolation'"`      | ✅ 1 passed, verbose npm test on cb41f26, 2026-12-09                                             |
| G16 Must not: every recorded scenario replays unchanged (the passed count of `9addc64`, 0 failed)                                                                        | this Mac, test                                         | `nix-shell --run "npm test -- -t 'replay 13'"`                                                                | ✅ 79 passed, replay 13a to 13d, verbose npm test on cb41f26, 2026-12-09                         |
| G17 A real spec run with `sandbox: { kind: host }` in the user file: an Edit inside `{worktree}` passes with no question, a Write to `~/sf4-outside.txt` asks the owner  | this Mac, the owner starts it (subscription run)       | `spec-run start <a scratch spec>`                                                                             | ✅ owner, Q3 a: "both held, with the launch line that names the kind and its origin", 2026-12-09 |
| G18 On a Linux VM with no seatbelt and no bubblewrap, `claude-code` and `mastra-agent` start under `host`                                                                | skipped (R2 b): risk named in ADR_0006, *Consequences* | —                                                                                                             | ⏭ not run — "Skip them, risk named" (owner, R2 b), 2026-12-09                                    |
| G19 The whole verification passes                                                                                                                                        | this Mac                                               | the hook's verification command                                                                               | ✅ exit 0, 2105 passed, on cb41f26; CI verification 48409439551 success, 2026-12-09              |

## Decisions

- Q1 One machine setting or `host` in each profile? → one machine setting · [ADR_0006](../ADR/ADR_0006.md)
- Q2 Accept an unconfined shell under `host`? → accepted, the virtual machine is the boundary · [ADR_0006](../ADR/ADR_0006.md)
- Q3 What `host` changes for research → the kind only · [ADR_0006](../ADR/ADR_0006.md)
- Q4 `docker` on `claude-code` → refused before the first turn · [ADR_0006](../ADR/ADR_0006.md)
- R1 What the machine setting holds → `local` or `host` only · [ADR_0006](../ADR/ADR_0006.md)
- R2 Where the rows that need a VM run → skipped, risk named · [ADR_0006](../ADR/ADR_0006.md)
- R3 Does the user file name a profile kind? → the run shows each kind's origin · [ADR_0006](../ADR/ADR_0006.md)
- D1 Name of the machine setting → top-level `sandbox.kind: local | host` · [ADR_0006](../ADR/ADR_0006.md)
- D2 Source of the outside-write ask → reuse `source: 'rule'` · [ADR_0006](../ADR/ADR_0006.md)
- D3 How the run shows each kind's origin → `spec-run access` and one launch line · [ADR_0006](../ADR/ADR_0006.md)
- D4 When a change of kind takes effect → at each process's start · [ADR_0006](../ADR/ADR_0006.md)
- D5 Mastra's file tools under `host` → stay inside `{worktree}` and `{tmp}` · [ADR_0006](../ADR/ADR_0006.md)
- D6 Who builds it → the plan stands, one implementer

## Open

- G18 was not run. It needs both runners under `host` on a Linux machine with no seatbelt and no bubblewrap. → a later spec on such a machine
- On `mastra-agent` under `host`, the owner's yes to a write outside the run's folder still fails (D5) → no spec yet
- The qa turn stopped: the PreToolUse hook failed every Bash and Read call, and `note_log` got EPERM on the qa note → no spec yet

Working notes: `git show d3607f2:docs/specs/SF-4-host-isolation-kind-for-agents-on-a-virtual-machine.md` · vault `Tickets/SF-4-host-isolation-kind-for-agents-on-a-virtual-machine/`

## Log

- 2026-12-09 19:11 — spec opened on `SF-4`
- 2026-12-09 19:14 — analyst started
- 2026-12-09 19:22 — analyst done: - Scope settled: Q1 to Q4 all took the recommended option (one machine setting; accept the unconfined shell under `host`; research keeps its rules; `docker` on `claude-code` refuses).
- 2026-12-09 19:34 — researcher done: - What is true now is mapped in `## Work`. The hard critique is settled: 5 findings fixed in the note, 3 answered by the owner.
- 2026-12-09 19:54 — architect done: - The owner took the recommended option on D1-D6: the top-level `sandbox.kind: local | host`; the outside-write ask reuses `source: 'rule'`; `spec-run access` and a launch line show each kind's origin; the kind takes effect at each process's start; Mastra's file tools stay contained; one implementer.
- 2026-12-09 20:54 — developer failed: Claude Code returned an error result: API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)
- 2026-12-09 21:12 — red-rounds: round 1 fixed (3 should, 2 note; G1-G15 1 passed each, typecheck/lint/knip/vale/markdownlint green), but the sandbox blocks the rest: vault note writes EPERM on 04-developer.md, git index.lock EPERM, nix-shell cannot start, launcher.test.sh mktemp EPERM, studio:smoke listen EPERM. Pending note text: /tmp/claude-501/developer_round1_pending.md
- 2026-12-09 22:02 — resumed after red-rounds
- 2026-12-09 22:06 — developer done: ### Status
- 2026-12-09 22:16 — gate-step: G19, G1-G16, G17 waiting on the owner: nix-shell --run 'npm test && npm run typecheck && bash bin/launcher.test.sh && npm run lint && npm run knip && npm run studio:smoke && markdownlint-cli2 && vale AGENTS.md README.md' then commit; the 16 nix-shell row commands; `spec-run start <a scratch spec>` under sandbox.kind host
- 2026-12-09 22:35 — resumed after gate-step
- 2026-12-09 22:45 — blocks: qa cannot finish: the PreToolUse hook fails every Bash and Read call (SDK host error), and note_log gets EPERM on 05-qa.md. Owner answered Q1-Q3 a (green, commit cb41f26); Results and Feedback not yet written
- 2026-12-09 22:58 — closed
