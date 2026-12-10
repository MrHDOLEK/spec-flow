<!-- markdownlint-disable-file MD013 MD025 -->

# SF-9 contract: closing what runs and tests start

This file holds the surfaces that SF-9 adds or changes, the texts they print, and the life of each item they hold.
The slices S1 to S4 build against it. Close deletes it. Each scenario names the test that derives from it.

The key words MUST and MUST NOT follow RFC 2119. The scenarios use the GIVEN, WHEN and THEN form that the flow asks for.

## 1. The test guard and the sweep (S1)

Places: `src/leaked-processes.fixture.ts`, called by `src/test-temp-root.setup.ts`, tested in `src/test-temp-root.test.ts`.

- R1.0 `startedAt(pid)` in `#lib/spawned-programs` MUST run `/bin/ps -o lstart=` with `LC_ALL=C` and `TZ=UTC`, and return seconds since 1970. A text it cannot parse MUST give no instant.
- R1.0b The stop helper in `#lib/spawned-programs/matching-programs.fixture.ts` MUST send TERM by PID, wait, and read each command line again. It MUST send KILL only to a PID whose command line still holds the part it matched.
- R1.1 Each test file's root MUST hold `owner.json` with `pid` and `startedAt`, the instant of the worker process.
- R1.2 After the tests of a file, the guard MUST list the processes whose command line holds the root or its real path.
- R1.3 The guard MUST read again for up to 2 s while such a process lives.
- R1.4 The guard MUST stop each process that still lives with the stop helper, with a grace of 1 s.
- R1.5 The guard MUST fail the file with the command line of each process it stopped.
- R1.6 The guard MUST keep the root and `owner.json` while a process survives KILL. Otherwise it MUST remove the root.
- R1.7 A failing `ps` MUST fail the file with the error of `ps` (Q5).
- R1.8 At the start of each file, the sweep MUST list the sibling roots `spec-run-test-*`. For a root whose `owner.json` names a dead owner, it MUST stop the processes whose command line holds that root, and remove the root (A3).
- R1.9 The sweep MUST NOT stop a process for any other reason. A process whose root is gone stays.
- R1.10 The sweep MUST NOT touch a root with a live owner, with no `owner.json`, or with a `owner.json` that does not parse.
- R1.11 An owner is dead in two cases only: its PID is gone, or both instants are known and are not the same start. An unknown instant MUST count as alive.
- R1.11b `sameStart` in `#lib/spawned-programs` decides whether two instants are the same start. Two instants up to 5 s apart MUST count as the same start, because Linux `ps -o lstart` can move by a second after a clock step.
- R1.12 Every check of a root, a `owner.json` or a process folder MUST count only `ENOENT` as gone. Any other error counts the item as there and its owner as alive.

Scenarios:

- GIVEN a process with this root in its command line WHEN the guard runs THEN the file fails and names the command. (`test process guard: a process with this root in its command line fails the file and is named`)
- GIVEN no such process WHEN the guard runs THEN the file passes and the root goes. (`test process guard: with no such process the file passes`)
- GIVEN a process with another run's root WHEN the guard runs THEN the file passes. (`test process guard: a process with another root passes`)
- GIVEN a leaked process that ignores TERM WHEN the guard runs THEN KILL stops it and the file fails. (`test process guard: a process that ignores TERM is killed and the file fails`)
- GIVEN a process the list still shows after KILL WHEN the guard ends THEN the root and `owner.json` stay. (`test process guard: a process alive after KILL keeps the root and owner.json`)
- GIVEN `ps` fails WHEN the guard runs THEN the file fails with the error. (`test process guard: a failing ps fails the file with its error`)
- GIVEN a process that names the real path of the root WHEN the guard runs THEN it counts. (`test process guard: the real path of the root matches too`)
- GIVEN a root whose owner is dead WHEN the sweep runs THEN its processes stop and its folder goes. (`test root sweep: a root whose owner is dead loses its processes and its folder`)
- GIVEN a root whose owner lives WHEN the sweep runs THEN the root stays whole. (`test root sweep: a root whose owner lives stays whole`)
- GIVEN a root with no `owner.json` WHEN the sweep runs THEN the root stays whole. (`test root sweep: a root with no owner.json stays whole`)
- GIVEN a process that names a root that is gone WHEN the sweep runs THEN the process stays. (`test root sweep: a process whose root is gone is left`)
- GIVEN an owner whose start time cannot be read WHEN the sweep runs THEN the root stays. (`test root sweep: an owner whose start time cannot be read counts as alive`)
- GIVEN a `owner.json` that does not parse WHEN the sweep runs THEN the root stays. (`test root sweep: a malformed owner.json counts as alive`)
- GIVEN a root whose `owner.json` it cannot read for a reason other than `ENOENT` WHEN the sweep runs THEN the root stays. (`test root sweep: a root it cannot read stays whole`)
- GIVEN a process that a stop sent TERM to, and its PID now runs another command WHEN the grace ends THEN no KILL goes to it. (`matching processes: KILL reads the command line again and spares a reused PID`)
- GIVEN one PID WHEN `startedAt` runs under the caller's `LC_ALL=pl_PL.UTF-8` and `TZ=Asia/Tokyo`, and again under `LC_ALL=C` THEN both give the same instant. (`matching processes: a start read in another locale and time zone is the same instant`)

