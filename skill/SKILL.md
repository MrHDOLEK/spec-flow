---
name: spec-flow
type: reference
description: >
  The spec flow. Five actors take a spec in turn: analyst, researcher, architect,
  developer, qa. Each works in its own note in the Obsidian "Manager" vault. Each
  runs the loop work, clarify, critique, feedback. The owner's summary sits beside
  the notes. The record stays in the repository under `docs/specs/`. The run
  `spec-run` drives a spec from a terminal. Sessions and Codex reach the flow
  through the `spec-run` MCP server. Load this for specs, `/spec`, `spec-run`, the
  actors, the board, a ticket folder in the vault, the summary, the post-mortem or
  spec-driven development. Holds the shape, the run, the loop, where the owner
  decides, the named stops, the project hook and the rules. The operations are in
  references/actor-operations.md, and the long form is under references/.
---

# Spec flow

`DESCRIPTION.md` beside this file says what the flow is and why, in a page. `INSTALL.md` puts it on a machine. This
file is the contract.

Every unit of work is **one spec**, and five **actors** take it in turn:

> **analyst** (why) → **researcher** (what) → **architect** (how) → **developer** → **qa** → close.

Each actor runs the same loop in its own note, and the loop is where the owner decides:

> **work → clarify → critique → feedback**.

| Actor      | Answers                                                                | Critic                  | Writes                                                    | Asks the owner about                           |
| ---------- | ---------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------- | ---------------------------------------------- |
| analyst    | why. The problem, for whom, what done looks like, what is out          | hard                    | summary `## Why`, `## What`. Spec `## Summary`            | scope, success, what to leave out              |
| researcher | what is true now: plans, decisions, structure, what exists. No opinion | hard                    | summary `## What › Constraints`                           | nothing, usually                               |
| architect  | how. Decision points, the ADR as proposed, the plan, the gate rows     | hard                    | summary `## How`, `## Decisions`. Spec `## Plan`. The ADR | **every decision point**, the plan, who builds |
| developer  | the plan's tasks, each with its proof. The build cycle. The commit     | the reviewer (balanced) | ticks in the spec's `## Plan`                             | a decision nobody took                         |
| qa         | the change where the product runs                                      | none                    | results in the spec's gate table                          | **paid or shared gate steps**                  |

The analyst, the researcher and the architect **build the ADR** (architecture decision record) between them. The
analyst's *why* and the researcher's constraints are its Context. The architect writes the Decision, the Alternatives
and the Consequences, and files it as *proposed*. Close accepts it.

## The run

The run `spec-run` is the flow's manager. It is a TypeScript program at the root of the repository `spec-flow`, and
it runs in the owner's terminal. It runs one spec from its next actor to close.

| Part             | What it does                                                                                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the run          | Finds the next actor from the spec file and the note logs. Opens the note, moves the card, bumps the spec, counts the loop limits, starts each actor and each critic. Asks the owner in the terminal. |
| an actor         | A fresh Claude Code process. The run's own system prompt holds its brief. It reaches the vault only through the run's flow operations, in the actor scope.                                            |
| a critic         | A fresh process with the critic's brief. It reads and returns findings. The run hands them to the actor.                                                                                              |
| the vault plugin | The plugin `cli-rest-mcp` in Obsidian. The run writes every note, summary, index and card through it.                                                                                                 |
| the store        | A libSQL (a SQLite database) file at `~/.local/state/spec-run/spec-run.db`. It keeps only the run's place.                                                                                            |

The owner drives a run with these commands, each in a terminal:

| Command                                                                                          | Does                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec-run new <ID> <title> [--brief <file> \| --work <file>] [--worktree] [--auto] [--no-start]` | Opens a spec with `mode: run`, its ticket folder and its card in Backlog, then runs it as `start` does. `--no-start` only opens it. `--work` puts the file's text into the analyst's `## Work`. |
| `spec-run start <ID> [--auto \| --noauto]`                                                       | Runs from the next actor until a stop or the end. A second run of one ID is refused: `a run for <ID> exists`.                                                                                   |
| `spec-run resume <ID> [--accept-lines]`                                                          | Asks the open questions and permissions again, then goes on.                                                                                                                                    |
| `spec-run abandon <ID>`                                                                          | Ends a run that is not live and marks its row `ended`, so that `spec-run start` can claim the spec again.                                                                                       |
| `spec-run status <ID> [--history]`                                                               | The run's status, or every run line from the notes.                                                                                                                                             |
| `spec-run board init\|sync\|show`                                                                | The board.                                                                                                                                                                                      |
| `npm run studio`                                                                                 | Mastra Studio on port 4111, which shows each run, each Claude Code call and each flow call.                                                                                                     |

