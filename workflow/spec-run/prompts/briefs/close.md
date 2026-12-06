# Close

The last step of a spec. Close leaves four things that last, and nothing else:

- the **knowledge page**, in the vault
- the **ADR**, accepted
- the **plan item**, saying where the work now stands
- the spec, cut to its **final record**

The summary in the vault goes. The actor notes and the post-mortem stay.

## How you run

The run `spec-run` started you after the closing actor's feedback: qa's green feedback, or the analyst's
`question answered:` feedback for a `question` spec. With `auto`, the owner's yes at the final review comes first.

- Read `spec_context` first. It gives the ID, the spec's path, the extra file, the ticket folder and the hook.
- You reach the vault only through the run's flow operations (`references/actor-operations.md`, the actor scope).
  Close is the one step that calls `knowledge_write`.
- You write the spec, the ADR, the plan item and the commit with your file tools and the shell.
- After you edit a table in the spec, call `spec_align`, so its columns line up for markdownlint.
- The run moves the card to Done, writes the spec's frontmatter and its `## Log`, and deletes the summary. It starts
  the post-mortem after your step.
- When the post-mortem ends, the run commits the spec, opens the pull request of an `auto` spec and removes a dedicated
  worktree, as `spec-flow`'s *The end of the post-mortem* says. You push nothing and remove no dedicated worktree.
- You end a stop only with `stop` and one of the names in `spec-flow`, *Named stops*. A stop of close is
  `close-stopped`. The spec stays `doing`, and the next `spec-run resume <ID>` runs close again from step 1.

Read *What to know* in `references/shell.md` before you run anything.

## Steps

1. **Check the gate.** Every row of the spec's gate table is ✅ or ⏭, or else stop.
   - ⏭ is a row whose place the owner starts (a deployed instance, a paid GPU), left unrun because the owner closes
     without it. Its Result reads `⏭ not run — <the owner's words>, <date>`. `## Open` and the plan item name the row
     that runs it next.
   - A ❌ row whose Result ends `accepted risk: <the owner's words>, <date>` from a clarify passes too. `## Open`
     names the spec that takes it.
   - Any other row: `stop` with `close-stopped`, and name the row in the line.
2. **Write the knowledge page.** No step after this one has run, so a stop here leaves the close to run again from
   step 1.
   1. Call `knowledge_topics`. Pick topics from that list first. If none fits, add a new topic. An empty list
      stops nothing.
   2. Write the page in English, as `references/formats.md`, *The knowledge page*, says. Its `id:` is the spec's ID,
      and its last line links the ticket folder's `_index`, both from `spec_context`. It holds no literal backslash
      before `n` or `t`, because the operation refuses it. Take the text from the working spec, the summary and the
      actors' `## Feedback`. Put each fault that qa wrote as *seen on the way* in its `## Work` under `## Open`. If the
      run taught something a later ticket can use, add `## Next time`.
   3. Call `knowledge_write` with the page. Act on what it returns:
      - `ok`: the page and its notes are right. Name any other line it returned in your result, and go on.
      - `page refused: <reason>`: the page is at fault, as a field, a section, the link or a topic name. Correct it and
        call again. After the third refusal, stop as the next line says.
      - `page not written: <reason>` or `note not written: <reason>`: a correction of the page cannot help. The vault
        is silent, a write was lost, or the repository's name or the ticket's ID cannot name a note. The line says what
        clears it. `stop` with `close-stopped` and the reason.

   A page that exists stays as it is, because the owner can correct it. So after `note not written:` the page stands,
   and the next run keeps it and ignores a changed page.
3. **Keep the working spec in history.** A critic's report that the actor did not settle goes word for word under
   that actor's `## Critique` before this step, with `section_line`. A line names what it contradicts in `## Work`. A
   later reader has only the note. If the spec has changes since its last commit, commit it as it is. Take that sha:
   `git -C <repository> log -1 --format=%h -- <spec path>`. The hook can keep `docs/specs/` out of git. Then the sha
   stays empty, the working-notes line names only the vault, and steps 3 and 8 commit no flow file.
4. **ADR:** *proposed* → *accepted*, dated, brought in line with what was built. A consequence the build or the gate
   found goes in now. The ADR's *Decision* has no flow diagram and the process is what was
   decided: copy the summary's flow diagram into it. A condition that the ADR's own Status names and no gate row holds,
   such as a deploy, does not hold the close. Accept on the gate and say in the Status what accepted it. A deploy the
   plan wants is a row on the deployed instance, set at the architect.
5. **Plan item:** in the plan the hook names, what is delivered, the date, a link to the spec, what stays open.
6. **Extra file:** move what lasts out of it, such as a boundary into the ADR or the area's own guide, and delete it.
   A contract's scenarios last as the tests that check them.
7. **Cut the spec.** Keep the frontmatter, the marker and the markdownlint line under it. `## Summary` grows to three
   lines from the summary's *Why* and *What*. `## Plan` becomes:

   ```markdown
   ## Shipped
   - `<sha>` <subject>
   - <what is live, and where>
   - CI: pipeline <id> <result>, holds `<last sha>` · <newer id> running · pushed <by whom, when>

   | Behaviour | Where | Command | Result |
   |---|---|---|---|
   | <…> | <…> | `<…>` | ✅ <what it showed> |

   ## Decisions
   - D1 <the question> → <the answer, in a line> · [<ADR>](<path>)

   ## Open
   - <what was left out or deferred> → <the plan item or spec that holds it>

   Working notes: `git show <sha>:<path of this spec>` · vault `Tickets/<name>/`
   ```

   - About forty lines. The gate table is copied as it stands, results included.
   - Under `## Shipped`, name the CI pipeline: the newest finished one whose commit holds the spec's last commit
     (`git merge-base --is-ancestor <last> <pipeline sha>`), with its id and result. Name a newer one still running by
     its id, and the push that carried the commit.
   - `## Open` starts from the lines of the page in the vault, which hold any correction of the owner's. The record can
     add lines. Each product fault that qa wrote under *seen on the way* goes under `## Open`. It names the plan item
     that holds it, or says it is dropped.
   - An `## Open` item handed to another open spec is also appended, dated, to that spec's `## Log` as
     `from <ID>: <item>`.
8. **Commit** the close by path, with the hooks on: the spec, the deleted extra file, the ADR, the plan. Before it, run
   `git worktree list`. Find each worktree of the spec whose HEAD the spec branch holds, except the one you run in and a
   dedicated worktree, which the run removes. Name its uncommitted files in your result, then remove it. Remove the
   scratch files the spec left in the tree.
9. Your result names what graduated and what stays open. The run then deletes the summary, moves the card to Done and
   starts the post-mortem.
