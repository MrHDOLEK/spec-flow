# The flow's operations

The run `spec-run` serves the flow's operations as MCP (Model Context Protocol) tools. This page is their contract, for
the readers of the briefs.

| Scope   | Who calls                                                        | Served by                                                 | A call names                                                 |
| ------- | ---------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| actor   | each actor of a run, its critic and the developer's slice agents | the run, in its own process, one server per actor process | nothing more: the run knows the spec, the actor and the step |
| session | a Claude Code session or Codex                                   | `spec-run mcp`, over stdio                                | the spec, and for a note write the actor                     |

## The operations

The critic and a slice agent get the read operations only: `spec_context`, `note_read`, `knowledge`,
`knowledge_topics` and `vault_page_read`. In the table, *every actor* means the five actors, close and the post-mortem.

Each operation returns text. A refusal starts with `refused:` and names the rule. The vault answers keep the plugin's
texts, such as `Error: … not found` and `Created: <path>`.

| Operation                                | Arguments                                                                                                                                                                                                                                                                                                             | Result                                                                                                 | Actor scope                                                             | Session scope |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------- |
| `spec_context`                           | `spec` in the session scope                                                                                                                                                                                                                                                                                           | ID, title, name, spec path, ticket folder, mode, `auto`, step, status, branch, worktree, the hook text | every actor                                                             | yes           |
| `note_read`                              | `actor`. Session scope adds `spec`                                                                                                                                                                                                                                                                                    | the note's text                                                                                        | every actor, any note of its spec                                       | yes           |
| `set_section`                            | `section`, `body`. Session scope adds `spec`, `actor`                                                                                                                                                                                                                                                                 | `ok` or a refusal                                                                                      | own note only                                                           | yes           |
| `section_line`                           | `section`, `text`. Session scope adds `spec`, `actor`                                                                                                                                                                                                                                                                 | `ok` or a refusal                                                                                      | own note only                                                           | yes           |
| `note_log`                               | `line`. Session scope adds `spec`, `actor`                                                                                                                                                                                                                                                                            | `ok`                                                                                                   | own note only                                                           | yes           |
| `summary_section`                        | `section`, `body`. Session scope adds `spec`                                                                                                                                                                                                                                                                          | `ok` or a refusal                                                                                      | own summary sections only                                               | yes           |
| `ask_owner`                              | `questions`: each `id`, `options` (`key`, `label`, an optional one-line `description`), `recommended`, and its decision `kind`. A discovery question has no `options` and no `recommended`. The owner-language fields are below                                                                                       | each answer: `id`, `key`, the owner's words                                                            | the five actors only: not close, the post-mortem, the critic or a slice | no            |
| `stop`                                   | `name` (a named stop), `line`. With `postmortem-actions` also `entry`: the whole post-mortem entry, its `- [ ] A<n> — …` lines included                                                                                                                                                                               | `stopped: <name>. End your step now.`, or a refusal                                                    | every actor                                                             | no            |
| `knowledge`                              | `words`                                                                                                                                                                                                                                                                                                               | paths, `no page for <words>`, or `the vault did not answer`                                            | every actor                                                             | yes           |
| `knowledge_topics`                       | none                                                                                                                                                                                                                                                                                                                  | topic names                                                                                            | every actor                                                             | yes           |
| `knowledge_write`                        | `page`                                                                                                                                                                                                                                                                                                                | `ok`, `page refused:`, `page not written:` or `note not written:`                                      | close only                                                              | no            |
| `final_review`                           | `body`                                                                                                                                                                                                                                                                                                                | `stopped: final-review. End your step now.`                                                            | qa, or the analyst at the run's `final-review` step, with `auto`        | no            |
| `write_hand_off`                         | `text`: the hand-off, with `####` for its parts                                                                                                                                                                                                                                                                       | `ok` or a refusal                                                                                      | the five actors and a slice, after the run's context-limit message      | no            |
| `vault_page_read`                        | `path`, under `Tickets/` or `Knowledge/`                                                                                                                                                                                                                                                                              | the page's text                                                                                        | every actor                                                             | no            |
| `spec_align`                             | none                                                                                                                                                                                                                                                                                                                  | `aligned: <n> tables`                                                                                  | every actor but the critic and a slice                                  | no            |
| `spec_new`                               | `title`. Optional: `id`, `brief` or `work` text, `worktree`, `auto`, `kind`, `issue` (a positive integer). On the default branch it creates and switches to a new branch: the issue number, or else the spec ID. With `worktree`, the worktree gets that branch. On any other branch it stays and records that branch | the spec path and the ticket folder                                                                    | no                                                                      | yes           |
| `board_init`, `board_sync`, `board_show` | none                                                                                                                                                                                                                                                                                                                  | the board's text or counts                                                                             | no                                                                      | yes           |
| `spec_status`                            | `spec`, optional `history`                                                                                                                                                                                                                                                                                            | the run's status, or the run's log lines from the notes                                                | no                                                                      | yes           |