A spec with `mode: run` belongs to the run. The run refuses a spec whose `mode:` is not `run`, with
`this spec runs in the session flow`.

**What outlives a run.** The notes' `## Log` and the spec file are the state. The store holds only the run's place and
the lines its operations wrote. Every question, permission and stop goes into the actor's note before the owner sees
it. Nobody retries a step on their own. After a stop, `spec-run resume <ID>` asks again. After a permission, the run
goes on in the same Claude Code session. Otherwise it starts the step again from the note. A deleted store loses
nothing: the next `spec-run start` goes on from the notes.

**The run builds the actor's whole system prompt** from the base prompt, the brief, the references its profile lists and
the language lines. The step's message holds the spec's ID, the working folder, the branch, the date and the step. The
run never adds a summary of the predecessors' work: the actor reads their `## Feedback`. The critic is always a fresh agent
(`references/critic.md`): *hard* for the three who think. The developer's critic is the **reviewer**, balanced, the
build cycle's review step. **qa has none**: its rows are what a command printed, and the reviewer already read the code.
Each brief names *What to know* in `references/shell.md`, which holds the traps and the bound on a command.

**Who runs on what.** The run passes these to every process it starts:

| Agent                                                                   | Model             | Effort             |
| ----------------------------------------------------------------------- | ----------------- | ------------------ |
| analyst, researcher, architect, the hard critic, close, the post-mortem | the default model | the default effort |
| developer and its slice agents, the reviewer, qa and its agents         | `opus`            | `high`             |

## Sessions and Codex

A Claude Code session or Codex reaches the flow through one stdio MCP (Model Context Protocol) server: `spec-run mcp`.
It serves the session scope of the operations (`references/actor-operations.md`). Each call names the spec, and a note
write names the actor.

| A session wants to                           | It calls                                     |
| -------------------------------------------- | -------------------------------------------- |
| open a spec, also the brainstorming hand-off | `spec_new`, with the design as `work`        |
| see where a spec stands                      | `spec_status`, `spec_context`                |
| read or set up the board                     | `board_show`, `board_sync`, `board_init`     |
| read a note, search the knowledge pages      | `note_read`, `knowledge`, `knowledge_topics` |

A session never runs an actor. `/spec <ID>` names the line `spec-run start <ID>` for the owner's terminal. A session's
write to a spec that a run holds lands. The run finds the line at its next check and stops with `foreign-line`, until
the owner runs `spec-run resume <ID> --accept-lines`.

`spec-run mcp` starts with no secret. It reads the vault key from 1Password at its first vault call, so the first call
asks for Touch ID. Inside a run's actor it exits with `inside a run, use the run's tools`.

## Two flows

The session flow of the `agents` repository and the run of this repository share one vault and one board:

|              | The session flow                                                                            | The run                                                                           |
| ------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Runs in      | plain `claude` and `claude-pi`, with main's shell functions and the `obsidian` command line | the `spec-run` launcher, in the Claude home of the account `default`              |
| Spec mode    | `session` or `subagents`                                                                    | `run`                                                                             |
| Vault access | the `obsidian` command line                                                                 | the vault plugin `cli-rest-mcp`                                                   |

Both write the formats of `references/formats.md`, so each reads the other's records. Both take the same board lock,
`~/.cache/spec-flow/board-Manager.lock`. Each flow's board sync replaces only its own repository's cards. A spec stays
with the flow that opened it.

## Auto

`auto` lets the agents settle the questions and gives the owner one stop: the final review after qa. It is kept in the
spec's frontmatter as `auto: true`.

| Command                        | Effect                                          |
| ------------------------------ | ----------------------------------------------- |
| `spec-run new … --auto`        | Opens the spec with `auto: true`, then starts.  |
| `spec-run start <ID> --auto`   | Sets `auto: true`, then starts.                 |
| `spec-run start <ID> --noauto` | Runs *Leaving auto*, then removes `auto: true`. |

`auto` never runs on the default branch. The run refuses `auto: true` there, so a spec with `auto` opens on its own
branch.

The run hands this section over with each brief. It overrides a brief's lines that send a question or a finding to the
owner.

| Moment                                                                                                 | With `auto`                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A clarify question, whoever asks it                                                                    | `ask_owner` returns the recommended option. The run writes it as `**Answer:** assumed — auto, <date>`, adds it to the summary's `## Decisions`, logs *clarify answered* and goes on. The code can build on it. |
| A finding that changes an `assumed — auto` answer                                                      | The actor changes the answer, still `assumed — auto`, and names the finding under `## Critique`.                                                                                                               |
| A finding that changes an answer in the owner's words                                                  | `stop reopened`. Nobody overrules the owner: at the resume, `ask_owner` asks the reopened question live.                                                                                                       |
| A `blocks` the actor can neither fix nor refuse                                                        | `stop blocks`. An agent never writes `accepted risk`.                                                                                                                                                          |
| A `should` or `note` the actor leaves as it is                                                         | It goes on the final review's list.                                                                                                                                                                            |
| A gate row whose place the owner starts                                                                | qa does not run it. Its Result reads `⏸ final review: <command>`.                                                                                                                                              |
| A push to a branch that deploys, or any push in a public repository                                    | The cycle does not push. It goes on the final review's list.                                                                                                                                                   |
| Three red rounds on one item, or a loop limit                                                          | Stop and ask, with the attempts: `red-rounds` or `loop-limit`.                                                                                                                                                 |
| `knowledge_write` stops the close: `page not written:`, `note not written:` or a third `page refused:` | `stop close-stopped` with the reason. The spec stays `doing`, not `blocked`, and `spec-run resume <ID>` runs the close again.                                                                                  |
| A *who builds* answer or a gate with more than 5 agents at once                                        | The actor writes the question with `**Answer:** —` and calls `stop agents-over-5`, as the rule in *Rules* says.                                                                                                |
| A `question` whose recommended answer closes it                                                        | The final review before close, with no researcher, architect, developer or qa.                                                                                                                                 |
| qa green                                                                                               | The final review, not close.                                                                                                                                                                                   |

