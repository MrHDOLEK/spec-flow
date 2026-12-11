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
folder and the places of its *Imports* cell. It refuses any other import into a package, a folder of today or an entry
file. Checks 3, 4 and 9 narrow the *Imports* cells further.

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

List C. The command line imports:

- libraries and machine upkeep
- engine `api` and `dsl`, and only the types of engine `runtime`
- process `api` and `dsl`
- adapters and bridges, from `start-up` only and only through `import()`

The start-up also names an adapter type or a bridge type in a type alias, such as
`type RunConfiguration = import('…').RunConfiguration`. dependency-cruiser does not see a type alias, so the reviewer
holds this form. Check 2 sees and refuses a parameter annotation such as `(x: import('…').T)`.

An import into a package from outside it names the package by its `#` name. The `imports` field of `package.json`
maps each name to an `index.ts`:

| Name                           | File                                       |
| ------------------------------ | ------------------------------------------ |
| `#lib/<concept>`               | `src/lib/<concept>/index.ts`               |
| `#engine/<layer>`              | `src/core/process-engine/<layer>/index.ts` |
| `#processes/<process>/<layer>` | `src/processes/<process>/<layer>/index.ts` |
| `#machine-upkeep/<service>`    | `src/machine-upkeep/<service>/index.ts`    |
| `#adapters/<adapter>`          | `src/adapters/<adapter>/index.ts`          |
| `#adapters/<adapter>/<layer>`  | `src/adapters/<adapter>/<layer>/index.ts`  |
| `#bridges/<bridge>`            | `src/bridges/<bridge>/index.ts`            |
| `#command-line/<part>`         | `src/command-line/<part>/index.ts`         |

These rules hold the names:

- A name that ends in `.fixture.ts`, `.contract.ts` or `.port.ts` names that file, such as
  `#engine/io/documents.contract.ts`. Check 4 still decides which of these files a place can import.
- The field lists an ending only for a package whose file of that ending another place imports. knip refuses an
  entry that no import uses.
- An import inside one package stays relative, such as `../values/index.ts` inside the engine. The reviewer holds
  this rule and the use of the `#` names.
- `tsconfig.json` repeats the field as `paths`, because the bundler of `mastra dev` reads only `paths`. If the
  bundler cannot resolve a name, `npm run studio:smoke` fails.
- `SUBPATH_NAMES` in the map lists the first part of each name. Check 14 reads it.
- The test `subpath names match in every list` holds that the field, `paths` and `SUBPATH_NAMES` name the same `#`
  names with the same targets.
- dependency-cruiser refuses an import that it cannot resolve, in any file under `src/`, `bin/` or `scripts/`. The
  rule `check-4-unresolved-import` holds this. So a `#` name with `..` fails the lint, although the type check
  accepts it.

Places outside the seven packages:

- `src/import-guard/`, `src/extension-scenarios/` and `src/run-continuity/`
- the entry files `src/cli.ts` and `src/mastra/index.ts`, and the test files at the top of `src/`
- `scripts/` and `bin/`
- the folders of today `src/machine-setup/`, `src/flow-record/` and `src/worktrees/`
- `src/mastra/`, which holds only the entry file `index.ts` and its tests

`src/run-continuity/` holds the test `stored names`, the owner's open rows and the recorded traces. It also holds
the whole-run fixtures and tests, such as `vault-scene.fixture.ts` and `run-engine.test.ts`. They stay here because
their literals hold many process words, and check 12 refuses these words in a process outside its `values` layer.
The tests of the start-up roots that use these fixtures live here too, such as `run-server.root.test.ts`.

These tests must prove the real wiring. So `src/run-continuity/` imports the `index.ts` of
`src/command-line/start-up` and of `src/command-line/run-server-routes`. Check 10 refuses any other import of
`src/command-line` from this place ([ADR_0005](docs/ADR/ADR_0005.md)).

No check refuses an import from a package into these outside places, so the reviewer holds these imports:

- `src/import-guard/`, `src/extension-scenarios/` and `src/run-continuity/`
- the test files at the top of `src/`
- `scripts/` and `bin/`

The command line has four parts:

- `src/command-line/commands` holds one file per command. `command-loaders.ts` and `command-table.ts` list the
  commands, and the help and the completion read that list.
  Two more files hold no command. `board-and-hook-ready.ts` makes the board and fills the project hook before
  `new` and `start`. `project-hook-round.ts` asks the owner the questions of the hook round, for these two and for
  `board`.
