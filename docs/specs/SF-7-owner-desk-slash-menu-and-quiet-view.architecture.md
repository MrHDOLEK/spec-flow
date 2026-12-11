# SF-7 architecture — the owner desk, the / menu and the quiet view

The run gets one new part, the owner desk. It answers the owner's plain line or passes the whole line to one agent.
This file gives each file of the build one owner and lists what crosses between the slices. The decisions are in
[ADR_0011](../ADR/ADR_0011.md). The architect's note in the vault holds the reasons.

## The parts

| Part                  | Place                                                                             | Owns                                                                                                                                       | Never does                                                                          |
| --------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Routing and the queue | `RunControl.#ownerLine`, `src/processes/spec-flow/operators/run-control.ts`       | The way of each owner line, the queue while the desk opens or works, the 8 KiB bound, the drop at a stop                                   | Parse the words of a line that goes to the desk                                     |
| Command table         | `OWNER_COMMANDS` in `src/processes/spec-flow/values/owner-command-texts.ts`       | Each command's name, usage, description and `bare` cell, `alone` or `never`. `HELP_LINES` and the menu read it                             | Hold code                                                                           |
| `tellTo`              | `src/processes/spec-flow/operators/owner-commands.ts`                             | One forward of the owner's whole line to one target, or to its slices at work                                                              | Change the words                                                                    |
| `OwnerDesk`           | `src/processes/spec-flow/operators/owner-desk.ts`                                 | One desk turn at a time on `AgentTurn`, the host, the `forwarded` flag, the fallback, the turn cap, the last 3 exchanges, Esc              | Answer a request, write its own words into a note, enter `working()` or the run row |
| `deskTools`           | `src/processes/spec-flow/api/desk-tools.ts`                                       | The operations `reply`, `forward`, `status`, `note_section`, `spec_log` and `run_events`                                                   | Take text for `forward`                                                             |
| `desk` block          | `src/processes/spec-flow/values/desk-settings.ts`                                 | `on`, `runner`, `account`, `model`, `effort`, `stallMinutes`, `turnsPerRun`                                                                | nothing more                                                                        |
| `DeskParts`           | `src/processes/spec-flow/io/desk-parts.port.ts`                                   | The port the start-up answers. `open(print)` passes the run channel's `print` to the desk launch                                           | nothing more                                                                        |
| Desk launch           | `src/command-line/start-up/desk-launch.ts`, `desk-launch-run.ts`                  | The profile, the runner by `turnRunners`, the tool server, the `host` line printed once and logged once with no progress event             | Stop the run's ssh agents or remove its tmp folder                                  |
| Run events            | The tail in `RunControl.#progress`, read by `recentLines()`                       | The last 200 lines and 64 KiB of the open run's progress lines, of 4 kinds, with no `context:` lines                                       | Read the progress log file                                                          |
| Stderr route          | `src/command-line/start-up/stderr-route.ts`                                       | Each other stderr write while a view is open becomes one `log:` line, written through `RunPrinters`. spec-run's own lines show in the view | Touch stderr of a command with no view                                              |
| Command wrap          | `screenLines` in `src/command-line/views/screen-lines.ts`, called in `src/cli.ts` | A word wrap of `print` and `warn` on a TTY                                                                                                 | Wrap `completion` or a `--json` call                                                |
| Menu and hint         | `src/bridges/terminal-view/command-menu.ts`, `hint-line.ts`                       | The `/` menu, the hint text by state, Esc order                                                                                            | Know a process word                                                                 |
| Quiet look            | `src/bridges/terminal-view/**`                                                    | The lines of option A, the colours, the wrap, the done sign, the quiet pane                                                                | Cut a line with `...`, except the status line and the hint lines                    |

The desk launch runs under the run machine's context limit and trace (`desk-launch-run.ts:111-117`). At the limit,
its hand-off guard ends the desk turn. Each desk span nests under the current phase span at the start of the turn.

## The owners

The build runs in three phases. In each phase each file has one owner.

1. **The orchestrator first, task 1.** One commit with the contract below, `docs/ADR/ADR_0011.md`, the status lines of
   ADR_0007 and ADR_0008, and `AGENTS.md`. The full verification passes at that commit.
2. **Three slices at once**, one agent each.
3. **The orchestrator last, task 16.**
4. **The developer, task 17**, after the owner's gate rows 16 and 17 at the final review, before close. It removes the
   gate tools.

Task 1 touches these files:

- `src/core/process-engine/values/view-events.ts`: the kinds `done`, `pane-opened` and `side-turn`
- `src/core/process-engine/io/human-channel.port.ts`: `showDone?`, `showPaneOpened?` and `showSideTurn?`
- `src/run-continuity/serialized-keys.test.ts`: the three kinds
- `src/processes/spec-flow/io/run-machine.port.ts`: `stepShown` returns `Promise<boolean>`, and each implementer
  returns `false`
- `src/processes/spec-flow/io/desk-parts.port.ts` with `DeskParts.open(print)`, `io/index.ts` and `api/index.ts`
- `src/processes/spec-flow/api/run-session.ts`: the member `RunWiring.desk?`, with no behaviour
- `src/processes/spec-flow/values/desk-settings.ts`: the block `DESK_SETTINGS`, its schema and its descriptions
- `src/processes/spec-flow/values/desk-texts.ts`: `DESK_KEY`, `deskSystemPrompt`, and the names and schemas of the 6
  desk operations
- `src/processes/spec-flow/values/owner-command-texts.ts`: the type `OwnerCommandRow` with
  `bare: 'alone' | 'never'`, and `OWNER_COMMANDS` with today's three rows: `status` and `help` `alone`, `tell` `never`
