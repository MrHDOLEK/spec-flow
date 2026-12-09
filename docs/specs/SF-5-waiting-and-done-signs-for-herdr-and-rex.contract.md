# SF-5 contract — the run's state on the terminal

The run reports one program state to the terminal view. pi-tui writes it as OSC 7501 to a terminal that answers the
query. The decisions are in [ADR_0008](../ADR/ADR_0008.md).

The key words MUST, MUST NOT, SHOULD and MAY are used as RFC 2119 defines them.

## The surface

| Part                       | Where                                               | Shape                                                                                                     |
| -------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ProgramState`             | `src/core/process-engine/values/program-state.ts`   | `{ state: 'working' \| 'blocked' \| 'done' \| 'error'; kind?: 'question' \| 'permission'; text: string }` |
| `HumanChannel.showState?`  | `src/core/process-engine/io/human-channel.port.ts`  | `(state: ProgramState) => void`                                                                           |
| `ExecutionView.showState?` | `src/core/process-engine/io/execution-view.port.ts` | `(state: ProgramState) => void`                                                                           |
| `programStateOf`           | `src/processes/spec-flow/rules/program-state.ts`    | pure fold of the open prompts, the working launches, the finish mark and the result                       |
| `StatusSigns`              | `src/processes/spec-flow/operators/status-signs.ts` | keeps the items, calls `terminal.showState?` on each change                                               |

## Requirements

1. The run MUST send a state only through `HumanChannel.showState`. No code MUST write OSC 7501 bytes itself.
2. A channel without `showState` MUST get no state. The line channel, `RemoteOwnerTerminal` and the replay stand-in
   MUST NOT implement it.
3. `ViewChannel.showState` MUST do nothing after `close()`, and MUST NOT build a new view.
4. `TerminalView.showState` MUST pass `text` through the redactor before pi-tui gets it, and MUST pass `app` from its
   options.
5. `programStateOf` MUST return `blocked` while a prompt waits, with `kind` of the first waiting prompt: `question` for
   a question or the owner's words, `permission` for a permission. A permission's text MUST name the tool only, never
   the input of the call.
6. With no prompt waiting, it MUST return `working` while a launch works.
7. With nothing waiting and nothing working, it MUST return `done` when the last event was a finish, else `working`.
8. A finish is an actor's hand-on, a slice's end, or the end of close or the post-mortem. A launch end alone MUST NOT
   be a finish. The hand-on's finish MUST come after its gates pass: final review, leaving auto and paused rows.
9. After the run's result, the state MUST be the end state, and no later event MUST change it:
   - `success` and `continue` → `done`
   - `suspended` → `blocked`, `kind: 'question'`, with the stop
   - `failed` → `error`, with the reason
   - `refused` → no end state
10. A hang-up MUST give no end state.
11. After the end state, the run MUST wait 2 s on its `Clock` before the view closes, and only when the channel has
    `showState`. The run MUST release its claim before the wait.
12. `StatusSigns` MUST send a state only when it differs from the last one sent.
13. The state MUST NOT be written to the run snapshot.

## Scenarios

Each scenario is a test named `state signs: <scenario>`.

- **a question reports blocked question** — GIVEN a run on a channel with `showState`, WHEN the analyst asks one
  question, THEN the channel gets `blocked`, kind `question`, text `<ID> analyst: 1 question`.
- **a permission prompt reports blocked permission** — GIVEN a run, WHEN the developer's Bash call asks, THEN the
  channel gets `blocked`, kind `permission`, text `<ID> developer: Bash`, with no input of the call.
- **the final review, a loop limit and the agent count report blocked question** — GIVEN each gate, WHEN it asks,
  THEN the channel gets `blocked`, kind `question`.
- **an actor's hand-on reports done** — GIVEN the analyst's last launch ended, WHEN `#handOn` runs, THEN the channel
  gets `done`, and `working` when the researcher's launch starts.
- **a gate of the hand-on asks with no done before it** — GIVEN qa's final-review body written, WHEN its hand-on asks
  the final review, THEN the channel gets `blocked` with no `done` before it, and `done` after the answer.
- **the pane stays working between the launches of one step** — GIVEN the analyst's work launch ended, WHEN its
  critic has not started yet, THEN the channel's last state is `working`.
- **a waiting slice keeps blocked while another ends** — GIVEN two slices, one waiting on a permission, WHEN the other
  ends, THEN the state stays `blocked`.
- **the most urgent state wins** — GIVEN a prompt, a working launch and a finish, THEN the fold gives `blocked`; with
  no prompt, `working`; with neither, `done`.
- **each run result maps to its end state** — GIVEN each `EngineResult` status, THEN the end state follows
  requirement 9.
- **a suspension reports blocked and a resume reports working** — GIVEN an unanswered permission that times out, THEN
  the end state is `blocked`; WHEN the run resumes, THEN the first state is `working`.
- **a failed run reports error** — GIVEN a failed result, THEN the end state is `error` with the redacted reason.
- **a hang-up reports no end state** — GIVEN a hang-up, THEN the channel gets no state after the close.
- **the end state stands before the view closes** — GIVEN a `ManualClock`, WHEN the end state is sent, THEN the claim
  is released at once and the view closes only after the clock advances 2 s.
- **no state after the view closes** — GIVEN a closed `ViewChannel`, WHEN `showState` is called, THEN the view
  factory runs no more and pi-tui gets no call.
- **the view passes a redacted state to the terminal** — GIVEN a `TerminalView` on the fake terminal, WHEN it gets a
  state, THEN `setProgramStatus` gets the state, the kind, `app` and the redacted text.
- **msg shows no secret value and keeps its fields** — GIVEN a text with a secret value, `;`, `=` and `:`, THEN the
  text that pi-tui gets holds no secret value and keeps the other characters.
- **no byte without a TTY or under serve** — GIVEN the line channel and `RemoteOwnerTerminal`, THEN neither has
  `showState`, and no `ViewEvent` carries a state.

## Lifecycle of the items in `StatusSigns`

The items live in memory for the life of one process.

| Item             | Enters                                         | Leaves by success                                | Terminal failure                                  | Retryable failure            | Deletion                            | Sweep | Manual retry                         |
| ---------------- | ---------------------------------------------- | ------------------------------------------------ | ------------------------------------------------- | ---------------------------- | ----------------------------------- | ----- | ------------------------------------ |
| a waiting prompt | `onWait`                                       | `onAnswer` after the answer                      | timeout or no terminal: stays until the end state | none                         | `onAnswer` on withdraw or unwritten | none  | resume asks it again: a new `onWait` |
| a working launch | `#launch` start                                | `#launch` end                                    | `#launch` end on a failure                        | the next launch enters again | none                                | none  | resume starts a new launch           |
| the finish mark  | `#handOn`, slice end, close or post-mortem end | the next launch or prompt clears it              | none                                              | none                         | none                                | none  | none                                 |
| the end state    | `endRun` with the result                       | the view closes after 2 s; pi-tui writes `clear` | hang-up: never set                                | none                         | process exit                        | none  | resume reports `working` again       |