- `src/command-line/views` holds `EXIT`, the exit codes of the commands. It also holds `resultLines`, which turns
  the end of a run into the lines and the exit code of a command.
- `src/command-line/run-server-routes` holds the replies of the run server's own routes. It also holds
  `RemoteOwnerTerminal`, the human channel that these routes answer.
- `src/command-line/start-up` holds the roots. List C says what they import.

Four roots give the commands the parts of the user's configuration. Each root loads its adapters through `import()`:

- `user-settings.root.ts` loads, edits and checks the user's configuration file.
- `vault-notes.root.ts` builds the notes backend that the configuration names.
- `account-homes.root.ts` lists, adds and removes the account homes of the coding agent.
- `access-list.root.ts` builds the list of what one actor can use, for the command `access`.

`src/cli.ts` builds the install service `CliDeps.installMachine` on `src/machine-setup` and passes it to the command
`install`. No command imports `src/machine-setup`.

`src/machine-upkeep/leftover-processes` lists and stops the recorded child processes of dead runs. `src/cli.ts` wires it
into `install`. The root `leftoverProcesses` in `src/command-line/start-up/leftover-processes.root.ts` loads the
adapter `key-agent` through `import()`. The root reads the run store once the service finds a child of a dead run.
With no store file, the root reads nothing. With no side file beside the store, the root reads a copy in the temporary
folder. So the read adds no file to the state folder.

`wiringAdapters()` in `src/command-line/start-up/wiring-adapters.ts` loads every adapter and bridge that a run needs,
through `import()`. A process loads them once and passes them to `processFlowParts` and the process wiring.
`turnRunners` in `turn-runners.ts` picks a runner by the `runner` key of the profile.

Four adapters and one bridge hold the parts of a run's terminal and files:

- `prompt-files` reads the briefs and the references of an agent and builds its system prompt.
- `progress-log-file` writes, reads and follows the progress log of a run.
- `context-windows-file` keeps the context window of each model in a file.
- `call-target-facts` collects the facts of this computer that the call rules judge, such as the commit rules.
- The bridge `terminal-view` holds the terminal view, its status line and the line and view channels.

`runRouteTable` in `src/command-line/start-up/run-server.root.ts` is the one list of the run server's routes. The bridge
`workflow-host` builds its allow list and its token guard from that list. The root also passes the subject form of the
spec flow, which the definition names with `subjectForm`. `agent-tool-server.root.ts` passes the spec flow's
`AgentOperations` to the bridge `agent-tool-server`.

`src/command-line/start-up/keyed-parts.ts` maps the keys of the spec flow's context sources and post actions to the
parts of the adapter `spec-kit-files`. It loads the adapter through `import()`. `explain.root.ts` builds the lines of
the command `explain` and passes each line through the redactor.

`src/command-line/start-up` holds the objects of one process:

- `processObjects()` builds `ProcessObjects`. It holds the one `ExecutionRegistry` of the process, the clock and the
  folder locks, which are `EngineConfig.locks`.
- `runClaims` in `run-claims.ts` builds the run claims on these objects. `claimExecution` of the engine's `api` claims
  through them.
- `hostedWorkflows` of the bridge `workflow-host` passes that registry to `ServedExecutions` of the engine's
  `runtime`, so the claims and the served executions share it.
- `ProcessObjects.load` registers a closer for each loaded part, and `close()` runs the closers in reverse.
- `process-signals.ts` holds `installHangup`, which hangs up the runs of the process on a hang-up signal.
  The commands `watch` and `attach` listen to the same signals, but only to stop their own view.

One run of the spec flow passes through these parts:

- The port `RunMachine` in `src/processes/spec-flow/io/run-machine.port.ts` names what a run needs from this computer,
  such as the launch policy, the child programs and the liveness rows.
- `LocalRunMachine` in `src/command-line/start-up/local-run-machine.ts` answers that port with the programs, timers and
  terminal hosts of this computer.
- `localRunHost` in `src/command-line/start-up/local-run-wiring.ts` builds the host that opens a local run.
- `openRun` in `src/processes/spec-flow/api/run-session.ts` claims the run, reads the spec and builds the engine.
  `beginRun` starts or resumes it, `driveRun` runs it to a step, and `endRun` saves its end and releases the claim.
