# SF-3 — contract

Every agent of SF-3 reads this file first: the orchestrator and each slice. It holds what `ask_owner` promises for a
discovery question, what the Herdr host calls promise, and the gate probe of row 3. The decisions are in
[ADR_0007](../ADR/ADR_0007.md). The close deletes this file.

The key words MUST, MUST NOT, SHOULD and MAY are used as RFC 2119 defines them.

## Terms

- **Discovery question:** an `ask_owner` question with no `options` and no `recommended`.
- **Closed question:** an `ask_owner` question with options and `recommended`, as today.
- **Mark:** the log line `discovery answered: <ID>` in the analyst's `## Log`.
- **Run's tab:** the Herdr tab whose `terminals[]` holds the run's `HC_TERMINAL_ID`, in `herdr-app ls`.

## 1. `ask_owner` and the discovery question

Slice A builds this part.

### Requirements

- R1. `ask_owner` MUST accept a question with an empty or missing `options` and no `recommended`.
- R2. `ask_owner` MUST refuse a question with no options that names `recommended`, and a question with options that
  names no `recommended`. The refusal names the question ID.
- R3. `ask_owner` MUST refuse a call with a discovery question unless the actor is `analyst` and its phase is `work`.
- R4. `ask_owner` MUST count the marks in the whole analyst note. It MUST refuse a call when the marks plus the
  call's discovery questions pass 10. The refusal tells the analyst to write `## Work` and to put the gaps into
  `## Clarify` as closed questions.
- R5. For each answered discovery question, the run MUST write `**Answer:** other. "<words>" (owner, <date>)` under
  its block and append its mark.
- R6. A call MUST log *clarify answered* only when it held a closed question. A mark MUST NOT end a live owner round:
  `ASK_ROUND_ENDS` stays as it is.
- R7. When the answer policy would let an agent answer a discovery question, `ask_owner` MUST refuse the whole call
  and write nothing. The refusal tells the analyst to write its assumption in `## Work`. A discovery question that
  the floor holds (no `kind`, `risk`, or a floor word) MUST wait for the owner.
- R8. The line channel, the view dialog and `attach` MUST ask for typed words at once for a discovery question, with
  no `1. other` row. An empty answer stays refused (`typed-words.ts:10-15`).
- R9. A stored row that waits on a discovery question MUST decode and resume. Every stored name of `4b9efb0` stays.
- R10. A closed question MUST keep today's options, recommendation, answer line and `auto` handling.
- R11. The texts call it a discovery question. No new text uses "open question" for it, because the stored name
  `openQuestions` means a waiting question.

### Scenarios

- S1. GIVEN the analyst in its work phase with no marks, WHEN it asks D1 with no options, and the owner types
  "PDF for the accountant", THEN its block ends `**Answer:** other. "PDF for the accountant" (owner, <date>)`, its log
  gains `discovery answered: D1`, and no *clarify answered* line is added.
- S2. GIVEN the researcher in its work phase, WHEN it asks a question with no options, THEN `ask_owner` returns a
  refusal and the note does not change.
- S3. GIVEN the analyst in its clarify phase, WHEN it asks a question with no options, THEN `ask_owner` refuses.
- S4. GIVEN a question with no options and `recommended: "a"`, WHEN any actor asks it, THEN `ask_owner` refuses.
- S5. GIVEN a question with options and no `recommended`, WHEN any actor asks it, THEN `ask_owner` refuses.
- S6. GIVEN an analyst note with 10 marks, WHEN the analyst asks one more discovery question, THEN `ask_owner`
  refuses and names `## Work` and `## Clarify`.
- S7. GIVEN `auto` with a policy that lets agents answer at the analyst's step, WHEN the analyst asks a discovery
  question of kind `scope`, THEN `ask_owner` refuses and writes nothing.
- S8. GIVEN the same policy, WHEN the analyst asks a discovery question with no `kind`, THEN the owner is asked.
- S9. GIVEN a `reopened` stop that opened a live round, WHEN the analyst asks a discovery question and the owner
  answers, THEN the live round is still open, and the next closed question waits for the owner.
- S10. GIVEN a run suspended while D3 waits, WHEN the run resumes, THEN the row decodes and the analyst can ask D3
  again under the same ID.
- S11. GIVEN a discovery question in the line channel, WHEN it shows, THEN the owner types words at once.

### Lifecycle of a discovery question

| How it ends                          | What stays                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| Owner answers                        | Answer line under the block, one mark in the log. The mark counts toward 10.         |
| Owner away, run suspends             | Block keeps `**Answer:** —`, no mark. The analyst asks it again at the resume (R9).  |
| Withdrawn when the turn ends         | Block keeps `**Answer:** —`, no mark. Asked again in the next turn.                  |
| Refused (R2, R3, R4, R7)             | Nothing written. The refusal text tells the analyst what to do instead.              |
| Owner deletes a mark from the note   | The count drops by one. Accepted.                                                    |
| Run store deleted                    | The marks stay in the note, so the count stays.                                      |
| Older binary reads the waiting row   | That run does not resume on it. Accepted untested (P2).                              |

## 2. `spec-run new`

Slice B builds this part.

- R12. `spec-run new "<need>"` MUST open the spec, then run it as `spec-run start <ID>` does, with the run view.
- R13. `spec-run new --no-start "<need>"` MUST only open the spec and print today's text.
- R14. On the default branch, the run MUST start on the branch `<ID>` (`spec-opening.ts:124-126`).
- R15. The session operation `spec_new` MUST keep today's behaviour.
- S12. GIVEN a repository on `main`, WHEN the owner runs `spec-run new "export the report to PDF"`, THEN the spec
  opens on the branch `<ID>`, and the analyst starts in the same terminal.