**The closing actor** is the actor whose feedback sends the spec to close: the analyst of a `question` spec whose
feedback starts with `question answered:`, and qa for every other spec. The run writes its own lines at close and
after it into the closing actor's note.

**The final review.** The closing actor writes the body and passes it to `final_review`. That operation puts the body
under the summary's `## Final review`, and the run stops with `final-review`. With `auto`, the closing actor reaches
close only through an accepted final review. If its note logs no *final review accepted* since its last *work started*,
the run stops with `final-review` and does not close. Every route to close goes through this check, a resume after any
stop included. At the resume of that stop, the run starts the closing actor again at the step `final-review` to write
the body and pass it to `final_review`. Only that second stop asks the owner. The body holds:

- each agent's decision, what it chose, why, and where the code holds it
- each gate row's result, and each `⏸` row with its command
- what the cycle did not push, and the findings left on the list
- the output of `git log --oneline main..HEAD`

The owner answers in the terminal at `spec-run resume <ID>`, in their own words:

| The owner                      | The run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| accepts                        | Before it asks, the run checks that the closing actor's note logs *feedback written*. If it does not, the run stops with `blocks` without a question, and the closing actor writes its feedback at the resume. After an accept, the run logs `final review accepted: <their words>`. Then it asks the result of each row whose Result cell starts with `⏸` in the terminal, and writes it as `✅ <their words> (owner, <date>)`, or `⏭ not run — <their words>, <date>`. Then it runs close. A resume, or a start after a deleted store, finds the accept line and asks only the rows still open. |
| rejects a decision or a result | Writes the answer in that actor's `## Clarify`, moves the card back and starts that actor with `final review: <their words>`. The actor adds `- [ ] final review: <what changes>` to the spec's `## Plan` for each built task the answer changes. `auto` stays on, and the flow returns to a new final review.                                                                                                                                                                                                                                                                                    |

**The end of the post-mortem.** When the post-mortem ends, the run does these steps in this order, once each:

1. It commits the spec as `docs(specs): close <ID>`, by path, with the hooks on, when the spec has changes. This holds
   for every spec, with or without `auto` and a dedicated worktree. If the commit fails, the run unstages the spec and
   stops with `close-stopped` and `close commit failed: <why>`. The owner fixes the cause and resumes.
2. For an `auto` spec, it opens the pull request, as *The pull request* says.
3. It removes a dedicated worktree, as *Removing* says.

The run saves the post-mortem as done only after these steps. If one of them fails, `spec-run resume <ID>` runs the
three steps again, and not the post-mortem agent.

**The pull request.** The spec still has `auto: true` at close: after the close commit, the run opens a pull request
from the folder that holds the spec. The merge stays with the owner.

1. The check refuses without `- **Auto PR:** yes` in the project hook, without `origin`, in a local-only repository
   and on `main`, `master` or the branch that `origin/HEAD` names.
2. The run takes `<owner>/<name>` from origin's URL. A URL it cannot read stops the pull request. So does an origin
   whose push URL, after git's `insteadOf` rewrites (`git remote get-url --push origin`), names another repository.