- `RunControl` in `src/processes/spec-flow/operators/run-control.ts` holds the row of one open run and saves it. It also
  writes the note lines and asks the owner.

The owner desk is a model that answers the owner's plain lines during a run ([ADR_0011](docs/ADR/ADR_0011.md)). These
parts hold it:

- `RunControl.#ownerLine` routes each owner line. A `/` and a word of the command table run that command, and so does a
  line that is just `status` or `help`. Every other line goes to the desk.
- `OWNER_COMMANDS` in the spec flow's `values` (`owner-command-texts.ts`) is the command table. The spec flow's `api`
  exports it as `ownerCommandTable`, and the `/` menu of the view shows it.
- `OwnerDesk` in `src/processes/spec-flow/operators/owner-desk.ts` runs one desk turn at a time on `AgentTurn`.
- `deskTools` in `src/processes/spec-flow/api/desk-tools.ts` holds the operations of the desk. `desk-texts.ts` in the
  spec flow's `values` names them and holds the system prompt of the desk.
- The port `DeskParts` in `src/processes/spec-flow/io/desk-parts.port.ts` opens the runner and the profile of the desk.
  `RunWiring.desk` and `LocalWiring.desk` pass it to the run. They take the operations of `deskTools`, and the desk
  launch serves them.
- `desk-launch.ts` and `desk-launch-run.ts` in `src/command-line/start-up` answer the port from the configuration block
  `desk`. `desk-settings.ts` in the spec flow's `values` defines the block.
- `StderrRoute` in `src/command-line/start-up/stderr-route.ts` turns each other stderr write into a `log:` line while
  a view is open. `RunPrinters` in `run-printers.ts` gives it the printer of the run.
- `screenLines` in `src/command-line/views/screen-lines.ts` wraps the lines of a command with no view on a TTY.
- `CommandMenu` and `HintLine` in the bridge `terminal-view` show the `/` menu and the hint line.
- `SHOWN_KINDS` in the spec flow's `values` names the text that the view shows for a kind of progress line, such as
  `told, waiting:`. The command line passes it to the view option `shownKinds`.
- The engine's `HumanChannel` sends the view event kinds `done`, `pane-opened`, `side-turn` and `title` through
  `showDone`, `showPaneOpened`, `showSideTurn` and `showTitle`. Each kind is a stored name.

The engine value `StatePlaces` names the state folder, the run store and the trace file. `statePlaces` of the engine's
`values` joins them under a state root. `runStatePlaces` of the spec flow's `values` passes it the names `spec-run` and
`spec-run.db`. The state root is `xdgFolders(env, home).state`:

- The start-up calls `runStateOf` in `src/command-line/start-up/run-state.ts`, which reads the root from the
  environment.
- `src/run-continuity/sweep-refusal.ts`, `scripts/close-kill-sweep.ts` and `scripts/run-names-gate.ts` call
  `runStatePlaces` with the root themselves.

The spec flow keeps its run rows in the engine's `ExecutionStore`:

- `RunSnapshot` and `newSnapshot` live in the spec flow's `values`, and `RUN_STORAGE` in its `storage`.
- `RUN_STORAGE` names the table `spec_run_snapshots` and the codec of the row.
- `runStoreOf` in the spec flow's `dsl` opens this table through `executionStoreOf(specFlow, stores)`.
- `DatabaseExecutionStores` of the adapter `execution-store-database` serves the table. It redacts the whole row.
- `preparedStateFolder` of the same adapter makes the state folder open to its owner only.

Each process keeps its executions in its own table of the one store file:

- A definition names its table and its codec with `.state(storage)`. The spec flow passes `RUN_STORAGE` of its
  `storage`.
- `executionStoreOf(definition, stores)` of the engine's `api` opens the table of the definition. It refuses a
  definition with no table.
- The spec flow uses `spec_run_snapshots`.
- The test `two processes keep their tables` holds that each process reads and writes only its own table.

The command `spec-run run <process> <subject>` runs one execution of a process on a subject:

- `src/command-line/commands/run.ts` reads the two words and calls `CliDeps.runProcess`.
- The process table in `src/command-line/start-up/process-table.ts` lists one loader per process. Each loader
  takes the environment and the redactor of the run. It brings in the `api` of its process through `import()`. It
  calls the entry function of the process with the parts that only this process needs.