## 2. The stand-ins and the watch (S2, and S4 for the ssh-agent stand-in)

- R2.1 `HostStandIn.stop()` MUST stop each process whose command line holds the stand-in folder, with the stop helper (R1.0b). `hostStandIn` MUST register `stop()` with `onTestFinished`.
- R2.2 S4 moves the ssh-agent stand-in out of `actor-ssh-agent.test.ts:40-75` into `src/adapters/key-agent/ssh-agent-stand-in.fixture.ts`. Its cleanup MUST stop every process whose command line holds the stand-in root, with the stop helper.
- R2.3 `watch <ID> --until-end` MUST work without `--actor`.
- R2.4 Without `--actor`, the end of an agent's row MUST NOT end the watch (Q3).
- R2.5 With `--until-end`, the watch MUST end when the run stops, or after three row reads in a row that find no row.
- R2.6 `rexSideBlock` MUST pass `--until-end`. The help text of `--until-end` MUST NOT say that it needs `--actor`.
- R2.7 The test `hosts: a run inside Rex …` of `vault-flow.test.ts` MUST make its stand-in with `rex`, `hc` and `herdr-app`.

Scenarios:

- GIVEN an `ssh-agent -D -a` stand-in left running WHEN the cleanup runs THEN it stops. (`ssh agent: the cleanup stops a -D -a stand-in that a test left running`)
- GIVEN the looping stand-in that ignores TERM WHEN `stop()` runs THEN it stops. (`hosts: stop ends a stand-in that loops and ignores TERM`)
- GIVEN `watch SF-9 --until-end` without `--actor` WHEN the run suspends THEN the watch ends. (`watch: --until-end without --actor ends when the run suspends`)
- GIVEN `watch SF-9 --until-end` and no row WHEN three reads find no row THEN the watch ends. (`watch: --until-end ends after three reads with no row`)
- GIVEN `watch SF-9 --until-end` without `--actor` WHEN the analyst's end line comes THEN the watch goes on. (`watch: --until-end without --actor goes on past the end line of one agent`)

## 3. The worktree close (S3)

Place: `worktreeBusy` and `worktreeClose` in `src/adapters/version-history/worktree-place.ts`. Spec AG-12 applies the same rules to `flow.sh`.

