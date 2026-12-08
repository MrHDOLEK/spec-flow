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

A place is a folder, a file or a group of files that the map names. Check 2 lets each package import inside its own
folder and the places of its *Imports* cell. It refuses any other import into a package, a folder of today, an entry
file or the legacy engine. Checks 3, 4 and 9 narrow the *Imports* cells further.

| Package                        | Rank | Holds                                                                | Imports                                         |
| ------------------------------ | ---- | -------------------------------------------------------------------- | ----------------------------------------------- |
| `src/lib/<concept>`            | 0    | One generic library each                                             | Libraries                                       |
| `src/core/process-engine`      | 1    | The engine, in the layer folders of *Layers* (check 1)               | Libraries                                       |
| `src/processes/<process>`      | 2    | One process definition each, in the engine's layer folders (check 1) | Libraries and engine layers                     |
| `src/machine-upkeep/<service>` | 2    | Setup and upkeep of this computer, outside any execution             | Libraries and engine `values`, `rules` and `io` |
| `src/adapters/<adapter>`       | 3    | One outside program, store or file format each                       | List A                                          |
| `src/bridges/<bridge>`         | 4    | One outside framework each that hosts or observes the engine         | List B                                          |
| `src/command-line`             | 5    | `commands`, `views`, `run-server-routes` and `start-up` (check 1)    | List C                                          |

The reviewer holds the other *Holds* cells.

List A. An adapter imports:

- libraries and other adapters
- engine layers other than `dsl`
- the `values` and `io` of a process
- a `*.port.ts` file at the top of a machine upkeep service

List B. A bridge imports:

- libraries and other bridges
- engine layers other than `dsl`
- the legacy engine, from `src/bridges/workflow-host` only

List C. The command line imports:

- libraries and machine upkeep
- engine `api` and `dsl`, and only the types of engine `runtime`
- process `api` and `dsl`
- adapters and bridges, from `start-up` only and only through `import()`
- the legacy engine, from `start-up` only

Places outside the seven packages:

- `src/import-guard/`, `src/extension-scenarios/` and `src/run-continuity/`
- the entry files `src/cli.ts` and `src/mastra/index.ts`, and the test files at the top of `src/`
- `scripts/` and `bin/`
- the folders of today, until a slice moves each. Some of them are single files, such as `src/mastra/run-wiring.ts`.
- `src/mastra/workflows/`, the legacy engine, until slice 13 empties it

No check refuses an import from a package into these outside places, so the reviewer holds these imports:

- `src/import-guard/`, `src/extension-scenarios/` and `src/run-continuity/`
- the test files at the top of `src/`
- `scripts/` and `bin/`

The command line has four parts:

- `src/command-line/commands` holds one file per command. `command-loaders.ts` and `command-table.ts` list the
  commands, and the help and the completion read that list.
- `src/command-line/views` holds `EXIT`, the exit codes of the commands.
- `src/command-line/run-server-routes` holds the replies of the run server's own routes.
- `src/command-line/start-up` holds the roots. List C says what they import.

`runRouteTable` in `src/command-line/start-up/run-server.root.ts` is the one list of the run server's routes. The bridge
`workflow-host` builds its allow list and its token guard from that list. The root also passes the subject form of the
spec flow, which the definition names with `subjectForm`. `agent-tool-server.root.ts` passes the spec flow's
`AgentOperations` to the bridge `agent-tool-server`.

`src/command-line/start-up/keyed-parts.ts` maps the keys of the spec flow's context sources and post actions to the
parts of the adapter `spec-kit-files`. It loads the adapter through `import()`. `explain.root.ts` builds the lines of
the command `explain` and passes each line through the redactor.

`src/command-line/start-up` holds the objects of one process:

- `processObjects()` builds `ProcessObjects`. It holds the one `ExecutionRegistry` of the process and the clock.
- `hostedWorkflows` of the bridge `workflow-host` passes that registry to `ServedExecutions` of the engine's
  `runtime`, so the claims and the served executions share it.
- `ProcessObjects.load` registers a closer for each loaded part, and `close()` runs the closers in reverse.
- `process-signals.ts` holds `installHangup`, which hangs up the runs of the process on a hang-up signal.
  The commands `watch` and `attach` listen to the same signals, but only to stop their own view.

The engine value `StatePlaces` names the state folder, the run store and the trace file. Only
`src/command-line/start-up/agent-tool-server.root.ts` builds it, with `statePlaces` of `src/mastra/store-path.ts`. The
other readers of the state folder call `stateFolder` or `storeUrl` of `store-path.ts` themselves. They are
`src/mastra/run-wiring.ts`, `src/mastra/index.ts` and `src/command-line/commands/abandon.ts`.