- The table lists `research` only, so the coding process has no command row.
- `runProcess` in `src/command-line/start-up/process-run.root.ts` builds the `ProcessEntryParts` of the engine's
  `api` and calls the `ProcessEntry` of the process. An interrupt or a hang-up aborts the signal of the parts.

Two more processes and one adapter sit beside the spec flow:

- `src/processes/research` runs one researcher and a second model on a topic. `spec-run run research <topic>` runs
  it through `researchEntry` of its `api`.
- Research uses `research_snapshots` through `RESEARCH_STORAGE` of its `storage`.
- `src/processes/coding` runs a coder, the test command and a reviewer on a task, through `codingEntry` of its `dsl`.
  It has no command row. It uses `coding_snapshots` through `CODING_STORAGE` of its `storage`.
- The adapter `src/adapters/test-command` answers the port `TestCommand` of the coding process's `io` with
  `ProgramTestCommand`. It runs the test command in a folder and returns passed, or failed with the last lines of the
  output. The command gets only the environment names of its allow list, never the vault key. At its deadline, 30
  minutes by default, or on an abort, the adapter stops the command and returns failed.

`researchRow` in `src/command-line/start-up/research.root.ts` launches the real agent runners of a research:

- `researchLaunch` in `research-launch.ts` builds the launch policy, the two profiles, the runner check and the
  research place of one research.
- `RESEARCH_SETTINGS` in research's `values` holds the configuration block `research`, with the profiles
  `researcher` and `secondModel`. Each holds `runner`, `account`, and optional `model` and `effort`, as an actor's
  profile does. The research definition lists the block with `settings`, and `config/defaults.yaml` holds its defaults.
- `researchProfile` in `research-launch.ts` builds each profile from its block. Research fixes the tools, the rules and
  the sandbox places of each profile. Each profile takes the machine setting `sandbox.kind`
  ([ADR_0006](docs/ADR/ADR_0006.md)).
- `ResearchLaunchRun` in `research-launch-run.ts` answers `CodingAgentRun` and `ModelAgentRun`, the run ports of the
  adapters `coding-agent` and `model-agent`, as `LocalRunMachine` does for the spec flow.
- `turnRunners` runs each research profile on `CodingAgentRunner` or `mastraTurnRunner`, by its `runner` key. By
  default, the researcher runs on `CodingAgentRunner` and the second model on `mastraTurnRunner`.
- `RESEARCH_ROLES` and `MODEL_RUNNER` in research's `values` name the roles and the runner that needs a model.
  `BROWSING_ROLE` names the role that browses on that runner. The research start-up takes them through research's `api`.
- `launchPlanner` in `launch-planner.ts` takes the definition, the system prompt and the browser profile folder of a
  process. The spec flow keeps its default. Research passes its definition, `researchSystemPrompt` of its `values` and
  no profile folder.
- The tool server of each turn serves the research tools `write_report` and `append_mark` under the server name
  `spec-run`.
- The research place is a scratch git worktree under the scratch root, because the model agent works only in a
  worktree apart from its main checkout. The runner check makes it after the checks of the runners pass.

Research holds these rules:

- The research host answers `defer` for a read, so the launch's own rules judge it: the read places `{worktree}` and
  `{tmp}` and the `ask` rules of the configuration. The research rule refuses a write and a shell call, passes an
  agent tool, and lists no read.
- The researcher on `mastra-agent` browses the whole public web in Chromium, through the server `browser` of the
  adapter `agent-browser` and the host entry `*`. Only research uses `*` to browse, and an actor's `browser.hosts`
  refuses it. ADR_0005, *The researcher's browser*, holds the rules of this browser.
- The research runner check asks the coding agent's CLI check and the model agent's package check only for a runner
  that a profile uses.
- The research runner check refuses before any row or turn in these cases. The texts live in research's `values`.
  - A profile names an account that `accounts` does not list.
  - A profile on `mastra-agent` names no model, or a model whose provider the model agent does not know.
  - A profile on `claude-code` names a model in the form `provider/model`, which the CLI does not take.
  - The environment holds no provider key of that model. `providerKeyNames` of the adapter `model-agent` names the
    keys, such as `ANTHROPIC_API_KEY`. If the start-up passes a stand-in model, the check skips the model and the key.
  - The researcher browses, and its browser does not start. `browserStarts` of the adapter `agent-browser` starts it
    once. A stand-in from the start-up replaces that start.
