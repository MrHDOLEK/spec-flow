# The spec flow: how it works and why

A reader's page. `SKILL.md` is the contract, and `INSTALL.md` puts the flow on a machine. This page says what the flow
is.

## The approach

One change is one spec. Five actors carry it, and each answers one question:

| Actor          | Question                             |
| -------------- | ------------------------------------ |
| **analyst**    | why                                  |
| **researcher** | what is true today                   |
| **architect**  | how                                  |
| **developer**  | build it, with a proof for each task |
| **qa**         | does it run where the product runs   |

Every actor runs the same loop: **work → clarify → critique → feedback**. The owner decides only inside *clarify*: one
round of questions, the recommended answer first. An actor with nothing to ask says so in a line and goes on. The
critic is always a fresh agent that gets paths, never a summary. It is *hard* for the three who think, and a balanced
*reviewer* for the developer. qa has none, because a gate row is what a command printed. The first three actors build
the ADR (architecture decision record) between them.

Two places hold a spec:

- **The Obsidian vault is the workshop.** A ticket folder holds one note per actor (the long form, every finding cited
  `path:line`), `summary.md` for the owner and the post-mortem. The summary says where the spec stands, why, what, how
  with a flow diagram, and the decisions with their for and against. Under `Knowledge/`, the vault holds one short page
  per closed ticket, with topics and a table, drawn by Obsidian's built-in graph. The board lives in the vault too.
- **The repository is the record.** One spec file holds a line of summary, the plan with its gate and the log, and
  after close the final record. Beside it are the ADR and at most one extra file while building. The summary is
  temporary: close deletes it.

## The run

The run `spec-run` is the flow's manager. The owner starts it in a terminal, and it runs one spec from its next actor
to close, with no Claude Code session open.

```text
 owner ─ spec-run new / start ID ─▶ the run (a terminal process)
                    │
                    ▼  the next actor, from the spec file and the note logs
   ┌──────── each actor: a fresh Claude Code process ──────────────────┐
   │  the run's own system prompt with its brief, and the operations   │
   │                                                                   │
   │   work      long form → vault: 0N-actor.md ## Work                │
   │   clarify   ask_owner → the run asks in the terminal → answers    │
   │   critique  a FRESH critic process (paths, never a summary)       │
   │   feedback  short form → summary.md + spec.md                     │
   └───────────────────────────────────────────────────────────────────┘
                    │  the run: bump, card, next actor
                    ▼
   analyst → researcher → architect → developer ⇄ qa → close
                                        └─ build cycle ─┘     │
                                  review → tests → fixes       └─ post-mortem
                                  (local first, then CI)          proposals → owner's yes → actions
```

The run stops only at a named stop (`SKILL.md`, *Named stops*). Examples are a closed terminal at a question, an
unanswered permission, a gate step for the owner, a loop limit and a silent child. It writes the reason
into the note first, and no process stays. `spec-run resume <ID>` asks the same thing again and goes on. Mastra Studio
shows each run, each Claude Code call and each flow call.

`auto` lets the agents take the recommended answers. The owner then reviews the whole result in the summary after qa.
The owner's yes starts close and the post-mortem. If the repository allows it, a pull request follows. `--noauto`
turns it off and asks about the decisions so far. `SKILL.md`'s *Auto* holds the rules.

A repository or a single spec can ask for a dedicated worktree. When the post-mortem ends, the run removes a clean and idle
worktree. `SKILL.md`'s *Dedicated worktree* holds the rules.

A session with no spec starts brainstorming. Its hand-off opens the spec through the `spec-run` MCP server and names
the `spec-run start <ID>` line for the owner. A brief goes straight to the analyst, which asks only what the brief and
the files leave open.

The brief names the kind of work, and the spec enters where the kind belongs:

| Kind                                        | Enters at                           |
| ------------------------------------------- | ----------------------------------- |
| `change`                                    | the analyst                         |
| `fix`, a wrong behaviour with a known cause | the developer, with a one-task plan |
| `continue`                                  | where the spec stands               |
| `question`, whether to do something         | the analyst, and it can close there |

