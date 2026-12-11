<!-- markdownlint-disable-file MD013 -->

# SF-8 contract: run names and pane titles

Every agent of SF-8 reads this file first. It fixes the names, the texts and the behaviour that the three slices share. The key words MUST and MUST NOT are used as RFC 2119 defines them. Close deletes this file.

## Parts and owners

| Part                                                             | Slice | Place                                                                       |
| ---------------------------------------------------------------- | ----- | --------------------------------------------------------------------------- |
| `runNameOf`, `runTitle`, `paneTitle`, the texts                  | S1    | `src/processes/spec-flow/values/run-names.ts`, `owner-command-texts.ts`     |
| `paneRole`, `rowRole`, `storedKeyOf`                             | S1    | `src/processes/spec-flow/values/pane-roles.ts`                              |
| `RunSnapshot.runName?`                                           | S1    | `src/processes/spec-flow/values/run-snapshot.ts`                            |
| `RunPlace.rename`, `RunControl.rename`, the label in `#showStep` | S1    | `src/processes/spec-flow/operators/`                                        |
| `RunMachine.nameShown(text)`                                     | S1    | `src/processes/spec-flow/io/run-machine.port.ts`                            |
| `AgentShown.label`                                               | S1    | `src/processes/spec-flow/values/shown-places.ts`                            |
| `watch --title <role>` and the title poll                        | S1    | `src/command-line/commands/watch.ts`                                        |
| `ViewEvent` kind `title`, `HumanChannel.showTitle?`              | S2    | `src/core/process-engine/values/view-events.ts`, `io/human-channel.port.ts` |
| `ViewChannel.showTitle`, the `title` event in the views          | S2    | `src/bridges/terminal-view/`                                                |
| Keep and replay the title                                        | S2    | `src/command-line/run-server-routes/remote-owner.ts`                        |
| The gate stand-in                                                | S2    | `scripted-claude.fixture.ts`, `scripts/run-names-gate.ts`                   |
| `StepPlace.label`, `runNamed`, `runClosed`, the option `renames` | S3    | `src/adapters/terminal-panels/terminal-hosts.ts`                            |
| `LocalRunMachine.nameShown`, `runClosed` at the end              | S3    | `src/command-line/start-up/local-run-machine.ts`                            |
| `renames: viewShown`                                             | S3    | `src/command-line/start-up/process-wiring.root.ts:200`                      |

## Signatures

```ts
export const RUN_NAME_LIMIT = 40;
export const TITLE_SEPARATOR = ' · ';
export type RunNameCheck = { name: string } | { refusal: string };
export function runNameOf(words: string): RunNameCheck;
export function runTitle(specId: string, runName?: string): string;
export function paneTitle(role: string, specId: string, runName?: string): string;

export function paneRole(owner: string, session?: { role: string; noteActor: string }): string;
export function rowRole(row: { agentKey: string; stage: string; step: string; lane?: string }): string;
export function storedKeyOf(words: string): { key: string; rest: string } | undefined;

type RunPlace = { rename(words: string): Promise<string[]> };
interface RunMachine { nameShown(text: string): Promise<void> }
type AgentShown = StepShown & { readonly slice?: string; readonly label: string };

type ViewEvent = { kind: 'title'; text: string };
interface HumanChannel { showTitle?(text: string): void }

type StepPlace = { specId: string; actor: string; slice?: string; step: string; label?: string };
type TerminalHosts = { runNamed?(text: string): Promise<void>; runClosed?(): Promise<void> };
type TerminalHostsOptions = { renames?: boolean };
```

`runTitle` and `paneTitle` MUST be exported by the spec-flow `api`, because the watch reads only the `api`. `RunSnapshot` is already exported there.

## Texts

| Name             | Text                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `RENAME_USAGE`   | `/rename <words>: a name of 1 to 40 characters for this run`                                                   |
| The help line    | `/rename <words>: a name for this run, shown in the title of each pane`                                        |
| The current name | `run name: <name>`, or `run name: none`                                                                        |
| The reply        | `renamed: <run title>`                                                                                         |
| A refusal        | `name refused: <reason>`, then the usage                                                                       |
| The reasons      | `longer than 40 characters`, `empty`, `holds a control or format character`, `holds ·`, `holds a secret value` |

A refusal for a secret value MUST NOT repeat any part of the name.