3. One call, `gh repo view <owner>/<name> --json visibility,defaultBranchRef`, gives the visibility and the default
   branch. The visibility must be `PRIVATE` or `INTERNAL`. A public repository, or a visibility it cannot read, waits
   for the owner: the run pushes nothing.
4. The run refuses when the spec's branch is that default branch, `main` or `master`.
5. The branch needs a commit ahead of the default branch.
6. The run pushes with `git push -u origin refs/heads/<branch>:refs/heads/<branch>`.
7. If `gh pr list --head <branch> --repo <owner>/<name> --json url` names an open pull request, the run logs its URL.
   Otherwise it runs `gh pr create --repo <owner>/<name> --head <branch>`.

Each step that refuses writes `no pull request: <why>` into the closing actor's note, and the run goes on. An opened
pull request writes `pull request: <URL>`.

**Leaving auto.** The run stops a running actor first. It shows each `assumed — auto` decision in one line: what the
agents chose, why, and whether the code holds it. It asks about all of them in one round, as clarify does, and writes
each answer in the owner's words. A different answer goes back to that actor, as a rejection at the final review does.
If answers of several actors change, the spec goes back to the earliest of them in the flow's order. Each later one runs
again when the flow reaches it, with the answer in its `## Clarify`. A spec already at the final review uses this round
as its review: with no changed answer, the run logs `final review accepted: leaving auto` and goes on to close. A spec
at close or after it (the stops `close-stopped` and `postmortem-actions`) stays closed. The run writes each answer into
that actor's `## Clarify` and turns `auto` off. It starts no actor and logs `leaving auto: the spec is closed, so no
actor runs again: <the actors with a changed answer>` in the closing actor's note.

## Where the owner decides

With `auto`, the section above replaces this one, except for the stops it names.

**Inside the loop, at clarify, and nowhere else.** An actor asks only what the files did not settle, in one round, a
recommended answer first. An actor with nothing to ask says so in a line and goes on. The one exception is the
analyst's discovery question, in its work phase: a question with no options that the owner answers in words, at most 10
per spec. ADR_0007 decides it, and the analyst's brief says how, in *Discovery*. The run asks each question live
in the terminal, and the actor waits in the same turn. The flow also stops at a gate step the owner starts and at a
loop limit. Each actor is a fresh process, so the next one starts at once. One post-mortem per spec, at close, proposes
what the repository learns. The owner agrees, then it acts.

## Named stops

An actor ends its step at a stop with the operation `stop`, a name from this list and a line. The run writes the
spec `blocked` with the name first. Then it writes `run suspended: <name>: <line>` into the note's log, and no process
stays. `spec-run resume <ID>` goes on from there.

| Name                 | Who stops                                                                                                 | When                                                                                                                                                                                                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `clarify`            | the run                                                                                                   | The terminal closes, or is missing, before a question has its answer. *Leaving auto* also asks through it.                                                                                                                                                                                       |
| `reopened`           | the actor, with `auto`                                                                                    | A finding changes an answer in the owner's words. `spec-run resume <ID>` starts the actor again. Its next `ask_owner` goes to the owner live, also with `auto`, until the note logs *clarify answered* or a new *work started*.                                                                  |
| `blocks`             | the actor, or the run                                                                                     | A `blocks` that the actor can neither fix nor refuse. The run stops with it when the owner accepts a final review and the closing actor's note has no *feedback written*. It also stops with it when a boundary critic logs no *boundary critic ended*, as *Loop limits* says.                   |
| `gate-step`          | qa                                                                                                        | A gate row whose place the owner starts.                                                                                                                                                                                                                                                         |
| `loop-limit`         | the run                                                                                                   | A loop limit, asked live. A closed terminal or the answer *stop* suspends.                                                                                                                                                                                                                       |
| `red-rounds`         | the developer                                                                                             | Three red rounds on one item, or anything the developer cannot fix.                                                                                                                                                                                                                              |
| `agents-over-5`      | the run before it starts any slice, or the architect or qa                                                | More than 5 agents at once for one actor, with no owner's words on the count. At the run's own stop, `spec-run resume <ID>` asks the count live. At an actor's stop, it starts that actor again, and the actor's next `ask_owner` goes to the owner live, as with `reopened`. *Rules* says more. |
| `public-push`        | the developer                                                                                             | A push in a public repository, or to a branch that deploys.                                                                                                                                                                                                                                      |
| `postmortem-actions` | the post-mortem                                                                                           | One or more actions proposed.                                                                                                                                                                                                                                                                    |
| `permission-prompt`  | the run                                                                                                   | A permission unanswered in 10 minutes, or at a closed terminal.                                                                                                                                                                                                                                  |
| `stalled`            | the run                                                                                                   | 15 minutes with no event from a child. `SPEC_RUN_STALL_MINUTES` changes the number                                                                                                                                                                                                               |
| `final-review`       | the run, after the closing actor's `final_review`, or after a closing actor with no accepted final review | `auto`, and qa green or a `question` answered.                                                                                                                                                                                                                                                   |
| `close-stopped`      | close, or the run after the post-mortem                                                                   | A red gate row, `knowledge_write` stops the close, or the close commit fails.                                                                                                                                                                                                                    |
| `usage-limit`        | the run                                                                                                   | The subscription's usage limit. The line names the time it resets                                                                                                                                                                                                                                |
| `foreign-line`       | the run                                                                                                   | A line in a note's log or the spec's log that the run did not write.                                                                                                                                                                                                                             |

A `run interrupted: <signal>` line is no stop: the run was killed, or its terminal closed while no question or
permission waited. `spec-run resume <ID>` starts the step again from its note.

## Where the flow enters

The brief names the **kind**:

| Kind               | It is                                                                                                                                                              | Enters at                                                                                                                                                                                                                                                                                                                                             | What the skipped actors leave                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `change` (default) | Anything with a decision in it, or whose cause is not known. A bug with no known cause has the researcher find it by three blind finders (the researcher's brief). | analyst                                                                                                                                                                                                                                                                                                                                               | none                                                |
| `fix`              | A wrong behaviour with a known cause and one sensible fix: a failing test, an error with its line, a typo.                                                         | developer, with a plan of one task: the symptom as `## Summary`, one task proved by the test that fails today, one gate row where the bug shows. No ADR, no plan item.                                                                                                                                                                                | the summary's *Why* is the symptom, *How* the cause |
| `continue`         | More of a spec that exists.                                                                                                                                        | An open spec needs no new one: the owner runs `spec-run start <ID>`, and the run resumes where the spec stands. A closed one gets a new spec through `spec_new` with `kind: continue`. The caller passes the old record's *Why* and *What* as `work`, and the new spec enters at the researcher.                                                      | none                                                |
| `question`         | A brief that asks whether to do something.                                                                                                                         | analyst. When the owner takes the answer alone, the researcher, architect, developer and qa do not run. Close runs the analyst's Must not commands and records what they print under `## Shipped`. A `question` that needs the researcher or the architect first ends at that actor the same way. The owner's pick then gets a gate row before close. | no ADR, no plan item, nothing built                 |