- A failed check turn suspends the research with the stop `check-failed`. The row keeps its report, and the next
  `spec-run run research <topic>` resumes at the check step.
- Research reads its launch's hold the way `SpecRunEngine` does. The `held` check of `RoutedSteps` and the end of each
  turn ask `ResearchRunners.held()`. A hold, such as a permission question nobody answers, ends the research
  `suspended` with the hold's stop and detail.
- The research start-up drops every `GIT_*` variable before it makes the place with git, and checks the topic before
  it loads the configuration.

The bridge `trace-export` sends `LivenessRow` of the engine's `io`, the heartbeat row. Each caller of `workflowCollector`
passes `collectedWorkflow` of the bridge `workflow-host` as the source of the rows.

The bridge `workflow-host` builds the step graph of the workflow `specRun` from host steps, with `planWorkflow` in
`src/bridges/workflow-host/plan-workflow.ts`. A bridge imports no process, so `specRunWorkflows` in
`src/command-line/start-up/spec-run-workflow.ts` passes it `physicalPlan(specFlow)` and the step table
`SPEC_RUN_STEPS`. The engine type `HostedStepTable` names the request schema, the steps that the table drives and the
subject of a request. The test `specRun shape` compares the built graph with the stored shape.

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
`agent-runner.fixture.ts` runs it. `CodingAgentRunner` runs it over the stub CLI, and `mastraTurnRunner` over a
stand-in model, each with the one launch body that production uses. For these two runners, the call cases run once more
over a host that defers each call, as the host of `SpecRunEngine` does. The runner's own rules then judge the call
and ask the owner once. `CodingAgentRunner` takes the skills and the launch level of its options from the request. A fresh
request starts a new session.

`MastraAgentHost.localSandbox` and `ResearchChoices.localSandbox` take a stand-in sandbox, such as `unisolatedSandbox` of
the adapter `model-agent`. Only tests pass them. So under the sandbox kind `local`, production always builds the real
sandbox with `localAgentSandbox`, which refuses a machine with no seatbelt and no bubblewrap. Under the kind `host`,
production builds `hostAgentSandbox`, which runs with no OS sandbox and keeps the write denies
([ADR_0006](docs/ADR/ADR_0006.md)). No check refuses a production import of a fixture, so the reviewer holds this rule.

The engine's `values` layer holds the one hand-off mark `handOffMarkOf` and the one refusal text `callRefusalText`.
Check 11 refuses a runner word such as `claude`, `mastra` or `mcp` in an engine name, and no place exclusion skips the
engine. So `AgentProfile` names its members `name`, `lane` and `toolServers`.
`ActorProfile` in the spec flow's `values` keeps the configuration keys `actor`, `slice` and `mcpServers`, and
`agentProfileOf` maps it to `AgentProfile`. The adapter `settings-files` returns `ActorProfile` from `actorProfile`
and `AgentProfile` from `agentProfile`.
An actor's `sandbox.domains` takes `*` for `WebFetch` only. `WebFetch` then reaches every public web host except the
git hosts, and the shell ignores `*` ([ADR_0010](docs/ADR/ADR_0010.md)).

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

`SpecRunEngine` in `src/processes/spec-flow/operators/spec-run-engine.ts` runs on these operators. Its `runUntil`
runs on `RoutedSteps`, and each actor's turns run on `DecidedLoop`. The test `replay 13a` replays each scenario. It
compares the trace with the trace that the old loops recorded. The gzip file
`src/run-continuity/operator-traces.json.gz` maps each scenario name to its recorded trace. A trace holds these kinds:

- the launches, the questions shown to the owner and the saved rows
- the end of each call and the worktree calls
- the record's acts, card moves and decisions
- the final notes and the final spec
- one combined trail of the launches, questions, saves, ends, worktree calls, acts, cards and decisions, in the order
  they happened

The shadow log lists each trace line that differs from the recorded trace. It also lists an operator that the replay
did not run, and an operator that the recording ran. It must stay empty.

Nobody rewrites a recorded trace. When the form of a line changes, `recordedTraces` in
`src/run-continuity/operator-replay.fixture.ts` maps the old form to the new form. The reviewer holds this rule. A
new scenario has no recorded trace, so it belongs in another test.

