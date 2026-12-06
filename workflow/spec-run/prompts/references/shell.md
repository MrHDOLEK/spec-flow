# The shell: traps for builds

The flow itself has no shell contract: actors reach it through the run's operations (`actor-operations.md`). This page
holds the traps of a shell, for an actor that builds, tests or runs a gate row.

`python3 scripts/measure.py <session id>` prints each agent's minutes, long waits, tools and tokens from a session
log. It reads no message text.

## What to know

- **No literal backslash before `n` or `t` in vault content.** The vault's command line turns the pair into a line
  break or a tab, so the operations refuse it. A note never holds code with them: cite `path:line`. The spec is a
  repository file and has no such limit.
- **A line that is exactly `## <name>` ends a section.** A body for `set_section` never holds one, also not inside a
  fence.
- The Bash tool is zsh on macOS. `status` is read-only, a `case` inside `$( )` does not parse, an unmatched glob fails
  the command, and `echo ====` fails, because zsh reads a word that starts with `=` as a command lookup. Quote a tool's
  glob: `--include='*.rs'`.
- An unquoted `$pids` stays one word, so `kill $pids` kills nothing: use an array or `${=pids}`.
- macOS has no `timeout`. Bound a command with `perl -e 'alarm 60; exec @ARGV' <command>`. The alarm reaches only that
  process, so stop a child it started by its PID.
- Claude Code only: where the RTK hook rewrites Bash, write the rewritten form yourself (`rtk git log`). Write an
  absolute path (`/usr/bin/grep`) where the filter changes the output. A rewritten call can be refused whole, with the
  calls beside it. An agent in a worktree runs git as `/usr/bin/git`, because Claude Code refuses `rtk git` there.
- Claude Code only: a foreground Bash call moves to the background at its `timeout` in the session, 600 s at most. In
  an agent it moves after 180 s, whatever its `timeout` says. Start a longer run once with `run_in_background`, its
  output in a log, and wait with `Monitor`. Do not split the script.
- Claude Code only: the agents of one session share one scratchpad. Each names its files with its own prefix
  (`developer_`, `qa_`, `pm_`), and the brief of each agent names that prefix.
- A command handed to the owner runs in the owner's shell, not the tool's. It is one line, with no heredoc, no
  `for … do` loop and no bare `VAR=value`, which fish refuses.
- Never `sed -i`: BSD and GNU disagree about its argument. Write a temporary file and `mv`.
- Never run `rename`, or a `move` that changes a link, in the vault. Each opens a window on the owner's screen and
  hangs until it is answered, and a late answer corrupted a note. The vault plugin blocks both. The owner renames by
  hand in Obsidian.