- `src/bridges/terminal-view/terminal-view.ts` and `index.ts`: the type `MenuCommand` and the options `commands`,
  `replyKey`, `whoText`, `opened`, `closed` and `noColor`, with no behaviour

The slices:

| Slice              | Tasks   | Files it owns                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| desk               | 2 to 7  | `src/processes/spec-flow/**`. `src/run-continuity/` files `owner-lines.test.ts`, `owner-desk.test.ts`, `desk-prompt-answers.test.ts`, `stored-names.test.ts`, `vault-scene.fixture.ts`, `told-words.test.ts`, `run-server.root.test.ts`. `src/adapters/settings-files/configuration-schema.ts`. `config/defaults.yaml`, `config/schema.json` |
| wiring             | 8 to 13 | `src/command-line/**` without `commands/e3-command-and-screen.scenario.test.ts`. `src/cli.ts`. `src/adapters/progress-log-file/**`, `src/adapters/terminal-panels/**`. `src/adapters/coding-agent/scripted-claude.fixture.ts` and its test. `scripts/desk-gate.ts`                                                                           |
| view               | 14, 15  | `src/bridges/terminal-view/**`. `src/command-line/commands/e3-command-and-screen.scenario.test.ts`, `src/cli-terminal.test.ts`, `src/run-continuity/owner-prompts.test.ts`                                                                                                                                                                   |
| orchestrator, last | 16, 17  | `src/run-continuity/whole-run-desk.test.ts`, `docs/**`, `AGENTS.md`, `README.md`, and any file no slice names                                                                                                                                                                                                                                |

How the slices prove their rows without each other:

- desk tests `OwnerDesk` with a stand-in `DeskParts` that holds `ScriptedRunner` (`agent-runner.fixture.ts`).
- wiring tests the desk launch with a stand-in runner and the view hooks with a stand-in view.
- view tests the menu, the look and the wrap with today's `TerminalView` test parts at 60 and 120 columns.
- wiring builds the desk launch on the block, the texts and the operation schemas of task 1. desk fills in their
  defaults and behaviour.
- A file that two slices must change goes to the orchestrator, who changes it in task 16 after both slices end.
- desk changes only the help-line pin of `run-server.root.test.ts` (`:699`). wiring adds no test to that file.

## What crosses

1. An owner line reaches `RunControl.#ownerLine` from the view, the line channel or `attach`.
2. `RunControl` runs a command for a line that starts with `/` and a word of the table, or for a line that is just a
   word whose `bare` cell is `alone`: `status` or `help`. It hands any other line to `OwnerDesk`, such as
   `tell developer x` or `status of the developer?`. This is the owner's Q1 b of 2026-12-10: "5 tak": only a line that
   is just `status` or just `help` runs without `/`. `tell` and `rename` need `/`.
3. `OwnerDesk` runs `AgentTurn` with the runner and the profile of `DeskParts`, and with the operations of `deskTools`.
4. The start-up answers `DeskParts` from the `desk` block through `LocalWiring.desk` and `RunWiring.desk`.
5. `forward` calls `tellTo`, which calls `NoteInbox.tell` with the owner's whole line.
6. `RunControl` calls `showSideTurn`, `showDone` and `showPaneOpened` on each channel. `ViewChannel` and
   `RemoteOwnerTerminal` turn them into view events. `RemoteOwnerTerminal` keeps the last `side-turn`, the open
   `pane-opened` set and the done agents with their times. It replays them in `follow()`, each `done` only under 60
   seconds old.
7. `runTerminal` and `fullExecutionView` pass the command table as `commands`, the role text as `whoText`, and the
   stderr route's open and close as `opened` and `closed`.
8. `RunPrinters` in `src/command-line/start-up/run-printers.ts` keeps the printer that `progress(specId)` made for each
   spec, also under `serve`. The stderr route and the desk launch write `logged` lines through it. The desk's `host`
   line also goes to the run channel's `print`, so `attach` shows it as a line and makes no row.
9. spec-run's own stderr lines go through `StderrRoute.own(line)` and show in the view. The route logs only the other
   writes, as `log:` lines of stage `view`.

## The life of an owner line

An owner line that is not a command leaves the run in one of these ways. Nothing is stored, so each way ends in this
process.

| Way             | When                                                                        | What happens                                                                                                                                                       | Who sees it                      |
| --------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Reply           | The desk calls `reply`, or ends with text and no tool                       | The text shows under `◆ desk`, through the redactor                                                                                                                | The owner                        |
| Forward         | The desk calls `forward(target)` once                                       | `owner told: <the whole line>` in the target's note, or in each slice at work                                                                                      | The agent, at its next tool call |
| Refused forward | A second `forward`, a target with a space, or an unknown or finished target | The refusal goes back to the model, and no note gets a line                                                                                                        | The model                        |
| No-desk rule    | `desk.on: false`, a desk that did not open, or the cap of this process      | The one working actor gets the whole line, also `tell developer x` without `/`, else `nameTheTold`, which names `/tell`. A `/` line gets the unknown-command reply | The owner, and one agent         |
| Fallback        | The turn fails or stalls before a forward                                   | The no-desk rule, once                                                                                                                                             | The owner, and one agent         |
| Stopped         | Esc on the desk                                                             | `desk stopped`, and no fallback                                                                                                                                    | The owner                        |
| Queue full      | 5 lines already wait for the desk                                           | `not sent: 5 lines wait for the desk`                                                                                                                              | The owner                        |
| Too long        | Over 8 KiB                                                                  | `not sent: the line is over 8 KiB`                                                                                                                                 | The owner                        |
| Dropped         | A suspend, a hang-up or the end of the run with lines in the queue          | The open turn aborts. `not sent: <n> lines, the run stopped`                                                                                                       | The owner                        |
