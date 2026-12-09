---
id: SF-4
title: Host isolation kind for agents on a virtual machine
step: qa
status: blocked
mode: run
worktree: dedicated
branch: SF-4
repo: spec-flow
vault: Tickets/SF-4-host-isolation-kind-for-agents-on-a-virtual-machine
created: 2026-12-09
updated: 2026-12-09
tags: [spec/SF-4, step/qa, branch/SF-4, status/blocked]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-4 — Host isolation kind for agents on a virtual machine

## Summary

A new isolation kind `host`, set once per machine in the user file, lets every agent run on a virtual machine with no OS sandbox, as a normal user.
A write tool call outside the run's folder asks the owner. The owner accepts that an allowed shell command runs unconfined under `host`.

## Plan

**Delivers:** this spec (the hook names no plan) · **Built by:** one implementer ("The plan stands, one implementer", owner, 2026-12-09) · **Extra file:** contract, [SF-4-host-isolation-kind-for-agents-on-a-virtual-machine.contract.md](SF-4-host-isolation-kind-for-agents-on-a-virtual-machine.contract.md) · **ADR:** [ADR_0006](../ADR/ADR_0006.md) proposed
**Mechanism:** none. The change holds no state: each launch reads the profile that its process loaded, and the existing permission callbacks ask the owner.

- [x] 1. Kinds and settings: `SANDBOX_KINDS` adds `host` (`src/core/process-engine/values/runner-sandbox.ts:1`), and `MACHINE_SANDBOX_KINDS = ['local', 'host']` is new. The schema gets the top-level `sandbox.kind` and an optional actor `kind`. `config/defaults.yaml` sets `sandbox: { kind: local }` and drops the 8 profile kinds. `ActorSandbox`, `AgentSandbox.kindFrom` and `agentProfileOf(profile, machineKind)` are new. Then `npm run config-schema`, and `stored-names` adds `sandbox.kind`. — D1, Q1 · proved by `sandbox kind: the machine kind reaches every profile that names none`, `sandbox kind: a profile kind from the user file wins`, `sandbox kind: a repository file or the environment cannot set a kind`, `config: schema.json is current`
- [x] 2. Research: `researchProfile` (`src/command-line/start-up/research-launch.ts:99`) takes the machine kind with `kindFrom: 'machine'`. — Q3 · proved by `research: host changes the kind only`
- [x] 3. Machine facts: `MachineFacts.sudoUser` (`src/core/process-engine/values/launch-levels.ts:3`). `PlannerParts.machine()`, `PlanRequest.machine` and `PlanInput.machine` replace `uid`. `src/command-line/start-up/launch-planner.ts:27` answers with the uid and the launch environment's `SUDO_USER`. — Done 6 · proved by `host: refuses as root or under sudo before the first turn`
- [x] 4. Refusals in `plannedOptions` (`src/processes/spec-flow/rules/planned-options.ts:91-105`): `host` with uid 0 or `SUDO_USER`, and `docker` on `claude-code` with the profile's name and runner. Texts in the spec flow's `values`. Research gets both through `launchPlan`, with no copy. — Done 6, Q4 · proved by `host: refuses as root or under sudo before the first turn`, `sandbox kind: docker on claude-code refuses before the first turn`
- [x] 5. The host write guard: `CallPolicy.host = { writes, denyWrites }` (`src/processes/spec-flow/values/planned-launch.ts:31-45`), set by `launchPlan` under `host`. `decideCall` (`src/processes/spec-flow/rules/call-decision.ts:188-201`) refuses a write tool in `denyWrites` with `placeHolds`, and returns `RULE_ASK` for a write tool whose real path is outside `writes` with `placeHoldsReal`, both before the allow rules. — D2 · proved by `host: a write tool outside the run's folder asks the owner in every mode`, `host: a write inside the run's folder keeps the allow list verdict`, `host: deny, denyRead and denyWrite still refuse`
- [x] 6. `claude-code`: `PlannedSandbox.kind`, and `sdkSandbox` (`src/adapters/coding-agent/profile-options.ts:80-99`) returns `enabled: false` under `host`. — Done 8 · proved by `host: claude-code starts with the SDK sandbox off`
- [x] 7. `mastra-agent`: `hostAgentSandbox(places, env)` in `src/adapters/model-agent/local-agent-sandbox.ts`, the `host` branch in `sandboxed()` (`src/adapters/model-agent/mastra-agent-runner.ts:104-117`), `unisolated-sandbox.fixture.ts` on top of it, the filesystem kept contained. — Done 7, D5 · proved by `host: mastra starts with no OS sandbox and keeps its write denies`, `mastra agent: the local sandbox refuses a machine with no isolation`
- [x] 8. The origin: one note line at launch in both runners (`src/adapters/coding-agent/coding-agent-launch.ts` after `prepared`, `mastra-agent-runner.ts` in `sandboxed()`), its text in the engine's `values`. `spec-run access` prints `sandbox: <kind> (<origin>)` (`src/command-line/start-up/access-list.root.ts:173`). — D3, Done 13 · proved by `host: each launch writes one line with the kind and its origin`, `access: names the sandbox kind and its origin`
- [x] 9. Docs, in the commit of ADR_0006: `AGENTS.md:230-231` and `:324-327`; `README.md:393-397` and `:616`, the restart line (D4) and the rollback line. — Q2, D4 · proved by `vale AGENTS.md README.md`, `markdownlint-cli2`
- [ ] 10. Full verification. — all · proved by the hook's verification command