With no brief, a session starts brainstorming. Brainstorming ends in the hand-off the global rules name. An agent
without that skill asks open questions, one per message, until the owner approves a design.

A fix that turns out to need a decision is not a fix. The developer says so, and the flow goes on from the architect,
who reads the developer's note. The build cycle, qa, close and the post-mortem run for every kind. A `question` that
the owner takes alone has no build cycle and no qa.

## Two places

|                 | The vault: the workshop                                                                                                                                                                                                                                                                                                                                     | The repository: the record                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where           | Obsidian vault `Manager`, `Tickets/<ID>-<slug>/`, `Knowledge/`                                                                                                                                                                                                                                                                                              | `docs/specs/<ID>-<slug>.md`, `docs/ADR/`                                                                                                                                                                  |
| Holds           | One note per actor, the index, and **`summary.md`**, the owner's page. The summary holds where it stands, why, what, how with a flow diagram, and the decisions with their for and against. The ticket folder also holds the post-mortem. `Knowledge/` holds one short page per closed ticket, with topics and a table, drawn by Obsidian's built-in graph. | **The spec, one file**: a line of summary, the plan with its gate while open, the log. At close, the final record. The ADR. At most one extra file (`.contract.md` or `.architecture.md`) while building. |
| Written through | The run's operations, over the vault plugin. Obsidian is open.                                                                                                                                                                                                                                                                                              | The actors' file tools and git, committed by path.                                                                                                                                                        |

The summary is temporary: close deletes it once the decisions are in the ADR and what shipped is in the spec's final
record. The ticket folder stays as history. The page in `Knowledge/Tickets/` stays too, and a later close never
overwrites it. Formats: `references/formats.md`.

## The actor loop

A step writes its section with `set_section` and ends with its line in the note's `## Log`: *work written*, *clarify
answered*, *critique settled*, *feedback written*. That log is the resume point: an actor started again continues at
the first step whose line is missing. A step run again replaces its section, and the log keeps every run's lines. Only
the lines after the note's last *work started* count. The spec enters a finished actor again: the run writes that
line, and the actor starts again at work. A run with no saved findings can find `run suspended: clarify` after the
entry's last *critic started*, and `**Answer:** —` lines in `## Clarify`. It then starts the actor at the step
`clarify`: the actor asks those questions and goes on to feedback. The critic ran before the questions, so the run
starts no new critic.

