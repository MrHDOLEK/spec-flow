# spec-flow

This repository holds the spec flow: the process that takes one change from a brief to a pull request, and the tool
`spec-run` that drives it.

| Folder                       | Holds                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| `workflow/spec-run/`         | `spec-run`, a Mastra workflow that runs the actors of one spec from a terminal        |
| `workflow/spec-run/prompts/` | the base prompt, one brief per actor and the references                               |
| `workflow/spec-flow/`        | the skill `spec-flow`: the contract of the flow, its description and its install page |
| `workflow/commands/spec.md`  | the command `/spec` of a Claude Code session                                          |
| `workflow/obsidian/`         | the vault setup `install-vault.sh`, the plugin versions and the vault's base files    |
| `workflow/git/checks/`       | the commit message check that `commits.check` names                                   |
| `docs/ADR/`                  | the decision records                                                                  |
| `docs/architecture/`         | the C4 diagrams                                                                       |
| `docs/specs/`                | the specs of this repository and its project hook                                     |

## Start here

[workflow/spec-run/README.md](workflow/spec-run/README.md) is the guide: what the tool needs, the install, the setup
once per machine, a run of one spec, the configuration and the fixes for common faults.

The short form:

```bash
workflow/obsidian/install-vault.sh                 # the vault Manager and its plugins
workflow/spec-run/bin/spec-run install --check     # report each part
workflow/spec-run/bin/spec-run install             # set up each part that is missing
spec-run new "A first change" --brief brief.md
spec-run start <ID>
```

## Check a change

The verification command is in [docs/specs/README.md](docs/specs/README.md). It runs in the Nix shell of `shell.nix`.
