# AGENTS.md

This file lists every rule of this repository and the check that holds it. Read it before you change code.

The decisions behind the rules live in [ADR_0002](docs/ADR/ADR_0002.md). The one map of places and layers is
`src/import-guard/boundary-map.ts`. Every check reads it.

## Names

- `lib` and `core` are catch-all names. The owner chose both on 2026-12-07 as the names of Flow PHP.
- No other catch-all name enters the code: no `shared`, `common`, `utils`, `util`, `helpers`, `misc`, `base`, `general`
  or `tools`.
- Name a folder, a file and an export by what it does or by the concept it holds.
- The reviewer holds these rules.

## Places

A place is a folder that the checks map. Each package imports inward only.

| Package                        | Rank | Holds                                                              |
| ------------------------------ | ---- | ------------------------------------------------------------------ |
| `src/lib/<concept>`            | 0    | One generic library each, with no engine word and no process word  |
| `src/core/process-engine`      | 1    | The engine, in eleven layers from `descriptions` (0) to `dsl` (10) |
| `src/processes/<process>`      | 2    | One process definition each, with the engine's layer names         |
| `src/machine-upkeep/<service>` | 2    | Setup and upkeep of this computer, outside any execution           |
| `src/adapters/<adapter>`       | 3    | One outside program, store or file format each                     |
| `src/bridges/<bridge>`         | 4    | One outside framework each that hosts or observes the engine       |
| `src/command-line`             | 5    | `commands`, `views`, `run-server-routes` and `start-up`            |

Places outside the seven packages:

- `src/import-guard/`, `src/extension-scenarios/` and `src/run-continuity/`
- the entry files `src/cli.ts` and `src/mastra/index.ts`, and the test files at the top of `src/`
- `scripts/` and `bin/`
- the folders of today, each with its legacy layer from 1 to 7, until a slice moves it
- `src/mastra/workflows/`, the legacy engine, until slice 13 empties it

## Libraries

The map holds 22 libraries, and 19 of them exist in `src/lib/` today. Each library holds one concept and exports it
through its `index.ts`. A pure library takes no clock, randomness, timers or global `process` (check 7). The map holds
the place of each library before its code exists.

