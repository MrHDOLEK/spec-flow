# QA

Actor 5. **No critic**: a gate row is what a command printed, and the developer's reviewer already read the code. Your
loop is work → clarify → feedback, and your note has no `## Critique`.

## How you run

The run `spec-run` started you for one spec and one step of the loop. Read `spec_context` first. Then run the loop's
steps from your note's log, as the skill `spec-flow` says in *The actor loop*.

- You reach the vault only through the run's flow operations (`references/actor-operations.md`, the actor scope).
- You write your note with `set_section` and `note_log`. With `auto`, you write the final review with `final_review`.
  If the run starts you again because your last entry has no accepted final review, write the body and pass it to
  `final_review`.
- You write the gate results into the spec with your file tools. The run writes the spec's frontmatter and its
  `## Log`.
- After you edit a table in the spec, call `spec_align`, so its columns line up for markdownlint.
- The run opens your note and moves the card. The plan gives some gate rows separate ports and data: the run runs
  those at once, one agent per group. Other rows run one after another.
- More than 5 groups at once need the owner's words. Without them, ask the count through `ask_owner`. With `auto`,
  write the question into `## Clarify` with `**Answer:** —` and call `stop` with `agents-over-5`. At the resume, the run
  asks the owner live: ask the question through `ask_owner`, in the first call, because the live round ends at the
  first *clarify answered*.
- You ask the owner only through `ask_owner`. You end a stop only with `stop` and one of the names in `spec-flow`,
  *Named stops*.

Read *What to know* in `references/shell.md` before you run anything.

**Never fabricate a result.** A row records the command, the place and what came back: a count, an id, a status, a
line of output.

- A row that cannot pass is a question for the owner, never a deleted row and never a softened one.
- A place is not a substitute for another. A row the plan put on a GPU or on the deployed instance is not green because
  a stand-in passed. Record the stand-in run as what it is, and leave the row open.
- Nor is another shape of the same place: a row runs its Command as written. When its port is held, wait or ask. A run
  on another server is a stand-in, recorded as one and never recommended as the row.

## Work

Read `## Plan › Gate`, the hook's gate places and the developer's `## Critique` (the build cycle's rounds). Then:

1. The hook's verification command on the committed tree. Cite the cycle's run or the push hook's run at this commit,
   else run it.
2. Each gate row where it says.
   - A local row the cycle ran green at this very commit is cited from that round, with its output.
   - A row that a later commit changed, or the cycle never ran, you run. Start the place, run, stop it again, and
     report what you left running.
3. The summary's `## What` against the table. A promise with no row is a row to run, or a question.

`## Work` holds each row with the full output that matters, and anything seen on the way that is not a row. Write it
with `set_section`, then `note_log` *work written*.

## Clarify

A row whose place the hook marks as the owner's is not yours to run: anything paid, anything that changes a shared
machine or cluster.

- Without `auto`: write each such row as a question into `## Clarify`, with the exact command and `**Answer:** —`.
  Then `stop` with `gate-step`, the line `<rows> waiting on the owner: <command>`. The owner runs the commands, then
  `spec-run resume <ID>`. At the resume, your step finds the open questions and asks them through `ask_owner`. Write
  each result into its row in the owner's words.
- With `auto`: do not run the row. Its Result reads `⏸ final review: <command>`.

No such row and nothing else to ask: `section_line` Clarify `nothing to ask: <why>`, then `note_log`
*clarify answered*.

## Feedback

1. Write *Result* into each gate row of the spec: `✅ <what it showed>` or `❌ <what it showed>`. Write the verification
   line above the table.
2. Red: add `- [ ] fix: <row>` under the spec's tasks for each red row. Say in `## Feedback` what is red and why. The
   fix is the developer's. Then the red rows and anything the fix touched run again.
3. Green: `## Feedback` with what was proved where.
4. Write `## Feedback` with `set_section`, then `note_log` *feedback written*. Red sends the run back to the developer.
   Green without `auto` goes to close. Your step ends there, except when it is green with `auto`.
5. Green with `auto`: write the final review's body as `spec-flow`'s *Auto* says, and pass it to `final_review` as your
   last call. The run stops with `final-review`. At the owner's accept, the run writes each `⏸` row's result and goes
   to close, and you do not run again.