1. **Work.** Read the predecessors' `## Feedback` and the summary with `note_read`, then the files the question needs.
   `## Work` is the long form: every finding cited `path:line`, every option with what it costs. No citation goes
   under *Unknowns*.
   - A citation into another repository names the source and its commit, and quotes the few lines the finding rests
     on. A branch moves, and a local clone ends with the session.
   - The quote drops product names, client names and secrets, and the name of a private repository. A fragment from a
     private repository stays out of a public one, even without names.
   - The quote holds no literal backslash before `n` or `t`: the operations refuse it.
2. **Clarify.** `## Clarify` holds only what the files did not settle. Each question has two to four options, what each
   costs, a recommendation that cites the work, and `**Answer:** —`. The analyst's discovery questions of its work
   phase are the one exception (*Where the owner decides*).
   - An option is one decision. A choice that its costs leave open ("kept beside, or removed") is a question of its own
     in the same round. So is a reading it names two ways.
   - Ask all of it in one round with `ask_owner`, four to a call, the recommended option first. The run shows each
     question in the terminal, writes each answer under it in the owner's words, dated, and logs *clarify answered*.
   - A question that asks the owner to pick from a list shows each item's words, not only its ID. It says whether each
     item holds without the figures, and how many runs the figures rest on.
   - The analyst and the architect get the hard critic's findings on `## Work` and the drafted questions before they
     ask. A finding that needs the owner joins the same round, and the critique after the answers reads only what an
     answer changed.
   - The developer's questions wait for that round's review. An option the reviewer shows is costed wrong is restated
     before the owner sees it.
   - Nothing to ask: one line, `nothing to ask: <why>`, and no stop.
   - An answer taken alone is `assumed — <reason>`, and the critic reads every *assumed* as open.
   - The previous actor's round was taken whole as recommended: this round's highest-stakes question carries the
     strongest honest case for the option not recommended. A yes is then a choice and not a habit.
   - "You pick" is an answer written `assumed — owner delegated, <date>`, open to the critic like any other.
3. **Critique.** The run starts the critic at the note's level and hands the findings to the actor. The actor settles
   each finding in `## Critique`:
   - It changes an answer the owner gave: reopen the question and **ask again**. Nobody overrules the owner.
   - It is right and changes no answer: fix the work.
   - A risk worth taking: the owner says so, recorded as `accepted risk: <their words>`.
   - It is wrong: refused, as one of `not real: <the guard, caller, config or test that prevents it, path:line>`,
     `spec-conflict: D<n>` or `follow-up: <where it is logged>`. "Seems unlikely" refuses nothing. A `blocks` is
     refused only as *not real* or *spec-conflict*.
   - Each refusal stays under `## Critique` with its kind and evidence, so the next critic reads it and does not raise
     it again.
   - A `blocks` open: `stop blocks`.

   qa has no critic and no `## Critique`: its loop goes from clarify to feedback.
4. **Feedback.** `## Feedback`: what was produced (three lines), what the critic found and what became of it, what is
   handed on, what stays open. Fill the actor's summary and spec sections from it. The run writes the spec's log line,
   so the actor writes none. Then the run moves the card and starts the next actor.

The developer's critique and qa's work are one **build cycle**: review → tests → fixes in rounds. It runs local until
everything builds and runs, then CI. It ends with the code reviewed clean, the proofs and the pre-commit passing, and
the product running where the plan says. Three red rounds on the same item, or anything unfixable, go to the owner.
`references/build-cycle.md`. The **post-mortem** at close judges the whole run and proposes an `AGENT.md` line or a
skill. `references/postmortem.md`.

## Loop limits

The limits stop agents that repeat work with no result. The run counts them from the note's `## Log`.

| Limit                                                        | Counts                                                 | Checked                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3 returns to one actor                                       | *work started* lines in the note                       | when the run starts an actor again                                                                                                                                                                                                  |
| 5 build rounds in total                                      | `round` lines in the developer's note                  | before each round                                                                                                                                                                                                                   |
| 2 critics in one entry to an actor                           | *critic started* lines since the last *work started*   | before each critic                                                                                                                                                                                                                  |
| The architect's two boundary critics stay outside this limit | *boundary critic started* lines, which no limit counts | never. A critic with no *boundary critic ended* after it stops the run with `blocks` and `boundary critic <name> logged no end`. `spec-run resume <ID>` starts that critic again, and its findings replace the ones it gave before. |