The named stops are in `SKILL.md`, *Named stops*.

## Rules every operation keeps

- `set_section` refuses a section outside `Work`, `Clarify`, `Critique`, `Feedback`, and refuses `Critique` in qa's
  note.
- `summary_section` refuses a section the actor does not own:
  - analyst: `Why`, `What`
  - researcher: `What`, its *Constraints* part
  - architect: `How`, `Decisions`
  - the others: none. `Where it stands` is the run's.
- A body or line that holds a literal backslash before `n` or `t` is refused. The vault's command line turns that pair
  into a line break or a tab.
- A line that is exactly `## <name>` inside a body is refused, because it ends the section.
- In the session scope, a write to a spec that a run holds lands. A run holds a spec while its run is in the store and
  has not ended with success. A failed run holds it too, until a resume or a new `spec-run start`.
  - `note_log` writes the line itself.
  - `set_section`, `section_line` and `summary_section` also append `session wrote: <operation> <section>` to the log
    of the note they name. For `summary_section`, that is the note of the actor that owns the section.
  - The run's next check finds the line and stops with `foreign-line`, until `spec-run resume <ID> --accept-lines`.
- The actor writes the spec file's own sections and the ADR with its file tools in the repository. The run writes the
  spec's frontmatter and its `## Log`.

## What the run keeps

The run serves none of these: `bump`, `move_card`, `open_note`, `reopen`, the loop limits, the next actor, `set_auto`,
`auto_answers`, `auto_pr_check`, the worktree functions.

## What `ask_owner` writes

`ask_owner` refuses a question ID whose `**Answer:** —` is not in the actor's `## Clarify`. So the note holds every
question first. Each terminal shows the `description` of an option on its own line under the label. The run writes no
description into the note.

The note holds the record language only. When the owner's language differs from the record's, each question carries
its words in the owner's language:

| Field              | Where         | Required                          |
| ------------------ | ------------- | --------------------------------- |
| `ownerText`        | each question | always                            |
| `ownerLabel`       | each option   | always                            |
| `ownerDescription` | each option   | when the option has `description` |

`ask_owner` refuses a question that lacks a required field, also with `auto`. Both terminals show these fields in place
of the question text, the label and the description. The run writes none of them into the note. Enter on an option
keeps its `label` as the owner's words. When both languages are the same, the terminals show the plain fields.

Under each answered question the run writes one line:

```markdown
**Answer:** <key>. "<the owner's words>" (owner, <date>)
```

The owner's words become one line. Then the run logs *clarify answered*, and the operation returns the answers. The
terminal closes before an answer: the run writes `run suspended: clarify: <IDs>` and stops. `spec-run resume <ID>` asks
the open IDs again.

## The discovery question

A discovery question has no `options` and no `recommended`. The owner answers it in words. ADR_0007 decides it.
`ask_owner` refuses the whole call and writes nothing in these cases:

- A question has no options and names `recommended`, or has options and names no `recommended`.
- The actor is not the analyst, or the analyst's note logs *work written* since its last *work started*.
- The `discovery answered:` lines of the whole analyst note, plus the call's discovery questions, pass 10.
- With `auto`, the answer policy would let an agent answer a discovery question. A question that the floor holds
  still waits for the owner.

Each terminal asks for the owner's words at once, with no list. Under each answered discovery question the run writes
`**Answer:** other. "<the owner's words>" (owner, <date>)`, and it logs `discovery answered: <ID>`. A call logs
*clarify answered* only when it held a question with options, so a discovery answer leaves the owner's live round
open.

An agent's own `AskUserQuestion` is refused. The message names `ask_owner` only to a role the run serves it:

| Role                   | Message                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| one of the five actors | "Ask through ask_owner, after the question is in ## Clarify"                                                                     |
| the critic, a slice    | "Your step asks the owner nothing. Put the question in your result: the one who started you asks the owner."                     |
| close                  | "Close asks the owner nothing. Stop with close-stopped and name what the owner decides in the line."                             |
| the post-mortem        | "The post-mortem asks the owner nothing. Propose it as an action in your entry: the run asks each action at postmortem-actions." |