- R3.1 (W1) The closer MUST refuse a worktree with uncommitted files, and a worktree where `git status` fails.
- R3.2 (W2, W3) The closer MUST list holders with `lsof -n -P -Fpcn` and keep each process whose working folder or open file lies at or under the path. The closer and its ancestors are no holders.
- R3.3 (W4) Where `lsof` does not work, the closer MUST read `/proc/<pid>/cwd`, each link in `/proc/<pid>/fd/` and `/proc/<pid>/comm`. If neither works, it MUST refuse.
- R3.4 (W5) With holders, the closer MUST refuse with `worktree left: <path> is in use by <pid> (<command>), <pid> (<command>)`.
- R3.5 (W6) The closer MUST list holders a second time, right before the removal.
- R3.6 (W7) The closer MUST remove only with `git worktree remove`, with no `--force`, and MUST NOT delete a file by hand.
- R3.7 (W8) The closer MUST refuse an entry that `git worktree list --porcelain` marks `prunable`, and delete nothing.
- R3.8 (W9, K3) After a failed removal, the closer MUST list again. With no entry and an existing folder, it MUST print `half removed: <path>` and fail. With the entry still there, it MUST report the error of `git`.
- R3.9 (W9, A4) If `git rev-parse --show-toplevel` fails in `repo`, the closer MUST refuse with `worktree left: <repo> is not a git work tree`.
- R3.10 (W9, A4) With no entry for the branch, the closer MUST refuse with `worktree left: <path> has no worktree entry` when the folder `<parent of main>/<name of main>-<branch tag>` exists.
- R3.11 `removeWorkingCopy` in `git-version-history.ts` MUST refuse a slice worktree that `worktreeBusy` finds a holder in, or cannot check. W6, W8 and W9 do not apply to slices.
- R3.12 `spec-run` calls the closer only while the spec file exists (`closing-record.ts:39`). R3.9 relies on the parent of the half folder not being a git repository. R3.10 finds a folder only at the name that `worktreeOpen` gives (`worktree-place.ts:18`).
- A non-root `lsof` lists only the owner's processes. So R3.2 to R3.5 do not see a holder that root or a service owns.

Scenarios:

- GIVEN a process with an open file under the worktree WHEN `worktreeBusy` runs THEN it counts. (`worktree busy: a process with an open file under the worktree counts`)
- GIVEN no lister and a link under the worktree in `/proc/<pid>/fd/` WHEN `worktreeBusy` runs THEN it counts. (`worktree busy: with no lister a link in the fd folder counts`)
- GIVEN holders WHEN `worktreeBusy` runs THEN each holder carries its command. (`worktree busy: each holder carries its command`)
- GIVEN a holder WHEN the close runs THEN the refusal names it as `<pid> (<command>)`. (`worktree close: the refusal names each holder as pid and command`)
- GIVEN a holder that appears before the second listing WHEN the close runs THEN no removal runs. (`worktree close: a holder that appears before the second listing stops the removal`)
- GIVEN a worktree whose `.git` file is gone WHEN the close runs THEN it refuses and no file goes. (`worktree close: a worktree that git marks prunable is refused and no file goes`)
- GIVEN a subfolder of mode `555` WHEN the close runs twice THEN the first prints `half removed: <path>`, the second refuses, and the file list stays the same. (`worktree close: a failed removal prints half removed and a later close deletes nothing`)
- GIVEN a locked worktree WHEN the close runs THEN it reports the error of `git` and no `half removed`. (`worktree close: a removal that git refuses keeps its entry and is not called half removed`)
- GIVEN `repo` is a half folder WHEN the close runs THEN it refuses. (`worktree close: a repo path that is not a git work tree is refused`)
- GIVEN the main checkout as `repo` and a folder at the named path with no entry WHEN the close runs THEN it refuses. (`worktree close: a folder at the named path with no entry is refused`)
- GIVEN a slice worktree with a holder WHEN `removeWorkingCopy` runs THEN it refuses and the folder stays. (`worktree close: a slice removal with a holder is refused`)

## 4. The leftover processes (S4)

### The port

`src/machine-upkeep/leftover-processes/recorded-children.port.ts`:

```ts
export type ChildOwner = { readonly pid: number; readonly started: string };
export type RecordedChild = { readonly record: string; readonly key?: string; readonly pid: number; readonly command: string; readonly owner: ChildOwner };
export interface RecordedChildren {
  list(): Promise<readonly RecordedChild[]>;
  ownerAlive(owner: ChildOwner): Promise<boolean>;
  stop(child: RecordedChild): Promise<boolean>;
}
```

`record` names the record for the answer of the port. The service never reads it. `stop` returns whether the process is gone.

### The service

- R4.0 The service's `index.ts` MUST export the port type `RecordedChild`, so no command-line file imports a `.port.ts` file (check 4). It exports no other port type, because knip refuses an export that no file imports.
- R4.1 `leftoverChildren(children, live)` MUST name a child only when its owner is dead and `live.keys()` does not list its key.
- R4.2 It MUST call `live.keys()` only after it finds a child with a dead owner (A2).
- R4.3 A child with no `key` MUST be matched by its owner only (Q7).
- R4.4 `stopLeftovers(children, found)` MUST call `stop` for each child it gets, and report each that did not go.

### The answer in `key-agent`

