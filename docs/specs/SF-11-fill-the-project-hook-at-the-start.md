---
id: SF-11
title: Fill the project hook at the start
step: developer
status: doing
mode: subagents
auto: true
branch: SF-8
repo: spec-flow-SF-8
vault: Tickets/SF-11-fill-the-project-hook-at-the-start
created: 2026-12-10
updated: 2026-12-10
tags: [spec/SF-11, step/developer, branch/SF-8, status/doing]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-11 — Fill the project hook at the start

## Summary

`spec-run new` opens a spec over a project hook that still holds `<ask the owner: …>` lines, and then `spec-run start` refuses it with a Mastra stack trace.

## Plan

**Delivers:** none · **Built by:** one implementer · **Extra file:** none · **ADR:** none

The hook round is one question round. It proposes a value for each `<ask the owner: …>` line of `docs/specs/README.md` from the repository's own files, shows all proposed lines at once, and writes the answered lines into the hook.

| Part                                                                                                                                                                                         | Place                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facts of the repository files: Justfile, Makefile, `package.json` scripts, `pyproject.toml`, `.pre-commit-config.yaml`, `.github/workflows/*`, `docs/ADR`, `docs/plans`, the guardrail files | `src/adapters/spec-files/repository-tooling.ts`, behind the port `RepositoryTooling` in `src/processes/spec-flow/io/repository-tooling.port.ts`. The boundary map names each adapter and is frozen, so the reader joins the adapter that already reads the repository's files |
| The proposals, the questions, the filled hook text and the one-line refusals                                                                                                                 | `src/processes/spec-flow/values/project-hook-texts.ts`                                                                                                                                                                                                                        |
| Reading and writing the hook                                                                                                                                                                 | `src/processes/spec-flow/io/project-hook.ts`, through `ports.files`                                                                                                                                                                                                           |
| The terminal question                                                                                                                                                                        | `src/command-line/commands/project-hook-round.ts`, over the `HumanChannel` that `CliDeps.ownerTerminal` gives                                                                                                                                                                 |
| The refusal of the claim                                                                                                                                                                     | `src/bridges/workflow-host/plan-workflow.ts:108` ends the workflow with the refused result instead of a thrown step error                                                                                                                                                     |

- [x] 1. fix: the hook round proposes each asked line from the repository files, asks accept all, change one, type every line or stop, and writes the answered lines; a line with no proposal takes the owner's typed line, and `none` is the proposal where the question allows it — proved by `repository tooling: reads the build and check files of a repository` and `hook round: accepts the proposals, types the line with none, and fills the hook`
- [x] 2. fix: `spec-run board init` asks the hook round right after it writes the hook on a terminal, and without a terminal writes the placeholders and prints the notice as today — proved by `board init: on a terminal asks the hook round and writes the answers, without one prints the notice`
- [x] 3. fix: `spec-run new` checks the hook before it opens anything: on a terminal it asks the round first, without a terminal or after a stopped round it refuses in one line and opens no spec file, no vault folder and no card; the operation `spec_new` refuses the same way — proved by `new: a hook that asks the owner opens nothing without a terminal, and asks first on one` and `operations: spec_new refuses a hook that asks the owner in one line`
- [x] 4. fix: `spec-run start` and `resume` ask the hook round before the claim on a terminal, refuse in one line without one, and no step error with a stack trace reaches the owner — proved by `start: a hook that asks the owner refuses in one line without a terminal, and asks before the claim on one` and `plan: a refused claim ends the workflow with the refusal and no failed step`

| Behaviour                                                                                          | Where                                                                                                                                                               | Command                                                                                                       | Result |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| `board init` asks the hook round on a terminal and writes the answered lines                       | this Mac, a scratch git repository with a Justfile, `pyproject.toml` and `.pre-commit-config.yaml`, a scratch home and a scratch vault folder, on a pseudo-terminal | `spec-run board init` under a pseudo-terminal, then the answers Enter and the typed lines                     | —      |
| `new` without a terminal opens nothing over a hook that asks the owner                             | this Mac, a scratch repository whose hook holds the placeholders, stdin from `/dev/null`                                                                            | `spec-run new --no-start "Print the date" </dev/null`, then list `docs/specs`, the vault folder and the board | —      |
| `start` of an opened spec over a hook that asks the owner refuses in one line, with no stack trace | this Mac, a scratch repository with an opened spec like PY-1 and a hook that holds the placeholders, stdin from `/dev/null`                                         | `spec-run start <ID> </dev/null 2>&1 \| wc -l` and the line itself                                            | —      |

## Log

- 2026-12-10 11:01 — spec opened on `SF-8`
- 2026-12-10 11:01 — fix: entered at the developer