The engine's `operators` layer also holds the three operators of a turn:

- `AgentTurn` in `operators/agent-turn` opens a turn, starts its `AgentRunner` and shuts the turn. Then it asks the
  follow-up whether to run another turn. An away answer of `askHuman` runs the binding's away part and aborts the turn.
- `SecondOpinion` keeps the findings of an ended turn. When a fresh turn is due, it asks for one.
- `TaskStep` runs its work parts in order until one ends the step.

In `SpecRunEngine`, each launch runs on `AgentTurn`, each critic on `SecondOpinion`, and each entry of a step on
`TaskStep`. `CodingAgentRunner` and `mastraTurnRunner` run the launch with the `TurnHost` and the abort signal. The
launch asks `TurnHost.decideCall` about each call first. The host of `SpecRunEngine` answers `defer`, so the launch's
own call rules judge the call. An interrupt on the signal ends the turn `interrupted`. Any other abort ends
it `aborted`, unless a suspension holds the run.
The test `replay 13b` compares each replay with its recorded trace, as `replay 13a` does.

`ResearchSteps` in `src/processes/research/operators/research-steps.ts` runs a research on the same operators. Its
route runs on `RoutedSteps`, the researcher's turn on `AgentTurn` and the check on `SecondOpinion`. Its host judges
each call with the research rules and never answers `defer`.

The engine's `operators` layer also holds `ParallelSteps`. It asks its lead for the branches and runs them at once, at
most as many as the lead's concurrency. It joins their results in item order after the last branch ends. A lead that
ends runs no branch. After a branch throws, it starts no new branch.

In `SpecRunEngine`, the slices that `runUntil` runs itself run on `ParallelSteps`. A developer round of the workflow
host runs its slices in its own `foreach` step (`src/bridges/workflow-host/plan-workflow.ts`). The test `replay 13c`
compares the slice scenarios with their recorded traces.

The engine's `operators` layer also holds `HumanGate`. It asks a human. An answer passes the gate. An away human
holds it: the binding writes the stop's row and line, then ends the step with the held stop. A gate that asks nobody
holds at once, and the human answers at the resume.

In `SpecRunEngine`, each forced suspend that waits on a human runs on `HumanGate`. These are the questions, the
permission prompts and the owner's words, in a turn and at the resume. They also include the hand-off question, the
loop limit and the agent count. The final review, the paused rows, leaving auto and the post-mortem actions join them.
The other stops stay outside the gate, such as a foreign line, `blocks`, `close-stopped` and the stops of a launch.
The test `replay 13d` compares the gate scenarios with their recorded traces. Each binding names its gate, and each
gate scenario lists the names that it passes. `replay 13d` fails on a listed name that the replay does not pass.

The engine's `io` layer also holds the port `LiveExecutions`. It lists the keys of the executions that are not over.
`liveExecutionsOver` of the engine's `api` binds it to `ExecutionStatus.live()` of the engine's `runtime`.
`src/command-line/start-up/live-executions.ts` calls it over the run store and the run claims. Machine upkeep reads
the live executions only through this port. The command `config check` takes its held runs from this port too, and
reads the notes backend of each from the latest row of its key.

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

The map holds 23 libraries, and all of them exist in `src/lib/`. Each library holds one concept. The reviewer holds this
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
| `xdg-folders`       | yes  | in `src/lib/`: `xdgFolders(env, home)` gives the configuration, state, cache and data roots. An empty variable gives the default, and a relative one counts as unset                                 |
| `command-contract`  | no   | in `src/lib/`                                                                                                                                                                                        |
| `command-help`      | no   | in `src/lib/`                                                                                                                                                                                        |
| `scope-registry`    | no   | in `src/lib/`                                                                                                                                                                                        |
| `deadline-waits`    | no   | in `src/lib/`. It withdraws a wait through the `AbortSignal` of `Clock.after`                                                                                                                        |
| `resource-scope`    | no   | in `src/lib/`                                                                                                                                                                                        |
| `child-environment` | no   | in `src/lib/`                                                                                                                                                                                        |
| `install-root`      | no   | in `src/lib/`                                                                                                                                                                                        |
| `clock`             | no   | in `src/lib/`: the port `Clock` with `now()` and `after(ms, signal?)`, and `ManualClock.openWaits()`, the stand-in's count of open waits                                                             |
| `spawned-programs`  | no   | in `src/lib/`: the port `SpawnedPrograms`, `programGroups()`, `alive(pid)`, `startedAt(pid)` and `sameStart(first, second)`                                                                          |
| `git-commands`      | no   | in `src/lib/`: the port `GitCommands` with `run(args, place?)`, and `SpawnedGit` on `spawned-programs`                                                                                               |
| `folder-lock`       | no   | in `src/lib/`: the port `Locks` with `tryTake(name, policy, token)`, `release(name, token)` and `hold(name, policy, token, work)`, held by the test `locks contract`. Its caller passes `alive(pid)` |
| `text-files`        | no   | in `src/lib/`: the port `TextFiles` with `read(path)` and `write(path, text)`, and `NodeTextFiles`                                                                                                   |