- R4.5 `ActorSshAgents.start` MUST write `key` into a new record when the run has a spec ID, and `ownerStartedAt`, the run's instant from `startedAt`. The fields `agent` and `runStarted` and the file name stay.
- R4.6 `RecordedSshAgents` MUST list only a record whose agent PID lives with `-a <socket>` in its command.
- R4.7 One owner check serves `stopStale` and `ownerAlive`. It MUST follow R1.11 and R1.11b. A record without `ownerStartedAt` has an unknown instant.
- R4.8 `stop` MUST stop the way `#stopNamed` does, and remove the record and the socket. When the agent was not stopped, the record MUST stay, so a later `stopStale` or `install` finds it again.

### The root and `install`

- R4.9 `leftover-processes.root.ts` MUST build the run store and the claims only when the service calls `live.keys()`, and only if the store file exists. With no store file, no key is live. It MUST NOT call `wiring()` or `preparedStateFolder`.
- R4.10 With no state folder, the root MUST report nothing and create nothing.
- R4.11 When the store does not load, `install` MUST print `leftover check skipped: <reason>`, and its exit code MUST NOT change for it.
- R4.12 `install --check` MUST print `leftover process: <pid> (<command>), run <owner pid>, key <key or none>` per leftover, stop nothing and exit 1 when it names one (A5).
- R4.13 `install` MUST print `leftover process stopped: <pid> (<command>)` per stop, and exit 1 when a stop fails.
- R4.14 `install --check` MUST NOT create or change a file in the state folder. One exception: while another program holds the store open, a read writes its marks into `spec-run.db-shm` (G11). On a home with no state folder, it MUST NOT create one. R4.14 covers only the state folder, for the reason in section 6, *The state check of G8 to G11b*. The side files of a WAL store exist while it reads. After the read, the state folder MUST hold no side file that was not there before the command (G11b).

Scenarios:

- GIVEN a dead owner and no live key WHEN the service runs THEN the child is a leftover. (`leftover processes: a child with a dead owner and no live key is a leftover`)
- GIVEN a live owner THEN the child is kept. (`leftover processes: a child whose owner lives is kept`)
- GIVEN a dead owner and a live key THEN the child is kept. (`leftover processes: a child whose key a live execution holds is kept`)
- GIVEN a child with no key and a dead owner THEN it is a leftover. (`leftover processes: a child with no key is matched by its owner only`)
- GIVEN leftovers WHEN `stopLeftovers` runs THEN each one gets a stop. (`leftover processes: stopLeftovers stops each leftover it gets`)
- GIVEN only live owners THEN `live.keys()` is never called. (`leftover processes: the live keys are read only when an owner is dead`)
- GIVEN a spec run WHEN it starts an agent THEN the record holds its key. (`recorded ssh agents: a new record holds the key of its run`)
- GIVEN a live agent of a record THEN `list` names it with its owner and key. (`recorded ssh agents: list names a live agent with its owner and key`)
- GIVEN an owner whose start time cannot be read THEN it counts as alive. (`recorded ssh agents: an owner whose start time cannot be read counts as alive`)
- GIVEN a record written while the caller had `LC_ALL=pl_PL.UTF-8` and `TZ=Asia/Tokyo` WHEN it is read under `LC_ALL=C` THEN its live owner counts as alive. (`recorded ssh agents: an owner written in another locale and time zone counts as alive`)
- GIVEN a record whose PID no longer runs the agent THEN `list` leaves it out. (`recorded ssh agents: a pid that no longer runs the agent is not listed`)
- GIVEN a process with `ssh-agent` in its command and no record THEN `list` leaves it out. (`recorded ssh agents: a process with no record is never listed`)
- GIVEN a listed agent WHEN `stop` runs THEN it ends and its record goes. (`recorded ssh agents: stop ends the agent and removes its record`)
- GIVEN a leftover WHEN `install --check` runs THEN one line names it and it still lives. (`leftover report: --check prints one line per leftover and stops nothing`)
- GIVEN a leftover WHEN `install` runs THEN it stops. (`leftover report: install stops each leftover`)
- GIVEN a home with no state folder WHEN `install --check` runs THEN no file appears. (`leftover report: a home with no state folder gets no file`)
- GIVEN a state folder with only `ssh-agents/` and a progress log WHEN `install --check` runs THEN no file appears. (`leftover report: a state folder with only ssh-agents and a progress log gets no new file`)
- GIVEN a store file without side files and a dead owner whose key is live WHEN `install --check` runs THEN it names nothing, and the file list and checksums are the same after. (`leftover report: a store without side files keeps every file`)
- GIVEN a store file with its side files WHEN `install --check` reads it THEN the file list and the store's checksum are the same after. (`leftover report: a store with side files keeps every file`)
- GIVEN a store that does not load WHEN `install` runs THEN it prints `leftover check skipped:` and the exit code stays. (`leftover report: a store that does not load prints leftover check skipped`)