A rename once the run is ending gets the one line `name refused: the run is ending`, with no usage. Rule R4 says when.

## Rules

### R1. The name rule

- `runNameOf` MUST trim the words at both ends.
- It MUST count code points, and take 1 to 40 of them.
- It MUST refuse any character of `\p{Cc}` or `\p{Cf}`, and the character `·`.

### R2. The titles

- `runTitle` gives `<ID>`, or `<ID> · <name>`.
- `paneTitle` gives the role, then `·`, then the run title: `<role> · <run title>`.

### R3. The roles

| Session                | Role                                                               |
| ---------------------- | ------------------------------------------------------------------ |
| An actor               | the actor name                                                     |
| A slice `S<n>`         | `developer <n>`                                                    |
| The critic of an actor | `critic of <actor>`                                                |
| The lens critics       | `critic of architect: scale`, `critic of architect: losing-option` |
| The close turn         | `close`                                                            |
| The post-mortem        | `post-mortem`                                                      |

The role MUST come from the stored session key, never from an index of `ParallelSteps`.

A row of the view holds no session key. A critic writes its progress lines under the stage of its actor, with no lane and the step `critique`. So `rowRole` MUST give `developer <n>` for a row with a lane, and `critic of <stage>` for a row with the step `critique`. Any other row gets the role of its agent key. The view cannot tell a lens critic from the critic of its actor.

`storedKeyOf` reads a role at the start of the words. It MUST try the lens forms before `critic of <actor>`. Any other start gives `undefined`.

### R4. `/rename` and `/tell`

- `ownerCommand` MUST send `/rename` to `RunPlace.rename` with the rest of the line. The row `rename` has `bare: 'never'`, so a bare `rename` goes to the desk.
- `RunControl.rename` with no words MUST reply the current name and the usage.
- A taken name MUST be stored with `fields-set` of `runName` and saved before the reply.
- A name that `redactor.redact` changes MUST be refused.
- After a stored name, `RunControl` MUST call `terminal.showTitle?(runTitle(...))` and chain `machine.nameShown(text)` on `#hostCalls`.
- At the end of its constructor, `RunControl` MUST always do the same with `runTitle(specId, runName)`, also with no stored name. So every local Herdr run with a view renames its run pane at the open (A1).
- `RunControl.rename` MUST refuse once `RunControl.release` has started or a hang-up has begun, and store nothing. `endRun` releases the claim and then holds the end view for 2 s, so a save there would hold no claim and could overwrite a resume by another process.
- A rename whose save ends after the release has started keeps its stored name, but sends no title.
- `#showTitle` MUST catch a failed host call at its own boundary. It writes one progress line `title not shown: <error>`, and `#hostCalls` stays usable for the next call.
- `/tell` MUST ask `storedKeyOf` first. With a key, the key is the first word and the rest is the words. Then `tell` runs as today.

### R5. The views

- `TerminalView` MUST pass the redacted text of a `title` event to `terminal.setTitle`.
- The line view MUST ignore a `title` event.
- `RemoteOwnerTerminal.showTitle` MUST keep the last text and emit the event. `follow` MUST replay the last title after the mode.
- A view that set a title MUST set an empty title at its close.

### R6. The watch

- `watch` takes `--title <role>`.
- At its start it MUST set `paneTitle(role, id, runName)`, or `runTitle(id, runName)` with no `--title`.
- Every `RUN_CHECK_MS` it MUST read the latest row and set the title again when `runName` changed. It MUST do this with or without `--until-end`.
- A failed row read MUST leave the title as it was and MUST NOT stop the watch.
- A row read MUST NOT start while the last one is pending, and no answer MUST set a title after the watch has ended.
- With `--until-end`, a failed status read MUST count as a check with no row, as SF-9 says. So the watch ends after 3 of them.

### R7. The panels

- `herdrPanel` and `rexPanel` MUST pass `--title <label>` before `--until-end` when `label` is set.
- The block labels `spec-run-<ID>[-<panel>]` MUST NOT change.

### R8. The Rex calls

- Every `rex` call MUST start with `--autostart=false`.
- The session value MUST be `REX_BLOCK`, else `REX_SESSION`, else none. `split`, `block ls` and `block close` pass it as `-s <value>`.
- `session inspect` and `session rename` pass it as the positional session. `session rename` MUST pass `--` before the label.

### R9. `runNamed`