| Library             | Pure | Where it is, or who builds it                                                                                                                                                                               |
| ------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pipeline`          | yes  | in `src/lib/`                                                                                                                                                                                               |
| `write-sequence`    | yes  | in `src/lib/`                                                                                                                                                                                               |
| `regex-literal`     | yes  | in `src/lib/`                                                                                                                                                                                               |
| `shell-words`       | yes  | in `src/lib/`                                                                                                                                                                                               |
| `markdown-sections` | yes  | in `src/lib/`. Slice 5, task 22 adds `sectionOf` and `setSection`                                                                                                                                           |
| `similar-names`     | yes  | in `src/lib/`                                                                                                                                                                                               |
| `layered-settings`  | yes  | slice 5, task 21                                                                                                                                                                                            |
| `error-text`        | yes  | in `src/lib/`                                                                                                                                                                                               |
| `version-order`     | yes  | in `src/lib/`: `versionText(text)`, `parseVersion(text)`, `compareVersions(have: Version, want: Version): VersionDifference \| undefined`                                                                   |
| `secret-redaction`  | yes  | in `src/lib/`                                                                                                                                                                                               |
| `command-contract`  | no   | in `src/lib/`                                                                                                                                                                                               |
| `command-help`      | no   | in `src/lib/`                                                                                                                                                                                               |
| `scope-registry`    | no   | in `src/lib/`                                                                                                                                                                                               |
| `deadline-waits`    | no   | in `src/lib/`. It withdraws a wait through the `AbortSignal` of `Clock.after`                                                                                                                               |
| `resource-scope`    | no   | in `src/lib/`                                                                                                                                                                                               |
| `child-environment` | no   | in `src/lib/`                                                                                                                                                                                               |
| `install-root`      | no   | in `src/lib/`                                                                                                                                                                                               |
| `clock`             | no   | in `src/lib/`: the port `Clock` with `now()` and `after(ms, signal?)`, and `ManualClock.openWaits()`, the stand-in's count of open waits                                                                    |
| `spawned-programs`  | no   | in `src/lib/`                                                                                                                                                                                               |
| `git-commands`      | no   | slice 5, task 21                                                                                                                                                                                            |
| `folder-lock`       | no   | in `src/lib/`: the port `Locks` with `tryTake(name, policy, token)`, `release(name, token)` and `hold(name, policy, token, work)`, held by the test `locks contract`. Slice 6, task 25 moves `pidAlive` out |
| `text-files`        | no   | slice 5, task 21                                                                                                                                                                                            |

`ManualClock.advance` lets continuations run only through promise steps between two waits. A continuation that waits
on real I/O, `setImmediate` or `setTimeout` between waits needs a test that advances one step at a time.
`Clock.after(Infinity)` never settles and holds no timer. `SystemClock` measures with the wall clock, so a step back of
X ms delays every pending wait by X ms.

Two libraries meet only by one of these declared edges (check 9):

- `git-commands` imports `spawned-programs`.
- `folder-lock`, `spawned-programs` and `deadline-waits` import `clock`.
- `command-help` imports `similar-names`.
- `secret-redaction` imports `regex-literal`.

## Rules and their checks

| #  | Rule                                                                                                                                                                                             | Tool                   |
| -- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| 1  | Every file under `src/` and `bin/` sits in a mapped place.                                                                                                                                       | dependency-cruiser     |
| 2  | A package imports only what the package table allows. A folder of today imports its own legacy layer or a higher number, and keeps its one-way pairs.                                            | dependency-cruiser     |
| 3  | An engine, process or adapter layer imports only its own rank or lower. A layer imports only the libraries of its permit list.                                                                   | dependency-cruiser     |
| 4  | An import into another package ends at an `index.ts`.                                                                                                                                            | dependency-cruiser     |
| 5  | A package uses only the npm packages of its row. `vitest` stays out of production files.                                                                                                         | dependency-cruiser     |
| 6  | The engine and a process use only `node:path` and `node:crypto` of the Node modules.                                                                                                             | dependency-cruiser     |
| 7  | The engine, a process and a pure library take the clock, randomness, timers and the global `process` through a port. They never import `process` or `node:process`, not even with `import type`. | Biome plugin, own test |
| 8  | No cycle between files, no cycle between folders of the seven packages, and no import from `src/actor-callbacks/` into `src/actor-profiles/`.                                                    | dependency-cruiser     |
| 9  | Two libraries, two adapters or two bridges meet only by a declared edge.                                                                                                                         | dependency-cruiser     |
| 10 | Only the two entry files import `src/command-line`.                                                                                                                                              | dependency-cruiser     |
| 11 | A name holds no word of a refused list: process words in a library, the engine and a bridge, engine words in a library, runner words in the engine.                                              | own test               |
| 12 | A process word as a string literal lives only in the `values` of its process.                                                                                                                    | Biome plugin           |
| 13 | Only the `reducers` layers write a field of the execution state.                                                                                                                                 | own test               |
| 14 | Only the layer of an engine class extends it.                                                                                                                                                    | own test               |
| 15 | No test, fixture, set-up or contract file calls `vi.mock` or `vi.doMock`. A test passes a stand-in as an argument.                                                                               | Biome plugin           |
| 16 | Every `import()` names its path as a string literal.                                                                                                                                             | own test               |
| 17 | Every path that a tool needs exists, and every file of `scripts/` sits in the type check and the lint.                                                                                           | own test               |
| 19 | Only `src/core/process-engine/operators/agent-turn` calls `AgentRunner.start`.                                                                                                                   | own test               |

The design dropped check 18. Checks 2, 3, 5, 6 and 9 apply to production files only, not to the `*.test.ts`,
`*.fixture.ts`, `*.setup.ts` and `*.contract.ts` files. Check 19 sees a receiver only through its type annotation.
The reviewer holds the other calls of `AgentRunner.start`.

Check 7 has two parts. The Biome plugin refuses five forms: `Date.now()`, `Math.random()`, `new Date()`,
`setTimeout(…)` and `setInterval(…)`. The reviewer holds other ways to reach a clock, randomness or timers, for example
`performance.now()`, `globalThis.Date` or `crypto.randomUUID()`.

The own test refuses the global `process`, `globalThis.process`, `global.process`, a destructuring of `process` from
either, and an import of `process` or `node:process`. A local binding named `process` exempts only the uses inside the
function, block or catch clause that declares it. A default value of a parameter is a use, not a binding. A `declare`
binding and a type-only import exempt nothing. `globalThis` and `global` can appear in three places only:

- as the object of a member named by a literal other than `process`, `globalThis` or `global`
- as the source of a declaration's object pattern, with literal keys other than those three and no rest element
- after `typeof`

The own test refuses any other use, such as an alias, a spread or an argument. It does not follow code or a module
that a runtime string names, such as `eval`, `Function` or `createRequire(…)('process')`. The reviewer holds those.

The tools run as follows:

- dependency-cruiser runs in `npm run lint`, with `.dependency-cruiser.mjs`. Its samples run in the test
  `boundary samples`. The test `cruiser wiring` compares the rules of `.dependency-cruiser.mjs` with the map.
- The test `place exclusions` refuses an exclusion file that names no mapped place or no slice.
- The Biome plugins live in `code-patterns/`, and Biome runs them in `npm run lint`. Their samples run in the test
  `code patterns`. The test `plugin scopes match the map` compares each plugin's `includes` in `biome.json` with the map.
- The own test lives in `src/import-guard/`. It runs in `npm test` as `process words` and `code patterns`.

More rules and the check that holds each:

| Rule                                                                                                                                                              | Check                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| A layer and a library export through one `index.ts` with named exports, never `export *`.                                                                         | Biome `performance/noReExportAll`                                                                                          |
| Every stored name of `4b9efb0` stays. A new stored name only adds.                                                                                                | the test `stored names` in `src/run-continuity/`                                                                           |
| The owner's open rows resume after every change.                                                                                                                  | the test `resumes the owner copies`                                                                                        |
| Only `src/lib/install-root/` anchors a path outside its own folder with `import.meta`.                                                                            | the test `install-root holds every outward anchor`                                                                         |
| The code passes the type check, with `scripts/` included.                                                                                                         | `npm run typecheck`                                                                                                        |
| No export and no dependency goes unused.                                                                                                                          | `npm run knip`                                                                                                             |
| In `AGENTS.md` and `README.md`, a sentence over 30 words fails, and a passive sentence gives a warning (D27).                                                     | Vale, `vale AGENTS.md README.md`                                                                                           |
| A test follows Arrange, Act, Assert and checks one behaviour once: a contract, a flow, a mechanism or a structure.                                                | the reviewer                                                                                                               |
| The code holds no comment that the task did not ask for.                                                                                                          | the reviewer                                                                                                               |
| A command is one file `src/cli/<command>.ts` that exports `command`.                                                                                              | `src/cli/command-metadata.test.ts`                                                                                         |
| An import names its `.ts` extension and uses `import type` for a type. The code has no `enum`, no `namespace`, no `import … = require` and no parameter property. | `npm run typecheck`, with `allowImportingTsExtensions`, `verbatimModuleSyntax` and `erasableSyntaxOnly` in `tsconfig.json` |
| After each change of the configuration schema, `npm run config-schema` writes `config/schema.json` again.                                                         | the test `config: schema.json is current` in `src/cli/config.test.ts`                                                      |

## Place exclusions

A place with a violation today stays out of one check, whole. One JSON file per place under
`src/import-guard/place-exclusions/` names the place, the checks, the slice that ends it and the reason. The slice that
ends a place deletes its file. An exclusion never names a single import.

## Frozen files

Normal work changes none of these files:

- the lint and import checks: `biome.json`, `.dependency-cruiser.mjs`, `code-patterns/*.grit`, `src/import-guard/**`
- the tool files: `tsconfig.json`, `knip.json`, `.markdownlint-cli2.yaml`, `vitest.config.ts`, the `scripts` block of
  `package.json`
- the plain-language check: `.vale.ini`, `vale-styles/**`
- the run's own checks: `config/notes.markdownlint.yaml`, `commit-check/commit-msg`
- the six structure tests, at their moved paths: `src/actor-prompts/skill-paths.test.ts`,
  `src/cli/command-metadata.test.ts`, `src/cli/completion.test.ts`, `src/mastra/studio-script.test.ts`,
  `src/run-configuration/configuration-schema.test.ts`, `src/run-configuration/profile-briefs.test.ts`
- `commit-guard/pre-commit`

## Change a check

Do not change a check, a check's scope or a frozen file in normal work. Fix the code instead.

Two cases allow a change to a check:

1. A new ADR in `docs/ADR/` decides it. The new ADR can replace an older one. Nobody edits an accepted ADR to justify
   a change.
2. A new module joins the pipeline or the engine core, and the change adds its place to the map.

The same commit changes `AGENTS.md` or a file in `docs/ADR/`. From slice 14, `commit-guard/pre-commit` refuses a commit
that changes a frozen file without one of them.

## Commands

Run each command in the Nix shell of `shell.nix`, from the repository root:

```bash
nix-shell --run 'npm run lint'
nix-shell --run "npm test -- -t '<name>'"
nix-shell --run 'vale AGENTS.md README.md'
nix-shell --run "node scripts/folder-move.ts <old path> <new path> --imports-only <list file>"
```

`docs/specs/README.md` holds the full verification command. dependency-cruiser prints the warning
`missing-tsc-transpiler` on each run until TypeScript 7.1. It still exits 0 on a clean tree.