The limits count log lines, not time. A child that goes silent is the stop `stalled`.

At a limit, the run asks the owner live, with what the limit counted, what each attempt did and what is still red. It
writes the question into the blocked actor's `## Clarify` first. The recommended option comes first:

| The owner chooses            | The run does                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| more attempts, with a number | Logs `limit extended: <reentries\|rounds\|critics> <n>` and goes on.                                                                                                                                                                                                                           |
| to accept the problem        | Writes `accepted risk: <their words>` under `## Critique`, or on the gate row. For a return to an actor, it logs `limit accepted: reentries: <their words>` in that note. It goes on to the next step.                                                                                         |
| another decision             | Writes the answer in that actor's `## Clarify`, moves the card to the actor's column and starts the actor again.                                                                                                                                                                               |
| to stop                      | Stops with `loop-limit`. `spec-run resume <ID>` asks the same question again. For a return to an actor, the run reads the question only from that note's line `run suspended: loop-limit: loop limit: <actor> reentries (<line>)`, so `spec-run start <ID>` after a deleted store asks it too. |

An agent never answers this question, also with `auto`.

## Dedicated worktree

A new spec can run in its own worktree beside the repository, at `../<repo>-<branch>`, on a new branch.

| Input                                                            | Effect                                      |
| ---------------------------------------------------------------- | ------------------------------------------- |
| `- **Worktree:** yes` in the project hook                        | Every new spec of this repository gets one. |
| `spec-run new … --worktree`, or `spec_new` with `worktree: true` | This spec gets one.                         |
| a session already in a linked worktree                           | The flow makes none and works where it is.  |

The run opens the worktree before the spec file exists and writes `worktree: dedicated` into the spec. It hands that
path to every process it starts, except the post-mortem. Brainstorming writes no file, so it runs where the session
is. The worktree opens at the hand-off, once the owner approves the design.

**The post-mortem.** With a dedicated worktree, the post-mortem runs in the main checkout. Its agreed actions go into
files there, uncommitted. It still reaches the spec file and the notes, because the worktree goes only when the
post-mortem ends. Close and the pull request run in the worktree, on the spec's branch.

**Removing.** The run removes the worktree after the close commit and the pull request, as *The end of the
post-mortem* says, and only one with `worktree: dedicated` in the spec. The post-mortem ends when its entry needs no
action, or when the owner answered its actions at the resume. A failed post-mortem leaves the worktree, and
`spec-run resume <ID>` runs the post-mortem again from there. A worktree
the owner made stays.

1. The run leaves the worktree and says why in two cases: uncommitted files, or another process whose current
   directory is inside it.
2. Otherwise it copies flow files outside git to the main checkout and removes the worktree. The branch stays. The run
   cannot see a program that only holds files open there.

`spec-run resume <ID>` and `spec-run status <ID> --history` find the spec from any checkout of the repository: in the
current one, in the linked worktree that holds it, or, once the worktree is gone, on the branch of a closed spec.

## The operations

The run serves the flow's operations as MCP tools: to each actor in the actor scope, and to sessions and Codex through
`spec-run mcp` in the session scope. `references/actor-operations.md` holds each operation, its arguments, its result
and its scope. An actor writes the repository's files (the spec's own sections, the extra file, the ADR) with its file
tools. The run writes the spec's frontmatter and its `## Log`.

## Actor → column → brief

The briefs are the run's, in `prompts/briefs/`. The run builds each actor's system prompt from its
brief, the references its profile lists and the language lines.

| Actor      | Note                      | Column     | Brief                                  |
| ---------- | ------------------------- | ---------- | -------------------------------------- |
| none       | `_index.md`, `summary.md` | Backlog    | opened by `spec-run new` or `spec_new` |
| analyst    | `01-analyst.md`           | Analyst    | `analyst`                              |
| researcher | `02-researcher.md`        | Researcher | `researcher`                           |
| architect  | `03-architect.md`         | Architect  | `architect`                            |
| developer  | `04-developer.md`         | Developer  | `developer`                            |
| qa         | `05-qa.md`                | QA         | `qa`                                   |
| close      | `postmortem.md`           | Done       | `close`, then `postmortem`             |
| any but qa | the current actor's note  | none       | `critic`                               |

A column is the capitalised `step` (`qa` → `QA`). `status: todo` is Backlog, and `status: done` is Done.

## The project hook

`docs/specs/README.md` is written **once, by each repository**, and it is the only place for repository facts. The
operation `spec_context` returns it. It **points at** the repository's own files and never restates them:

- the ID prefix
- where the work is planned
- the decision record and its template
- the guardrails
- the verification and single-test commands
- the gate places, and which of them the owner starts
- the commit hooks and message rule
- CI, and which branch deploys
- contract regeneration
- the vault name, unless it is `Manager`
- `- **Auto PR:** yes`, so an `auto` spec can open a pull request
- `- **Worktree:** yes`, so each new spec gets a dedicated worktree

`spec-run board init` and `board_init` scaffold the board. Where `docs/specs/README.md` is missing, they write the
hook: the ID prefix from the repository's name, the folders and guardrail files the repository has, and an
`<ask the owner: …>` placeholder for each other line. The owner, or a session with the owner, fills the placeholders.
An existing hook stays as it is. While a placeholder line is left, `spec-run board init`, `spec-run new` and `spec_new`
print the list of those lines. `spec-run start`, and `spec-run new` without `--no-start`, refuse the run with the same
list.

## Rules

- **More than 5 agents at once for one actor need the owner's words.** The limit counts a developer's slices and qa's
  groups of gate rows, also with `auto`. The architect asks it as *who builds* and writes the answer in the
  `**Built by:**` line, in the form the developer's brief defines. A plan with more than 5 slices and no count in the
  owner's words stops the run with `agents-over-5` before it starts any slice. An `assumed` answer does not count.
  The run's own stop has the line `<n> slices at once, and no count in the owner's words` in the developer's log.
  `spec-run resume <ID>`, or `spec-run start <ID>` after a deleted store, asks the count live, offers 5 at once first,
  and writes `agents at once: <n>. "<their words>" (owner, <date>)` into the developer's `## Clarify`. The run then
  starts that many slices at once.
- **An actor's own `agents-over-5` asks live at the resume.** With `auto`, the architect writes the *who builds*
  question with `**Answer:** —` and calls `stop` with `agents-over-5`. qa does the same for more than 5 groups. At the
  resume, the run starts that actor again. Its next `ask_owner` goes to the owner live, also with `auto`, until the
  note logs *clarify answered* or a new *work started*. The run asks no slice count at this stop.
- **One writer per note.** The actor writes its note through the run's operations. An agent started for part of an
  actor's work, such as a slice, writes no note, summary, spec or board. It returns its result to the one who started
  it. It writes a long output to a temporary file and returns the path.
- **One spec is one file in the repository and one ticket folder.** An actor writes its own note and its own summary
  and spec sections, nothing beside them. The operations refuse another actor's note and a section the actor does not
  own.
- **Never rewrite a `## Log`.** Append. The log holds the time of each decision.
- **Only the run writes a run's notes.** A line from anyone else (a session, Codex, the old flow, the owner by hand)
  stops the run with `foreign-line`, until `spec-run resume <ID> --accept-lines`.
- **Work holds no answer the owner did not give.** A choice taken alone is `assumed`, with its reason, and the critic
  reads it as open. Nor does the code: an `assumed` choice is asked before it is built, and the code stays as it was
  until the answer. That covers a rider of an answer. It also covers a fix that a finding asks for and that is itself a
  choice. With `auto`, *Auto* names who answers. The owner sees the answer at the final review.
- **Ask once, ask everything.** A stop with no question in it is a stop people learn to skip.
- **A finding that no commit of the spec made reachable is outside the spec, and no other.** Before saying so, find the
  commit that opened the path to it (the route, the credential, the caller: `git log -S`), not only the blame of the
  line that fails. A finding the spec opened is fixed in it, or asked as its own.
- **Never fabricate a result.** A gate row records what a command printed, where it ran. A row that cannot pass is a
  question, never a deleted or softened row.
- **The gate is not optional and not last-minute.** The architect names the places before any code exists. Close
  refuses a red gate.
- **At most one extra file, and it does not outlive the close.** The summary does not either.
- **A push in a public repository waits for the owner.** Before each push, run
  `gh repo view --json visibility --jq .visibility`. It prints `PUBLIC` or nothing: stop with `public-push` and the
  command. This holds for the build cycle's push. It holds also after a yes at the final review that does not name the
  push. The pull request of an `auto` spec comes after close, so the run pushes nothing and writes the reason into
  the closing actor's note, as *The pull request* says.
- **The flow commits, and the build cycle pushes the branch it is on** to run CI, and nothing else. A push to a
  deploying branch, a tag, a merge or a pull request needs the owner's request. The one exception is the pull
  request of an `auto` spec, after the owner's yes at the final review. A failing hook is fixed, never bypassed.
- **The hook names the commands, and the actors run them.** No actor invents a test command from the file tree.
- **The vault is written through the operations only.** A note edited on disk under a running Obsidian is a note
  Obsidian can overwrite. The vault plugin blocks `rename` and `move`.