A fix that turns out to need a decision goes back to the architect. The developer and qa share the **build cycle**:
review → tests → fixes in rounds. It runs local until the critic has nothing left, the proofs and the pre-commit pass
and the product runs. Then it commits and runs CI. Three red rounds on the same item, or anything unfixable, go to the
owner. Close accepts the ADR, updates the plan item and cuts the spec to its record. The run then deletes the summary and
starts the one post-mortem of the whole run.

## Memory and delegation

- The conversation is not the memory. The files are: the actor's note (long form), `summary.md` (the owner's page) and
  the spec (plan and log). The next actor reads its predecessors' `## Feedback` and the summary, never their whole
  work.
- State is two fields and a log: `step` and `status` in the frontmatter, and the lines *work written*, *clarify
  answered*, *critique settled* and *feedback written* in the note. The run computes the next actor from them. An
  interrupted step resumes at the first missing line.
- Each actor is a fresh process, so the run goes on to the next actor at once.
- The critic and the post-mortem never inherit an actor's context. They get paths and read for themselves, which is
  why they cannot confirm its conclusions.

| Who         | How the run starts it                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------- |
| an actor    | a fresh process with its brief                                                                                        |
| researcher  | the same. It sends four questions to four read-only agents in parallel                                                |
| critic      | always a fresh process: hard, or the developer's reviewer. qa has none                                                |
| developer   | one implementer, or one agent per slice the plan names, each in its own worktree                                      |
| qa          | rows at once only with separate ports and data from the plan. Paid or shared steps go to the owner as a ready command |
| post-mortem | a fresh process after close, reading the whole ticket folder                                                          |

The prompt is always the run's base prompt, the brief, the listed references and the language lines, plus paths, never
a summary. An actor asks the owner through `ask_owner`: the run
writes the question into the note, shows it in the terminal, and writes the answer back in the owner's words. In its
work phase, the analyst can also ask up to 10 discovery questions per spec: questions with no options, which the
owner answers in words. The developer, its agents, the reviewer and qa run on `opus` at `high`. Everyone else runs
on the default model.

## By example: the architect's run on PRJ-26

One `spec-run start PRJ-26`, read top to bottom:

1. **Start and work.** The run reads the spec file and the note logs: the next actor is the architect. It opens the
   note, moves the card, bumps the spec and starts the architect with its brief. The architect reads the analyst's and
   the researcher's feedback and writes `## Work`.
2. **Clarify.** The architect writes three decision points under `## Clarify` and calls `ask_owner`. The run shows the
   questions in the terminal, the recommended option first. It writes the answers into the note in the owner's words
   and logs *clarify answered*. The architect waits in the same turn.
3. **Critique.** The run starts a fresh hard critic with the note, the summary and the spec. The critic returns
   findings as `blocks`, `should` or `note`. The run hands them, as written, to the architect, who settles each one and
   writes `## Critique`.
4. **Feedback and on.** The architect writes `## Feedback`, the summary's *How* and *Decisions*, the spec's *Plan* and
   the ADR as proposed. The run moves the card to Developer, bumps the spec and starts a fresh developer.

The owner closes the terminal while the questions of step 2 wait. The run writes `run suspended: clarify: <IDs>` and
ends. `spec-run resume PRJ-26` asks the same questions again.

## Where the owner decides

The owner decides in an actor's clarify: scope at the analyst, decisions and who builds at the architect, paid steps at
qa. The owner also decides at a build cycle stuck after three red rounds. At the post-mortem, the owner says yes or no
to each lesson. With `auto`, the owner's clarify moves to the final review, and `SKILL.md`'s *Auto* names
the stops that remain. A loop limit always asks the owner what comes next (`SKILL.md`, *Loop limits*). So does a plan
with more than 5 agents at once for one actor (`SKILL.md`, *Rules*).

## Mechanics

- `SKILL.md` is the shape.
- `prompts/` holds the run's base prompt and each actor's brief.
- `src/` is the run: the order, the limits, the stops, the operations and the vault client, in
  TypeScript.
- `references/` links to `prompts/references/`. It holds the operations, the formats, the critic,
  the build cycle, the post-mortem and the shell traps.
- `INSTALL.md` reproduces the flow on a new machine.

Facts about a repository live in one place, the project hook in `docs/specs/README.md`, which points at files and
restates no rule.