## 5. Lifecycle

| Item         | Way it leaves     | What happens                                                                                                                           |
| ------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Test root    | success           | The guard finds no process and removes the root                                                                                        |
| Test root    | terminal failure  | The guard stops a leak, fails the file and removes the root                                                                            |
| Test root    | retryable failure | A process survives KILL. The root and `owner.json` stay for a later sweep                                                              |
| Test root    | sweep             | A later file of the same run finds a dead owner in a sibling root, stops its processes and removes the root                            |
| Test root    | deletion          | `nix-shell` removes its `TMPDIR` at exit, with every root in it. A leftover process of such a root stays until the owner stops it (A3) |
| Test root    | manual            | A root of today's code has no `owner.json`. The owner removes it by hand                                                               |
| Agent record | success           | The run ends and `stopAll` removes the record                                                                                          |
| Agent record | sweep             | `stopStale` at the next run open, for a dead owner. `stopStale` reads no key                                                           |
| Agent record | sweep             | `install`, for a dead owner and no live key                                                                                            |
| Agent record | kept              | The owner lives. `install` also keeps it while `LiveExecutions` lists the key (R1)                                                     |
| Agent record | retryable failure | The agent does not stop. The record stays for the next `stopStale` or `install` (R4.8)                                                 |
| Agent record | manual            | The owner runs `spec-run install`                                                                                                      |
| Worktree     | success           | `git worktree remove` removes it. The branch stays                                                                                     |
| Worktree     | refusal           | Uncommitted files, a failing status, a holder, `prunable`, a half folder, or a refusal of `git`. Nothing goes                          |
| Worktree     | terminal failure  | `half removed: <path>`. No closer deletes the rest. The owner repairs it by hand                                                       |

## 6. Gate probes

Task 15 wrote these probes after the join and ran each once. The state check and the store holder came after that run, so no gate row has run them yet. Each probe proves one gate row once, and close deletes it with this file (A7).

Run every block from `/Users/mrhdolek/Development/spec-flow-SF-9`, after the gate's first line:

```bash
S=$(mktemp -d /tmp/sf9.XXXX); export S
```

### The leak probe of G2 and G3

`src/zz-leak-probe.test.ts` spawns `node` with a script that ignores TERM. Its last argument is `<TMPDIR>/zz-leak-probe-child`, so its command line holds the root of its test file. With `ZZ_LEAK_PROBE_WAIT=1`, the test waits 20 s before it ends. The file stays in the tree only for G2 and G3. Remove it after G3.

```bash
cat > src/zz-leak-probe.test.ts <<'PROBE'
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';

const WAITING_MS = 20000;
const IGNORES_TERM = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";

it('zz leak probe: leaves a child that ignores TERM', { timeout: WAITING_MS + 10000 }, async () => {
  const child = spawn(process.execPath, ['-e', IGNORES_TERM, join(tmpdir(), 'zz-leak-probe-child')], { stdio: 'ignore' });

  if (process.env.ZZ_LEAK_PROBE_WAIT === '1') await sleep(WAITING_MS);

  expect(child.pid).toBeGreaterThan(0);
});
PROBE
```

After G3:

```bash
rm src/zz-leak-probe.test.ts
```

### `$S/g3.sh`

It runs inside one `nix-shell`, so both test runs share one `TMPDIR`. Before `pkill`, it prints the parent of the child and every fork worker of this worktree. So a reader sees that `pkill` hit the right worker.