The bridge `trace-export` sends `LivenessRow` of the engine's `io`, the heartbeat row. Each caller of `runCollector`
passes `collectedWorkflow` of the bridge `workflow-host` as the source of the rows.

The agent trace key is the process value `SPEC_TRACE_KEY`. An adapter passes it to the engine value
`subjectTraceMetadata`. A bridge imports no process, so `src/cli.ts` and `src/mastra/index.ts` pass the key to
`SpanMeter`. `src/command-line/start-up/run-server.root.ts` passes it to `serveHost` of the bridge `workflow-host`.

## Layers

The table lists the layers of the engine, a process and an adapter, with the rank of each. It also lists the
libraries that an engine or process layer imports (check 3).

An adapter uses the engine's layer names for the folders inside it. The reviewer holds this, because the map takes the
whole adapter folder as one place.

| Layer          | Rank | Libraries it imports |
| -------------- | ---- | -------------------- |
| `descriptions` | 0    | pure only            |
| `values`       | 1    | pure only            |
| `storage`      | 2    | pure only            |
| `reducers`     | 3    | pure only            |
| `rules`        | 4    | pure only            |
| `io`           | 5    | any                  |
| `operators`    | 6    | any                  |
| `planning`     | 7    | pure only            |
| `runtime`      | 8    | any                  |
| `api`          | 9    | any                  |
| `dsl`          | 10   | any                  |

An engine or process layer imports a library not on its list only with `import type`, as for the port `Clock`
(check 3). Rules 3, 4, 12, 13, 14 and 19 and the `noReExportAll` row in *Rules and their checks* hold the other
layer rules.

The engine's `io` layer holds the ports of an agent runner:

- `AgentRunner`, with its `RunnerAbilities` and one `start(request, host, signal)` per turn
- `TurnHost`, the engine side of a turn, with its `handOff` member
- `RunnerCheck`, `AgentToolServer` and `SpanParent`

Every runner joins the test `agent runner contract`, which holds it to these ports. `ScriptedRunner` in
`agent-runner.fixture.ts`, `CodingAgentRunner` and `mastraTurnRunner` run it. A fresh request starts a new session.
The engine's `values` layer holds the one hand-off mark `handOffMarkOf` and the one refusal text `callRefusalText`.
Check 11 refuses a runner word such as `claude`, `mastra` or `mcp` in an engine
name. Until slice 13, check 11 skips the engine's `io`, `values` and `operators` through their place exclusions.

The engine's `operators` layer holds `CheckedSequence`. It runs named items over `write-sequence` and records each
finished item in `sequences`. It also records an item that its check skips, and an item before the start of its range
that has no mark. The spec flow's close saga is such a list.
The test `close resumes after kill` holds two rules:

- No close item runs twice after the record saves its mark.
- An item whose check sees its own act runs once, even after a kill between the act and the mark.

An item with no such check, such as the close turn, runs again after a kill between its act and its mark.

The engine's `operators` layer also holds the two operators of step order:

- `RoutedSteps` asks its route for the next step and takes it, until the route ends, a step lies beyond the bound or
  a step returns an end. Before each route it asks whether a stop holds the execution.
- `DecidedLoop` asks its decision for the next branch and takes it, until the decision names no branch. A branch
  that leaves the progress mark the same as often as the idle limit in a row stalls the loop.

The setting `engine.operators.routedSteps` chooses the path of the legacy engine. With `engine`, `runUntil` runs on
`RoutedSteps`, and each actor's turns run on `DecidedLoop`. With `legacy`, the old loops run. Slice 13 removes the
setting and the old loops. The test `replay 13a` runs each recorded scenario on both paths and compares their traces.
A trace holds these kinds:

- the launches, the questions shown to the owner and the saved rows
- the end of each call and the worktree calls
- the record's acts, card moves and decisions
- the final notes and the final spec
- one combined trail of the launches, questions, saves, ends, worktree calls, acts, cards and decisions, in the order
  they happened

The shadow log lists each trace line that differs between the two paths. It also lists an operator that the replay did
not run, and an operator that the recording ran. It must stay empty.

The engine's `operators` layer also holds the three operators of a turn:

- `AgentTurn` in `operators/agent-turn` opens a turn, starts its `AgentRunner` and shuts the turn. Then it asks the
  follow-up whether to run another turn. An away answer of `askHuman` runs the binding's away part and aborts the turn.
