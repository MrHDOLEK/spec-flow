<!-- markdownlint-disable-file MD013 -->

# SF-4 contract — the isolation kind in the user file

This contract states what the user file `~/.config/spec-run/config.yaml` accepts for the isolation kind, and what a
launch does with it. The key words MUST, MUST NOT and SHOULD are used as RFC 2119 defines them. Each scenario is one
test.

## Terms

| Term            | Meaning                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| machine setting | the top-level key `sandbox.kind`                                                                                                    |
| profile kind    | the key `actors.<actor>.sandbox.kind`                                                                                               |
| the 10 profiles | `analyst`, `researcher`, `architect`, `developer`, `qa`, `critic`, `close`, `postmortem`, research's `researcher` and `secondModel` |
| run's folder    | `{worktree}`, `{tmp}` and the placed paths of the profile's `sandbox.write`                                                         |
| write tool      | `Edit`, `Write`, `MultiEdit`, `NotebookEdit`                                                                                        |

## Requirements

### Keys

- R1. The machine setting MUST take `local` or `host`. `config/defaults.yaml` MUST set it to `local`.
- R2. The profile kind MUST be optional and MUST take `local`, `docker` or `host`. `config/defaults.yaml` MUST NOT name
  it.
- R3. A profile's kind MUST be its profile kind when the user file names one, and the machine setting otherwise.
  Research's two profiles MUST take the machine setting.
- R4. A repository file that names the machine setting or a profile kind MUST fail with
  `repository files may only narrow`.
- R5. No environment variable MUST set the machine setting or a profile kind.

### Refusals before the first turn

- R6. A launch whose kind is `host` MUST refuse when the uid is 0 or the environment holds `SUDO_USER`. The run MUST
  NOT drop to `SUDO_USER`.
- R7. A launch of a `claude-code` profile whose kind is `docker` MUST refuse, and the refusal MUST name the profile and
  the runner.

### Runners under `host`

- R8. `claude-code` MUST start with the SDK sandbox `enabled: false`.
- R9. `mastra-agent` MUST start `LocalSandbox` with `isolation: 'none'`, MUST NOT call isolation detection, and MUST
  keep the write denies of `localWriteDenies`. Its filesystem MUST stay inside `{worktree}` and `{tmp}`.
- R10. Research MUST keep its rules: it refuses each write and shell call, and reads only `{worktree}` and `{tmp}`.

### Calls under `host`

- R11. A write tool whose path lies in the profile's `sandbox.denyWrite`, in its literal or real form, MUST refuse
  with `a denyWrite path: <path>`.
- R12. A write tool whose real path lies outside the run's folder MUST get `ask` with `source: 'rule'`, before any
  allow rule, so the owner answers it under `ask`, `auto` and `boundary`.
- R13. A write tool whose real path lies inside the run's folder MUST get the verdict it gets today.
- R14. `deny`, `denyRead` and the policy paths MUST refuse as they do today.
- R15. Under `local` and `docker`, every verdict MUST stay as it is today.

### Origin

- R16. `spec-run access <actor>` MUST print `sandbox: <kind> (<origin>)`. The origin names the profile kind in the
  user file, or the machine setting and its layer.
- R17. A launch MUST write one note line with the kind and its origin when its kind is `host` or when its profile kind
  differs from the machine setting. Under the defaults it MUST write no such line.
- R18. A process MUST read the kind at its start. `spec-run serve` and Studio SHOULD be restarted after a change.

## Scenarios

### S1 — the machine setting reaches every profile (R1, R3)

- GIVEN the defaults and a user file with `sandbox: { kind: host }` and no profile kind
- WHEN the run builds each of the 10 profiles
- THEN each profile's kind is `host`, from the machine setting

### S2 — a profile kind in the user file wins (R3)

- GIVEN a user file with `sandbox: { kind: host }` and `actors.developer.sandbox.kind: local`
- WHEN the run builds the profiles
- THEN `developer` is `local`, from its profile kind, and every other profile is `host`

### S3 — a repository and the environment set no kind (R4, R5)

- GIVEN a `.spec-run.yaml` with `sandbox: { kind: host }`, or with `actors.developer.sandbox.kind: host`
- WHEN the configuration loads
- THEN it fails with `repository files may only narrow`
- AND GIVEN any environment, WHEN the environment values are read, THEN none names a sandbox key

### S4 — `host` refuses as root or under sudo (R6)

- GIVEN a profile of kind `host`, and the machine facts `{ uid: 0 }` or `{ uid: 501, sudoUser: 'owner' }`
- WHEN the launch is planned, for `claude-code`, for `mastra-agent` and for research
- THEN the plan refuses before the first turn

### S5 — `docker` on `claude-code` refuses (R7)

- GIVEN a user file with `actors.developer.sandbox.kind: docker` and `developer` on `claude-code`
- WHEN the launch is planned
- THEN the plan refuses, and the refusal names `developer` and `claude-code`

### S6 — `claude-code` under `host` (R8)

- GIVEN a `claude-code` profile of kind `host`
- WHEN its options are built
- THEN the SDK sandbox is `enabled: false`
- AND GIVEN kind `local`, THEN the SDK sandbox is enabled as today

### S7 — `mastra-agent` under `host` (R9)

- GIVEN a `mastra-agent` profile of kind `host` and a detection that would answer `none`
- WHEN the turn starts and runs a shell command, then a write tool into `{git}/hooks`
- THEN the shell command runs, detection is never called, and the write refuses

### S8 — an outside write asks in every mode (R12)

- GIVEN a profile of kind `host` with `Write(~/**)` in its allow list
- WHEN it calls `Write` on `~/sf4-outside.txt`, or on `{worktree}/link/x` where `{worktree}/link` points to `~`
- THEN the verdict is `ask` under `ask`, `auto` and `boundary`

### S9 — an inside write keeps its verdict (R13, R15)

- GIVEN a profile with `Edit({worktree}/**)` in its allow list
- WHEN it calls `Edit` on `{worktree}/src/a.ts`, under kind `host` and under kind `local`
- THEN the verdict is `pass` in both
- AND GIVEN kind `local`, WHEN it calls `Write` on `~/sf4-outside.txt`, THEN the verdict is today's `ask` with
  `source: 'unlisted'`

### S10 — the refusals stay under `host` (R11, R14)

- GIVEN a profile of kind `host` with a `deny` rule, a `denyRead` path, and a `denyWrite` path that a repository file
  adds
- WHEN it calls the denied tool, `Read` on the `denyRead` path and `Edit` on the `denyWrite` path
- THEN each call refuses

### S11 — research under `host` (R10)

- GIVEN the machine setting `host`
- WHEN a research runs
- THEN both roles run with no OS sandbox, and a write call and a shell call refuse

### S12 — the origin (R16, R17)

- GIVEN the machine setting `host` and no profile kind
- WHEN a launch starts, THEN the actor's note gets one line with `host` and the machine setting as its origin
- AND GIVEN the defaults, WHEN a launch starts, THEN no such line is written
- AND WHEN `spec-run access developer` runs, THEN it prints `sandbox: host (<origin>)`