A `-t` row is green only when vitest prints the count it names and `0 failed`.

| Behaviour                                                                                                                                                                | Where                                                  | Command                                                                                                       | Result |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------ |
| G1 Machine `host` in the user file, no profile kind: all 10 profiles run `host` (1 passed)                                                                               | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: the machine kind reaches every profile that names none'"`     | —      |
| G2 A profile kind in the user file wins over the machine kind (1 passed)                                                                                                 | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: a profile kind from the user file wins'"`                     | —      |
| G3 A repository file that names either kind fails with `repository files may only narrow`; no environment variable sets a kind (1 passed)                                | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: a repository file or the environment cannot set a kind'"`     | —      |
| G4 `host` with uid 0 or `SUDO_USER` refuses before the first turn, on both runners and in research (1 passed)                                                            | this Mac, test with stand-in machine facts             | `nix-shell --run "npm test -- -t 'host: refuses as root or under sudo before the first turn'"`                | —      |
| G5 `docker` on a `claude-code` profile refuses before the first turn, naming the profile and the runner (1 passed)                                                       | this Mac, test                                         | `nix-shell --run "npm test -- -t 'sandbox kind: docker on claude-code refuses before the first turn'"`        | —      |
| G6 `claude-code` under `host` starts with the SDK sandbox off; `local` keeps it on (1 passed)                                                                            | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: claude-code starts with the SDK sandbox off'"`                        | —      |
| G7 `mastra-agent` under `host` runs a shell command with no OS sandbox and refuses a write to `{git}/hooks`; detection never runs (1 passed)                             | this Mac, test with a stand-in detection of `none`     | `nix-shell --run "npm test -- -t 'host: mastra starts with no OS sandbox and keeps its write denies'"`        | —      |
| G8 Under `host`, a write tool outside the run's folder asks under `ask`, `auto` and `boundary`, also through a symlink in `{worktree}` that points out (1 passed)        | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: a write tool outside the run.s folder asks the owner in every mode'"` | —      |
| G9 Under `host`, a write inside the run's folder gets today's verdict; under `local` no host check runs (1 passed)                                                       | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: a write inside the run.s folder keeps the allow list verdict'"`       | —      |
| G10 Under `host`, a `deny` rule, a `Read` of a `denyRead` path and an `Edit` into a repository's `denyWrite` path all refuse (1 passed)                                  | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: deny, denyRead and denyWrite still refuse'"`                          | —      |
| G11 Research under `host` runs with no OS sandbox and still refuses writes and shell calls (1 passed)                                                                    | this Mac, test                                         | `nix-shell --run "npm test -- -t 'research: host changes the kind only'"`                                     | —      |
| G12 A launch under `host`, or with a profile kind that differs from the machine's, writes one note line with the kind and its origin; none under the defaults (1 passed) | this Mac, test                                         | `nix-shell --run "npm test -- -t 'host: each launch writes one line with the kind and its origin'"`           | —      |
| G13 `spec-run access` shows each profile's kind and its origin (1 passed)                                                                                                | this Mac, test                                         | `nix-shell --run "npm test -- -t 'access: names the sandbox kind and its origin'"`                            | —      |
| G14 `config/schema.json` holds `host` and the machine setting (1 passed)                                                                                                 | this Mac, test                                         | `nix-shell --run "npm test -- -t 'config: schema.json is current'"`                                           | —      |
| G15 Must not: `local` still refuses a machine with no isolation (1 passed)                                                                                               | this Mac, test                                         | `nix-shell --run "npm test -- -t 'mastra agent: the local sandbox refuses a machine with no isolation'"`      | —      |
| G16 Must not: every recorded scenario replays unchanged (the passed count of `9addc64`, 0 failed)                                                                        | this Mac, test                                         | `nix-shell --run "npm test -- -t 'replay 13'"`                                                                | —      |
| G17 A real spec run with `sandbox: { kind: host }` in the user file: an Edit inside `{worktree}` passes with no question, a Write to `~/sf4-outside.txt` asks the owner  | this Mac, the owner starts it (subscription run)       | `spec-run start <a scratch spec>`                                                                             | —      |
| G18 On a Linux VM with no seatbelt and no bubblewrap, `claude-code` and `mastra-agent` start under `host`                                                                | skipped (R2 b): risk named in ADR_0006, *Consequences* | —                                                                                                             | —      |
| G19 The whole verification passes                                                                                                                                        | this Mac                                               | the hook's verification command                                                                               | —      |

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