- `SecondOpinion` keeps the findings of an ended turn. When a fresh turn is due, it asks for one.
- `TaskStep` runs its work parts in order until one ends the step.

The setting `engine.operators.agentTurn` chooses the path of the legacy engine. With `engine`, each launch runs on
`AgentTurn`, each critic on `SecondOpinion`, and each entry of a step on `TaskStep`. The legacy launch runs as the
runner `LaunchedRunner` in `src/actor-launch/launched-runner.ts` until slice 13. The test `replay 13b` compares the two
paths, as `replay 13a` does.

The engine's `operators` layer also holds `ParallelSteps`. It asks its lead for the branches and runs them at once, at
most as many as the lead's concurrency. It joins their results in item order after the last branch ends. A lead that
ends runs no branch. After a branch throws, it starts no new branch.

The setting `engine.operators.parallelSteps` chooses the path of the legacy engine. With `engine`, the slices that
`runUntil` runs itself run on `ParallelSteps`. With `legacy`, the old `Promise.all` runs them. A developer round of the
workflow host runs its slices in its own `foreach` step on both paths (`src/bridges/workflow-host/spec-run.ts`). The
test `replay 13c` compares the two paths over the slice scenarios.

The engine's `operators` layer also holds `HumanGate`. It asks a human. An answer passes the gate. An away human
holds it: the binding writes the stop's row and line, then ends the step with the held stop. A gate that asks nobody
holds at once, and the human answers at the resume.

The setting `engine.operators.humanGate` chooses the path of the legacy engine. With `engine`, each forced suspend
that waits on a human runs on `HumanGate`. These are the questions, the permission prompts and the owner's words, in a
turn and at the resume. They also include the hand-off question, the loop limit and the agent count. The final review,
the paused rows, leaving auto and the post-mortem actions join them. The other stops stay outside the gate, such as a
foreign line, `blocks`, `close-stopped` and the stops of a launch. The test `replay 13d` compares the two paths over
the gate scenarios. Each binding names its gate, and each gate scenario lists the names that it passes. `replay 13d`
fails on a listed name that the replay does not pass.

The engine's `io` layer also holds the port `LiveExecutions`. It lists the keys of the executions that are not over.
`liveExecutionsOver` of the engine's `api` binds it to `ExecutionStatus.live()` of the engine's `runtime`.
`src/command-line/start-up/live-executions.ts` calls it over the legacy store. Machine upkeep reads the live executions
only through this port.

The engine's `io` layer also holds the ports of the keyed parts:

- `StepContextSource` reads the context parts of an agent step. Its traits say whether it carries plan text.
- `PostAction` runs before an item of a checked sequence and returns an `ActionReport`.

The engine's `planning` layer holds the plan of a definition:

- `plan-nodes.ts` holds a node type for each of the eight step kinds.
- `planRefusals` runs the plan checks. They refuse an unknown kind or key, a name used twice, an unknown step or item,
  and an undeclared fact. They also refuse plan text for a second opinion.
- `checkedPlan` applies the rules `attach-context` and `attach-actions` to a plan that passes the checks.
- `hostSteps` builds the steps that the host runs. `explainPlan` describes the plan in three views.

The engine's `runtime` layer holds the claim and the open executions:

- `ExecutionOpening.claim` takes the claim in the steps below. `ExecutionOpening.admit` then runs the definition's
  `guard` list, and a refusal releases the claim.
- `ExecutionRegistry` holds each claim by its lock path and token. It also holds each open execution by its key and
  host run.
- `ExecutionScope` holds the state and its one save path. The claim is its first resource, so its release is the last
  close.
- `ExecutionScope.apply(event)` is the one way to change the state. It folds a `StateEvent` of the engine's `values`
  into the state with `evolve` of the engine's `reducers`.
- `RecordedAppend` saves an own line as claimed before the document gets the line.
- `EngineConfig` names the parts that the start-up passes in, such as `humanChannels`.
- `hangupHandler` and `serveHangup` run the hang-up steps. They take their deadline from a `Clock`.

`ExecutionOpening.claim` takes these steps:

1. It reads the latest row of the key and the status of that row.
2. It takes the lock, under the row's id for a resume or under a new id for a start. A held lock refuses the claim.
3. It reads the latest row again while it holds the lock.
4. It refuses a running row, a start over a resumable row, a resume with nothing to resume and a resume that another
   run overtook. A refusal releases the lock.

## Libraries

