# SF-1 — architecture

Every agent of SF-1 reads this file first: each frame step, each lane, each single agent and each fix run. It holds
the parts, what each owns, what crosses between them, the rules each check holds, and one task file per slice. The
decisions are in [ADR_0002](../ADR/ADR_0002.md). The drawing is
[spec-run-3-components](../architecture/spec-run-3-components.drawio.svg). The close deletes this file.

Short names: `E/` is `src/core/process-engine/`, `P/` is `src/processes/spec-flow/`, `A/` is `src/adapters/`, `B/` is
`src/bridges/`, `M/` is `src/machine-upkeep/`, `C/` is `src/command-line/`. A library name with no prefix is a folder
under `src/lib/`. "Design" is the approved design in the analyst's note. "Part 13" is its folder map.

## 1. The parts

| Package                        | Rank | Owns                                                                                               | Imports                                                                                                                                        |
| ------------------------------ | ---- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/<concept>`            | 0    | One generic library each. Its names hold no engine word and no process word.                       | Other libraries, by declared edges only                                                                                                        |
| `src/core/process-engine`      | 1    | The engine: claim, execution state, agent turns, human requests, guards, planner, step graph host  | Libraries, and its own lower layers                                                                                                            |
| `src/processes/<process>`      | 2    | One process definition each, with its words, rules and services: `spec-flow`, `research`, `coding` | Libraries, an engine layer `index.ts` of rank ≤ its own layer, its own process                                                                 |
| `src/machine-upkeep/<service>` | 2    | Setup and upkeep of this computer, outside any execution                                           | Libraries, engine `values`, `rules`, `io`                                                                                                      |
| `src/adapters/<adapter>`       | 3    | One outside program, store or file format each                                                     | Libraries, an engine layer `index.ts` of rank ≤ its own layer but never `dsl`, the process `values` and `io` it implements                     |
| `src/bridges/<bridge>`         | 4    | One outside framework each that hosts or observes the engine                                       | Libraries, engine `runtime` and below, engine `api`                                                                                            |
| `src/command-line`             | 5    | `commands`, `views`, `run-server-routes`, `start-up`                                               | Engine `api`, `dsl`, `runtime` types, process `api` and `dsl`, `machine-upkeep`. Adapters and bridges only from `start-up`, through `import()` |

Places outside the seven packages:

- `src/import-guard/`, `src/extension-scenarios/` and `src/run-continuity/`
- the entry files `src/cli.ts` and `src/mastra/index.ts`
- `scripts/` and `bin/`
- the folders of today `src/machine-setup/`, `src/flow-record/` and `src/worktrees/`

The parts by name, from part 13 and the design's parts 5.8 and 5.9:

| Package        | Parts                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Libraries (1)  | `pipeline`, `write-sequence`, `command-contract`, `command-help`, `similar-names`, `scope-registry`, `deadline-waits`               |
| Libraries (2)  | `resource-scope`, `markdown-sections`, `layered-settings`, `shell-words`, `regex-literal`, `error-text`, `secret-redaction`         |
| Libraries (3)  | `version-order`, `child-environment`, `install-root`, `clock`, `spawned-programs`, `git-commands`, `folder-lock`                    |
| Libraries (4)  | `text-files`                                                                                                                        |
| Adapters (1)   | `coding-agent`, `model-agent`, `notes-vault-plugin`, `notes-folder`, `note-write-lock`, `spec-files`, `execution-store-database`    |
| Adapters (2)   | `notes-search-index`, `vault-knowledge`, `version-history`, `test-command`, `secret-store`, `settings-files`, `prompt-files`        |
| Adapters (3)   | `progress-log-file`, `key-agent`, `agent-browser`, `terminal-panels`, `agent-accounts`, `context-windows-file`, `call-target-facts` |
| Adapters (4)   | `scratch-folders`, `machine-parts`, `note-lint`, `run-server-client`, `skill-files`, `spec-kit-files`                               |
| Bridges        | `workflow-host`, `trace-export`, `agent-tool-server`, `terminal-view`                                                               |
| Machine upkeep | `machine-install`, `agent-accounts`, `settings-editing`, `notes-maintenance`                                                        |

## 2. The engine's eleven layers

A file imports only its own layer and lower ones. A process or an adapter uses the same layer names. Each layer has
one `index.ts`, and other packages import a layer only through it.

| Rank | Layer          | Owns                                                                                                                                           | Libraries it imports |
| ---- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 10   | `dsl`          | The functions that write a process definition                                                                                                  | any                  |
| 9    | `api`          | `ProcessComposer`, the frozen definition, the execution services                                                                               | any                  |
| 8    | `runtime`      | The claim, open executions, the execution scope and its one writer, `RecordedAppend`, the host step executor, the hang-up, `EngineConfig`      | any                  |
| 7    | `planning`     | The planner, plan checks, plan rules, `explain()`                                                                                              | pure only            |
| 6    | `operators`    | The step kinds, the step scope, the turn launcher, human requests                                                                              | any                  |
| 5    | `io`           | Interfaces to the outside: runner, turn host, human channel, documents, version history, context source, post-run action, task work, telemetry | any                  |
| 4    | `rules`        | Tool-call rules, permission modes, answer policies, guards, the counted limit, the stop policy                                                 | pure only            |
| 3    | `reducers`     | `evolve`, turn state, stop rank, context meter, progress line, execution status                                                                | pure only            |
| 2    | `storage`      | The store interface, its contract suite, the stored names codec                                                                                | pure only            |
| 1    | `values`       | Plain data: state, events, tool calls, verdicts, requests, stops, ids                                                                          | pure only            |
| 0    | `descriptions` | `Describable` and `Description`, for `explain()`                                                                                               | pure only            |

The pure libraries are `pipeline`, `write-sequence`, `regex-literal`, `shell-words` and `markdown-sections`. Also
pure are `similar-names`, `layered-settings`, `error-text`, `version-order` and `secret-redaction`. A type of a port
library comes in with `import type`.

## 3. What crosses

- **Declared edges.** Only these edges join two libraries, two adapters or two bridges. Any other fails check 9.

  | From                                                | To                  |
  | --------------------------------------------------- | ------------------- |
  | `B/workflow-host`                                   | `B/trace-export`    |
  | `A/notes-folder`                                    | `A/note-write-lock` |
  | `git-commands`                                      | `spawned-programs`  |
  | `folder-lock`, `spawned-programs`, `deadline-waits` | `clock`             |
  | `command-help`                                      | `similar-names`     |
  | `secret-redaction`                                  | `regex-literal`     |

- **Adapters by key.** A definition names an adapter part by key, as data. `C/start-up` maps each key to a factory in
  `EngineConfig`. The planner refuses an unknown key.
- **Processes never import each other.** A part that two processes share moves down into the engine or a library.
- **Between agents:** the frame commit, the place exclusion files (one file per place under
  `src/import-guard/place-exclusions/`), and this file. Nothing else.
- **Stored names** cross the merge. The table below lists them. No row held `operatorFlags`, and the four settings
  keys `engine.operators.*` left with the old loops in slice 13.

| Stored names            | Names                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| Kept from `4b9efb0` (1) | the table `spec_run_snapshots`, its columns and JSON keys, the lock path `locks/<ID>.lock`  |
| Kept from `4b9efb0` (2) | the workflow id `specRun`, every step id, `runKey`, the telemetry keys, every log line form |
| Kept from `4b9efb0` (3) | the settings keys, runner and tool names, `auto: true`, the board lock path                 |
| Added by SF-1 (1)       | `autonomy`, `agentAnswering`, `sequences`, `answers`, `archiveChosen`, `archivePlace`       |
| Added by SF-1 (2)       | `research_snapshots`, `coding_snapshots`, the key `<process>-<subject>`                     |

## 4. The checks

`src/import-guard/boundary-map.ts` is the one map of places and layers. Every check reads it.

| #   | Refuses                                                                                                                                         | Tool                   | On from      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------ |
| 1   | A file under `src/` or `bin/` in no mapped place                                                                                                | dependency-cruiser     | 1            |
| 2   | An import the package table forbids                                                                                                             | dependency-cruiser     | 1            |
| 3   | An import against the layer rank, or a library missing from its layer's list                                                                    | dependency-cruiser     | per module   |
| 4   | A cross-package import that does not end at an `index.ts`                                                                                       | dependency-cruiser     | per module   |
| 5   | An npm path not on its package's row, or `vitest` in a production file                                                                          | dependency-cruiser     | 1            |
| 6   | A `node:` module in the engine or a process, other than `node:path` and `node:crypto`                                                           | dependency-cruiser     | per module   |
| 7   | `process`, `Date.now`, `Math.random`, `setTimeout`, `setInterval`, `new Date()` in the engine, a process or a pure library                      | Biome plugin, own test | per module   |
| 8   | A cycle: file level without type-only edges, folder level over the seven new roots with them                                                    | dependency-cruiser     | 1            |
| 9   | An edge between two adapters, bridges or libraries that is not declared                                                                         | dependency-cruiser     | per module   |
| 10  | An import of `command-line` from a file other than the two entry files                                                                          | dependency-cruiser     | 9            |
| 11  | A word of the wrong list in a name: process words in the engine and bridges, runner words in the engine, engine and process words in a library  | own test               | 2, 6, 13, 14 |
| 12  | A process word as a string literal outside that process's `values`                                                                              | Biome plugin           | 3            |
| 13  | A write to an execution state field outside `reducers`                                                                                          | own test               | 11           |
| 14  | `extends` of an engine class outside its layer                                                                                                  | own test               | 3            |
| 15  | `vi.mock` or `vi.doMock`                                                                                                                        | Biome plugin           | 1            |
| 16  | An `import()` whose path is not a string literal                                                                                                | own test               | 9            |
| 17  | A missing path that a tool needs, or a `scripts/` file outside `tsconfig.json` or `biome.json`                                                  | own test               | 1            |
| 19  | A call of `AgentRunner.start` outside `E/operators/agent-turn`                                                                                  | own test               | 13           |

Check 18 of the design, the list of single pending imports, is gone: D15 excludes whole places. The own test also
holds `plugin scopes match the map`: each plugin's `includes` in `biome.json` equals the places of its check.
Check 7 has two parts. The Biome plugin holds the clock, randomness and timers. The own test holds the global
`process`, `globalThis.process` and an import of `node:process`, because GritQL cannot limit a local binding to its
scope. Check 16 is an own test, because the cruiser does not record an `import()` whose path is not a literal. The
must-fail samples of check 11 hold no `LineClaimed`, because `line` is not a refused word.

**Frozen files.** Normal work changes none of them. A change needs `AGENTS.md` or a file in `docs/ADR/` in the same
commit, and the commit guard refuses it otherwise from slice 14.

- the lint and import checks: `biome.json`, `.dependency-cruiser.mjs`, `code-patterns/*.grit`, `src/import-guard/**`
- the tool files: `tsconfig.json`, `knip.json`, `.markdownlint-cli2.yaml`, `vitest.config.ts`, the `scripts` block of
  `package.json`
- the plain-language check: `.vale.ini`, `vale-styles/**`
- the run's own checks: `config/notes.markdownlint.yaml`, `commit-check/commit-msg`
- the six structure tests, at their moved paths: `src/adapters/prompt-files/skill-paths.test.ts`,
  `src/command-line/commands/command-metadata.test.ts`, `src/command-line/commands/completion.test.ts`,
  `src/mastra/studio-script.test.ts`, `src/adapters/settings-files/configuration-schema.test.ts`,
  `src/adapters/settings-files/profile-briefs.test.ts`
- `commit-guard/pre-commit`

## 5. How the agents work

**Order.** Slices 0 to 12, then 13a to 13d, then 13, then 14. One slice at a time. 19 slice-ends and 5 frame steps.

**A slice with lanes** (0, 2, 3, 5, 6, 14):

1. The frame step, one agent (slice 0 has none). It makes every move and split of the slice and edits every shared
   file. After each move it runs `/usr/bin/git grep -n <old path> -- ':!src'`, and fixes each hit outside `src/`. It
   proves its moves with the verification command whole. One review round reads it, and the orchestrator commits it
   only after a green round.
2. Up to 4 lanes at once, each in its own worktree off the frame commit. A lane changes only the paths it owns. It runs
   only its own proofs with `nix-shell --run "npm test -- -t '<name>'"` and `npm run typecheck`, never the full suite.
3. The join, by the orchestrator, for each lane in turn:

   ```bash
   /usr/bin/git -C <worktree> add -A
   /usr/bin/git -C <worktree> diff --cached --name-only
   /usr/bin/git -C <worktree> diff --cached --binary > <scratch>/developer_<slice>_<lane>.patch
   /usr/bin/git apply --index <scratch>/developer_<slice>_<lane>.patch
   ```

   A path outside the lane's list stops the slice as a planning mistake. Then the orchestrator runs the verification
   command whole, once and alone, in the background.

**A slice with one agent** works its tasks in order in one worktree. A fresh agent takes the next open task in three
cases:

- the run ends
- its context passes half
- a wait passes 5 minutes

**Worktrees.** `../spec-flow-SF-1-lane-<n>` (at most 4) and `../spec-flow-SF-1-solo`, reused from slice to slice. Run
`npm ci` again only after slices 1, 2 and 14, which change `package-lock.json`.

**The move tool** (slice 2 to slice 14) moves one folder and rewrites its importers through the language service:

```bash
nix-shell --run "node scripts/folder-move.ts <old folder> <new folder> --imports-only <scratch>/developer_<slice>_imports-only.txt"
```

It appends each file whose only change is an import line to the imports-only list. The reviewer reads
`/usr/bin/git diff -M --stat` and `/usr/bin/git diff -M -- <file>` for every file not on that list. Nobody reads the
import hunks: the type check, `npm test` and knip prove them.

**Commits and slice-ends.** Agents never commit. The orchestrator commits by path with the hooks on, after a green
review round: each frame step and each slice-end. Then, with a clean tree, it proves the slice-end at its hash:

```bash
mkdir -p ~/.cache/sf1-verify
nix-shell --run 'npm test && npm run typecheck && bash bin/launcher.test.sh && npm run lint && npm run knip && markdownlint-cli2 && vale AGENTS.md README.md' > ~/.cache/sf1-verify/<hash>.log 2>&1; echo "exit $?" >> ~/.cache/sf1-verify/<hash>.log
```

From slice 5 it also runs `nix-shell --run "perl -e 'alarm 180; exec @ARGV' npm run studio:smoke"` into the same log
before the exit line. Only after `exit 0` does it write `- slice <n> ends at <hash>` into the spec's `## Plan`, in
the next commit. A red log is a review round, never a line.

**Rounds.** 24 review points. A round is green with no `blocks` and no `should`. From the fourth round of a point, a
`should` no longer holds it red. A point at its sixth round stops for the owner. The limit is 120 rounds in total.

## 6. The run row's lifecycle

The row in `spec_run_snapshots` is the state that outlives a process. A resume never reads the workflow tool's
snapshot.

| How a row leaves or changes                 | Status                                | What happens                                                                                                                                          |
| ------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| The close ends                              | `success`                             | The row stops holding the spec. The claim is the last thing released, after the final save.                                                           |
| A step fails                                | `failed`                              | The row holds the spec. `spec-run resume` goes on from the place it stopped.                                                                          |
| The process dies (`kill -9`, a crash)       | read as `interrupted` from a dead pid | The row holds the spec. A resume asks the open questions again. A close goes on at the next item. No item runs again once `sequences` holds its mark. |
| A stop or a human request with nobody there | `suspended`                           | The row and its reason are saved, and no process is left. A resume asks again.                                                                        |
| `spec-run abandon <ID>` (slice 0)           | ended                                 | The row stops holding the spec. Its stored form joins the stored names test.                                                                          |
| The store file is deleted                   | none                                  | A new start begins from the spec and the notes. The close checks every item again and skips the done ones.                                            |

The board lock folder holds no file. Its holder file sits beside it as `board-Manager.lock.holder`, with four lines:
the pid, the folder's inode, the holder's token and the folder's modify time in nanoseconds. ext4 can reuse the inode
of a removed folder at once. If the inode and the modify time both match, the holder file names the folder. A rename
keeps the modify time, and nothing writes into a folder whose holder file sits beside it. `Locks` takes a dead
holder's lock over at once. It takes a lock older than 5 minutes over as `flow.sh` does. A failed takeover counts as a
try.

A takeover renames the folder to a private path. If the holder file sits beside the folder, a release does the same.
Then each checks the inode, the modify time and the holder
that it judged. When the holder file sits beside the folder, it then forgets the holder file and removes the folder. The
release and the takeover both forget the holder file while the folder still holds its inode. If the folder holds files
or the release cannot read it, the release stops before the rename. It then keeps the folder and the holder file. A
release or a takeover that finds another inode, another modify time or another holder after the rename puts that
folder back. If the put-back fails, the moved folder stays under its unique name. A rename replaces an empty folder, so
a put-back replaces an empty lock folder that a third taker made during the rename. Node has no rename that refuses
to replace, so this gap stays.

`AGENTS.md`, *Libraries*, names the members of `Locks`. `hold` tries to take the lock up to `policy.tries` times, with
`policy.waitMs` between two tries. The policy field `strayOwnPid` says how a lock of the own pid that this `Locks` does
not hold counts:

- `dead` for the claim
- `live` for the note lock and the board lock

## 7. Must not, for every agent

- No lane changes a path outside its list, and no path is in two lanes.
- No agent commits. No frame step is committed before its review round is green.
- No lane runs the full `npm test`. The full suite runs at the frame step, the join and the slice-end, never two at
  once.
- No `import.meta.url` or `import.meta.dirname` points out of its own folder, except in `src/lib/install-root/`.
- No board lock writes a file inside its folder.
- No gate run uses a `SPEC_LOCK_DIR` other than `/Users/mrhdolek/.cache/spec-flow`.
- No gate run edits or removes a vault file that existed before qa's first row.
- No reviewer reads the move tool's import hunks.
- No fresh agent and no fix run starts without its slice's task file below.
- No stored name of `4b9efb0` changes. No frozen file changes without `AGENTS.md` or an ADR in the same commit.
- No new name holds a catch-all word other than `lib` and `core`. No comment that the task did not ask for.
- Every new test is Arrange-Act-Assert and checks one behaviour once: a contract, a flow, a mechanism or a structure.
  A lane that deletes code deletes the old tests of that code in the same change.

## 8. Task files

The task numbers are the Plan's. A proof in backticks is a test name for the single-test command. The orchestrator
writes each frame commit's hash into its slice before the lanes start.

### Slice 0 — tasks, files owned, proofs, Must not

No frame step. No folder moves.

- **Task 1, lane L1.** Step P. Copy ZZ-1, AG-9 and AG-11 read-only, with `sqlite3 -readonly` on a `mode=ro` URL.
  Redact the copies, and write the resume test on them. Add `scripts/**/*.ts` to the type check and lint. Fix the 3
  errors at `scripts/native-packages.ts:50`.
  - Owns: `scripts/open-row-copies.ts`, `scripts/native-packages.ts`, `src/run-continuity/open-row-copies/`.
  - Owns: `src/run-continuity/resume-copies.test.ts`, `tsconfig.json` `include`, `biome.json` `files.includes`.
  - Proofs: `resumes the owner copies`, `copies hold no path or name`.
- **Task 2, lane L2.** Two runs in one process, and the served hang-up.
  - Owns: `src/run-continuity/two-runs.test.ts`, `src/run-continuity/served-hang-up.test.ts`.
  - Proofs: `two runs stay apart`, `served hang-up`.
- **Task 3, lane L3.** The stored names test, with the table and the board lock path. The `specRun` shape test. The
  corpora of log lines, the raw stream and transcripts.
  - Owns: `src/run-continuity/stored-names.test.ts`, `src/run-continuity/spec-run-shape.test.ts`.
  - Owns: `src/run-continuity/corpora/`.
  - Proofs: `stored names`, `specRun shape`.
- **Task 4, lane L4.** `spec-run abandon`. `install-root`, with every outward anchor moved onto it. That is 32 lines in
  28 files. `npm run typecheck` joins `docs/specs/README.md:18`.
  - Owns: `src/cli/abandon.ts`, `src/cli/command-catalog.ts`, `src/lib/install-root/`, `docs/specs/README.md`.
  - Owns: the 28 files with an outward anchor.
  - Proofs: `abandon ends an open row`, `install-root holds every outward anchor`.
- **Must not.** The names file `~/.config/spec-run/sf1-redaction-names.txt` stays outside the repository. A copy holds
  no path, name or spec text. No step writes the live store.

### Slice 1 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- the checks: `.dependency-cruiser.mjs`, `src/import-guard/`, `code-patterns/`, `biome.json`
- the tools: `package.json`, `package-lock.json`, `knip.json`, `shell.nix`, `.vale.ini`, `vale-styles/`
- the cycle: `src/actor-callbacks/`, `src/actor-profiles/`
- the documents: `AGENTS.md`, `README.md` *Change it*, the status line of `docs/ADR/ADR_0001.md`
- the hook: `docs/specs/README.md`

Tasks:

- **Task 5.** The map of every file. The cruiser rules for checks 1 to 6 and 8 to 10. Check 8 is three rules. The
  43 overrides become rules with samples, and they leave `biome.json` in the same commit. Write the place exclusion
  files. Turn on `noReExportAll`.
  - Proofs: `boundary samples`, `cruiser wiring`, `place exclusions`, `npm run lint`.
- **Task 6.** Biome plugins for checks 7, 12 and 15. The own test for the `process` part of check 7 and for checks
  11, 13, 14, 16, 17 and 19, with self-check samples. Declare `oxc-parser`. Break the T4 cycle.
  - Proofs: `process words`, `code patterns`, `plugin scopes match the map`.
  - Proof: the rule `t4-callbacks-to-profiles` in `npm run lint` gives 5 before and 0 after.
- **Task 7.** `AGENTS.md` lists every project rule with the check that holds it. It holds the frozen list and the ban
  on changing checks. It names `lib` and `core` as the owner's names. Add Vale with two rules. Add the line "Checks,
  A39: replaced by ADR_0002." under ADR_0001's status. Name `AGENTS.md` in the hook's guardrails line.
  - Proof: `nix-shell --run 'vale AGENTS.md README.md'`.
- **Must not.** No `noRestrictedImports` stays in `biome.json`. No exclusion names a single import.

### Slice 2 — tasks, files owned, proofs, Must not

Frame commit: ff63124.

Tasks 10, 11 and 12 test waits with `ManualClock`. `AGENTS.md`, *Libraries*, holds how it runs continuations and the
facts of `Clock.after(Infinity)` and `SystemClock`.

- **Task 8, frame.** Write the move tool `scripts/folder-move.ts` with ts-morph and its imports-only list. Move the 9
  libraries that have a whole source today into `src/lib/` with it: `regex-literal`, `error-text`, `folder-lock`,
  `secret-redaction`, `shell-words`, `markdown-sections`, `clock`, and `command-help` and `similar-names` as the split
  of `cli-help/`. Make the nine renames for check 11. Build `child-environment` and `version-order` from the pure parts
  of their sources (D31). Take the file reads out of `markdown-sections` into `src/flow-record/markdown-table-file.ts`.
  Add the `Clock` port of part 12 with `SystemClock` and `ManualClock` beside the string clock, and its contract
  suite. `after(ms, signal?)` rejects with the signal's reason on abort. List all 22 libraries in `AGENTS.md`, each
  with the task or slice that builds it.
  - Proofs: the verification command whole, `clock contract`.
- **Task 9, lane L1.** These libraries get isolation tests: `regex-literal`, `shell-words`, `markdown-sections`,
  `similar-names`, `error-text`, `version-order`, `secret-redaction`, `command-help`, `install-root` and
  `child-environment`. Part 12 gives them no contract suite. The frame moved two tests out of the libraries. The lane
  moves their library-only cases into the library tests and leaves only their integration cases in the two tests. Once its
  `version-order isolation` test uses the types `Version` and `VersionDifference`, it removes their annotations in
  `src/actor-launch/cli-version.ts:21-22,27`.
  - Owns: the test files of those libraries, `src/actor-launch/cli-version.ts`,
    `src/run-progress/secret-redaction.test.ts`, `src/flow-record/markdown-table.test.ts`.
  - Proof: `<library> isolation`.
- **Task 10, lane L2.** Builds `spawned-programs` on the `Clock` port from the spawn and grace loop of
  `src/actor-launch/actor-processes.ts`, which then uses it (D31). `spawned-programs` gets an isolation test and a
  contract suite. `clock` gets isolation cases beside the frame's contract suite. The lane changes no member of the
  `Clock` port.
  - Owns: `src/lib/clock/clock.test.ts`, `src/lib/spawned-programs/`, `src/actor-launch/actor-processes.ts`.
  - Proofs: `clock isolation`, `spawned-programs isolation`, `spawned-programs contract`.
- **Task 11, lane L3.** The new libraries: `deadline-waits` with `settle`, `resource-scope`, `scope-registry`,
  `pipeline`, `write-sequence`, `command-contract`. Part 12 gives them no contract suite. `Operation<Input, Caller>`
  lands in `command-contract` with its first user, the slice that moves `src/actor-operations` (slice 6, task 28).
  - Owns: `src/lib/deadline-waits/`, `src/lib/resource-scope/`, `src/lib/scope-registry/`, `src/lib/pipeline/`,
    `src/lib/write-sequence/`, `src/lib/command-contract/`.
  - Proof: `<library> isolation`.
- **Task 12, lane L4.** `Locks` with synchronous `tryTake` and `release`. `boardPolicy` as part 6 says. The claim, the
  note lock and the board lock move onto `Locks`. `pidAlive` stays in `folder-lock` in slice 2, and `Locks` takes
  `alive(pid)` as a parameter.
  - Owns: `src/lib/folder-lock/`, `src/mastra/workflows/run-claim.ts`, `src/vault-client/note-lock.ts`.
  - Owns: `src/board/board-lock.ts`, `src/flow-record/flow-context.ts`.
  - Proofs: `locks contract`, `two tryTake calls in one tick`, `board lock folder stays empty`, `board lock left by a
    killed holder`.
- **Must not.** The move tool uses only the language service's `getEditsForFileRename`. `Directory.move` drops the
  `.ts` extension.

### Slice 3 — tasks, files owned, proofs, Must not

Frame commit: 18847a3.

- **Task 13, frame.** Dissolve `src/flow-contracts/` (21 files) by part 13.1, with its importers. Create `E/values`,
  `E/storage` and `P/values`. Create the layer folders those files need: `E/rules`, `E/io`, `E/operators`, `P/rules`,
  `P/io`, `P/api`, `M/agent-accounts`. Lanes L1 and L2 create `E/descriptions` and `E/reducers` with their first
  files. Add their places, the eleven permit lists, checks 12 and 14, and the `AGENTS.md` lines.
  - Proof: the verification command whole.
- **Task 14, lane L1.** The log line codec.
  - Owns: `E/descriptions/**`, `E/values/**`.
  - Proof: `log line codec`.
- **Task 15, lane L2.** The store stand-in and the reducers.
  - Owns: `E/storage/**`, `E/reducers/**`.
  - Proofs: `execution store contract`, `execution status`.
- **Task 16, lane L3.** Check 3 on the type sketches.
  - Owns: `P/values/**`, `src/import-guard/layer-sketches/**`.
  - Proof: `layer sketches`.
- **Must not.** No lane writes outside its folders. The codec reads the slice 0 corpora and writes nothing outside.
- **Check 11.** The frame writes a check 11 exclusion file for each new engine place that holds a refused word.

### Slice 4 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- the rules: `E/rules`, `src/actor-callbacks/`, `P/rules`, `P/dsl/`
- the legacy engine: `src/mastra/workflows/run-engine.ts`, `spec-run.ts`, `run-store.ts`, the remote body
- the front matter writers: `src/vault-flow/spec-record.ts`, `src/flow-record/spec-file.ts`, `spec-resolution.ts`,
  `spec-progress.ts`
- the proofs: `src/extension-scenarios/`, `src/run-continuity/stored-names.test.ts`, `docs/ADR/ADR_0003.md`
- the probe branches `SF-1-mode-probe-before` and `SF-1-mode-probe-after`

Tasks:

- **Task 17.** `CallDecision`, the call floor and the modes.
  - Proof: `call decision`.
- **Task 18.** The answer policies, `PolicyFloor`, the counted limit, the stop policy and the lists-only composer.
  - Proof: `answer policies`.
- **Task 19.** `agentAnswersAt` and the leaving round at the architect. `StartInput` carries `autonomy` into the row,
  the front matter and the remote body. `HumanRequest.tags`.
  - Proof: `auto-until-architect`.
- **Task 20.** The fourth-mode probe on `4b9efb0` and on the slice 4 commit. ADR_0003 records both diff stats. It also
  names each changed `it(...)` body of `run-engine.test.ts`. E1 and E6.
  - Proofs: `fourth permission mode`, `E1 scenario`, `E6 scenario`.
- **Must not.** No `it(...)` body of `run-engine.test.ts` changes unless ADR_0003 names it. Every policy where agents
  answer still writes `auto: true`.

### Slice 5 — tasks, files owned, proofs, Must not

Frame commit: 121840a.

- **Task 21, frame.** The frame does nine things:
  - the `E/io` ports, with their contract suites and stand-ins
  - `layered-settings` as `mergeLayers<T>`, with `run-configuration/layer-merge.ts` and `A/settings-files` on it, and
    its isolation test (D31)
  - `git-commands` on `spawned-programs`, with the git calls of `A/version-history` on it (D31)
  - `text-files`, with `alignFileTables` and its three callers on it (D31). `alignFileTables` moves to
    `P/values/markdown-table-file.ts`
  - `FlowContext` out of its 23 files in 8 folders
  - the adapters' folders moved into `A/`
  - `vault-flow/vault-flow-parts.ts` moved to `C/start-up/`, where it builds each adapter by the constructor the frame
    names
  - the adapter parts of `configuration-schema.ts`
  - `scripts/studio-smoke.ts`, the scripts `studio:smoke` and `config-schema`, `docs/specs/README.md:26-28`, and the
    `AGENTS.md` lines
  - Proofs: the verification command whole, `<port> contract`, `layered-settings isolation`, `git-commands contract`,
    `text-files contract`, and `studio:smoke`, seen red once.
- **Task 22, lane L1.** Owns `A/spec-files/**` and `P/io/**`. It builds `sectionOf` and `setSection` in
  `markdown-sections` from two sources: the section edit of `src/flow-record/notes.ts:61-83`, and `sectionLines` and
  `sectionBody` of `src/flow-record/note-format.ts:20-31`. Both files then call the library, so `P/io` writes notes
  through it and holds no copy of the section edit.
  - Owns: `src/lib/markdown-sections/`, `src/flow-record/notes.ts`, `src/flow-record/note-format.ts`. No other slice 5
    lane owns these two files.
  - Proofs: `spec records contract`, `sectionOf and setSection isolation`.
- **Task 23, lane L2.** Owns `A/execution-store-database/**`. It keeps a save sequence and redacts the whole encoded
  data with `secret-redaction`, wider than the legacy store on purpose.
  - Proofs: `execution store contract`, `stored data holds no secret`, `resumes the owner copies`.
- **Task 24, lane L3.** Owns the other slice 5 adapters under `A/`, and `A/vault-knowledge/**`.
  - Proof: `<port> contract`.
- **Must not.** A lane keeps the frame's constructors as they are. A lane changes an exclusion file only to remove the
  check its row clears, with the sentence of the reason that names that check.
- **Check 11.** The frame writes a check 11 exclusion file for each new bridge place that holds a refused word.

What the frame gives each lane. Every exclusion file named here sits in `src/import-guard/place-exclusions/`.

| Lane | Ports it uses                                                                                                                   | Constructors it keeps                                                                                                                                             | What it builds                                                                                                                                                                              | Exclusion checks it clears                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| L1   | `Documents` and `VersionHistory` of `E/io`, in the record `SpecFlowPorts` of `P/io`. The frame provides `SpecFlowPorts.history` | `specFlowPorts(options)` and `flowOnBackend` in `C/start-up/spec-flow-parts.ts`, `guardedVault(options)` in `A/note-write-lock`                                   | `sectionOf` and `setSection` in `markdown-sections`, with `notes.ts` and `note-format.ts` of `src/flow-record` on them, the note writes of `P/io` through them, and `spec records contract` | none                                           |
| L2   | `ExecutionStore` of `E/storage`, with `executionStoreContract`                                                                  | none from the frame                                                                                                                                               | the database store with its save sequence and its redaction, on `executionStoreContract`                                                                                                    | none                                           |
| L3   | `Documents`, `VersionHistory` and `ContextSource` of `E/io`. The frame provides `SpecFlowPorts.history`                         | `new GitVersionHistory(git)` and `new GuardedGit(git, environment)` in `A/version-history`, `folderBackend(options)` in `A/notes-folder`, `guardedVault(options)` | the contract suites of the other slice 5 adapters, `contextSourceContract` on `A/vault-knowledge`, and `knowledgeRepoName` (`knowledge-names.ts:34-37`) on `ports.history.commonFolder`     | check 9 of `src-adapters-vault-knowledge.json` |

- A lane clears an exclusion check only when its own files hold the fix (D43). A check that needs a change outside the
  lane ends in the slice that owns that change. The plan names each such end in a line *From the slice 5 frame review*
  under the task of that slice.
- L1 clears no check, for these reasons:
  - Check 2 of `P/io` needs the close saga of slice 10. `spec-record.ts:114-131` calls `openPullRequest`,
    `commitClosedSpec`, `mainCheckoutOf` and `worktreeClose` of `A/version-history`, and the port has no pull request
    method (Q38). The imports of `src/board` and `src/flow-record` at `spec-record.ts:2-3` and `:6-30` leave in slice 9.
  - Check 12 of `P/io` needs the literals of `spec-record.ts:38, 43, 44, 57, 93, 95` in `P/values`, which L1 does not
    own. The plugin of check 12 also flags `spec-record.ts:117`, although its text holds no process word. The plugin is
    frozen, so L1 does not change it and leaves check 12 to slice 10, which takes line 117 out with the close saga.
  - Check 8 of `A/spec-files` is a direct cycle with `P/io`. `spec-record.ts:17` imports `A/spec-files`, and
    `spec-location.ts:3` and `spec-resolution.ts:3` take the type `SpecFlowPorts` of `P/io` back. It ends in slice 10,
    when `P/io` imports no adapter.
  - Check 9 of `A/spec-files` needs the branches, the checkouts, the files at a branch and the repository place on a
    port (`spec-location.ts:14, 21, 39, 43, 53`). `src/cli/start.ts:3` calls these functions. It ends in slice 9.
- L3 clears only check 9 of `A/vault-knowledge`, for these reasons:
  - Check 9 of `A/notes-vault-plugin` (`notes-backends.ts:5-8`) and of `A/secret-store` (`configured-secrets.ts:3`)
    needs their callers in `C/start-up` and `src/cli` changed, in slice 9. Their check 8 cycles run through
    `A/settings-files` until then.
  - Check 8 of `A/vault-knowledge` ends only when spec opening and `src/actor-operations` move into `P/api` and `P/io`
    imports no folder of today, in slice 9.
- Each port has a contract suite and a stand-in in `E/io`: `documentsContract` with `MemoryDocuments`,
  `versionHistoryContract` with `MemoryVersionHistory`, and `contextSourceContract` with `MemoryContextSource`.
- Lane L3 runs `contextSourceContract` on `A/vault-knowledge`. The frame runs the other two contracts on their adapters.
- The `GitCommands` of `GuardedGit` comes from `new SpawnedGit(programGroups(), environment)`. The frame builds this
  `VersionHistory` in `specFlowPorts` as `SpecFlowPorts.history`.
- The frame moves `src/spec-id/spec-id-form.ts` and `alignFileTables` into `P/values`, and takes `src/spec-id` out of
  the map. It moves two tests beside their subjects: `src/cli/account.test.ts` and
  `src/actor-profiles/browser-launch.test.ts`. It moves the `spec-run watch` cases of `terminal-hosts.test.ts` to
  `src/cli/watch.test.ts`. So `A/version-history` and `A/terminal-panels` need no exclusion, and `A/agent-browser`
  leaves check 8.
- `A/agent-accounts` needs no exclusion either: `claude-accounts.ts:3` imports `agent-accounts.port.ts` of
  `M/agent-accounts`, not its `index.ts`.
- Every other exclusion file names the slice of its last check: 6, 9, 10 or 13. A slice that ends an earlier check
  removes that check from the file.
- The folder cycle rule of check 8 reads the exclusion files: a place whose file names check 8 stays out of it (D42,
  [ADR_0004](../ADR/ADR_0004.md)).

### Slice 6 — tasks, files owned, proofs, Must not

Frame commit: 6da8b27.

The frame gives each lane these ports, constructors and exclusion checks. Nobody edits the runner ports of `E/io` or
their contract. A lane that needs a change to them reports it to the frame review.

| Lane | Ports it uses                                                                                                                                                                               | Constructors it keeps                                                                                                                                                        | What it builds                                                                                                                                                                                                            | Exclusion checks it clears                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| L1   | `AgentRunner`, `TurnHost`, `RunnerCheck` and `RunnerAbilities` of `E/io`, with `agentRunnerContract`. `TurnEnd`, `TurnStop`, `SessionStart`, `LaunchLevel` and `ToolCallKind` of `E/values` | `launchCodingAgent(run, step)` and `new ActorProcesses(…)` in `A/coding-agent`, `launchActor(run, step)` in `src/actor-launch/runner-choice.ts`                              | the coding agent runner on `AgentRunner` and `RunnerCheck`, with the `LaunchLevel` and `ToolCallKind` maps, the skills of each turn, `restart` and `SessionStart`, and the tests `agent runner contract` and `raw stream` | none                                       |
| L2   | `AgentRunner`, `TurnHost` with `handOff`, `RunnerCheck`, `AgentToolServer` and `SpanParent` of `E/io`, with `agentRunnerContract`. `HandOffGuard` of `E/operators`                          | `mastraAgentRunner(launch)` in `A/model-agent`, `launchModelAgent(run, step, profile)` in `src/actor-launch/model-agent-launch.ts`, `new HandOffGuard(settings)`             | the model runner on `AgentRunner` and `RunnerCheck`, with its hand-off through `TurnHost.handOff`, and the tests `agent runner contract` and `context hand-off`                                                           | check 5 of `src-adapters-model-agent.json` |
| L3   | `TurnEnd`, `TurnStop`, `turnStopOf`, `SessionStart` and `ContextLimitEnd` of `E/values`. `TurnHost` of `E/io`, as the engine side of a turn                                                 | `new HandOffGuard(settings)` and `writeHandOff(notes, redactor, form, write)` in `E/operators`, `launchActor(run, step)`, `HAND_OFF_FORM` and `HAND_OFF_TOOLS` in `P/values` | O2, the turn end `interrupted`, the skills decision in the turn launcher, the hand-off guard with `write_hand_off`, and `auto.waitFor` for `context-hand-off`                                                             | none                                       |

- The lanes own these files, and no file has two owners:
  - L1 owns `A/coding-agent/**`, with the test `coding-agent-launch.test.ts`.
  - L2 owns `A/model-agent/**`, `src/actor-launch/model-agent-launch.ts` and
    `src/actor-launch/model-agent-launch.test.ts`.
  - L3 owns `src/mastra/workflows/run-engine.ts`, `E/operators`, `src/actor-operations/actor-scope.ts`,
    `src/run-stops/owner-waits.ts`, the other files of `src/actor-launch/`, `P/values/hand-off-texts.ts` and
    `P/io/fresh-session.ts`, with their tests `hand-off-texts.test.ts` and `fresh-session.test.ts`.
  - The other files of `src/actor-launch/` include the test set-up `launch-run.fixture.ts`.
  - A lane can add a line for its own new export to `P/values/index.ts` or `P/io/index.ts`, because check 4 lets
    `run-engine.ts` reach a process file only through its `index.ts`.
- The frame split `src/actor-launch/actor-launch.test.ts` by subject.
  - 22 coding agent cases moved to `A/coding-agent/coding-agent-launch.test.ts`, with their bodies unchanged.
  - 4 model agent cases moved to `src/actor-launch/model-agent-launch.test.ts`, with their bodies unchanged.
  - 3 process cases moved to `A/coding-agent/actor-processes.test.ts`: the process group, the hangup and the vault key.
    The hangup case also waits until `processes.children()` is empty, as task 25 asks.
  - No case tested the runner choice alone, so the old file is gone. L3 writes its runner choice tests in a new file.
- Every export of these files stays as it is:
  - `A/coding-agent/index.ts` and `A/coding-agent/stub-claude.fixture.ts`
  - `A/model-agent/index.ts` and `src/actor-launch/model-agent-launch.ts`
  - `E/operators/index.ts`, `P/values/hand-off-texts.ts` and `P/io/fresh-session.ts`
  - `src/actor-launch/actor-launch.ts`, `src/actor-launch/launch-context-limit.ts`,
    `src/actor-launch/runner-choice.ts` and `src/actor-launch/launch-run.fixture.ts`
  - `src/mastra/workflows/run-engine.ts`, `src/actor-operations/actor-scope.ts` and `src/run-stops/owner-waits.ts`
- The rule covers the members of an exported class, such as `HandOffGuard.message()` and `messageSent`.
- Another lane or a file that no lane owns imports each of these files. The importer can be a production file or a test.
- A lane can add an export. A lane that must change or remove an export stops and reports it to the frame review.
- `agentRunnerContract` takes a set-up with `build(script, situation)` and `verdicts`. The situation is `ready`,
  `outdated` or `missing`. `verdicts` names the verdict kind that the runner check gives in each situation.
- The case of the runner check asserts that kind, and a message that is not empty for a kind other than `ok`. L1
  arranges a fake `claude` path or version for `checkInstalledCli`, and L2 arranges its own situations.
- L2 clears check 5 in its own files. `listed-servers.ts:1` and `mastra-agent-runner.ts:3` take a server type of
  `A/model-agent` or `AgentToolServer`, not `McpServerConfig`. Its callers pass the same objects.
- L1 clears no check, for these reasons:
  - Check 2 of `A/coding-agent` needs the folders of today gone. `coding-agent-launch.ts`, `launch-callbacks.ts`,
    `permission-gate.ts` and `step-watch.ts` import `actor-callbacks`, `actor-profiles`, `actor-launch`,
    `owner-prompts`, `run-stops`, `run-telemetry` and `context-meter`. Slice 13b turns the launch into `AgentTurn`, and
    slice 13 deletes these folders.
  - Check 8 of `A/coding-agent` runs back through these folders and `P/io`, until slice 13.
  - Check 9 of `A/coding-agent` needs `C/start-up` to pass the account folder, in slice 9.
    `coding-agent-launch.ts:13` imports `CLAUDE_FOLDER` and `accountSecretFiles` of `A/agent-accounts` until then.
- L2 leaves checks 2 and 8 of `A/model-agent` to slice 13, for the same reasons as L1.
- L3 clears no check. Check 11 of `src-core-process-engine-operators.json` names `ActorInbox`, which slice 7 replaces
  with the human requests.
- The frame moved these places and added their exclusion files: `src-adapters-coding-agent.json` with checks 2, 8 and
  9, and `src-adapters-model-agent.json` with checks 2, 5 and 8. Both end in slice 13. It removed
  `src-adapters-agent-browser.json`.
- The frame left `src/actor-launch/` as a folder of today. It holds the shared launch types, the choice of runner
  and the glue of each runner, until `AgentTurn` in slice 13b.
- The entries of `src/actor-stream`, `src/actor-transcript`, `src/mastra-agent-runner` and `src/context-hand-off` stay
  in `LEGACY_UNITS` (`src/import-guard/boundary-map.ts:213-228`). The map is frozen, so these entries name folders
  that no longer exist, as the entry of `src/spec-id` did after slice 5.
- `pidAlive` moved to `spawned-programs` as `alive(pid)`. `folder-lock` cannot import `spawned-programs`, because the
  map declares no such edge. So `systemLocks` left `folder-lock`, and each caller builds its own `FolderLocks` with
  `alive`: `src/board/board-lock.ts`, `src/mastra/workflows/run-claim.ts` and
  `src/adapters/note-write-lock/note-lock.ts`.
- The runner ports differ from the layer sketch
  `src/import-guard/layer-sketches/src/core/process-engine/io/agent-runner.ts`. The lanes and slices 7 and 8 build
  against the ports:
  - `decideCall` gives `Promise<CallVerdict>`.
  - `stopRequested(stop, line, entry?)` gives `Promise<string>`. `entry` carries the post-mortem entry of the stop
    `postmortem-actions`, as `src/mastra/workflows/run-control.ts:551` takes it today.
  - `handOff` gives `Promise<string>`.
  - `TurnRequest` names `launch`, not `level`. It holds `step` as a string, `cwd`, `prompt`, `profile`, `start` and
    `spanParent`, not `AgentStepSettings` and `context`.
  - `SpanParent` is an opaque brand, not the `{ spanId }` of the sketch `telemetry.ts`.
  - `appendClaimed(document, line)` gives `Promise<void>`.
  - `askHuman(questions)` gives `Promise<AskOwnerResult>`, not `askHuman(request)` with `Promise<string>`.
- `TurnEnd` at `src/core/process-engine/values/turn-ends.ts:7-14` differs from the layer sketch
  `src/import-guard/layer-sketches/src/core/process-engine/values/turn-ends.ts:1-8`:
  - Every kind carries `session`.
  - `ended` carries `text`.
  - `context-limit.handOff` adds `'restart'`.
  - `aborted.by` is the named type `AbortCause`.
- An abort with no `TurnStop` reason reads as `hang-up`, so L1 and L2 pass a reason on every abort.
- `turnStopOf` also reads a cause outside `ABORT_CAUSES` as `hang-up`. The check is at
  `src/core/process-engine/values/turn-ends.ts:18-30`.

- **Task 25, frame.** The frame does seven things:
  - moves and splits `actor-launch/`, `actor-stream/`, `actor-transcript/` and `mastra-agent-runner/`
  - moves `context-hand-off/` by its row: the guard to `E/operators`, `mastra-hand-off.ts` to `A/model-agent`,
    `freshSessionPrompt` to `P/io`, the texts to `P/values`
  - moves `stub-claude.fixture.ts` to `A/coding-agent`, with the resume test's import
  - writes the `E/io` ports `AgentRunner`, `TurnHost` with its hand-off member, `RunnerCheck`, `AgentToolServer` and
    `RunnerAbilities.loadsSkills`, with one contract suite and a stand-in
  - adds `SpanParent`, check 11 for runner words, and the `AGENTS.md` lines
  - moves `pidAlive` from `folder-lock` to `spawned-programs` as `alive(pid)`, with its callers
  - gives `A/agent-browser` the server type of the port `AgentToolServer` at `browser-server.ts:8` and `:21`
  - Proofs: the verification command whole, `agent runner contract`.
- **Task 26, lane L1.** Owns `A/coding-agent/**`. The `LaunchLevel` and `ToolCallKind` maps. The raw stream test.
  Each turn chooses the skills it loads. `restart` and `SessionStart` in the launch. The author-marks probe.
  - Proofs: `agent runner contract`, `raw stream`.
- **Task 27, lane L2.** Owns `A/model-agent/**`: the model runner with its hand-off.
  - Proofs: `agent runner contract`, `context hand-off`.
- **Task 28, lane L3.** The engine side: O2, `TurnEnd` with `interrupted`, and the skills decision in the turn
  launcher. The hand-off guard, `write_hand_off`, and `auto.waitFor` for `context-hand-off`.
  - Owns: `src/mastra/workflows/run-engine.ts`, `E/operators`, `src/actor-operations/actor-scope.ts`, `owner-waits.ts`.
  - Proofs: `skills decision`, `interrupted turn end`, `context hand-off`.
- **Must not.** Nobody edits `decision-kinds.ts`. It already lists `context-hand-off`.

### Slice 7 — tasks, files owned, proofs, Must not

One agent. It owns `E/operators/human-requests`, `B/terminal-view`, `owner-prompts/`, `run-view/` and `run-engine.ts`.

- **Task 29.** `HumanChannel`, `ExecutionView` and the `words` kind.
  - Proof: `human requests`.
- **Task 30.** The terminal view bridge, Esc and Shift+Tab, O3.
  - Proof: `terminal view keys`.
- **Must not.** Requests keep working under `serve`.

What slice 7 built:

- `E/values/human-requests.ts:19-36` holds `AskedRequest` with the kinds `question`, `permission` and `words`, and the
  outcome of each kind.
- `E/values/typed-words.ts:10` holds `checkWords`, out of `owner-prompts/owner-words.ts`. Its refusal now says "the
  saved text", because check 12 refuses `vault` in the engine.
- `E/io/human-channel.port.ts:7` holds the port `HumanChannel` and `HumanControls`. `E/io/execution-view.port.ts` holds
  `ExecutionView`, `ExecutionViewFactory` and `ViewPrompts`.
- `ViewPrompts.ownerLine` is now `idleLine`: a line that the human types while no request shows.
- `E/operators/human-requests/human-requests.ts:40` holds `HumanRequests`. It shows one request at a time on a
  `HumanChannel`.
- Each request waits through `deadline-waits` on the port `Clock`. Its deadline starts at the moment it shows.
- A `words` request that passes its deadline or is withdrawn goes on with no words. Any other request past its deadline
  ends every request away.
- The process passes the stop of each kind, so the engine holds no stop name.
- `E/operators/words-inbox.ts` holds `WordsInbox`, the old `ActorInbox`. So `src-core-process-engine-operators.json` is
  gone.
- `owner-prompts/prompt-queue.ts:35` wraps `HumanRequests` as `PromptQueue` for the legacy engine. It passes the stops
  `clarify`, `permission-prompt` and `owner-words`.
- `OwnerTerminal` and `OwnerControls` stay there as other names of `HumanChannel` and `HumanControls` until slice 13.
- `B/terminal-view` holds these parts:
  - `LineChannel` for a piped terminal and `ViewChannel` for the full view, out of `owner-prompts/owner-terminal.ts`
  - `terminalKeys`: Esc, Shift+Tab and Ctrl+C
  - `RequestDialog`, the old `OwnerDialog`
  - `LiveTranscript`, `Scrollback`, `FixedLine`, `GuardedMarkdown`, the view styles and `lineView`
- `run-view/` keeps `terminal-view.ts`, `status-line.ts` and `progress-rows.ts`. They read the progress line of
  `run-progress/`, which a bridge cannot import (check 2). They move with `run-progress/`.
- `run-view/terminal-view.ts` composes the bridge parts and gives its keys to `terminalKeys`.
- Eight production files of today import `B/terminal-view`. Each item names the edges and the slice that ends them:
  - `cli/watch.ts:10`, `cli/attach.ts:15`, `cli/serve.ts:10` and `run-server/run-routes.ts:9`. List C allows a bridge
    only from `C/start-up` through `import()`. So slice 9 routes these four edges through `C/start-up`.
  - `mastra/run-wiring.ts:11` and `mastra/studio-wiring.ts:2`. Slice 13 removes the legacy engine, and with it these two
    edges. The exclusion files `src-mastra.json` and `src-mastra-run-wiring.ts.json` end in slice 13 too.
  - `run-view/terminal-view.ts:5` and `run-view/status-line.ts:6`. These two files move with `run-progress/`, as the
    item on `run-view/` above says. No slice moves `run-progress/` by name. Slice 14 ends these edges at the latest,
    because its join proves `no place exclusions`.
- Slice 7 changes no `it(...)` body of `src/mastra/workflows/run-engine.test.ts`.

Decisions of slice 7:

- O3 is the human's controls of a running turn. Esc interrupts, Shift+Tab walks the permission modes, and a `words`
  request takes the human's words.
- The legacy engine keeps `interrupt` and `switchMode` in `run-control.ts`. The bridge reaches them through
  `ViewPrompts` and `HumanControls`.
- The two terminal views are the full view on a TTY and the line terminal on a pipe. `serve` keeps
  `RemoteOwnerTerminal`, which is a `HumanChannel` under `PromptQueue`.
- `HumanRequests` asks no answer policy yet. `ask-owner.ts` still filters the agents' answers. The slice that builds
  `AgentTurn` gives it the floored answerer.
- The real ports differ from the layer sketches:
  - `HumanChannel` asks and returns the answer. The sketch `io/human-channel.ts` has `show` and `withdraw`.
  - `HumanRequest.kind` stays a string, because the process names its kinds.
  - `PolicyFacts.channel` and `Answerer.human.deadlineMinutes` are not built. The deadline comes from `questionMinutes`
    of the channel and `permissionMinutes`.
- The sketch `values/human-requests.ts` gains `subkind`, as ADR_0003 says. No other sketch changed.

### Slice 8 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- `E/runtime`, `C/start-up`, `B/workflow-host` with `spec-run.ts`, `B/trace-export`
- the engine parts of `run-claim.ts`, `run-control.ts` and `run-session.ts`
- root edges 3, 4, 6 and 11

Tasks:

- **Task 31.** The runtime beside the legacy `snapshot`, and `RecordedAppend`.
  - Proof: `kill between record and append`.
- **Task 32.** `C/start-up`, the two bridges and the root edges.
  - Proof: `two concurrent start-async calls`.
- **Must not.** The claim stays the scope's first resource, and its release stays the last close.

What slice 8 built:

- `E/runtime/execution-opening.ts:47` holds `ExecutionOpening`. `claim` runs claim steps 1 to 5 and 7. `admit` runs
  the definition's `guard` list at step 10, and a refusal releases the claim.
- `E/runtime/execution-registry.ts:3` holds `ExecutionRegistry` over `scope-registry`. It keeps each claim by lock path
  and token, a reservation by host run, and each open execution by its key and its host run.
- `src/lib/scope-registry/scope-registry.ts:11` gains `reserved(key)`. `ExecutionRegistry.reserved` reads it, so a
  served claim binds only a host key that a `start-async` reserved.
- `E/runtime/execution-scope.ts:5` holds `ExecutionScope`. `claimed` opens the claim as the first resource of
  `resource-scope`, and `close` releases it last.
- `E/runtime/recorded-append.ts:13` holds `RecordedAppend`: claim the line, save, then let the document write it.
- `E/runtime/engine-config.ts:6` holds `EngineConfig` with `locks` and `humanChannels`.
- `E/rules/guards.ts:11` holds the guard `agentAnswersOffDefaultBranch`. `E/api/process-composer.ts:54` adds the
  `guard` list, and `P/dsl/spec-flow.definition.ts:17` lists the guard.
- `E/values` gains `StatePlaces` and the guard facts `BranchFacts` and `OpeningFacts`.
- The legacy engine runs on the runtime. `run-claim.ts:23` claims through `ExecutionOpening`, and `LIVE_RUNS` in
  `run-store.ts:88` is an `ExecutionRegistry`. `run-session.ts:152` runs the guards, and `run-session.ts:161` opens the
  scope around the legacy `snapshot`. `RunControl.save` and `RunControl.writing` go through the scope and
  `RecordedAppend`.
- Root edges 3 and 4: `session-server.ts` takes `StatePlaces`, which `session-process.ts` builds with `statePlaces` of
  `store-path.ts:24`.
- Root edge 6: `observabilityFileBeside` moves to `store-path.ts:30`. `serve.ts` passes the file to `startRunServer`.
- Root edge 11: `ServedRuns` takes `humanChannels`, and `serve.ts:34` binds `RemoteOwnerTerminal`.
- `ServedRuns.starting` at `served-runs.ts:121` reserves each `start-async` by its workflow run id. A `finally` gives
  the reservation up. A start that throws gives it up too.
- The served wiring adds `hostReserved` at `served-runs.ts:55`. `openRun` at `run-session.ts:96` refuses a workflow run
  id that no `start-async` reserved. The claim step then binds the run by `runId`. The `AsyncLocalStorage` is gone.
- `B/workflow-host/spec-run.ts` holds the legacy workflow `specRun`. It takes `runRequestSchema` from
  `run-session.ts:36` and the step type from `driveRun`, so it imports no process and no folder of today.
- `B/trace-export` holds `run-telemetry/` and `run-collector.ts`. `runCollector` at `run-collector.ts:7` takes the
  workflow id and its liveness source as `CollectedWorkflow`. `spec-run.ts:203` gives `collectedWorkflow`.
- `E/io/liveness.port.ts` holds `LivenessRow` and `LivenessSource`. `E/values/trace-metadata.ts:1` holds
  `subjectTraceMetadata(subjectKey, subjectId)`. The adapters `coding-agent` and `model-agent` call it in place of
  `trace-export`.
- `P/values/spec-trace-key.ts:1` holds `SPEC_TRACE_KEY`, the stored key `specRunSpecId`. The adapters pass it to
  `subjectTraceMetadata`. `cli.ts`, `mastra/index.ts` and `run-server.ts` pass it to `SpanMeter`.
- `E/runtime/hang-up.ts:42` holds `hangupHandler`, and `hang-up.ts:61` holds `serveHangup`. Both take the deadline from
  a `Clock`. `RunControl.hangupSteps` passes a `SystemClock`.
- `C/start-up/process-signals.ts:5` holds `installHangup`. `C/start-up/process-objects.ts:9` holds `ProcessObjects`
  with the process registry, the clock, `load` and `close`.
- `serve.ts:31` builds `ProcessObjects`. `ServedRuns` takes its registry at `served-runs.ts:19`, so `LIVE_RUNS` holds
  the claims and the served runs of the process.
- Slice 8 changes no `it(...)` body of `src/mastra/workflows/run-engine.test.ts`.

Decisions of slice 8:

- The guard is `Guard<Facts>` with a synchronous `check`. The claim step collects `OpeningFacts` first. The sketch's
  `FactKey` reads are not built, and no layer sketch changed.
- The legacy engine reads the branch facts through `FlowRecord.branchFacts`, until `EngineConfig` holds the guard
  facts providers.
- `setAuto` keeps its refusal on the default branch as a second check in the middle of a run.
- `RunControl` takes a claimed scope or a bare `snapshot`. A test passes a bare `snapshot`, and `RunControl` wraps it
  in a scope with no claim.
- `RecordedAppend` keeps the legacy rule that a failed save of a claim writes a notice and goes on.
- `ExecutionOpening` returns a refusal kind. `run-claim.ts` keeps the refusal texts, because check 12 refuses them in
  the engine.
- The one registry of a process is the legacy `LIVE_RUNS`, typed by `OpenedRun`. `ProcessObjects` hands it out.
  `ServedRuns` keeps its own data per run in a `WeakMap`. A test still passes a fresh `ExecutionRegistry`, because a
  shared one keeps the scopes of earlier tests.
- `openRuns` and `leadResults` stay module state of `B/workflow-host` until slice 13 builds the step graphs.
- The two new bridges keep their names, so their place exclusions skip check 11 until slice 13. The stored names test
  imports these names. They also skip check 8, because the legacy engine and its tests close folder cycles.
- The hang-up steps carry the clock, so `run-engine.test.ts` keeps its calls of `hangupHandler`.
- `serveHangup` stays in `E/runtime` next to `hangupHandler`, because the command line imports only runtime types.
- `ProcessObjects.load` keeps no promise by name yet. `serve` loads only the run server through it.
- The claim step learns that it runs under `serve` from the wiring. `ServedRuns.wired` adds `hostReserved`, and the
  terminal wiring has none. So the terminal path opens a run with no reservation, as before.
- A served claim step refuses a workflow run id that no `start-async` reserved. It refuses before it takes the lock,
  so a refused open leaves no stored row and no lock.
- A second `start-async` of a workflow run id gets 409 while the first holds the reservation or its open run.
  `ExecutionRegistry.reserve` refuses that id. The 409 keeps the end of the second start from withdrawing the first run.
- The proof `two concurrent start-async calls` passed before slice 8 too. It stays as a proof that slice 8 keeps the
  behaviour. The tests `a workflow run id is reserved for the claim step only while its start-async runs` and `the claim
  step refuses a workflow run id that no start-async reserved` prove the new binding.
- `serveHangup` drops the old `unref` of its deadline. After a normal hang-up, `finally` aborts the deadline, and
  `SystemClock.after` clears its timer on abort. So the process ends at once and does not wait 25 s.

### Slice 9 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- `cli/` into `C/commands` and `C/views`, and the command table
- `run-server/` into `C/run-server-routes`, and `session-server/` into `B/agent-tool-server`
- `E/api`, `P/api`, `M/` and `knip.json`
- root edges 1, 2, 5 and 7 to 10
- the files that the lines *From the slice 5 frame review* under tasks 33 and 35 name. Among them are `C/start-up`,
  `A/spec-files`, `A/version-history`, and the port `VersionHistory` of `E/io` with its stand-in and its contract suite.

Tasks:

- **Task 33.** The command chain, knip's entry, and checks 10 and 16.
  - Proof: `help lists every command`.
- **Task 34.** The route table and the agent tool server.
  - Proof: `route table`.
- **Task 35.** `E/api`, `P/api`, `machine-upkeep`, the knowledge tools and E3.
  - Proof: `E3 scenario`.
- **Must not.** The route table stays the one list of routes, with `/interrupt` and `/mode`.

What slice 9 built, part 1 (tasks 33 and 34):

- `src/cli/` moved into `C/commands`. `C/commands/command-loaders.ts:7` lists the commands, and
  `C/commands/command-table.ts:4` adds `completion`. The folder scan and its computed `import()` are gone.
- `completion.ts:36` reads `LISTED_COMMANDS` and adds itself, so it closes no cycle with the table.
- `C/views/exit-codes.ts:1` holds `EXIT`. `C/commands/index.ts` and `C/views/index.ts` serve `src/cli.ts`.
- `src/cli-help-output.test.ts:137` holds the proof `help lists every command`.
- knip's entry lists `src/cli.ts` and `scripts/*.ts`. The table's literal `import()` lines reach the commands.
- Checks 10 and 16 run on the whole tree. `src-cli.json` and `src-session-server.json` are gone.
- The command cases of three outside tests moved beside their commands: `install.test.ts`, `status.test.ts` and
  `vault.test.ts`.
- `C/start-up/notes-backends.ts:43` builds the notes backends, and `C/start-up` loads every adapter through
  `import()`. `notesFolderOf` moved to `A/settings-files/notes-folder-path.ts:8`.
- `A/secret-store/configured-secrets.ts:14` takes the secret source kind from its caller. `secret-names.ts:9` takes the
  actors' key names. So `src-adapters-notes-vault-plugin.json` and `src-adapters-secret-store.json` are gone.
- `C/start-up/execution-views.ts:6` and `:11` load the terminal view bridge for `watch` and `attach`.
- `C/start-up/serve.root.ts:15` holds the serve wiring, and `C/start-up/run-server-client.root.ts:22` the attach
  client. So `serve.ts` and `attach.ts` load no bridge and no adapter.
- `C/start-up/run-server.root.ts:50` holds `runRouteTable`, the one list of routes, with `/interrupt` and `/mode`. The
  route types sit in `E/api/served-routes.ts`.
- `B/workflow-host/route-allow-list.ts:41` builds the allow list from the table, and `host-server.ts:87` serves the
  table. `C/run-server-routes/route-replies.ts:75` holds the replies.
- `E/api/process-composer.ts:69` adds `subjectForm`. `P/dsl/spec-flow.definition.ts:18` names `SPEC_ID_FORM` of
  `P/values/spec-id-form.ts:16`.
- `src/command-line/start-up/route-table.test.ts:38` holds the proof `route table`.
- `src/session-server/` moved. `B/agent-tool-server/tool-server.ts:6` serves `AgentOperations` of
  `E/api/agent-operations.ts:10`. `C/start-up/agent-tool-server.root.ts:49` builds the spec flow's operations.
- `run-client.ts` and `local-hosts.ts` moved into `A/run-server-client`. `served-runs.ts`, `token-guard.ts` and
  `redacted-bodies.ts` moved into `B/workflow-host`.
- Root edges 1 and 2: the bridge imports only the type `AgentOperations`. The root passes the operations by the
  process key.
- Root edge 5: the root builds the spec flow's ports with `specFlowPorts` and `flowOnBackend`. It passes them inside
  the operations.
- Root edges 7 and 8: the root passes the route table to `serveHost`. `redactedBodies` is in the bridge.
- Root edges 9 and 10: the root passes the subject form of the spec flow with the table. The bridge imports no
  `isSpecId`.
- Slice 9 part 1 changes no `it(...)` body of `src/mastra/workflows/run-engine.test.ts`. Only its import line of
  `resultLines` changed.

Decisions of slice 9, part 1:

- The command table sits in `C/commands`, not in `C/start-up`. In start-up, it closes a folder cycle with the frozen
  structure tests in `C/commands`.
- `C/commands` has its own exclusion of checks 2, 5 and 8 until slice 13. The commands still call the legacy engine
  and folders of today.
- The four edges into `B/terminal-view` now run through `C/start-up`, so no command loads a bridge.
- `served-runs.ts` sits in `B/workflow-host` until task 35. A bridge can import runtime values and the legacy engine.
  The root passes `ActorProcesses` in.
- The root holds the base path `WORKFLOW_PATH` at `C/start-up/run-server.root.ts:11` and passes it to `serveHost` as
  `hostPath`. So `attach` and `start --server` load no bridge. The table names the host routes by role, `start` and
  `cancel`.
- Task 35's proof "checks 2 and 5 out of `src-command-line-start-up.json`" no longer holds alone. The roots load
  folders of today, which slice 13 ends.

What slice 9 built, part 2 (task 35, first half):

- `E/api/process-executions.ts:3` holds `ProcessExecutions`, the execution services that a command or a route reads.
  `C/run-server-routes/route-replies.ts:9` takes it in place of `HostedExecutions`.
- `src/command-line/commands/e3-command-and-screen.scenario.test.ts:89` holds the proof `E3 scenario`. It builds a
  `plan` command, its view, a panel and a route row inside the test. It adds one row to a copy of the command table
  and one row to the route table, and changes no engine file.
- `VersionHistory` gains `branches`, `filesAt` and `fileAt` at `E/io/version-history.port.ts:18-20`.
  `MemoryVersionHistory` and `GitVersionHistory` hold them, and `version-history.contract.ts:96`, `:105` and `:115`
  prove them.
- `A/spec-files/spec-location.ts:14-47` reads the checkouts, the branches and the files at a branch through
  `SpecFlowPorts.history`. `:39` builds the repository place from `placeOf` with `repoPlaceAt` of
  `P/values/repository-place.ts:16`. So `A/spec-files` imports no `A/version-history`.
- `C/start-up/spec-flow-parts.ts:46` adds `FlowParts.specKnown`. `C/commands/start.ts:66` calls it, so `start.ts`
  imports no adapter.
- `M/notes-maintenance/transfer-files.port.ts:1` holds the port `TransferFiles`, with the file members only.
  `vault-transfer.ts` takes `notFound` and `withoutTrailingNewlines` from `E/io`. `C/start-up/transfer-files.ts:3`
  fills it, and `C/commands/vault.ts:77` and `:81` pass it in. So `vault-transfer.ts` imports no adapter.
- The two cases of `vault-transfer.test.ts` that ran the command line moved to `C/commands/vault.test.ts:84` and
  `:107`. `src-machine-upkeep-notes-maintenance.json` is gone.
- `src/actor-operations/brief-files.ts:2` and `operations.test.ts:17` take `ActorName` and `ACTOR_NAMES` from
  `P/values`.
- Check 9 left `src-adapters-spec-files.json`. Check 8 stays until slice 10.
- Part 2 changes no `it(...)` body of `src/mastra/workflows/run-engine.test.ts`.

Decisions of slice 9, part 2:

- The E3 test sits in `C/commands`, not in `src/extension-scenarios/` (Q106, changed in review round 1). Check 10
  refuses an import of the command line from any file but the two entry files, and the test needs the command table
  and the route table. In `C/start-up`, it closed a folder cycle with `C/commands`.
- The served `start --server` case moved into `C/commands/start.test.ts`. It runs the command against a small server
  that records the start body. So no test in `C/start-up` imports `C/commands`, and no folder cycle lies wholly inside
  the command line.
- `ProcessExecutions` names the asker of an interrupt `asker`, because check 11 refuses the process word `owner` in
  the engine.
- `branchTagOf` and `repoPlaceAt` moved into `P/values`, so the spec files adapter builds a repository place without
  the version history adapter.
- `start` asks `FlowParts.specKnown`, which reads through the ports of the run. The test stand-ins of `FlowParts`
  gained the member.
- `src-adapters-settings-files.json` keeps checks 2 and 8. `loadConfiguration` has about 50 callers, so passing the
  definition in is left for the rest of task 35. The check 8 cycle now runs over `src/worktrees` and the legacy engine.

What slice 9 built, part 3 (task 35, second half):

- The text forms moved into `P/values`. `gate-rows.ts`, `note-format.ts` and `summary-parts.ts` moved whole.
  `note-texts.ts`, `progress-texts.ts`, `board-texts.ts`, `project-hook-texts.ts` and `spec-file-text.ts` are new.
- `notes.ts`, `spec-progress.ts`, `board-cards.ts` and `project-hook.ts` moved from `src/flow-record` and `src/board`
  into `P/io`. So `P/io` imports no folder of today.
- `SpecFlowPorts` gains three ports at `P/io/spec-flow-ports.ts:5`, `:13` and `:18`. `RepositoryFiles` reads and
  writes the repository files, `RecordLocks` holds the note lock and the board lock, and `NoteRules` lints a section.
- `A/spec-files/repository-files.ts:6`, `A/note-write-lock/record-locks.ts:7` and `A/note-lint/note-lint.ts:31` fill
  the three ports. `A/settings-files/notes-lint-settings.ts:4` reads the lint rules. `C/start-up/spec-flow-parts.ts:85-87`
  wires them.
- `notFound` moved into the `Documents` port at `E/io/documents.port.ts:23`, and `withoutTrailingNewlines` at `:27`.
  `A/note-write-lock` passes `notFound` on.
- `board-lock.ts` moved into `A/note-write-lock`. `note-lint.ts` moved into `A/note-lint`.
- The scratch fixture and the record tests stay in `src/flow-record`: `scratch-flow.fixture.ts`, `flow-record.test.ts`,
  `note-lint.test.ts` and `spec-record.test.ts`. `board.test.ts` moved into `src/worktrees`.
- `src-adapters-vault-knowledge.json` is gone. `npm run lint` passes without it.
- `C/start-up/spec-flow-parts.ts:26` and `:30` load the actor server and spec opening through `import()`. The tool
  server type comes from the loaded module, so the start-up imports no `McpServerConfig`.
- `C/start-up` takes engine and process names through `E/api` and `P/api`. `src-command-line-start-up.json` keeps
  checks 2 and 8 only.
- `P/api/actor-context.ts` takes `Spec` from `P/values` and `OWN_SCOPE_ROLES` of `P/values/actor-names.ts:4`. So
  `src-processes-spec-flow-api.json` keeps checks 2 and 8. `biome.json` drops the line `!src/processes/spec-flow/api/**`
  from the `includes` of `process-word-literals.grit`, so check 12 covers `P/api`.
- `E/api/process-composer.ts:73` adds `operations` and `:80` adds `requestRecord`. Two tests in
  `process-composer.test.ts` prove `operations`. `requestRecord` has no reader yet, so no test proves it.
- `E/api/knowledge-operations.ts:23` builds `knowledge`, `knowledge_topics`, `knowledge_read` and `knowledge_links` on
  `ContextSource`. Six tests in `knowledge-operations.test.ts` prove them.
- Part 3 changes no `it(...)` body of `src/mastra/workflows/run-engine.test.ts`. Only its import line of `lineText`
  and `logLines` changed.

Decisions of slice 9, part 3:

- `notes.ts`, `spec-progress.ts` and the board cards sit in `P/io`, not `P/api`. `vaultSpecRecord` in `P/io` reads
  them, and check 3 refuses `P/io` to `P/api` (Q107). `P/api` passes them on to the command line.
- The disk, the locks and the lint sit behind ports of `SpecFlowPorts`. So the moved files need neither `node:fs` nor
  an adapter, and the `P/io` exclusion does not grow.
- `A/note-lint` takes parsed rules. The npm row of `yaml` leaves out `A/note-lint`, so `A/settings-files` parses the
  file.
- The scratch fixture and the tests that build the full ports stay in `src/flow-record`. In `P/io` or an adapter, they
  close folder cycles between `P/io` and the adapters.
- Names with process words, such as `NotesBackend` and `ACTOR_MARKER_NAME`, reach `C/start-up` through `P/api`. Check
  11 refuses them in `E/api` until slice 13 renames them.
- The engine knowledge tools are built but not served yet. `src/actor-operations` serves `knowledge` and
  `knowledge_topics` under the same stored names.
- `knowledge_links` reads the wiki links of a page, and the pages a search for its name finds. `ContextSource` gains
  no member.

Decisions of slice 9, review round 1:

- `RepositoryFiles` and `RecordLocks` each have a stand-in beside the port: `MemoryRepositoryFiles` in
  `P/io/repository-files.fixture.ts` and `MemoryRecordLocks` in `P/io/record-locks.fixture.ts`.
  `repository-files.contract.ts` and `record-locks.contract.ts` in `P/io` run on both fillers of each port.
- `NoteRules` keeps its one filler, `MarkdownNoteRules`. A stand-in would copy the lint rules, and the lint is the
  behaviour that the record tests check.
- `scratchFlow` keeps the disk fillers. Its tests write the spec files and the notes on disk, and the board tests read
  the lock folder.
- `SpecFlowPorts` holds no `boardLock`. The lock settings live in `C/start-up/spec-flow-parts.ts:69` and reach the
  ports only inside `RecordLocks`. `scratchFlow` returns its settings beside the ports for the board tests.
- `E/api/index.ts` exports `knowledgeOperations` once `P/api` reads it (part 4, L1), at `actor-operations.ts:119` and
  `session-operations.ts:125`. `RequestRecord` lives in `E/values` (part 4, L2).
- The composer binds `holds` and `refusal` of the subject form, so a form that a class holds keeps its checks.
- `C/commands/serve.ts:1` keeps its import of `C/start-up/serve.root.ts`. An export of `serveRuns` from
  `C/start-up/index.ts` closes the file cycle `index.ts`, `serve.root.ts`, `src/mastra/run-wiring.ts`, which check 8
  refuses until slice 13.

What slice 9 built, part 4 (L2):

- `P/io/permission-modes.ts:6` holds `PERMISSION_MODES`. `P/dsl/spec-flow.definition.ts:12` composes them, and
  `A/settings-files` reads them at `configuration-schema.ts:5`, `layer-merge.ts:16` and `run-configuration.ts:6`.
- `A/settings-files/configuration-schema.ts:61` joins `ENGINE_SETTINGS`, `SPEC_FLOW_SETTINGS` and the permission
  settings. So `A/settings-files` imports no `P/dsl` and no `P/rules`.
- `A/settings-files/definition-settings.test.ts:6` proves that the schema holds every settings part of the definition.
- `E/io/live-executions.port.ts:1` holds the port `LiveExecutions`. `E/runtime/execution-status.ts:13` holds
  `ExecutionStatus`, and `:20` lists the keys whose latest row is not over. `E/api/live-executions.ts:4` binds
  `LiveExecutions` to `ExecutionStatus.live()`, and `E/api/index.ts:11` exports it as `liveExecutionsOver`.
- `C/start-up/live-executions.ts:5` calls `liveExecutionsOver` over the legacy store.
- `M/notes-maintenance/notes-change.ts:15` refuses a change of the notes settings while an execution is live.
  `C/commands/vault.ts:26` and `C/commands/config.ts:59` read the live executions through the port.
- `E/runtime/served-executions.ts:41` holds `ServedExecutions`, the run hosting of `serve`. `HostedScopes` at `:15`
  hides the legacy scope, and `noneOpen` at `:25` takes the reply text.
- `B/workflow-host/served-wiring.ts:26` builds the served executions over the legacy engine, `:30` wires them, and
  `:43` reads the rows. `served-runs.ts` and its test are gone.
- The slice 8 reservation stays. `served-executions.ts:115` reserves the host key, and its `finally` at `:120` gives it
  up. `served-wiring.ts:39` passes `hostReserved`.
- `E/runtime/served-executions.test.ts:37` proves the busy second start. `C/start-up/run-server.root.test.ts:435`
  proves the 409 and its text of `B/workflow-host/route-allow-list.ts:8`.
- `E/values/request-record.ts:1` holds `RequestRecord`. `HumanRequests` reads it at
  `E/operators/human-requests/human-requests.ts:48`. `ask` at `:79` queues the request at once and starts its write at
  `:95`. `#drain` waits for the write at `:148` before it shows the request, so the requests show in ask order.
- `human-requests.test.ts:151` proves the ask order when the first write ends last. `:166` proves that a withdraw during
  the write removes the request. `:178` proves that a failed write drops the request and shows the next one.
- `human-requests.test.ts:129` and `:140` prove the request record of the definition and the own document.
- Part 4 changes no `it(...)` body of `src/mastra/workflows/run-engine.test.ts`.

Decisions of slice 9, part 4 (L2):

- The permission modes reach `A/settings-files` through `P/io`, not from `C/start-up`. The frozen script
  `config-schema` runs `schema-file.ts` with no caller, and the frozen `profile-briefs.test.ts` calls
  `loadConfiguration` with one argument. List A allows process `io`, and `io` is the lowest layer above `P/rules`.
- `src-adapters-settings-files.json` is gone. The cycle of check 8 ran through the two tests in
  `src/actor-operations`, and they moved into `src/flow-record`.
- `LiveExecutions` has `keys()`, not `any()`. The refusal names the held subjects, as it did before.
- An execution is live until its status is `success` or `ended`, as `holdsSpec` decided before.
- `ExecutionStatus` reads the legacy store now. It reads the engine store when slice 13 moves the executions there.
- The guard of the notes settings sits in `M/notes-maintenance`, so the map needs no new place.
- `ServedExecutions` names its reply `noneOpen`, and the root passes `NONE_OPEN` from the bridge. Check 12 refuses
  the words `run` and `spec` in an engine literal.
- `ServedExecutions` takes the legacy scope parts as a type parameter, so the bridge keeps the legacy wiring.
- `E/api` exports `liveExecutionsOver`, not `ExecutionStatus`, because List C allows the command line only the types of
  engine `runtime`. It does not export `ServedExecutions`, because the bridge builds it and knip refuses an export
  that no file imports.
- `RequestRecord` moved into `E/values`, because check 3 refuses `E/operators` an import of `E/api`.
- `HumanRequests` writes the request only when a caller passes `recorded`. The legacy prompt queue passes none.

What slice 9 built, part 4 (L1):

- Spec opening moved into `P/api/spec-opening.ts:108`. Its texts sit in `P/values/spec-opening-texts.ts`.
- `src/actor-operations` moved into `P/api`. The actor operations sit at `P/api/actor-operations.ts:136`, and the
  session operations at `P/api/session-operations.ts:84`. Their schemas, descriptions and refusals sit in `P/values`.
- `SpecFlowPorts` gains four ports at `P/io/spec-flow-ports.ts:61-64`: `specFiles`, `branches`, `knowledge` and
  `knowledgeRecord`. `diskSpecFiles`, `gitBranches`, `KnowledgeSource` and `vaultKnowledgeRecord` fill them.
- `C/start-up/spec-flow-parts.ts:89-92` and `scratchFlow` wire the four ports.
- `A/coding-agent/sdk-tool-server.ts:6` serves a list of `AgentOperation` through the Claude SDK.
  `C/start-up/spec-flow-parts.ts:147` serves `actorTools` of `P/api/actor-operations.ts:206` through it.
- `NAMED_STOPS` moved into `P/values/named-stops.ts:1`. `src/run-stops/named-stops.ts` passes it on.
- The agent tool server serves the engine knowledge tools. `P/api/session-operations.ts:118` adds them to the
  session operations, and `C/start-up/agent-tool-server.root.ts:66` serves the list.
- `E/api/knowledge-operations.ts:49` takes `KnowledgeTexts` of `E/values/knowledge-texts.ts:10`.
  `P/values/knowledge-texts.ts:5` holds the texts of the old tools. The run tools `knowledge` and
  `knowledge_topics` call the engine tools too.
- `src/flow-record/session-tools.test.ts:9` holds the old answer texts. `:31` proves that the `knowledge` tool lists
  the found pages without reading them.
  `src/adapters/coding-agent/sdk-tool-server.test.ts:16` holds the Claude SDK server.
- `isDefaultBranch` at `P/values/repository-place.ts:14` holds the one default branch rule.
  `P/io/spec-progress.ts:55` and `A/version-history/repo-place.ts:27` call it, and spec opening calls `onDefaultBranch`
  of `P/io` at `P/api/spec-opening.ts:124`. `P/values/repository-place.test.ts:5` proves the rule.
- `src-processes-spec-flow-api.json` is gone. `C/start-up` loads no `src/worktrees` and no `src/actor-operations`.

Decisions of slice 9, part 4 (L1):

- Decision: where the Claude SDK server goes. It goes to `A/coding-agent`, because check 5 allows the SDK only
  there. It serves any `AgentOperation` list, so it imports no `P/api`.
- Decision: how `P/api` reaches the adapters. Four new ports on `SpecFlowPorts` carry them, as in Q110. The members
  take the ports as their first argument, because the place changes after a branch switch.
- Decision: where the tests of the operations live. `operations.test.ts` and `session-tools.test.ts` moved into
  `src/flow-record`, beside `knowledge.test.ts`. Check 12 covers test files in `P/api`, and the tests need the process
  words. In `src/actor-operations`, `operations.test.ts:10` imported `src/actor-callbacks` and closed the check 8 cycle
  of `A/settings-files`.
- Decision: `brief-files.ts` stays in `src/actor-operations`. Its readers are the legacy prompts and two frozen tests.
  It leaves in slice 13 with the prompts.
- Decision: `knowledge.test.ts` moved into `src/flow-record`. In `A/vault-knowledge`, it closes a folder cycle
  through `scratchFlow`.
- Decision: `gitBranches` carries no type of `P/io`. A type import closes a folder cycle with `P/io/spec-record.ts`
  until slice 10.
- Decision: the session list names the engine tools after its own. The first 13 names keep their order.
  `knowledge_read` and `knowledge_links` join the stored names.
- Decision: the found text lists the pages as `Knowledge/Tickets/<name>.md`, in name order. A silent vault now
  answers `the vault did not answer` for `knowledge_topics` too.

Decisions of slice 9, part 2, review round 1:

- Decision: how the `knowledge` tool of the spec flow skips the page reads. `ContextSource` gains `names(words)` at
  `E/io/context-source.port.ts:7`, and `KnowledgeTexts.found` names what it reads at `E/values/knowledge-texts.ts:6`.
  `P/values/knowledge-texts.ts:6` reads names, so the search makes one vault call, and an unreadable page fails no
  search. `knowledge_links` reads names too.
- Decision: `knowledge_read` and `knowledge_links` answer a failure with `texts.failed`, as the other two tools do.
  `E/api/knowledge-operations.test.ts:69` proves the failed text.
- Decision: three legacy text differences stay, accepted under Q109. The final review checks them:
  - a vault failure answers with the raw error text of the vault
  - empty search words answer `no page for` with no words
  - a missing spec file answers `refused: no spec file at …`
- `src/flow-record/operations.test.ts:352` proves that a remembered secret in a `note_log` argument is written redacted.

### Slice 10 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- `CheckedSequence`, `sequences`, the close saga in `P/operators`, the legacy close in `run-engine.ts`
- the pipelines
- `A/coding-agent/scripted-claude.fixture.ts`, `scripts/close-kill-sweep.ts`
- `src/run-continuity/stored-names.test.ts`

Tasks:

- **Task 36.** O5 and O6: `CheckedSequence`, `sequences` and the close saga.
  - Proof: `close resumes after kill`.
- **Task 37.** The pipelines.
  - Proof: `pipeline corpus`.
- **Task 38.** The stand-in runner behind `SPEC_RUN_CLAUDE_PATH`, and the sweep. At each kill the sweep stops the
  process and reads the last finished item from `sequences`. A gap fails it.
  - Proofs: `scripted runner writes the notes`, `sweep fails on a gap`.
- **Must not.** No close item runs twice after the record saves its mark.

What slice 10 built (L2):

- Ten pipelines run on the library `pipeline`. Each keeps its old entry, so no caller changed.
- `P/io/board-sync.pipeline.ts:47` holds the board sync, `:57` the card move and `:69` the board scaffold.
  `boardRebuild`, `moveCard` and `boardInit` of `P/io/board-cards.ts:16`, `:6` and `:10` run them.
- `P/io/step-progress.pipeline.ts:89` holds the step progress. `bump` of `P/io/spec-progress.ts:53` runs it.
- `P/io/section-write.pipeline.ts:40` holds the section write. `setSection` of `P/io/notes.ts:41` runs it.
- `A/vault-knowledge/knowledge-pages.ts:194` holds the knowledge pages. `WRITE_STAGE` at `:182` names each stage
  once. `knowledgeWrite` at `:249` turns a `StageRefused` into the answer with code 1.
- `P/io/markdown-table-file.ts:13` holds the table alignment. `alignFileTables` at `:32` runs it.
- `A/notes-search-index/notes-index.ts:331` holds the notes reindex. `NotesIndex.rebuild` at `:338` runs it.
- `ImmediatePipeline` of the library (`src/lib/pipeline/pipeline.ts:73`) runs stages that return at once.
- `M/notes-maintenance/vault-transfer.ts:34` holds the notes export, and `:144` the notes import.
- `src/flow-record/pipeline-corpus.test.ts:122` holds the proof `pipeline corpus`. It runs each pipeline on one corpus
  and compares the output with the output before the change.

Decisions of slice 10 (L2):

- Decision: the pipelines of the spec flow sit in `P/io`, not `P/api`. `vaultSpecRecord` in `P/io` calls them, and
  check 3 refuses `P/io` an import of `P/api` (Q107).
- Decision: the pure stages stay private in each pipeline file. A new `P/reducers` folder needs the map and the
  plugin scopes, which are frozen.
- Decision: the knowledge pages stay in `A/vault-knowledge`. A move into `P/api` also moves `knowledge-names.ts` and
  its tests, which is not part of task 37.
- Decision: the stage names hold no process word. Check 12 sees a stage name as a string literal.
- Decision: the notes export reads every note before it writes a file. A failed read now writes nothing, where it
  wrote the earlier files before (Q109).
- Decision: the corpus is the recorded output of `bc17eac`. The whole test passed on the files of `bc17eac` in a
  scratch copy before the change. The cases of the table alignment, the board scaffold and the notes reindex hold
  the output of the tree before their move.
- Decision: the table alignment runs on `ImmediatePipeline`, because `commitClosedSpec` and `align` call it
  synchronously. An async `alignFileTables` changes those callers.
- Left: the launch request waits for `AgentTurn` of slice 13b.

What slice 10 built (L1):

- `CheckedSequence` runs a range of named items over `write-sequence` (`E/operators/checked-sequence.ts:26`). An item
  that throws `ItemStopped` (`:22`) stops the range with no undo and no mark. An item that its check skips gets a done
  mark (`:63`), so a correct run leaves no gap in `sequences.close.done`.
- `sequencesAfter` (`E/reducers/sequence-progress.ts:9`) is the one writer of the `sequences` record
  (`E/values/sequence-progress.ts:5`). The legacy row holds it at `src/mastra/workflows/run-store.ts:51`.
- `closeSaga` (`P/operators/close-saga.ts:44`) lists the eight close items of `P/values/close-items.ts:3`, with the
  commit as pivot. `CLOSE_STEP_ITEMS` (`close-saga.ts:19`) gives the range of each host step.
- The legacy close and post-mortem run through the saga at `src/mastra/workflows/run-engine.ts:881`. They keep writing
  `postmortem` as before.
- The close members of the record leave `P/io`. `specRunRecord` (`P/operators/closing-record.ts:41`) adds them through
  the port `SpecClosing` (`P/io/spec-flow-ports.ts:47`). `gitSpecClosing` fills it (`A/version-history/spec-closing.ts:5`).
- `P/io/spec-record.ts` reads and writes the spec file through `ports.files` and imports no adapter. Its texts and
  `pullRequestTitle` sit in `P/values/spec-record-texts.ts`.
- `alignFileTables` moved to `P/io/markdown-table-file.ts:32`. `C/commands/align.ts:1` reaches it through `P/api`.
- `A/spec-files` passes no name of `P/values` on. Its callers import those names from `P/values`.
- `dedicatedBranchOf` (`P/values/spec-file-text.ts:34`) reads the branch of a dedicated worktree from the spec text.
  `closing-record.ts` and `src/worktrees/worktrees.test.ts` call it.
- `src-processes-spec-flow-io.json` and `src-adapters-spec-files.json` are gone, and `biome.json` drops the `P/io`
  line of check 12.
- A range marks done each item before its start that has no mark (`E/operators/checked-sequence.ts:65`) (Q141).
- A lock folder with no holder is stale after the policy's `halfMadeMs`, or after `HALF_MADE_GRACE_MS`, 5 s, when
  the policy names none (`src/lib/folder-lock/folder-lock.ts:10`, `:196`) (Q144). The board lock passes its stale time
  (`A/note-write-lock/board-lock.ts:13`). The note lock and the run claim take 5 s.
- `sweepRefusal` (`src/run-continuity/sweep-refusal.ts:36`) refuses a home whose store is the live store, by real path
  and case blind. It also refuses a notes backend other than `folder` and a notes folder that overlaps the owner's
  vault. The child gets no `SPEC_VAULT_KEY`, `SPEC_VAULT`, `SPEC_VAULT_DIR` or `OP_*` name. A kill that sees no mark
  within `KILL_DEADLINE_MS`, 120 s, kills the run and fails the sweep (`scripts/close-kill-sweep.ts:20`) (Q145).

Decisions of slice 10 (L1):

- Decision: what O5 and O6 mean, since the process page is not on this machine. O5 is the close progress in
  `sequences.close`. O6 is the checked sequence that skips a recorded item on a resume.
- Decision: the close items. The design names C0 to C14, but the legacy close has eight steps. The saga lists those
  eight in today's order, so the legacy tests keep their order.
- Decision: the close calls of `A/version-history` go through a new port `SpecClosing` of `P/io`, not through
  `VersionHistory`. The engine port stays as it is until slice 13 moves the callers.
- Decision: an item with no `undo` keeps its mark after a refusal before the pivot, so it never runs again.
- Decision: the post-mortem host step starts at `card-done`. A kill after the status write then still moves the card.
- Decision: `close resumes after kill` drives the saga with stand-in work. It kills after every item and counts each
  act. Under Q109 no legacy run test repeats it.
- Decision: no close item runs twice after the record saves its mark (Q135). A kill between an act and its mark
  reruns an item whose check cannot see its act, such as the close turn. The test kills between the act and the mark
  of the spec status and the post-mortem turn, whose checks see their acts.
- Decision: the event `facts-read`, the field `retry` of an item and the getter `name` are gone, because nothing used
  them. No stored name pinned them.
- Decision: the contract tests of `P/io` take their process words from `P/values/record-samples.fixture.ts`, or name
  no process word. `fresh-session.test.ts` moved to `src/flow-record`.
- Decision: a half-made lock waits 5 s by default, because the holder write follows the `mkdirSync` at once. The
  board lock keeps its stale time in `halfMadeMs`, because `board_lock` of `flow.sh` makes a bare folder with no
  holder (Q144).
- Decision: the sweep builds the child's environment from the owner's, minus the vault names and `OP_*`. An allow list
  can drop a name that the CLI or git needs (Q145).

### Slice 11 — tasks, files owned, proofs, Must not

One agent. It owns the legacy engine's 40 writes, `evolve`, the events and check 13.

- **Task 39.** `evolve` and the events.
  - Proof: `recorded events give the snapshot`.
- **Task 40.** The 40 direct writes become `apply` events. Check 13 turns on (O7).
  - Proof: `interleaving`.
- **Must not.** Check 13 has no place exclusion.
- **Check 13.** The slice adds `src/mastra/workflows` to the roots of check 13 in the boundary map.

What slice 11 built:

- `StateEvent<State>` (`E/values/state-events.ts:40`) names each kind of change of a state: `fields-set`,
  `entry-set`, `entry-changed`, `entry-dropped`, `element-added`, `element-removed`, and the two kinds of
  `SequenceEvent`. The `SequenceEvent` kinds belong only to a state with a `sequences` field (`:47`).
- `evolve(state, event)` (`E/reducers/evolve.ts:41`) returns a new state and never changes the old one. A change of a
  missing entry leaves it missing. A removed element drops the first element with the same data.
- `ExecutionScope.apply(event)` (`E/runtime/execution-scope.ts:34`) folds the event into the state it holds. An
  optional third argument of the constructor sees each applied event.
- `RunControl.apply` (`src/mastra/workflows/run-control.ts:318`) passes a `RunEvent`
  (`src/mastra/workflows/run-store.ts:59`) on to the scope.
- `DeepReadonly<Value>` (`E/values/deep-readonly.ts:1`) makes every field, entry and list of a value read-only.
  `RunControl.snapshot` (`run-control.ts:314`) and `ExecutionScope.state` (`E/runtime/execution-scope.ts:30`) return
  it, so the type check refuses a write at any depth and a list method such as `push`. A reader that needs a mutable
  value takes a copy: `#reaskQuestions` in `run-engine.ts` copies the questions and their options.
- The `checkedCounts` count of `openNote` (`run-control.ts:352-353`) now lands in the current state. Before, it could
  land in an object that `baseline` replaced during the `await`.
- The legacy engine had 52 direct writes: 43 through a `snapshot` chain and 9 through an alias of `findings`,
  `sessions` or a session record. 48 are now `apply` calls. The four writes of the notes place in `run-session.ts:157`
  became the object that opens the scope.
- Check 13 covers `src/mastra/workflows` (`src/import-guard/boundary-map.ts:293`), with no place exclusion.
- `src/mastra/workflows/run-engine.test.ts:1622` holds the proof `recorded events give the snapshot`, and `:1652` the
  proof `interleaving`. Its slice S1 records whether S2 was done when its wait ended, so a run of the slices one after
  the other fails it. `E/reducers/evolve.test.ts` holds the two edge cases of `evolve`.

Decisions of slice 11:

- Decision: the events describe changes of fields, entries and elements, not spec flow facts. Options: these generic
  kinds, or one named event per spec flow change. The state type `RunSnapshot` lives in the legacy engine and imports
  folders of today, so the engine cannot name its fields. The generic kinds keep `evolve` free of process words.
- Decision: `evolve` is pure and the scope swaps the state on each `apply`. Options: a pure `evolve`, or one that
  changes the state in place. A pure one matches the `Evolve<State>` sketch and lets the proof fold the events.
- Decision: `apply` is synchronous and saves nothing. Options: an `apply` that saves, as the step scope sketch shows,
  or the legacy `save` calls as they are. The legacy calls keep their save points, so no row changes its timing.
- Decision: a reader reads `RunControl.snapshot` again after each `await`. An alias read before an `await` saw later
  changes only while the state was one object. `checkForeign`, `#progressMark`, `#postmortemTurn`, `runSlice` and
  `#joinSlices` changed for this.
- Decision: the count is 52, not 40. The same search over `4b9efb0` finds 41. Slice 10 added the `sequences` write,
  and the alias writes were not in the count.
- Decision: the proof `interleaving` holds a slice turn until the other slice is done. A lost change makes the run
  start the other slice again, so the proof counts the slice turns as well as the saved row.
- Left: check 13 sees only a target that starts with `state`, `snapshot` or `execution`. The type `DeepReadonly`
  holds the other targets, and the reviewer holds a write through a cast.

### Slice 12 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- `E/planning`, the composer, `E/dsl`, `P/dsl`
- `spec-run explain`, the Spec Kit context source and the archive
- the legacy engine's reads of the plan, `src/run-continuity/stored-names.test.ts`

Tasks:

- **Task 41.** `E/planning`, the composer and the plan checks.
  - Proof: `plan equals specRun shape`.
- **Task 42.** `E/dsl` and `P/dsl` with the full `specFlow`.
  - Proof: `plan equals specRun shape`.
- **Task 43.** `explain`, the Spec Kit source and the archive question. E4 and E5.
  - Proofs: `explain three views`, `critic turn carries no Spec Kit file`, `archive skipped on no`.
  - Proofs: `E4 scenario`, `E5 scenario`.
- **Must not.** The archive and `explain` pass the one redactor. A critic's turn carries no Spec Kit file.

What slice 12 built:

- `PlanNode` (`E/planning/plan-nodes.ts:28`) holds one node type for each of the eight step kinds. A node holds
  structure only: names, briefs, runners and items.
- `planRefusals` (`E/planning/plan-checks.ts:64`) runs seven checks: closed kinds, unique names, known keys, named
  steps, known items, declared facts, and no plan text to a second opinion.
- `checkedPlan` (`E/planning/checked-plan.ts:69`) runs the checks, then the rules `attach-context` (`:24`) and
  `attach-actions` (`:44`). `hostSteps` (`E/planning/host-steps.ts:17`) builds the host steps, and `explainPlan`
  (`E/planning/plan-explain.ts:91`) the three views.
- The ports `StepContextSource` (`E/io/step-context-source.port.ts:4`) and `PostAction` (`E/io/post-action.port.ts:6`)
  carry the keyed parts. `stepContext` (`E/operators/step-context.ts:6`) and `withActionItems`
  (`E/operators/action-items.ts:55`) run them.
- The composer gains `step`, `context` and `after` (`E/api/process-composer.ts:86-94`). `E/dsl/plan-functions.ts`
  holds the plan functions. `specFlow` (`P/dsl/spec-flow.definition.ts:20-22`) names the full plan.
- The adapter `spec-kit-files` holds `specKitSource` (`spec-kit-source.ts:24`) and `specKitArchive`
  (`spec-kit-archive.ts:44`). The archive redacts each file, its index link and its line, and links its page from
  the ticket's `_index.md`. The source skips a symbolic link and a file over 256 KiB (`spec-kit-source.ts:21-32`).
- `spec-run explain` (`C/commands/explain.ts`, `C/start-up/explain.root.ts:6`) prints the three views through the
  redactor. `spec-run start` takes `--archive`, `--archive-to <place>` and `--noarchive` (`C/commands/start.ts:23`).
- The legacy engine reads the checked plan (`run-control.ts:281`). The work turn of an actor gets the Spec Kit context
  (`run-engine.ts:615`). The close asks the archive question at its item (`run-engine.ts:907`). `run-session.ts:216`
  writes each plan refusal as a notice.
- Q158: `#actionReported` (`run-engine.ts:898`) writes the decision line once, also for an answer of a start flag. A
  yes whose archive skips writes `archive: nothing archived, <reason>` (`archiveSkippedLine`, `spec-flow-plan.ts:44`).
- `--archive-to` refuses an absolute place or a `..` segment (`archivePlaceRefusal`, `spec-flow-plan.ts:57`). The
  served `answers` keep only the two archive facts (`run-session.ts:45`). `start.ts` takes them from `P/api`.
- `CliDeps.redactor` is required, so `explain` passes the one redactor of the process.
- The stored names add the input key `answers`, the facts `archiveChosen` and `archivePlace`, the item
  `spec-kit-archive` and the launch log line `context spec=… actor=… files=…`.
- The stand-in `filesAt` now names a subfolder once, as git does. The contract case
  `version-history.contract.ts:115` holds it.

Decisions of slice 12:

- Decision: the nodes hold structure only. Options: nodes with their route and work functions now, or in slices 13a to
  13d. The operators that run the nodes arrive in those slices, so a function here would have no caller.
- Decision: the port is `PostAction`, with one anchor `before-item`. Options: the sketch's `PostRunAction` with
  `at-end`, or this. Check 11 refuses `Run` in an engine name, and the close needs no action after its last item.
- Decision: the plan function is `processNamed`, not `process`. Check 7 refuses the name `process`.
- Decision: an unknown key refuses the whole plan. The legacy engine then writes the refusals as notices and attaches
  nothing. Options: drop the unknown part, or refuse. A refusal shows the wrong key before a turn uses the plan.
- Decision: the run asks the archive question at the archive item. It asks only when the working folder holds
  `.specify`. Options: at the final review, at the leaving round, or at the item. At the item, a spec without Spec Kit
  asks nothing, and an away owner means no.
- Decision (Q158, replaces Q156): the report of the archive item writes the decision line, so a start flag's answer
  gets one too. A skip after a yes writes why nothing was archived. A spec without Spec Kit gets no line.
- Decision: the question still checks `.specify` on disk, and the archive copies from the close commit. Options: read
  the close commit before the question, or say the skip. The skip line names the gap at no extra read.
- Decision: a failed archive writes a line, and the close goes on. The archive is a copy, so the close loses nothing.
- Decision: the archive place is the constant `Knowledge/Spec Kit`, not a setting. `--archive-to` covers another place,
  and the configuration schema stays the same.
- Decision: the legacy engine adds the context only to the work turn of an actor. A slice turn and the moment
  `fresh-session` get none until slice 13b.
- Left: the context of briefs and earlier notes, `state()` in the composer, a contract suite for `StepContextSource`,
  and the archive question in the agents repository.

### Slices 13a to 13d — tasks, files owned, proofs, Must not

One agent each. Each owns its operator group, its replay, and its flag default in `config/defaults.yaml`.

- **Task 44, 13a.** `RoutedSteps` and `DecidedLoop`.
  - Proof: `replay 13a`.
- **Task 45, 13b.** `AgentTurn`, `SecondOpinion`, `TaskStep` and E2.
  - Proofs: `replay 13b`, `E2 scenario`.
- **Task 46, 13c.** `ParallelSteps`.
  - Proof: `replay 13c`.
- **Task 47, 13d.** `HumanGate`, with today's forced suspends.
  - Proof: `replay 13d`.
- **Must not.** The flag moves to `engine` only in the slice-end commit. No operator with side effects runs twice. The
  shadow log of each replay is empty. O8 and O9 stay out.

What slice 13a built:

- `RoutedSteps` (`E/operators/routed-steps.ts:14`) takes the steps that its route names. It stops when the route
  ends, when a step lies beyond the bound, or when a step returns an end. Before each route it asks `held`. `held`
  and `take` of `StepRoutes` (`:5`) return the `BranchEnd` of `DecidedLoop`, so both operators name no end the same way.
- `DecidedLoop` (`E/operators/decided-loop.ts:16`) takes the branches that its decision names, until the decision
  names no branch. A branch that leaves the progress mark the same `idleLimit` times in a row stalls the loop.
- The engine setting `engine.operators.routedSteps` is `legacy` or `engine` (`E/values/operator-flags.ts:9`,
  `E/values/settings-parts.ts:55`). `config/defaults.yaml:102` holds its default. `RunControlDeps.operators` carries
  it from `processWiring` (`src/mastra/run-wiring.ts:190`) and from `standInRunDeps` (`run-deps.fixture.ts:29`).
- With `engine`, `SpecRunEngine.runUntil` (`run-engine.ts:303`) runs on `RoutedSteps` through `#stepRoutes`
  (`:316`), and `#stepEnd` (`:331`) turns a step's result into a `BranchEnd`. `#cycle` (`:606`) runs on
  `DecidedLoop` through `#loopBranches` (`:622`). Each binding calls the same decisions as the old loop, in the same
  order. With `legacy`, the old loops run unchanged.
- `replayTrace` (`src/mastra/workflows/operator-replay.fixture.ts:181`) plays a scenario on a fresh record, store and
  scripted launch, on one path. The trace holds the launches, the owner questions, the saved rows, the ends, the
  worktree calls, the record's acts, cards and decisions, and the final notes and spec. It also holds `order`, one
  trail of all these events except the final documents, in the order they happened. `traced` (`:68`) writes each
  event to its kind and to `order`, and `heard` (`:73`) does it for each push to a list of the launch, the terminal
  or the record. Marks replace times, session ids and scratch folders.
- `replayTrace` counts the passes of `RoutedSteps.steps` and of `DecidedLoop.loop` apart. `shadowLog` (`:207`) lists
  each trace line that differs between the two paths. It also lists each operator that the recording ran, and each
  operator that the replay did not run.
- The proof `replay 13a` (`src/mastra/workflows/routed-steps-replay.test.ts:175`) replays 17 scenarios: a whole spec,
  a bound and a resume, the continue, fix and question specs, a boundary move, not a fix, a turn with no progress, a
  failed critic, a stop in a settle, the loop limit, a foreign line, two slices, a stalled slice, a critic that asks
  an away owner, auto until the architect, and the final review under auto.
- The critic scenario (`:142`) reaches the `held` binding of `#loopBranches`. The critic phase returns no end after
  an ended critic, so only `held` sees the suspension that the away owner left.
- The unit tests `routed steps` and `decided loop` hold each stop of the two operators.

Decisions of slice 13a:

- Decision: the shadow log belongs to the replay, not to a live run. Options: a live shadow that runs the old
  decisions beside the operators, or a log of the replay. `#phase` drops settled findings and saves, so a live shadow
  runs a side effect twice.
- Decision: the recorded runs are the `legacy` runs of each scenario, recorded in the test, not a committed trace file.
  Options: a file, or a recording in the test. The legacy loops stay until slice 13, so the recording always shows
  their current behaviour, and a file needs a record mode.
- Decision: the operators are generic classes whose parts the legacy engine binds, as `CheckedSequence` is in slice
  10. Options: the sketch's `Operator` with a `StepScope` now. The scope and `StepEnd` have no runtime before slice 13,
  and the legacy loops end in an `EngineResult`.
- Decision: one setting per operator group under `engine.operators`, named after its first operator. Slices 13b to 13d
  can add `agentTurn`, `parallelSteps` and `humanGate`.
- Decision: the run row holds no `operatorFlags` yet. Options: pin the flags in the row at each open, or read them
  from the settings. Both paths write the same rows, so a resume needs no pinned path. The slice whose operator
  changes the stored state adds the field.
- Decision: `standInRunDeps` reads the flag from `config/defaults.yaml`. Every legacy test that builds a run with it
  runs on the default path, so the flip moves those tests onto the operators too.
- Decision: the replay counts the calls of `RoutedSteps.steps` and `DecidedLoop.loop` with `vi.spyOn`, each on its
  own. A replay that leaves one operator on the legacy path then fails. A sum hid a binding that never ran.
- Decision: the trace keeps one list per kind and adds the combined trail `order`. Options: the combined trail
  alone, or both. A line per kind names the kind that departs, and `order` catches a save that moves past a launch.
- Decision: `heard` wraps the `push` of the lists that the launch, the terminal and the record already fill.
  Options: a listener parameter in `fakeFlowRecord` and `scriptedLaunch`. The wrap leaves the shared fixtures as
  they are.

What slice 13b built:

- `AgentTurn` (`E/operators/agent-turn/agent-turn.ts:25`) opens a turn, starts its `AgentRunner` with the opened turn,
  shuts the turn and asks the follow-up. A follow-up `again` runs the next turn. It is the one caller of
  `AgentRunner.start` (check 19). Its host (`:57`) runs the binding's away part on an away answer of `askHuman` and
  aborts the turn. It runs the withdrawn part on a withdrawn answer.
- `SecondOpinion` (`E/operators/agent-turn/second-opinion.ts:11`) asks a fresh turn when it is due and keeps the
  findings of an ended turn. `TaskStep` (`E/operators/task-step.ts:5`) runs its work parts in order until one ends.
- The setting `engine.operators.agentTurn` (`E/values/operator-flags.ts:12`, `config/defaults.yaml:103`).
- With `engine`, `#launch` (`run-engine.ts:424`) runs on `AgentTurn` through `#agentTurn` (`:437`). `#opened` (`:574`)
  saves the session and the step before each start. `#turnRequest` (`:464`) builds the request from the profile, the
  permission mode and the skills, and `#turnHost` (`:479`) binds the host to `RunControl`.
- The critic phase (`:808`) and each boundary critic (`:921`) run on `SecondOpinion` through `#criticOpinion`
  (`:851`) and `#boundaryOpinion` (`:878`). `#enter` (`:690`) runs the bump and the card move of `#entryWorks`
  (`:678`) on `TaskStep`.
- `LaunchedRunner` (`src/actor-launch/launched-runner.ts:43`) runs the legacy launch as an `AgentRunner`. `hostedRun`
  (`:31`) routes `sessionStarted`, `askOwner` and `stopRequested` of the launch through the `TurnHost`. The test
  `launched runner` (`src/actor-launch/launched-runner.test.ts:19`) checks the arguments of the three routed calls.
- `E/operators/index.ts` exports the types `TurnParts`, `TurnFollowing` and `TaskWork`, as it exports `OpinionParts`.
- `handOffMarkOf` (`E/values/context-limits.ts:12`) and `callRefusalText` (`E/values/tool-calls.ts:20`) replace their
  copies. `mastraTurnRunner` and `ScriptedRunner` start a new session for a fresh request. The contract case
  `agent-runner.contract.ts:41` holds it for all three runners.
- The replay fixture watches the operators that a test names (`operator-replay.fixture.ts:54`). The 17 scenarios of
  13a moved to `replay-scenarios.fixture.ts:39`. `replay 13b` (`agent-turn-replay.test.ts:66`) replays them and six
  more (`:11`): a fresh hand-off, a hand-off answered with go-on, a critic restart, an interrupted turn that goes on
  in its session, a failed work turn, and a critic with no findings text.
- The replay record takes `MemoryRecordLocks`, which serves the writers of a note first in, first out
  (`operator-replay.fixture.ts:190`). `fakeFlowRecord`, `folderRecord` and `scratchFlow` pass an optional `locks`
  (`src/flow-record/scratch-flow.fixture.ts:54`), and every other caller keeps the folder locks.
- `E2 scenario` (`src/extension-scenarios/e2-model-proxy.scenario.test.ts:66`) defines a model proxy runner. A copy
  of `specFlow` names it for the analyst's second opinion, and the verdict of the other model becomes the findings.

Decisions of slice 13b:

- Decision: the legacy launch runs as the runner `LaunchedRunner` on the engine path. Options: the real runners
  `CodingAgentRunner` and `mastraTurnRunner` now, or the legacy launch behind the port. The real runners lack the
  launch log, the account, the ssh agent, the browser, the stall timers, the interrupts and the flow server of the
  legacy launch. Slice 13 swaps the runner when it deletes the legacy launch.
- Decision: `hostedRun` routes three members of the run through the host with a `Proxy`. Options: a proxy, or a host
  that the legacy launch never calls. The proxy lets the replay catch a broken host binding.
- Decision: the legacy host refuses `decideCall` and answers `handOff` with a line. The legacy launch judges its own
  calls and writes its own hand-off, so neither member is reached.
- Decision: the test `launched runner` holds the three routes of `hostedRun`. The replay reaches
  `sessionStarted` and `askOwner`, but no scripted act calls `stopRequested`.
- Decision: the replay takes the FIFO stand-in `MemoryRecordLocks`. Options: a `ManualClock` for the folder note lock,
  or the stand-in. Two slices write the developer note at once. The folder lock retries every 25 ms on the wall
  clock, so the slice start line of S2 and its suspend line swapped under load. A manual clock still needs a test
  that advances it, and the stand-in already passes the record locks contract.
- Decision: the binding's away and withdrawn parts do nothing on the legacy path. The legacy `askOwner` already
  suspends and logs, so a second suspend would change the rows. The engine part aborts the turn.
- Decision: `callRefusalText` says "The engine refused this call". Check 12 refuses the process word `run` in
  `E/values`, so the text changed in the four tests that quote it.
- Decision: the run row holds no `operatorFlags`. The operators change no stored state.
- Decision: the test `profile:` of `B/workflow-host/spec-run.test.ts` spreads the wiring's policy. The engine path
  builds the turn's profile before the launch, and a policy with only `home` cannot build one.
- Left: `CodingAgentRunner` does not apply the profile limits yet (task 45, first item). The runner needs the rule
  matcher of `actor-callbacks`, and a real refusal needs the real CLI. It goes with the runner swap of slice 13.

What slice 13c built:

- `ParallelSteps` (`E/operators/parallel-steps.ts:11`) asks `lead` of its `StepBranches` (`:5`) for the branches. It
  runs them at once, at most as many as the lead's concurrency, and at least one. After the last branch ends, it
  passes their results to `join` in item order. A lead that ends returns its end and runs no branch. After a branch
  throws, no lane takes a new item (`failed`, `:27`).
- The setting `engine.operators.parallelSteps` (`E/values/operator-flags.ts:13`, `config/defaults.yaml:104`).
- With `engine`, `#slices` (`run-engine.ts:1025`) runs on `ParallelSteps` through `#sliceBranches` (`:1034`). The
  lead is `#sliceLead` (`:959`), cut to the first `concurrency` open slices. Each branch is `runSlice` (`:984`), and
  the join is `#slicesSettled` (`:1018`). With `legacy`, the old `Promise.all` runs.
- The replay fixture watches `ParallelSteps.steps` (`operator-replay.fixture.ts:60`). `SLICE_SCENARIOS`
  (`replay-scenarios.fixture.ts:85`) holds the two slice scenarios of 13a and six more:
  - three slices over two agents, and six slices with no count
  - a slice at its usage limit, with a resume of the half-done set
  - a failed slice, a slice that asks the away owner, and a slice that the join sends back
- `replay 13c` (`src/mastra/workflows/parallel-steps-replay.test.ts:10`) records them with the flag at `legacy` and
  replays them at `engine`, the other flags at `engine`. The unit test `parallel steps` holds the concurrency, the
  join order, the stop after a failed branch and the ended lead.
- `RunControl` keeps the pending writes of a session start per owner (`run-control.ts:150`, `#written` at `:447`).
  `#closed` (`run-engine.ts:590`) waits only for the writes of its own owner, through `sessionSettled`
  (`run-control.ts:580`). `settled` (`:576`) still waits for the writes of every owner, before a suspension.
- `replay 13b` (`agent-turn-replay.test.ts:75`) also replays the six new slice scenarios. It watches only
  `AgentTurn` there, because a failed slice ends the spec before any `SecondOpinion` or `TaskStep`.

Decisions of slice 13c:

- Decision: the lead passes one round, the first `concurrency` open slices. Options: all open slices in a pool of
  `concurrency`, or one round per pass. The legacy path runs one round, then asks `#phase` and `#sliceLead` again.
  With more open slices than the count, a pool changes the order of the saves.
- Decision: the workflow host keeps its `foreach` step. Options: run the host's round on `ParallelSteps`, or bind the
  slices that `runUntil` runs itself. The host's lead, slice and join steps are the plan's host steps of a parallel
  node (`E/planning/host-steps.ts:14`). The host runs the items there.
- Decision: a branch that throws rejects the step at once, as `Promise.all` did. Options: wait for every branch, then
  throw. A wait moves the moment of the failed row.
- Decision: the run row holds no `operatorFlags`. The binding calls the same methods in the same order, so the stored
  state stays the same.
- Decision: each turn drains only the writes of its own session. Options: one drain for all turns, or a binding that
  starts `#closed` in the tick the launch ends. With one drain, the first turn to close took the writes of every open
  session, and the next turn went on at once. The `AgentTurn` path takes one more microtask step, so slices saved
  `done` in another order than on the legacy path. A drain per owner makes the order the same on both paths and keeps
  the operator generic. The legacy recordings of the slice scenarios change: slices now save `done` in plan order.
- Left: in one round every slice starts at once, so `#notStarted` stops a later slice only in the host's `foreach`. No
  replay reaches it.

What slice 13d built:

- `HumanGate` (`E/operators/human-gate.ts:14`) asks a human. An answer passes the gate with that answer. An away
  answer carries what waits on the human: the gate holds with it, then ends held. A gate that asks nobody returns
  `GATE_AWAY` (`:12`) and holds at once. Its binding gives it a name (`:15`), which the replay counts.
- The setting `engine.operators.humanGate` (`E/values/operator-flags.ts:14`, `config/defaults.yaml:105`).
- With `engine`, `#gated` (`run-engine.ts:749`) sends each forced suspend that waits on a human through the gate. The
  hold calls the same `RunControl.suspend` with the same stop, and the held end is the old end, mostly
  `#finishSuspend`. The bindings:
  - in a turn: `turn-words` (`#wordsGate`, `:625`) and `hand-off` (`#handOffGate`, `:674`)
  - at a resume: `resumed-permission` (`#permissionGates`, `:1550`) and `resumed-words` (`#wordsGates`, `:1593`)
  - `loop-limit` (`#loopLimitGate`, `:778`) and `agent-count` (`#agentCountGate`, `:1657`)
  - `final-review` (`:1705`), `paused-rows` (`:1731`), `postmortem-actions` (`:1454`) and `leaving-auto` (`:1768`)
  - two holds that ask nobody, through `#heldGate` (`:758`): `final-review-held` under auto (`:1286`) and
    `agent-count-held` for slices over 5 with no count (`:1132`)
- `RunControl.askOwner` (`run-control.ts:616`) runs `askOwner` inside `turn-questions` (`#questionsGate`, `:626`) with
  a suspender that only notes the stop. The gate's hold then suspends. A question at the resume takes the same call.
- `askOwnerPermission` (`src/actor-callbacks/owner-permission.ts:62`) runs `turn-permission` (`permissionGate`,
  `:69`). It reads the flag through the required `PermissionGateRun.operators` (`:26`). `RunControl` fills it, and
  the stand-ins take `shippedOperators()` (`src/actor-callbacks/callback-run.fixture.ts:33`) or `control.operators`.
- At a resume, both paths ask a permission again through `RunControl.queue` (`run-engine.ts:1536`, `:1555`), so the
  prompt stays in `#pending` (`run-control.ts:650`). An owner away again leaves it in the row's `queue`, and the next
  resume asks it again.
- The question texts, `shownPermission` and the tails after an answer moved into functions and methods that both
  paths call, such as `loopLimitQuestion` (`run-engine.ts:289`) and `#finalReviewAnswered`.
- The replay fixture watches `HumanGate.pass` (`operator-replay.fixture.ts:65`) and counts its passes per gate name
  (`gatePassesOf`, `:237`). Each gate scenario lists the names it must pass (`gates`, `:49`). `shadowLog` (`:248`)
  reports each listed name that the replay did not pass. A call can set the owner away, script the owner's words and
  script the permission answers (`ReplayTerminal`, `:96`). A scripted turn can ask a permission and call a named stop
  (`actor-script.fixture.ts:89`, `:93`).
- `GATE_SCENARIOS` (`replay-scenarios.fixture.ts:210`) holds 24 scenarios, and each of the 14 gate names has at least
  one. Five come from 13a to 13c: the loop limit, the critic that asks the away owner, the final review under auto,
  six slices with no count and the slice that asks the away owner. Nineteen are new:
  - a question answered at once, an away owner, and an owner away at two resumes in a row
  - a permission prompt allowed at once, one allowed at the resume, one denied there, one whose owner is away at the
    resume too, and one whose owner is away at the first resume and allows it at the second
  - an interrupted turn whose words come at once, and one whose words wait over two resumes
  - a hand-off question answered `go-on`, one answered `fresh`, and one with the owner away
  - the final review question with the owner away, and a paused row with the owner away
  - the owner away at the loop limit, and at the agent count
  - leaving auto with the owner away, and the post-mortem actions with the owner away
- `replay 13d` (`src/mastra/workflows/human-gate-replay.test.ts:11`) records them with the flag at `legacy` and replays
  them at `engine`, the other flags at `engine`. Its second test (`:20`) holds on both paths that a permission
  answered at the second resume reaches the waiting session. The unit test `human gate` holds the pass and the hold
  order.

Decisions of slice 13d:

- Decision: the gate's away answer carries what waits. Options: a holder in each binding, or a third type parameter.
  The questions gate and the permission gate end held with the away result that the ask produced.
- Decision: the gate holds the stops that wait on a human, not every suspend. Options: every `suspend` call, or the
  stops a human ends. A foreign line, `blocks`, `close-stopped`, the hang-up and the launch's watchers stop on a check
  or a tool. The owner answers none of them through a request.
- Decision: the questions and the permission prompts of a turn run on the gate in `RunControl` and
  `owner-permission.ts`, not in `AgentTurn`'s away part. The legacy launch calls them itself, and the away part only
  sees the answer after the suspend.
- Decision: the stop answer at the loop limit and a count of zero hold the gate. The old code suspends on both, as on
  an away owner.
- Decision: the run row holds no `operatorFlags`. Each binding calls the same methods with the same stop in the same
  order, so the stored state stays the same.
- Decision: the replay counts passes per gate name, read from the spy's `this`, not from stack frames. Options: one
  count per scenario, or one per name. A count per scenario stays green when one of two bindings goes.
- Decision: a permission asked again at a resume goes through `RunControl.queue` on both paths. This changes three
  legacy recordings, and no other. The resume that allows and the one that denies save one more row. The owner away
  at the resume too saves one more row, and its suspended rows keep the permission in `queue`.
- Left: the archive question of the close asks the owner but never suspends, so it stays outside the gate.

### Slice 13 — tasks, files owned, proofs, Must not

One agent. It owns these files:

- the step graph from the physical plan
- the legacy files with `run-engine.test.ts`, the flags and `engine.operators`
- checks 11 and 19, `src/run-continuity/stored-names.test.ts`

Tasks:

- **Task 48.** The step graph from the physical plan.
  - Proof: `specRun shape`.
- **Task 49.** The legacy files, the four flags and `engine.operators` go. `operatorFlags` leaves the stored names.
  Checks 11 and 19 turn on.
  - Proofs: `specRun shape`, `stored names`.
- **Held runs.** `src/command-line/commands/config.ts:47` reads the held runs with `heldRuns` and `holdsSpec` of the
  legacy store. Slice 13 reads them through `LiveExecutions`.
- **Check 15.** The slice removes the `vi.doMock` calls of `src/mastra/index.test.ts` and deletes
  `src/import-guard/place-exclusions/src-mastra.json`.
- **Must not.** The shape of `specRun` and every other stored name stay.
- **Risk.** Whole-row redaction can change a `writtenLines[].line` that holds a secret or a carriage return, so a
  resumed run reads its own line as foreign and stops.

What slice 13 built (part 1):

- `planWorkflow` (`B/workflow-host/plan-workflow.ts:215`) builds the workflow `specRun` from the host steps of a plan.
  The first step must be `claim`. A single step becomes an actor step (`:113`) when `isRunStep` knows its id. A repeat
  becomes a round of lead, per-item branch and join (`:190`, `:197`), and its `until` must be `<id>-condition`. The
  bridge refuses any other shape when it builds.
- `src/mastra/spec-run-mastra.ts:31` builds `specRun` with `physicalPlan(specFlow)`. A bridge imports no process, so
  this file passes the plan. `specRunMastra` and the tests take this one workflow.
- The bridge's names lost their process words: `spec-run.ts` became `plan-workflow.ts`, `useRunWiring` became
  `useWiring`, and `runSpecWorkflow` became `workflowResult`. The workflow id `specRun` stays as a stored name. The
  exclusion `src-bridges-workflow-host.json` now names check 8 only.
- `isRunStep` (`src/flow-order/actor-order.ts:24`) says if an id names a step of the legacy engine.
  `run-session.ts:20` passes it to the bridge.
- `config check` (`C/commands/config.ts:48`) takes its held runs from `LiveExecutions` and reads the notes backend
  from the latest row of each key. `heldRuns` left `C/commands/vault.ts`.
- `studioMastra` (`src/mastra/studio-mastra.ts:18`) holds the body of the Studio entry. It takes the process objects,
  the span meter and the wiring factory as arguments, and `src/mastra/index.ts` passes the real ones.
- The test `studio entry` (`src/mastra/index.test.ts:77`) passes a stand-in wiring factory and calls no `vi.doMock`.
  `studio-wiring.test.ts` uses the folder vault of its scene and imports nothing from `C/start-up`.
- `src-mastra.json` is gone, and `biome.json` lost the line `!src/mastra/*` of check 15.
- Proofs, each seen red once on a mutant in a scratch copy:
  - `specRun shape`: `hostSteps` without its last step left `postmortem` out of the built graph.
  - `config: set and edit of the notes refuse …`: no held keys let `config check` pass.
  - `studio entry`, span meter: a wiring factory without the meter's record got `undefined`.

Decisions of slice 13 (part 1):

- Decision: `src/mastra/spec-run-mastra.ts` joins the plan and the bridge. Options: each of the three roots builds
  the workflow, or the one file whose `specRunMastra` the roots already call. One place builds it, and the tests
  import that same workflow.
- Decision: the bridge reads a repeat by position: lead, per-item branch, join. Options: add roles to `HostStep` in
  `E/planning`, or read the shape that `hostSteps` cuts. The engine stays as it is, and a different shape fails when
  the bridge builds.
- Decision: the bridge drops its process words now. Options: keep them for part 2, or rename them with task 48. The
  reason of check 11 in the exclusion named task 48, so check 11 now holds the bridge.
- Decision: `LiveExecutions` stays a list of keys. Options: widen the port with row fields, or read the latest row
  of each live key. Only `config check` needs the notes backend, and a wider port would bring a process concept into
  the engine.
- Decision: the Studio entry moves into `studioMastra` with its parts as arguments. Options: a module stand-in, or
  arguments. Check 15 allows only arguments, and `src/mastra/index.ts` keeps `SPEC_TRACE_KEY` and `SpanMeter`.
- Decision: `studio-wiring.test.ts` drops its own notes parts. The scene's folder vault writes the same folder that
  the configuration names, so check 10 holds without a new fixture.
- Left for part 2: the bridge's steps still call `openRun`, `beginRun`, `driveRun`, `endRun` and the developer
  methods of the legacy engine. `config check` reads rows through the legacy `RunStore` of `CliDeps.store`.

What slice 13 built (part 2):

- `src/mastra/workflows/` is gone. `SpecRunEngine` (`P/operators/spec-run-engine.ts:304`) and `RunControl`
  (`P/operators/run-control.ts:129`) run the spec flow on the engine's operators. The four flags left with the old
  loops, and the replays compare with the traces in `src/run-continuity/operator-traces.json.gz`.
- `openRun`, `beginRun`, `driveRun` and `endRun` live in `P/api/run-session.ts`. The port `RunMachine`
  (`P/io/run-machine.port.ts:5`) holds what a run needs from this computer. `LocalRunMachine`
  (`C/start-up/local-run-machine.ts:131`) implements it, and `localRunHost` (`C/start-up/local-run-wiring.ts:105`)
  hosts it.
- `wiringAdapters()` (`C/start-up/wiring-adapters.ts:1`) loads every adapter and bridge through `import()`.
  `src/cli.ts` and `studio-wiring.ts` load them once and pass them to the flow parts and the process wiring.
- The run rows live in `spec_run_snapshots` through `runStoreOf` (`P/storage/run-snapshot-codec.ts:17`) and
  `DatabaseExecutionStores`.
- The folders of today left: `src/actor-launch`, `src/actor-callbacks`, `src/actor-profiles`, `src/actor-prompts`,
  `src/actor-operations`, `src/context-meter`, `src/run-stops`, `src/owner-prompts`, `src/flow-order`,
  `src/loop-limits`, `src/run-progress`, `src/run-view` and `src/board`. The new adapters `prompt-files`,
  `progress-log-file`, `context-windows-file` and `call-target-facts` and the bridge `terminal-view` took their parts.
- The whole-run fixtures and tests moved to `src/run-continuity/`, because check 12 refuses their literals in `P/`.
- `AgentProfile` (`E/values/agent-profile.ts:12`) names its members `name`, `lane` and `toolServers`. `ActorProfile`
  (`P/values/actor-profile.ts:3`) keeps the configuration keys, and `agentProfileOf` maps it. `actorProfile` of
  `A/settings-files` returns the configuration form, and `agentProfile` the engine form.
- [ADR_0005](../ADR/ADR_0005.md) takes the legacy engine and the deleted folders out of the map. `LEGACY_UNITS` keeps
  `src/cli.ts`, `src/machine-setup`, `src/mastra/index.ts`, `src/mastra`, `src/flow-record` and `src/worktrees`.
- The exclusions of `E/io`, `E/values`, `src/mastra`, `src/mastra/run-wiring.ts` and the legacy engine are gone.
  Seven exclusion files now end in slice 14.

Decisions of slice 13 (part 2):

- Decision: `ActorProfile` moves to `P/values`, and the adapter returns both forms. Options: rename the members in
  the frozen `profile-briefs.test.ts`, or map in the adapter. The mapping changes one frozen test, and only its imports.
- Decision: the check 8 test cycles, the commands' check 2 and `src/run-continuity`'s check 10 end in slice 14 (Q232).
  Options: end them in slice 13, or move them with the fixtures that slice 14 moves anyway.
- Decision: a process loads its adapters once. Options: each root calls `wiringAdapters()`, or the entry passes the
  loaded set. One load gives one set of modules to the flow parts and the wiring.
- Left for slice 14: the seven exclusion files, check 5 on a subpath import, and check 2 on an `import('…')` type
  alias. ADR_0005 names both limits.

### Slice 14 — tasks, files owned, proofs, Must not

Frame commits: f412f3c (the place exclusions end), b4a31b0 (the subpath names), a45b664 (the run command and a
table per process).

- Lane L1 also owns the research row of the start-up: `process-table.ts`, `process-run.root.ts` and an added row in
  `turn-runners.ts` (Q247). The research api exports `researchEntry(parts: ResearchParts)`, and the row passes
  research's own parts (Q248).
- Lanes L1 and L2 each assert that their definition's table equals its stored-names literal and differs from
  `spec_run_snapshots`.

- **Task 50, frame.** The frame does five things:
  - `package.json` `imports`, and every import site it changes
  - removes the move tool and ts-morph
  - writes `C/commands/run.ts` and its command table row
  - writes the table per process in `A/execution-store-database`, and the stored names of the two tables
  - adds the places and `AGENTS.md` lines of `processes/research`, `processes/coding` and `adapters/test-command`,
    and check 11 for bridges
  - Proofs: the verification command whole, `two processes keep their tables`, `stored names`.
- **Task 51, lane L1.** Owns `src/processes/research/**`.
  - Proof: `research definition on DirectHost`.
- **Task 52, lane L2.** Owns `src/processes/coding/**`, `src/adapters/test-command/**` and the E7 file in
  `src/extension-scenarios/`.
  - Proofs: `coding definition on DirectHost`, `E7 scenario`.
- **Task 53, lane L3.** The documents, the commit guard, and the drawing checked against the code.
  - Owns: `README.md`, `AGENTS.md`, `commit-guard/pre-commit`, `docs/architecture/spec-run-3-components.drawio.svg`.
  - Owns: the test `no place exclusions`.
  - Proofs: `commit guard refuses a frozen file`, and `no place exclusions` at the join.
- **Must not.** The coding process gets no command row. The last place exclusion file goes in this slice.