`ManualClock.advance` lets continuations run only through promise steps between two waits. A continuation that waits
on real I/O, `setImmediate` or `setTimeout` between waits needs a test that advances one step at a time.
`Clock.after(Infinity)` never settles and holds no timer. `SystemClock` measures with the wall clock, so a step back of
X ms delays every pending wait by X ms.

Two libraries, two adapters or two bridges meet only by one of these declared edges (check 9):

- The bridge `workflow-host` imports the bridge `trace-export`.
- The adapter `notes-folder` imports the adapter `note-write-lock`.
- `git-commands` imports `spawned-programs`.
- `folder-lock`, `spawned-programs` and `deadline-waits` import `clock`.
- `command-help` imports `similar-names`.
- `secret-redaction` imports `regex-literal`.

## Rules and their checks

| #  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                  | Tool                   |
| -- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 1  | Every file under `src/` and `bin/` sits in a mapped place.                                                                                                                                                                                                                                                                                                                                                                            | dependency-cruiser     |
| 2  | A package imports only what *Places* allows. A folder of today with a legacy layer or an entry file imports none of these with a lower layer number. It also keeps its one-way pairs. The entry files and `src/machine-setup` have layer 1. `src/flow-record`, `src/worktrees` and the tests of `src/mastra` have no legacy layer.                                                                                                    | dependency-cruiser     |
| 3  | An engine, process or adapter layer imports no engine layer of a higher rank. A process layer also imports no higher process layer, and an adapter layer no higher layer of its own adapter. An engine or process layer imports only the libraries of its permit list.                                                                                                                                                                | dependency-cruiser     |
| 4  | An import into a package from outside it ends at an `index.ts`, a `.fixture.ts` or a `.contract.ts` file. An adapter can also import a `*.port.ts` file at the top of a machine upkeep service.                                                                                                                                                                                                                                       | dependency-cruiser     |
| 5  | A package uses only the npm packages of its row. `vitest` stays out of production files.                                                                                                                                                                                                                                                                                                                                              | dependency-cruiser     |
| 6  | The engine and a process use only `node:path` and `node:crypto` of the Node modules.                                                                                                                                                                                                                                                                                                                                                  | dependency-cruiser     |
| 7  | The engine, a process and a pure library take the clock, randomness, timers and the global `process` through a port. They never import `process` or `node:process`, not even with `import type`.                                                                                                                                                                                                                                      | Biome plugin, own test |
| 8  | No cycle between files, type-only imports left out. No cycle between folders of the seven packages, type-only imports counted.                                                                                                                                                                                                                                                                                                        | dependency-cruiser     |
| 9  | Two libraries, two adapters or two bridges meet only by a declared edge.                                                                                                                                                                                                                                                                                                                                                              | dependency-cruiser     |
| 10 | Only the two entry files import `src/command-line`. `src/run-continuity/` also imports the `index.ts` of `start-up` and of `run-server-routes`.                                                                                                                                                                                                                                                                                       | dependency-cruiser     |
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

Check 13 covers the seven packages. It sees an assignment, a `++`, a `--` and a `delete`. The target of the write
starts with `state`, `snapshot` or `execution`. The check skips a leading `this.`. It misses these forms:

- a target with another first name, such as `this.#control.snapshot…` or `run.control.snapshot…`
- a method that changes a list, such as `snapshot.writtenLines.push(…)`