The map holds 22 libraries, and all of them exist in `src/lib/`. Each library holds one concept. The reviewer holds this
rule.

| Library             | Pure | Where it is, or who builds it                                                                                                                                                                        |
| ------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pipeline`          | yes  | in `src/lib/`                                                                                                                                                                                        |
| `write-sequence`    | yes  | in `src/lib/`                                                                                                                                                                                        |
| `regex-literal`     | yes  | in `src/lib/`                                                                                                                                                                                        |
| `shell-words`       | yes  | in `src/lib/`                                                                                                                                                                                        |
| `markdown-sections` | yes  | in `src/lib/`: `sectionOf(markdown, name)`, `setSection(markdown, name, body)` and `headingBlocks(lines, heading)`                                                                                   |
| `similar-names`     | yes  | in `src/lib/`                                                                                                                                                                                        |
| `layered-settings`  | yes  | in `src/lib/`: `mergeLayers<T>(layers, policy, parse)`, with joined paths, narrow-only layers and the origin of each value                                                                           |
| `error-text`        | yes  | in `src/lib/`                                                                                                                                                                                        |
| `version-order`     | yes  | in `src/lib/`: `versionText(text)`, `parseVersion(text)`, `compareVersions(have: Version, want: Version): VersionDifference \| undefined`                                                            |
| `secret-redaction`  | yes  | in `src/lib/`                                                                                                                                                                                        |
| `command-contract`  | no   | in `src/lib/`                                                                                                                                                                                        |
| `command-help`      | no   | in `src/lib/`                                                                                                                                                                                        |
| `scope-registry`    | no   | in `src/lib/`                                                                                                                                                                                        |
| `deadline-waits`    | no   | in `src/lib/`. It withdraws a wait through the `AbortSignal` of `Clock.after`                                                                                                                        |
| `resource-scope`    | no   | in `src/lib/`                                                                                                                                                                                        |
| `child-environment` | no   | in `src/lib/`                                                                                                                                                                                        |
| `install-root`      | no   | in `src/lib/`                                                                                                                                                                                        |
| `clock`             | no   | in `src/lib/`: the port `Clock` with `now()` and `after(ms, signal?)`, and `ManualClock.openWaits()`, the stand-in's count of open waits                                                             |
| `spawned-programs`  | no   | in `src/lib/`: the port `SpawnedPrograms`, `programGroups()` and `alive(pid)`                                                                                                                        |
| `git-commands`      | no   | in `src/lib/`: the port `GitCommands` with `run(args, place?)`, and `SpawnedGit` on `spawned-programs`                                                                                               |
| `folder-lock`       | no   | in `src/lib/`: the port `Locks` with `tryTake(name, policy, token)`, `release(name, token)` and `hold(name, policy, token, work)`, held by the test `locks contract`. Its caller passes `alive(pid)` |
| `text-files`        | no   | in `src/lib/`: the port `TextFiles` with `read(path)` and `write(path, text)`, and `NodeTextFiles`                                                                                                   |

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

| #  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                  | Tool                   |
| -- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 1  | Every file under `src/` and `bin/` sits in a mapped place.                                                                                                                                                                                                                                                                                                                                                                            | dependency-cruiser     |
| 2  | A package imports only what *Places* allows. A folder of today with a legacy layer, an entry file or the legacy engine imports none of these with a lower layer number. It also keeps its one-way pairs. The entry files have layer 1, and the legacy engine has layer 2. `src/mastra/run-wiring.ts` and `src/mastra/store-path.ts` have layer 1, and the other files of `src/mastra` outside the legacy engine have no legacy layer. | dependency-cruiser     |
| 3  | An engine, process or adapter layer imports no engine layer of a higher rank. A process layer also imports no higher process layer, and an adapter layer no higher layer of its own adapter. An engine or process layer imports only the libraries of its permit list.                                                                                                                                                                | dependency-cruiser     |
| 4  | An import into a package from outside it ends at an `index.ts`, a `.fixture.ts` or a `.contract.ts` file. An adapter can also import a `*.port.ts` file at the top of a machine upkeep service.                                                                                                                                                                                                                                       | dependency-cruiser     |
| 5  | A package uses only the npm packages of its row. `vitest` stays out of production files.                                                                                                                                                                                                                                                                                                                                              | dependency-cruiser     |
| 6  | The engine and a process use only `node:path` and `node:crypto` of the Node modules.                                                                                                                                                                                                                                                                                                                                                  | dependency-cruiser     |
| 7  | The engine, a process and a pure library take the clock, randomness, timers and the global `process` through a port. They never import `process` or `node:process`, not even with `import type`.                                                                                                                                                                                                                                      | Biome plugin, own test |
| 8  | No cycle between files, type-only imports left out. No cycle between folders of the seven packages, type-only imports counted. No import from `src/actor-callbacks/` into `src/actor-profiles/`.                                                                                                                                                                                                                                      | dependency-cruiser     |
| 9  | Two libraries, two adapters or two bridges meet only by a declared edge.                                                                                                                                                                                                                                                                                                                                                              | dependency-cruiser     |
| 10 | Only the two entry files import `src/command-line`.                                                                                                                                                                                                                                                                                                                                                                                   | dependency-cruiser     |
| 11 | A name holds no word of a refused list: process words in a library, the engine and a bridge, engine words in a library, runner words in the engine. The check skips a leading `run` or `start` in a method name.                                                                                                                                                                                                                      | own test               |
| 12 | In the engine and a process, a process word as a string literal lives only in the `values` layer of a process.                                                                                                                                                                                                                                                                                                                        | Biome plugin           |
| 13 | Only the `reducers` layers write a field of the execution state.                                                                                                                                                                                                                                                                                                                                                                      | own test               |
| 14 | Only the layer of an engine class extends it.                                                                                                                                                                                                                                                                                                                                                                                         | own test               |
| 15 | No test, fixture, set-up or contract file calls `vi.mock` or `vi.doMock`. A test passes a stand-in as an argument.                                                                                                                                                                                                                                                                                                                    | Biome plugin           |
| 16 | Every `import()` names its path as a string literal.                                                                                                                                                                                                                                                                                                                                                                                  | own test               |
| 17 | Every path that a tool needs exists, and every file of `scripts/` sits in the type check and the lint.                                                                                                                                                                                                                                                                                                                                | own test               |
| 19 | Only `src/core/process-engine/operators/agent-turn` calls `AgentRunner.start`.                                                                                                                                                                                                                                                                                                                                                        | own test               |

The design dropped check 18. Checks 2, 3, 5, 6 and 9 apply to production files only, not to the `*.test.ts`,
`*.fixture.ts`, `*.setup.ts` and `*.contract.ts` files. Check 19 sees a receiver only through its type annotation.
The reviewer holds the other calls of `AgentRunner.start`. The contract suite `agentRunnerContract` makes such
calls.

Check 7 has two parts. The Biome plugin refuses five forms: `Date.now()`, `Math.random()`, `new Date()`,
`setTimeout(…)` and `setInterval(…)`. The reviewer holds other ways to reach a clock, randomness or timers, for example
`performance.now()`, `globalThis.Date` or `crypto.randomUUID()`.

The own test refuses the global `process`, `globalThis.process` and `global.process`. It also refuses a destructuring
of `process` from either, and an import of `process` or `node:process`. A local binding named `process` exempts only
the uses inside the function, block or catch clause that declares it. A default value of a parameter is a use, not a
binding. A `declare` binding and a type-only import exempt nothing. `globalThis` and `global` can appear in three
places only:

- as the object of a member named by a literal other than `process`, `globalThis` or `global`
- as the source of a declaration's object pattern, with literal keys other than those three and no rest element
- after `typeof`

The own test refuses any other use, such as an alias, a spread or an argument. It does not follow code or a module
that a runtime string names, such as `eval`, `Function` or `createRequire(…)('process')`. The reviewer holds those.

Check 12 refuses the process words of rule 11 and five more: `close`, `work`, `clarify`, `critique` and `feedback`. It
sees such a word only as a whole word between non-word characters, in a string or a template string. The reviewer
holds these forms:

- a word joined to letters, digits or `_`, such as `'specs'`, `'specFile'` or `'SPEC_VAULT_KEY'`
- a literal type, such as `'actor' | 'critic'`
- a quoted property key, such as `{ 'spec': 1 }`
- a tagged template
- a word in a template string with two or more line breaks before it or after it
- a word right after an escape sequence, such as `'\nspec'`

Check 13 also covers the legacy engine `src/mastra/workflows`. It sees an assignment, a `++`, a `--` and a
`delete`. The target of the write starts with `state`, `snapshot` or `execution`. The check skips a leading `this.`.
It misses these forms:

- a target with another first name, such as `this.#control.snapshot…` or `run.control.snapshot…`
- a method that changes a list, such as `snapshot.writtenLines.push(…)`

