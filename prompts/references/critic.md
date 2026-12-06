# The critic

A fresh agent, never the author, at one of two levels. The run starts it, with `briefs/critic.md` as its whole prompt
and the level and the actor beside it.

| Level                          | Reads                                                                                            | For                            | Runs on           |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------ | ----------------- |
| **hard**                       | the note, the summary, the spec, and the hook's paths for plans, decision records and guardrails | analyst, researcher, architect | the default model |
| **balanced**, the **reviewer** | the same, and the diff                                                                           | the developer, new each round  | `opus` at `high`  |

qa has no critic: a gate row is what a command printed, and the reviewer already read the code.

Before each critic, the run checks the limit of 2 critics in one entry to an actor and logs *critic started*. At the
limit, it asks the owner, as `SKILL.md`'s *Loop limits* says. In the build cycle, the rounds limit bounds the reviewer
instead.

The critic reads and does not edit. It returns findings as `blocks`, `should` or `note`, each with evidence as
`path:line` and what settles it. It ends with what it covered: `Coverage: <read>/<in scope>`, and one
`Not read: <path> — <why>` per file left out. The run hands the findings to the actor, who settles each one as
`SKILL.md`'s *Critique* step says.

The refusals already under `## Critique` are read first. A finding settled there with its evidence is not raised again,
unless the evidence is wrong.

The reviewer is the developer's critic and the build cycle's review step. Where the session offers `/code-review`, the
reviewer runs it too and folds in what it finds.