- With `renames` off, `runNamed` MUST make no call.
- **Herdr:** with `HC_TERMINAL_ID` set, the hosts MUST list once per run with `herdr-app ls`. They MUST keep the space, the tab and the pane of that terminal, and `agentStarted` MUST take the same listing. They then call `herdr-app do pane.rename <json>`, with `JSON.stringify({ pane, name: text })` as the one argument. Without a pane from the listing they MUST make no `pane.rename` call, because Herdr renames the focused pane when `pane` is missing.
- **Rex:** inside Rex with a session value, the first `runNamed` MUST read the label with `rex --autostart=false session inspect <session> --json`. A label of the run title form counts as a leftover, and the hosts keep `""` instead. Then they call `rex --autostart=false session rename <session> -- <text>`. The text counts as the last label set as soon as the call starts.
- The run title form: `isSpecId` of spec-flow `values` takes the part of the label before the first `TITLE_SEPARATOR`.
- A failed call MUST give at most one warning per host per run, and MUST NOT throw.

### R10. `runClosed`

- `runClosed` MUST run its calls at most once per run.
- `runClosed` MUST wait for a `runNamed` call in flight no longer than the close bound. A rename that started counts as set, so `runClosed` still puts back after it.
- **Herdr:** if the run started a pane rename, `runClosed` calls `pane.rename` with `JSON.stringify({ pane, name: "" })`. It MUST name the key, because a missing name opens a dialog.
- **Rex:** if the run started a session rename, `runClosed` reads the label. It puts back the kept label only if the label still equals the last label set.
- The Herdr call and the Rex calls MUST run at the same time. The close bound is 3 s plus 1 s of grace for each call. So `runClosed` takes at most 12 s: the wait, the Rex read and the Rex rename in a row. This fits in the 25 s of a hang-up.
- `LocalRunMachine.release` MUST call it. `LocalRunMachine.endChildren` MUST call it beside its own steps.
- If the baseline or the first save of the open fails after `RunControl` is built, `openClaimed` MUST call `control.release()` before it throws, so `runClosed` puts the titles back.

## Scenarios

Each scenario names the test that derives from it.