The legacy engine changes its row only through `RunControl.apply(event)`, which calls `ExecutionScope.apply`.
`RunControl.snapshot` and `ExecutionScope.state` return the engine type `DeepReadonly`. So the type check refuses the
forms that check 13 misses, at any depth. The reviewer holds a write through a cast.

The tools run as follows:

- dependency-cruiser runs in `npm run lint`, with `.dependency-cruiser.mjs`. Its samples run in the test
  `boundary samples`. The test `cruiser wiring` compares the rules of `.dependency-cruiser.mjs` with the map.
- The Biome plugins live in `code-patterns/`, and Biome runs them in `npm run lint`. Their samples run in the test
  `code patterns`. The test `plugin scopes match the map` compares each plugin's `includes` in `biome.json` with the map.
- The own test lives in `src/import-guard/`. It runs in `npm test` as `process words` and `code patterns`.
- The test `layer sketches` runs the check 3 rank rules over type sketches of the engine layers in
  `src/import-guard/layer-sketches/`. Because `knip.json` sits in the frozen list, three sketches that no other sketch
  imports each refer to their own type, which `ignoreExportsUsedInFile` accepts. The test imports them for side effects.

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
| A command is one file `src/command-line/commands/<command>.ts` that exports `command`. `command-loaders.ts` lists it, or `command-table.ts` for `completion`.     | `src/command-line/commands/command-metadata.test.ts` and the test `help lists every command`                               |
| An import names its `.ts` extension and uses `import type` for a type. The code has no `enum`, no `namespace`, no `import … = require` and no parameter property. | `npm run typecheck`, with `allowImportingTsExtensions`, `verbatimModuleSyntax` and `erasableSyntaxOnly` in `tsconfig.json` |
| After each change of the configuration schema, `npm run config-schema` writes `config/schema.json` again.                                                         | the test `config: schema.json is current` in `src/command-line/commands/config.test.ts`                                    |
| On every recorded scenario, an operator path runs each side effect as often as the legacy path does, and in the same order.                                       | the tests `replay 13a` to `replay 13d` in `src/mastra/workflows/`                                                          |