```bash
cat > "$S/g3.sh" <<'PROBE'
cd /Users/mrhdolek/Development/spec-flow-SF-9 || exit 2
worker=/Users/mrhdolek/Development/spec-flow-SF-9/node_modules/vitest/dist/workers/forks.js
ZZ_LEAK_PROBE_WAIT=1 npx vitest run src/zz-leak-probe.test.ts > "$S/g3-first.log" 2>&1 &
first=$!
child=''
for _ in $(seq 1 150); do
  child=$(/usr/bin/pgrep -f zz-leak-probe-child)
  [ -n "$child" ] && break
  sleep 0.2
done
echo "child $child"
echo "parent of child: $(/bin/ps -o pid=,command= -p "$(/bin/ps -o ppid= -p "$child")")"
echo "workers of this worktree: $(/usr/bin/pgrep -f "$worker" | /usr/bin/tr '\n' ' ')"
/usr/bin/pkill -KILL -f "$worker"
echo "pkill exit $?"
wait "$first"
echo "first run exit $?"
echo "child after the kill: $(/usr/bin/pgrep -f zz-leak-probe-child)"
npx vitest run src/test-temp-root.test.ts > "$S/g3-second.log" 2>&1
echo "second run exit $?"
/usr/bin/grep -E 'Test Files|Tests ' "$S/g3-second.log"
echo "last pgrep:"
/usr/bin/pgrep -f zz-leak-probe-child
echo "last pgrep exit $?"
PROBE
```

### `$S/close-probe.mjs`

It makes a repository in `$S/git/<mode>/app` and opens the worktree `app-ZZ-7` with `worktreeOpen`. It spawns `/usr/bin/tail`, because inside `nix-shell` the `tail` on the path is `coreutils`, and `lsof` names it so.

- With `open-file`, it holds `README.md` open with `tail -f`, prints the answer of the close and stops `tail` by PID.
- With `half`, it sets the subfolder `locked` to mode `555` and closes twice from inside the worktree. It prints both answers and the file lists before and after the second close, then sets the mode back.

```bash
cat > "$S/close-probe.mjs" <<'PROBE'
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { programGroups } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/lib/spawned-programs/index.ts';
import { SpawnedGit } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/lib/git-commands/index.ts';
import { GuardedGit, repoPlace, worktreeClose, worktreeOpen } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/adapters/version-history/index.ts';

const BRANCH = 'ZZ-7';
const LOCKED = 'locked';
const mode = process.argv[2];
const root = join(process.env.S, 'git', mode);

function git(dir, ...args) {
  const answer = spawnSync('/usr/bin/git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`git ${args.join(' ')}: ${answer.stderr}`);
}

function fileList(folder) {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort();
}

rmSync(root, { recursive: true, force: true });
const main = join(root, 'app');
mkdirSync(join(main, LOCKED), { recursive: true });
git(main, 'init', '-q', '-b', 'main');
git(main, 'config', 'core.hooksPath', '/dev/null');
writeFileSync(join(main, 'README.md'), '# app\n');
writeFileSync(join(main, LOCKED, 'kept.txt'), 'kept\n');
git(main, 'add', '.');
git(main, 'commit', '-q', '-m', 'chore: first');

const commands = new GuardedGit(new SpawnedGit(programGroups(), process.env), process.env);
const worktree = (await worktreeOpen(commands, await repoPlace(commands, main), BRANCH)).repo;
console.log(`worktree ${worktree}`);

if (mode === 'open-file') {
  const tail = spawn('/usr/bin/tail', ['-f', join(worktree, 'README.md')], { stdio: 'ignore' });
  console.log(`tail ${tail.pid}`);
  await sleep(500);
  console.log(`close: ${JSON.stringify(await worktreeClose(commands, worktree, BRANCH))}`);
  tail.kill('SIGTERM');
  await new Promise((resolve) => tail.once('exit', resolve));
  console.log(`tail ${tail.pid} stopped`);
}

if (mode === 'half') {
  chmodSync(join(worktree, LOCKED), 0o555);
  console.log(`first close: ${JSON.stringify(await worktreeClose(commands, worktree, BRANCH))}`);
  const before = fileList(worktree);
  console.log(`files before the second close: ${JSON.stringify(before)}`);
  console.log(`second close: ${JSON.stringify(await worktreeClose(commands, worktree, BRANCH))}`);
  const after = fileList(worktree);
  console.log(`files after the second close: ${JSON.stringify(after)}`);
  console.log(`file lists equal: ${JSON.stringify(before) === JSON.stringify(after)}`);
  chmodSync(join(worktree, LOCKED), 0o755);
}
PROBE
```

