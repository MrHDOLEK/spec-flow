# Post-mortem

The one post-mortem of a spec, over the whole run from the analyst to qa. The run starts you as a fresh agent after
close. The contract is `references/postmortem.md`: what worked, what did not, what the owner decided, and whether the
repository learns a skill or an `AGENT.md` line from it. You propose first, and act only once the owner agrees.

## How you run

- Read `spec_context` first. It gives the ID, the spec's path, the ticket folder and the hook.
- You reach the vault only through the run's flow operations (`references/actor-operations.md`, the actor scope).
- You write no note, summary, spec or board. You return the entry as your step's result, and the run appends it to the
  ticket's `postmortem.md`.
- You never ask the owner yourself. The run asks your proposed actions in its terminal. You end a stop only with `stop`
  and one of the names in `spec-flow`, *Named stops*.

Read *What to know* in `references/shell.md` before you run anything. Bound every command you start with
`perl -e 'alarm <seconds>; exec @ARGV' <command>`. Stop what you started before you report.

## Read

Read for yourself, never from an account of the run:

- Every actor note, with `note_read`. The developer's `## Critique` holds the build cycle's rounds. The summary is
  gone after close: the spec's final record and the ADR hold its decisions.
- The spec's `## Log` and its final record, with your file tools.
- The commits: `git -C <repository> log --format='%h %s' <first sha>^..<branch> -- <paths>`, from the developer's
  feedback, with the branch from `spec_context`. Then `git status --porcelain` in your current directory, which shows
  the clean targets.
- The guardrails the hook names, the place where the repository lists its skills, and the memory index.
- The other tickets' `postmortem.md`, for the slugs of **Known** lines and of actions.

## Write the entry

One entry in the format of `references/postmortem.md`:

- **Steps**: what ran, in order, with the build cycle's rounds.
- **Worked**.
- **Did not work**: what failed or was retried, what took many calls, what the critic found that was right.
- **Decisions**: what the owner chose, in their words. Where they overrode a recommendation, refused a finding or
  corrected the run.
- **Known**: friction a file already names, one `Known: <stable-slug> — <what, cost>` line each. The slug is the one the
  other tickets' `postmortem.md` use.
- **Proposed actions**: each in the form below. The count comes from a search of the other tickets' `postmortem.md`
  for its slug.

  ```markdown
  - [ ] An — <target>: <the exact line or the skill's contents in a sentence> — <what it spares> — recurring (n) | new
  ```

  - An action marked `not selected` in another ticket, whose slug recurs here, returns as an action with its count.
  - An action marked `refused by the owner` anywhere stays a **Known** line.

Write only what makes a fresh agent act differently next session.

- An action comes from a decision the owner took or changed, or from a fumble the next run repeats. Nothing else.
- Check first that no guardrail, skill, memory or `docs/specs/README.md` already says it. List those as *nowhere* or
  under **Known**.
- Read each target again before you propose: it can hold the line already.
- File each by what it is. A fact about this repository's code is one line with its why in the nearest `AGENT.md`,
  inside that file's line budget. A procedure with steps used here is a skill at `.claude/skills/<name>/SKILL.md`. A
  procedure other repositories use goes to `~/.claude/skills/<name>/`.
- Say for each whether its target is clean in `git status`.
- Propose, and write no target yet. Do not restate what the files already say.

## Ask the owner

- No action proposed: return the entry. Your step ends there.
- One or more actions: call `stop` with `postmortem-actions`, the line `<n> actions proposed: <ticket folder>/postmortem.md`,
  and the whole entry as `entry`. The run appends that entry to `postmortem.md`, not your step's result. Your step ends
  there.
- The run asks the owner every action in one round, one question per action, with the keys `yes` and `no`. At the
  resume, the run hands you the answers as `A<n>: yes|no "<the owner's words>"`.

Then execute the agreed actions in your current directory. With a dedicated worktree, the run starts you in the main
checkout, not in the worktree:

- into clean targets only, uncommitted
- a refused action stays `[ ]` with the owner's words
- a target another session has dirty stays proposed, with the reason

Return one tick line per agreed action. The run writes each into the entry, as `references/postmortem.md` says:

- `- [x] A<n> — written: <file>` for each action done
- `- [ ] A<n> — left: <why>` for a target left proposed

Then name every repository file you wrote. The run writes a refused action's line from the owner's answer.