- **GIVEN** a run of `SF-9` with no name **WHEN** the owner types `/rename fix login` **THEN** the row holds `runName: fix login`, the reply is `renamed: SF-9 · fix login`, and the terminal gets that title. Test: `owner rename: rename fix login stores runName and replies the new title`.
- **GIVEN** a run whose release has started, or a hang-up **WHEN** the owner types `/rename late name` **THEN** the reply is `name refused: the run is ending` and the row keeps its name. Test: `owner rename: a rename after the release has started or a hang-up has begun is refused, and the row keeps its name`.
- **GIVEN** a `nameShown` that throws **WHEN** the run opens and a step starts **THEN** one progress line reads `title not shown: <error>`, and the step still reaches the machine. Test: `owner rename: a failed host call of a title writes one progress line, and the next step still reaches the machine`.
- **GIVEN** a store whose save fails **WHEN** a start opens **THEN** the open throws, and `runClosed` runs once. Test: `owner rename: an open that fails after the run control is built releases the machine, so runClosed puts the titles back`.
- **GIVEN** a stored name **WHEN** the run suspends and resumes **THEN** the first title is `SF-9 · fix login`. Test: `owner rename: the first title after a suspend and a resume holds the run name`.
- **GIVEN** slice S2 at work **WHEN** the owner types `/tell developer 2 fix X` **THEN** only S2 gets `fix X`. Test: `tell roles: tell developer 2 reaches S2 only`.
- **GIVEN** a Herdr run with renames on **WHEN** the run opens and later an agent starts **THEN** `herdr-app ls` runs once, and the pane rename names the listed pane. Test: `host names: runNamed renames the pane that the one herdr-app ls lists for HC_TERMINAL_ID, and agentStarted lists no more`.
- **GIVEN** a Rex label `SF-7` **WHEN** run SF-8 renames and ends **THEN** it puts back `""`. Test: `host names: an earlier Rex label in the form of a run title is put back as the empty label`.
- **GIVEN** the run set `SF-8 · x` **WHEN** the label is `other` at the end **THEN** the run leaves `other`. Test: `host names: runClosed leaves a Rex label that another run or the owner set`.
- **GIVEN** a hang-up **WHEN** `endChildren` runs **THEN** `runClosed` runs once. Test: `host names wiring: a hang-up runs runClosed through endChildren`.
- **GIVEN** a run of `SF-9` with no stored name **WHEN** `RunControl` opens **THEN** the terminal gets the title `SF-9`, and `nameShown('SF-9')` runs. Test: `owner rename: the open sends the title SF-9 to the terminal and the machine with no name`.
- **GIVEN** run SF-7 set `SF-7` and run SF-8 then set `SF-8` in one session **WHEN** SF-8 ends first **THEN** SF-8 puts back `""`, and SF-7 leaves the server's label at its end. Test: `host names: when the second run ends first, the session shows the server label and the first run leaves it`.
- **GIVEN** a rename in flight that hangs **WHEN** `runClosed` runs **THEN** it waits at most the close bound and still puts back. Test: `host names: runClosed waits at most the close bound for a rename in flight, and puts back after a started rename`.
- **GIVEN** the name `fix "x" \ y` **WHEN** `runNamed` runs **THEN** `pane.rename` gets one JSON argument whose `name` reads back as that text. Test: `host names: a name with a quote and a backslash reaches pane.rename as one JSON string`.
- **GIVEN** a listing with no pane for `HC_TERMINAL_ID` **WHEN** `runNamed` runs **THEN** no `pane.rename` call runs. Test: `host names: a terminal with no listed pane gets no pane.rename`.
- **GIVEN** a failing `pane.rename` and `session rename` **WHEN** the run renames **THEN** one warning per host, and the run goes on to its next step (Done 17). Tests: `host names: a failed pane.rename or session rename warns once and ends no step` and `host names wiring: a failed rename ends no step of the run`.
- **GIVEN** the critic of the architect at work **WHEN** its run control writes its start line **THEN** each run view shows `critic of architect started`. Test: `view roles wiring: the run views name the critic of architect from the progress line that its run control writes`.
- **GIVEN** a row read that has not ended **WHEN** the next check of the watch is due **THEN** no read starts, and an answer after the end of the watch sets no title. Test: `watch title: no row read starts while the last one is pending, so a late answer sets no old title`.
- **GIVEN** a status read that fails **WHEN** `watch --until-end` checks 3 times **THEN** the watch ends. Test: `watch: --until-end ends after three checks whose run status read fails`.

## Lifecycle

Each row is one way a name leaves or changes.

| Way                                      | `runName` in the row            | Herdr run pane name                               | Rex session label                                                        |
| ---------------------------------------- | ------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------ |
| Normal end                               | Stays in the row                | Unnamed by `runClosed` from `release`             | Put back if still the run's                                              |
| Hang-up (Ctrl+C)                         | Stays, and `resume` reads it    | Unnamed by `runClosed` from `endChildren`         | Put back if still the run's                                              |
| Kill with no handler                     | Stays                           | Keeps the run title until the next run renames it | Keeps the run title. The next run in the session counts it as a leftover |
| A rename call lands after the close      | Stays                           | Keeps the run title until the next run renames it | Keeps the run title. The next run in the session counts it as a leftover |
| The open fails after the run control     | Not saved                       | Unnamed by `runClosed` from `release`             | Put back if still the run's                                              |
| A host call fails                        | Not touched                     | Unchanged, one warning per run                    | Unchanged, one warning per run. No put-back without a read               |
| A second `/rename`                       | Replaced                        | Renamed                                           | Renamed, and the last label set changes                                  |
| The owner renames by hand during the run | Not touched                     | Unnamed at the end (D1)                           | Left as the owner set it                                                 |
| A second run in the same Rex session     | Each row keeps its own          | Not shared                                        | See D4 of the architect's note                                           |
| A run under `serve`                      | Stored and replayed to `attach` | No call                                           | No call                                                                  |

The OSC title of each view:

| Way                            | Run pane and `attach`                          | Agent pane and side block                                        |
| ------------------------------ | ---------------------------------------------- | ---------------------------------------------------------------- |
| Normal end, hang-up            | The view sets an empty title at its close      | The watch sets an empty title at its close, then its pane closes |
| Kill with no handler           | The title stays until another program sets one | The pane closes with its watch                                   |
| A failed row read in the watch | Not touched                                    | The title stays as it was, and the watch goes on                 |
| A second `/rename`             | Set again                                      | Set again within two polls                                       |