### `$S/agent-probe.mjs <home> [live-key]`

When `$S/key` is missing, it makes the key with `ssh-keygen`. Then it starts itself again as the owner process. The owner starts one `ActorSshAgents` agent for spec `ZZ-9` and actor `developer`, in the state folder of `<home>`. The probe kills that owner with KILL, so the agent outlives its run.

- With `live-key`, it then saves a `suspended` row for `ZZ-9` with the owner's PID, through the adapter `execution-store-database`.
- Its last line is `agent <pid>`. Stop that PID with `/bin/kill <pid>` at the end of the row.

```bash
cat > "$S/agent-probe.mjs" <<'PROBE'
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActorSshAgents } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/adapters/key-agent/index.ts';
import { DatabaseExecutionStores } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/adapters/execution-store-database/index.ts';
import { SystemClock } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/lib/clock/index.ts';
import { SecretRedactor } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/lib/secret-redaction/index.ts';
import { runStatePlaces } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/processes/spec-flow/api/index.ts';
import { runStoreOf } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/processes/spec-flow/dsl/index.ts';
import { newSnapshot } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/processes/spec-flow/values/index.ts';

const SPEC = 'ZZ-9';
const ACTOR = 'developer';
const [home, mode] = process.argv.slice(2);
const key = join(process.env.S, 'key');

async function ownAgent() {
  const agents = new ActorSshAgents({ stateFolder: runStatePlaces(home).folder, specId: SPEC });
  const socket = await agents.start(ACTOR, readFileSync(key, 'utf8'));
  const record = JSON.parse(readFileSync(socket.replace(/\.sock$/, '.agent'), 'utf8'));
  process.stdout.write(`${record.agent}\n`);
  setInterval(() => undefined, 60000);
}

async function firstLine(child) {
  const lines = createInterface({ input: child.stdout });
  for await (const line of lines) return line;
  return '';
}

async function saveLiveRow(owner) {
  const stores = new DatabaseExecutionStores({ url: runStatePlaces(home).storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
  try {
    const opened = newSnapshot(SPEC, false, { runId: `${SPEC}-row-${owner}`, pid: owner, at: new Date().toISOString() });
    await runStoreOf(stores).save({ ...opened, status: 'suspended' });
  } finally {
    stores.close();
  }
}

async function probe() {
  if (!existsSync(key)) spawnSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key], { stdio: 'inherit' });
  const owner = spawn(process.execPath, [fileURLToPath(import.meta.url), home, 'owner'], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
  const agent = await firstLine(owner);
  owner.kill('SIGKILL');
  await new Promise((resolve) => owner.once('exit', resolve));
  console.log(`owner ${owner.pid} killed`);
  if (mode === 'live-key') {
    await saveLiveRow(owner.pid);
    console.log(`suspended row for ${SPEC} saved`);
  }
  console.log(`agent ${agent}`);
}

if (mode === 'owner') await ownAgent();
else await probe();
PROBE
```

### The state check of G8 to G11b

G8, G9, G10, G11 and G11b compare only the state folder `$S/<home>/.local/state` and the store, not the whole home. The reason is the `mcp` check of `install --check`. It runs `claude mcp get spec-run` (`src/machine-setup/session-registration.ts:59`). In a scratch home with no `.claude.json`, the real Claude CLI then writes `.claude.json` and `.claude/backups/`. That part is not SF-9's code.

`$S/state-check.sh <home> [hold]` runs `install --check` on `<home>` inside one `nix-shell`. Before and after the check, it prints the checksum of each file in the state folder. Then it prints a `diff` of the checksums and a `diff` of the names. A home without a state folder prints `- no state folder`.

With `hold`, it first starts `$S/store-holder.mjs`. The holder keeps one connection to the store open in WAL mode, as the holder of the test `leftover report: a store with side files keeps every file` does. While the holder runs, `spec-run.db-shm` and `spec-run.db-wal` exist. At its end, the script stops the holder by PID. A holder stopped with TERM does not close the store, so both side files stay after it.

`/usr/bin/sqlite3 <store> 'PRAGMA journal_mode=WAL;'` alone leaves no side file after it exits. So G11 needs the holder. G11b uses this command to make a WAL store with no side files.