The spec flow's `RunControl` (`src/processes/spec-flow/operators/run-control.ts`) changes its row only through
`RunControl.apply(event)`, which calls `ExecutionScope.apply`. `RunControl.snapshot` and `ExecutionScope.state` return
the engine type `DeepReadonly`. So the type check refuses the forms that check 13 misses, at any depth. The reviewer
holds a write through a cast.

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
| On every recorded scenario, the engine runs each side effect as often as its recorded legacy trace does, and in the same order.                                   | the tests `replay 13a` to `replay 13d` in `src/run-continuity/`                                                            |
| Nobody rewrites a recorded trace. `recordedTraces` maps the old form of a changed line. A new scenario belongs in another test.                                   | the reviewer                                                                                                               |

## Place exclusions

Every check covers every place. No place stays out of a check, and the test `no place exclusions` holds this.

The checks still read the folder `src/import-guard/place-exclusions/` through `placeExclusions()` in
`src/import-guard/place-exclusions.ts`. The folder does not exist, so the function returns an empty list. A new
exclusion file fails the test `no place exclusions`, so it needs a new ADR (*Change a check*).

## Frozen files

The frozen files are the files that *Change a check* protects. `commit-guard/frozen-files` lists them for the commit
guard, one path or pattern per line. Its line `package.json scripts` names only the `scripts` block of `package.json`.
The test `frozen list matches AGENTS.md` holds that this file and the list below name the same entries.

These are the frozen files:

- the lint and import checks: `biome.json`, `.dependency-cruiser.mjs`, `code-patterns/*.grit`, `src/import-guard/**`
- the tool files: `tsconfig.json`, `knip.json`, `.markdownlint-cli2.yaml`, `vitest.config.ts`, the `scripts` block of
  `package.json`
- the plain-language check: `.vale.ini`, `vale-styles/**`
- the run's own checks: `config/notes.markdownlint.yaml`, `commit-check/commit-msg`
- the six structure tests, at their moved paths: `src/adapters/prompt-files/skill-paths.test.ts`,
  `src/command-line/commands/command-metadata.test.ts`, `src/command-line/commands/completion.test.ts`,
  `src/mastra/studio-script.test.ts`, `src/adapters/settings-files/configuration-schema.test.ts`,
  `src/adapters/settings-files/profile-briefs.test.ts`
- the commit guard: `commit-guard/pre-commit` and `commit-guard/frozen-files`

## Change a check

Do not change a check, a check's scope or a frozen file in normal work. Fix the code instead. The reviewer holds this
rule.

Two cases allow a change to a check:

1. A new ADR in `docs/ADR/` decides it. The new ADR can replace an older one. Nobody edits an accepted ADR to justify
   a change.
2. A new module joins the pipeline or the engine core, and the change adds its place to the map.

[ADR_0005](docs/ADR/ADR_0005.md) is such an ADR. It decides how the legacy engine and the folders of today leave the
map and the frozen tests.

The same commit changes `AGENTS.md` or a file in `docs/ADR/`. `commit-guard/pre-commit` holds this rule:

1. It reads the staged file names with `git -c core.quotePath=false diff --cached --name-only --no-renames -z`. It
   splits them at each NUL byte, so a name with a newline is out of its scope.
2. If one of them is `AGENTS.md` or a file under `docs/ADR/`, it lets the commit pass.
3. When a staged name matches a line of `commit-guard/frozen-files`, it refuses the commit. For `package.json`, it
   compares the `scripts` block with the block in `HEAD`, and refuses only a different block.

The test `commit guard refuses a frozen file` holds the hook. The machine's git hook dispatcher runs it. Switch it on
once in each clone:

```bash
git config agents.repoHooks commit-guard
```

A clone without this setting runs no guard. Any change to `AGENTS.md` lets a frozen file pass. The reviewer checks
that this change or the ADR states the new rule.

## Commands

Run each command in the Nix shell of `shell.nix`, from the repository root:

```bash
nix-shell --run 'npm run lint'
nix-shell --run "npm test -- -t '<name>'"
nix-shell --run 'vale AGENTS.md README.md'
```

`docs/specs/README.md` holds the full verification command. GitHub runs the same commands on each pull request, as
*Checks on GitHub* in [README.md](README.md) lists. dependency-cruiser prints the warning
`missing-tsc-transpiler` on each run until TypeScript 7.1. It still exits 0 on a clean tree.