## 3. Herdr host calls

Slice C builds this part, in `src/adapters/terminal-panels/`.

- R16. Inside Herdr (`HC_TERMINAL_ID` set), the run MUST call `herdr-app ls` once per run and find the run's tab.
- R17. Each agent's panel call MUST be today's `hc run --bg --rm --no-notify --label spec=<ID> --label actor=<name>`
  plus `--label herdr.space=<space id> --label herdr.tab=<tab id>`, then `-- <launcher> watch <ID> --actor <name>
  --until-end`.
- R18. The run MUST NOT call `pane.split`, `pane.focus`, `terminal.open` or `terminal.keep`.
- R19. When `herdr-app` fails, exits non-zero or finds no run's tab, the panel call MUST be today's call without the
  two labels.
- R20. One flag per run MUST cover every `hc` and `herdr-app` call, the step labels of `stepStarted` included: the
  run warns about Herdr at most once. Rex calls keep today's warnings.
- R21. Rex panels MUST stay as today.
- S13. GIVEN a run in a Herdr pane, WHEN the analyst and its critic start, THEN `herdr-app ls` shows one
  `adopt:p:<address>` pane per live agent in the run's tab, and `focused_pane` does not change.
- S14. GIVEN `herdr-app` exits 2 (no window), WHEN three agents start, THEN each runs in the background and the run
  prints one warning.
- S15. GIVEN no `hc` on `PATH`, WHEN the steps and agents start, THEN the run prints one warning.

### Lifecycle of an agent pane

| How it ends                              | What happens                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| The agent's row ends                     | `watch --until-end` exits, and Herdr closes the pane (seen in the probe).      |
| The run stops or is killed               | `watch` sees the run stop and exits; the pane closes.                          |
| The owner closes the pane                | Only the view ends; the agent keeps running.                                   |
| No window or no `hc` at the start        | No pane. The terminal runs in the background, one warning per run.             |

## 4. The source of the brainstorming text

- The owner copied superpowers 7.0.2 into `/Users/mrhdolek/Development/spec-flow-SF-3/brainstorming-source/`:
  `SKILL.txt`, `LICENSE.txt`, `visual-companion.txt`, `builder-check-prompt.txt`. The folder is untracked.
- Slice A reads it by that path, because its own worktree does not hold untracked files.
- The adaptation leaves out the written design document, the visual companion and the hand-off to writing-plans.
- `prompts/brainstorming-license.md` MUST hold one line that names the adapted text, then `LICENSE.txt` word for word.
- The orchestrator deletes the folder after it brings slice A in (task 7).

## 5. Gate probe of row 3

Save the block as `herdr-gate.zsh` in the scratch repository. In the run's pane, print `$HC_TERMINAL_ID`. In a second
pane of the same tab, start `zsh herdr-gate.zsh <that ID> 600`. Then start row 1 in the run's pane, and leave the
keyboard alone while the critic starts. It prints `green` or `red` with the reason. Today's code prints `red`,
because its background terminals have no pane. Checked against stub programs on 2026-12-09, both ways.

```zsh
run=${1:?usage: zsh herdr-gate.zsh <HC_TERMINAL_ID of the run pane> [seconds]}
secs=${2:-600}
zmodload zsh/datetime
tab=$(herdr-app ls | jq -r --arg t "$run" '.spaces[].tabs[] | select(any(.terminals[]; .terminal == $t)) | .id')
if [[ -z $tab ]]; then print "red: no tab holds terminal $run"; exit 1; fi
typeset -A missing
red=() most=0 last_focus="" last_panes="" end=$(( EPOCHSECONDS + secs ))
print "watching tab $tab for $secs s; do not click or switch panes while it runs"
while (( EPOCHSECONDS < end )); do
  focus=$(herdr-app status | jq -r '.focused_pane')
  kids=( ${(f)"$(hc ls --json --all | jq -r --arg t "$run" '.terminals[] | select(.parent == $t and .agent == "spec-run" and .state == "live") | .address')"} )
  panes=( ${(f)"$(herdr-app ls | jq -r --arg tab "$tab" '.spaces[].tabs[] | select(.id == $tab) | .terminals[] | select(.pane | startswith("adopt:p:")) | .terminal')"} )
  now_panes=${(j: :)${(o)panes}}
  if [[ -n $last_focus && $focus != $last_focus && $now_panes != $last_panes ]]; then
    red+=("focus moved from $last_focus to $focus while the panes changed to: $now_panes")
  fi
  for k in $kids; do
    if (( ${panes[(Ie)$k]} )); then missing[$k]=0; else missing[$k]=$(( ${missing[$k]:-0} + 1 )); fi
    (( ${missing[$k]} == 5 )) && red+=("live agent terminal $k has no pane in the tab after 1 s")
  done
  (( ${#panes} > most )) && most=${#panes}
  [[ $now_panes != $last_panes ]] && print "$(strftime %T $EPOCHSECONDS) agents=${#kids} panes=${#panes} focus=$focus"
  last_focus=$focus last_panes=$now_panes
  sleep 0.2
done
(( most == 0 )) && red+=("no agent pane opened in $secs s")
if (( ${#red} )); then print -l -- "red:" $red; exit 1; fi
print "green: at most $most agent panes at once, every live agent had a pane, the focus never moved with a placement"
```