```bash
cat > "$S/store-holder.mjs" <<'PROBE'
import { createRequire } from 'node:module';
import { runStatePlaces } from '/Users/mrhdolek/Development/spec-flow-SF-9/src/processes/spec-flow/api/index.ts';

const { createClient } = createRequire('/Users/mrhdolek/Development/spec-flow-SF-9/package.json')('@libsql/client');
const [home] = process.argv.slice(2);
const holder = createClient({ url: runStatePlaces(home).storeUrl });
await holder.execute('PRAGMA journal_mode=WAL');
await holder.execute('SELECT count(*) FROM sqlite_master');
console.log(`holder ${process.pid}`);
setInterval(() => undefined, 60000);
PROBE
```

```bash
cat > "$S/state-check.sh" <<'PROBE'
cd /Users/mrhdolek/Development/spec-flow-SF-9 || exit 2
home=$1
state="$home/.local/state"
holder=''
files() {
  if [ -d "$state" ]; then /usr/bin/find "$state" -type f -exec /usr/bin/shasum {} + | /usr/bin/sort -k 2; else echo "- no state folder"; fi
}
if [ "$2" = "hold" ]; then
  node "$S/store-holder.mjs" "$home" > "$S/holder.out" 2>&1 &
  holder=$!
  for _ in $(seq 1 100); do /usr/bin/grep -q '^holder ' "$S/holder.out" && break; sleep 0.2; done
  /bin/cat "$S/holder.out"
fi
files > "$S/state-before.txt"
echo "== state folder before"
/bin/cat "$S/state-before.txt"
echo "== install --check"
HOME="$home" SPEC_RUN_MANAGED_SETTINGS="$home/none" node src/cli.ts install --check
echo "install --check exit $?"
files > "$S/state-after.txt"
echo "== state folder after"
/bin/cat "$S/state-after.txt"
echo "== diff of checksums"
/usr/bin/diff "$S/state-before.txt" "$S/state-after.txt"
echo "diff exit $?"
echo "== diff of names"
/usr/bin/diff <(/usr/bin/cut -c 43- "$S/state-before.txt") <(/usr/bin/cut -c 43- "$S/state-after.txt")
echo "diff exit $?"
if [ -n "$holder" ]; then
  kill "$holder"
  wait "$holder"
  echo "holder $holder stopped"
fi
PROBE
```

### The rows G8 to G11b

Each row ends with `/bin/kill <pid>`, where `<pid>` is the last line `agent <pid>` of `agent-probe.mjs`.

G8 needs these results:

- A `leftover process:` line holds the PID.
- Both `diff` commands print nothing.
- `ps` lists the agent.

```bash
nix-shell --run 'node "$S/agent-probe.mjs" "$S/home"'
nix-shell --run 'bash "$S/state-check.sh" "$S/home"'
/bin/ps -p <pid>
```

G9 needs both lists to read `- no state folder`.

```bash
mkdir "$S/empty"
nix-shell --run 'bash "$S/state-check.sh" "$S/empty"'
```

G10 needs these results:

- No `leftover process:` line shows.
- Both `diff` commands print nothing.

```bash
nix-shell --run 'node "$S/agent-probe.mjs" "$S/home2" live-key'
nix-shell --run 'bash "$S/state-check.sh" "$S/home2"'
```

G11 needs these results:

- The list before the check holds `spec-run.db-shm` and `spec-run.db-wal`.
- No `leftover process:` line shows.
- The `diff` of the names prints nothing.
- The line of `spec-run.db` is the same before and after.

The checksum of `spec-run.db-shm` can change, because a reader writes its marks there.

```bash
nix-shell --run 'node "$S/agent-probe.mjs" "$S/home3" live-key'
nix-shell --run 'bash "$S/state-check.sh" "$S/home3" hold'
```

G11b needs these results:

- The list before the check holds no `spec-run.db-shm` and no `spec-run.db-wal`.
- No `leftover process:` line shows.
- Both `diff` commands print nothing.

```bash
nix-shell --run 'node "$S/agent-probe.mjs" "$S/home5" live-key'
/usr/bin/sqlite3 "$S/home5/.local/state/spec-run/spec-run.db" 'PRAGMA journal_mode=WAL;'
nix-shell --run 'bash "$S/state-check.sh" "$S/home5"'
```