## Place exclusions

A place with a violation today stays out of the checks its exclusion file names, whole. One JSON file per place under
`src/import-guard/place-exclusions/` names the place, the checks, the slice that ends it and the reason. The test
`place exclusions` refuses a file that names no mapped place or no slice, so an exclusion never names a single import.
The slice that ends a place deletes its file, and the reviewer holds this rule. A slice that ends one check of a place
removes that check and its reason sentence from the file. An excluded place sits in the `includes` of
`process-word-literals.grit` in `biome.json` as a line `!<place>/**`. When a slice ends check 12 of a place, it removes
that line. The test `plugin scopes match the map` holds this. This change only narrows an exclusion, so it needs no ADR.

A place whose exclusion file names check 8 also stays out of the folder cycle rule `check-8-folder-cycle`
([ADR_0004](docs/ADR/ADR_0004.md)).

## Frozen files

These are the frozen files of *Change a check*:

- the lint and import checks: `biome.json`, `.dependency-cruiser.mjs`, `code-patterns/*.grit`, `src/import-guard/**`
- the tool files: `tsconfig.json`, `knip.json`, `.markdownlint-cli2.yaml`, `vitest.config.ts`, the `scripts` block of
  `package.json`
- the plain-language check: `.vale.ini`, `vale-styles/**`
- the run's own checks: `config/notes.markdownlint.yaml`, `commit-check/commit-msg`
- the six structure tests, at their moved paths: `src/actor-prompts/skill-paths.test.ts`,
  `src/command-line/commands/command-metadata.test.ts`, `src/command-line/commands/completion.test.ts`,
  `src/mastra/studio-script.test.ts`, `src/adapters/settings-files/configuration-schema.test.ts`,
  `src/adapters/settings-files/profile-briefs.test.ts`
- `commit-guard/pre-commit`, which arrives in slice 14

## Change a check

Do not change a check, a check's scope or a frozen file in normal work. Fix the code instead. The reviewer holds this
rule.

Two cases allow a change to a check:

1. A new ADR in `docs/ADR/` decides it. The new ADR can replace an older one. Nobody edits an accepted ADR to justify
   a change.
2. A new module joins the pipeline or the engine core, and the change adds its place to the map.

The same commit changes `AGENTS.md` or a file in `docs/ADR/`. The reviewer holds this rule until slice 14. From then
on, `commit-guard/pre-commit` refuses a commit that changes a frozen file without one of them.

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
