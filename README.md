# spec-flow

`spec-run` runs one spec of the spec flow from its current actor to close, with no Claude Code session open. It also
runs other processes, such as a research on a topic.

A Mastra workflow drives the steps. Each actor runs in its own Claude Code process or Mastra coding agent, bounded by
its profile. The diagrams are [spec-flow-2-containers](docs/architecture/spec-flow-2-containers.drawio.svg) and
[spec-run-3-components](docs/architecture/spec-run-3-components.drawio.svg).

This page has four parts: [Set it up](#set-it-up), [Work with it](#work-with-it), [Configure it](#configure-it)
and [Checks on GitHub](#checks-on-github). To change the code, read [AGENTS.md](AGENTS.md) first. It lists every rule
of the code and the check that holds it. The decision records in [docs/ADR/](docs/ADR/) give the reasons, from
[ADR_0001](docs/ADR/ADR_0001.md) on.

Terms:

- An *actor* is one step of the flow: analyst, researcher, architect, developer, qa, critic, close or postmortem.
- A *profile* is the configuration of one actor, under `actors.<name>`.
- A *run* is one `spec-run start` or `resume` of one spec, until it ends or suspends.
- The *notes* are the actor notes and the summary of a spec, in the Obsidian vault or in a folder. The notes' `## Log`
  and the spec file are the state that outlives a run. The store keeps only the run's place.
- An *operation* is one flow call that the run serves to an actor as an MCP (Model Context Protocol) tool.
- A *slice* is one developer agent's part of a build, in its own worktree.
- A *named stop* is a reason the run suspends.
- The *secret source* is where the run reads secrets: 1Password, or the file `configure.env`.

The repository is one Node project:

| Folder             | Holds                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `bin/`             | the launcher `spec-run` and the package install                                                     |
| `src/`             | the run, one folder per concept, as [AGENTS.md](AGENTS.md) maps it                                  |
| `config/`          | the default configuration, its schema, the note lint, the Herdr template and the vault's files      |
| `prompts/`         | the base prompt, one brief per actor and the references                                             |
| `skill/`           | the skill `spec-flow` for Claude Code sessions and Codex, with its description and its install page |
| `commands/spec.md` | the command `/spec` of a Claude Code session                                                        |
| `commit-check/`    | the commit message check that `commits.check` names                                                 |
| `commit-guard/`    | the hook that refuses a change to a frozen check file without `AGENTS.md` or an ADR                 |
| `actor-skills/`    | the skills every actor loads, which `apm.yml` installs                                              |
| `docs/`            | the decision records, the C4 diagrams and the specs of this repository                              |
| `.github/`         | the checks on GitHub and the Dependabot configuration                                               |

## Set it up

### What it needs

| Part                                                     | Needed for                                    | Comes from                                                                    |
| -------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| macOS, Linux or WSL                                      | the run                                       | `config/machine-places.yaml` lists the places of each system                  |
| nvm, or Homebrew                                         | the install of Node                           | <https://github.com/nvm-sh/nvm#installing-and-updating>, or <https://brew.sh> |
| Claude Code, logged in                                   | every profile with `runner: claude-code`      | `curl -fsSL https://claude.ai/install.sh \| bash`, then `claude` and `/login` |
| Node 26.12.1 through nvm                                 | the run                                       | `spec-run install`                                                            |
| APM (Agent Package Manager) on `PATH`                    | the skills, rules and MCP servers of actors   | the APM install of the machine                                                |
| Obsidian, the vault `Manager`, the plugin `cli-rest-mcp` | the notes under `notes.backend: obsidian`     | <https://obsidian.md/download>, then `spec-run install`                       |
| The 1Password app and its CLI `op`                       | the secrets under `secrets.source: 1password` | <https://1password.com/downloads>                                             |
| Chromium                                                 | the browser of qa and the researcher          | `spec-run install`                                                            |
| A Docker engine                                          | a profile with `sandbox.kind: docker`         | Docker Desktop, or another engine that `docker.host` names                    |
| Rex or Herdr                                             | a panel per actor                             | optional                                                                      |
| A model API key, or a local model                        | a profile with `runner: mastra-agent`         | the model's provider                                                          |

### Install it

Open Obsidian once before the install. Then clone this repository and run the install from its root:

```bash
git clone git@github.com:MrHDOLEK/spec-flow.git ~/Development/spec-flow
cd ~/Development/spec-flow
bin/spec-run install --check     # report each part and each leftover process, change nothing
bin/spec-run install             # set up each part that is missing, stop leftover processes
```

After each `git pull`, run `spec-run install` again. It installs the packages of a changed lock file and the skills of
a changed `apm.yml`.

The launcher does the Node part first. It finds nvm in `$NVM_DIR` or in Homebrew's folder. If nvm is missing, it runs
`brew install nvm` and writes a marker in the state folder, `$XDG_STATE_HOME/spec-run/` or `~/.local/state/spec-run/`.
With no nvm and no `brew`, it prints one line with nvm's install page and exits 1. Then it installs the Node version of
`.nvmrc` and runs `bin/install-packages`. If the marker shows that the install put nvm there, `spec-run install --uninstall-nvm`
removes it. Inside an actor, `install` refuses everything but `--check`.

Then the install prints one line per part, `<part>: <state>`. A part that is not ready says what to do.

| Part               | `install` does                                                                                  | `--check` reports                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `node`             | the launcher installs it                                                                        | the version, against `.nvmrc`                                                                  |
| `configuration`    | writes `~/.config/spec-run/config.yaml`: the source `1password` with `op` on `PATH`, or `file`  | the file, and whether it is valid                                                              |
| `machine places`   | writes each missing place into the user file, as [The machine places](#the-machine-places) says | each missing place and its proposal                                                            |
| `claude`           | nothing                                                                                         | the CLI at `machine.claudeProgram`, and whether the agent SDK accepts its version              |
| `secrets`          | nothing                                                                                         | `op` on `PATH`, or `configure.env` with mode 600                                               |
| `notes`            | sets up the Obsidian vault, its folders and its plugins                                         | the backend, and what the vault lacks                                                          |
| `apm`              | `apm install --only apm --root ~/.local/share/spec-run/apm --target claude`                     | the install of the actors' skills                                                              |
| `spec-flow skill`  | copies `skill` to `~/.local/share/spec-run/apm/.claude/skills/spec-flow`                        | the copy                                                                                       |
| `launcher`         | links `~/.local/bin/spec-run`                                                                   | the link                                                                                       |
| `mcp`              | `claude mcp add --scope user spec-run -- ~/.local/bin/spec-run mcp`                             | the registration                                                                               |
| `herdr template`   | copies `~/.config/herdr-core/templates/spec-run.md`                                             | the template                                                                                   |
| `codex skill`      | copies `skill` to `~/.agents/skills/spec-flow`                                                  | the copy                                                                                       |
| `managed settings` | nothing                                                                                         | an admin tier of Claude Code at `machine.managedSettings`, which drops the run's managed rules |
| `terminal hosts`   | nothing                                                                                         | `rex` and `hc` on `PATH`                                                                       |

After the parts, the install looks for leftover processes of dead runs. A run records each ssh-agent that it starts in
`~/.local/state/spec-run/ssh-agents/`. An agent is a leftover when the run that started it has ended and no open or
suspended run holds its spec. `install --check` prints `leftover process: <pid> (<command>), run <run pid>, key <spec>`
for each one, stops nothing and exits 1. `install` stops each one and prints `leftover process stopped: <pid>
(<command>)`. If the run store does not load, the install prints `leftover check skipped: <reason>` and keeps its exit
code.

The part `notes` takes the vault's folder from `notes.folder`, and Obsidian's list of vaults from
`machine.obsidianSettings`. It makes the folders `Boards`, `Tickets` and `Knowledge`. It downloads the plugins Kanban
and `cli-rest-mcp` at the versions in `config/obsidian-vault/plugins.json`, and blocks the commands `rename` and `move`
of `cli-rest-mcp`. If Obsidian has not run yet, the part changes nothing and says so.

### The machine places

The run reads every place of another program from the configuration. No place of one system lives in the code. The
run refuses before its first turn when a place is missing, in one line that names `spec-run install`. The commands
`config`, `status`, `abandon`, `watch` and `vault` still run, so you can set the missing place. `config check` names
the missing place and exits 1. It also names a tool root inside a repository, which the run checks first.

Under the backend `obsidian`, the run also refuses in these cases. Each refusal names the variable or the key to
change.

- `notes.folder` names a folder that does not exist, also when `SPEC_VAULT_DIR` sets it.
- The vault name differs from the base name of `notes.folder`. The vault name is `SPEC_VAULT`, else `notes.vault`.
  A folder that is a link passes with the base name of the link or of its target. The refusal names the target's.

| Key                         | Holds                                                     |
| --------------------------- | --------------------------------------------------------- |
| `notes.folder`              | the vault's folder on disk                                |
| `machine.claudeHome`        | the home of the `default` account                         |
| `machine.claudeProgram`     | the Claude Code CLI that the run starts                   |
| `machine.obsidianSettings`  | Obsidian's settings folder, which holds `obsidian.json`   |
| `machine.managedSettings`   | the files of an admin tier of Claude Code                 |
| `machine.secretFolders`     | the folders of the secret app, which no actor can read    |
| `machine.programFolders`    | the program folders whose read-only commands ask no owner |

The part `machine places` fills each missing key in this order:

1. A set environment variable, such as `SPEC_VAULT_DIR`. The variables table in [Configure it](#configure-it) lists
   them. If the variable names a path that does not exist, the key stays open. When the user file holds the key, the
   install checks only `notes.folder`, as the run does. Its line tells you to unset the variable or point it at an
   existing path.
2. The install table `config/machine-places.yaml`, for macOS, Linux or WSL. A list key takes every path of the table
   and every path of its set variable.
   1Password is optional, and no run needs a 1Password folder. `machine.secretFolders` takes the 1Password folders of
   the table. On WSL, the key also takes the 1Password data of the Windows app in `%LOCALAPPDATA%`. The install looks
   for that folder through `cmd.exe` and `wslpath`, each within 15 seconds. It takes `cmd.exe` from `PATH`, else from
   `/mnt/c/Windows/System32/cmd.exe`. If a call fails or `%LOCALAPPDATA%` is missing, the key takes the other paths.
   An empty list, `'[]'`, also lets a run start.
3. For `notes.folder`, the vault in Obsidian's `obsidian.json` whose name is `notes.vault`.

A key with one place that exists gets that place. A key with none, or with several, asks you in a terminal. Without a
terminal, the install writes the sure keys, prints one line per open key and exits 1. Set an open key with
`spec-run config set <key> <path>`. For a list key, give the whole list in single quotes, such as
`spec-run config set machine.programFolders '["/usr/local/bin", "/opt/tools/bin"]'`. `install --check` names each
missing key and its proposal, and changes nothing.

### Choose where the notes live

The configuration is never in Obsidian. Obsidian is only one place for the notes.

| `notes.backend`      | The notes live                                                                     | Needs                                                                     |
| -------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `obsidian` (default) | in the vault `notes.vault`, through the plugin `cli-rest-mcp` on `127.0.0.1:27124` | Obsidian open, the plugin on, the secret `SPEC_VAULT_KEY`, `notes.folder` |
| `folder`             | as Markdown files under `notes.folder`, with a notes index for search              | an absolute path in `notes.folder`                                        |

The session flow (`/spec` in Claude Code) writes through the Obsidian CLI only. A spec that a session drives needs
Obsidian, whatever `notes.backend` says. A synced vault sometimes reads as empty. The run then reads the file on disk
under `notes.folder`.

### Store the secrets

| Secret                        | Read by                                | Needed when                          |
| ----------------------------- | -------------------------------------- | ------------------------------------ |
| `SPEC_VAULT_KEY`              | each command at its first vault call   | `notes.backend: obsidian`            |
| `SPEC_RUN_STUDIO_TOKEN`       | Studio at its start                    | you open Studio                      |
| `SPEC_RUN_SERVE_TOKEN`        | `serve`, `start --server` and `attach` | you use the server                   |
| an actor's `sshKey`           | the SSH agent of that actor process    | a profile names `credentials.sshKey` |
| `telemetry.otlp.headerSecret` | the collector export                   | the collector needs a token          |

The run reads each secret into its memory only. No secret goes into an environment, and every output hides the values.

Under `secrets.source: 1password`, `vault-key.env` maps each name to its `op://` reference:

```text
SPEC_VAULT_KEY=op://Homelab/obsidian-cli-rest-mcp/SPEC_VAULT_KEY
SPEC_RUN_STUDIO_TOKEN=op://Homelab/spec-run-studio/SPEC_RUN_STUDIO_TOKEN
SPEC_RUN_SERVE_TOKEN=op://Homelab/spec-run-serve/SPEC_RUN_SERVE_TOKEN
```

1. In the 1Password app, open the Developer pane and turn on *Integrate with 1Password CLI*. Each command that reads a
   secret asks for Touch ID.
2. Copy the API key of the plugin from its pane *REST and MCP server* in Obsidian. Pipe it into its item, so no command
   line holds it:

   ```bash
   pbpaste | python3 ~/.claude/skills/1password-secrets/scripts/op-set-field.py obsidian-cli-rest-mcp SPEC_VAULT_KEY --vault Homelab
   ```

3. Make each token you need the same way:

   ```bash
   openssl rand -hex 32 | python3 ~/.claude/skills/1password-secrets/scripts/op-set-field.py spec-run-studio SPEC_RUN_STUDIO_TOKEN --vault Homelab
   openssl rand -hex 32 | python3 ~/.claude/skills/1password-secrets/scripts/op-set-field.py spec-run-serve SPEC_RUN_SERVE_TOKEN --vault Homelab
   ```

4. For a new secret name, add a line `NAME=op://<vault>/<item>/<field>` to `vault-key.env`. An `sshKey` or a
   `headerSecret` can also be an `op://` reference itself.

Under `secrets.source: file`, write `NAME=value` lines into `~/.config/spec-run/configure.env`, then run
`chmod 600 ~/.config/spec-run/configure.env`. If the group or others can read the file, the run refuses it. An
`sshKey` there is the path of a key file, which also needs mode 600.

### Add Claude Code accounts

Every profile names an account. The account `default` uses `machine.claudeHome`. To run an actor on
another subscription, add an account and give it to the actor:

```bash
spec-run account add work                          # makes ~/.claude-account-work and writes accounts.work.home
CLAUDE_CONFIG_DIR=~/.claude-account-work claude    # run /login once
spec-run config set actors.developer.account work
spec-run account list
```

### Turn on what you use

- The browser: install Chromium. Then list the hosts that qa or the researcher can open in
  `actors.<name>.browser.hosts`.
- A Mastra coding agent: set `runner: mastra-agent` and a `model` in the form of Mastra's model router, such as
  `anthropic/claude-sonnet-5-5`. Export the provider's key (`ANTHROPIC_API_KEY`) in the shell that starts `spec-run`,
  because no secret name passes a model key. Under `sandbox.kind: local` on macOS, the agent can read host files, and
  the run logs `accepted risk: Mastra agent reads host files`.
- Docker: set `sandbox.kind: docker` in a `mastra-agent` profile. The run reaches the engine at `docker.host`, else
  `DOCKER_HOST`.
- Telemetry: set `telemetry.otlp`, as [Configure it](#configure-it) shows.
- Codex: Codex is a client of the flow, not an actor. Run `codex login`. Codex reaches the flow through `spec-run mcp`
  and the skill copy in `~/.agents/skills/spec-flow`.

### Prepare each repository

In each repository that uses the flow, run `spec-run board init`. It makes the board in the vault. It also writes
the project hook `docs/specs/README.md`. On a terminal, it then asks the owner the lines of the hook. When the board
or the hook is missing, `spec-run new`, `start` and `resume` run the same steps first. They print one line for each
part they make. They never write over a board that exists. If the vault answers with neither a board nor a missing
file, they refuse in one line and write nothing. `start --server` makes the missing board and hook before it
reaches the server, so its client reads the vault too. It asks no lines of the hook.
[INSTALL.md](skill/INSTALL.md), step 5, says what the hook holds. `spec-run start` refuses while a line
`<ask the owner: …>` stays in the hook.

If you change this repository itself, switch on its commit guard once in each clone. The machine's git hook
dispatcher then runs `commit-guard/pre-commit` before each commit:

```bash
git config agents.repoHooks commit-guard
```

### Check the setup

With Obsidian open, in a terminal in the repository:

```bash
spec-run install --check
spec-run config check
spec-run access developer                          # what the developer may read, write and open
spec-run board sync && spec-run board show
```

## Work with it

### Run a spec

1. Open a terminal in the repository. In Rex, the run opens [panels](#terminal-panels) beside it.
2. Open a spec with `mode: run` and start its run. The spec gets its ticket folder and a card in Backlog. On the
   default branch, it gets its own branch `<ID>`. Then the run starts in the same terminal and runs each actor in
   turn until a suspend or the end:

   ```bash
   spec-run new "Add a retry to the fetch" --brief brief.md
   ```

   A Claude Code session or Codex can open a spec too, through the operation `spec_new` of `spec-run mcp`. That
   operation does not start the run.
3. To open a spec now and run it later, add `--no-start`. Then start the run yourself:

   ```bash
   spec-run new --no-start "Add a retry to the fetch"
   spec-run start AG-9                             # add --auto to let the agents settle questions
   ```

4. Answer each question in the terminal. The run writes your words under the question in the actor's `## Clarify`.
   First, the analyst can ask up to 10 discovery questions per spec. A discovery question has no options, so you type
   your words at once.
5. Follow the run from a second terminal with `spec-run watch AG-9` or `spec-run status AG-9`. In the run's own
   terminal, type a command after `/`, such as `/status`, or ask the owner desk in plain words. For example,
   `/rename fix login` names the run, and `/tell developer 2 check the cache` reaches slice S2 only.
6. If the run suspends, it exits with code 3 and names the stop. Do what the stop asks, then:

   ```bash
   spec-run resume AG-9
   ```

7. The run ends after close and the post-mortem, with exit code 0.

Ctrl-C stops the run as [The claim](#the-claim) says. Its status reads `interrupted`, and `resume` goes on from the same
place. Esc stops one actor only, as [The run's terminal](#the-runs-terminal) says.

The run refuses a spec whose `mode:` is not `run` with `this spec runs in the session flow`.

### Answer policies

If the run has `--auto` and the kind of a question is in `auto.waitFor`, the question waits for you. Otherwise the run
takes the recommended answer. The kinds are `scope`, `design`, `security`, `cost`, `irreversible`, `risk`, `plan`,
`naming` and `context-hand-off`. These questions always wait:

- a `risk` question,
- a question with no known kind,
- a question that names a Must not line, a secret, a push or a paid row.

`--autonomy <name>` chooses the answer policy by name. An answer policy says at which steps the agents answer the
questions. The names are:

- `auto`, the same as `--auto`: the agents answer at every step.
- `noauto`, the same as `--noauto`: you answer every question.
- `auto-until-architect`: the agents answer until the architect starts. At that step, the run asks you about each
  answer that the agents took. From there on, you answer every question. This policy has no final review and opens no
  pull request.

For a policy other than `auto` and `noauto`, the spec keeps the name in its front matter as `autonomy: <name>`. A
`resume` goes on with the same policy only while the front matter also holds `auto: true`. Otherwise it answers as
`noauto`. `--autonomy` excludes `--auto` and `--noauto`. An unknown name stops the run before it starts, and the
message lists the names.

### Spec Kit

A repository with a `.specify` folder uses Spec Kit. The work turn of each actor gets the Markdown files of that folder
as context. A critic turn never gets them. At the close, the run asks whether to copy the folder into the notes, under
`Knowledge/Spec Kit/<ID>/`. The recommended answer is no.

- `--archive` answers yes.
- `--archive-to <place>` answers yes with another folder under the top of the notes. It refuses an absolute place or a
  `..` segment.
- `--noarchive` answers no.

The copy passes each file through the redactor and links its page from the ticket's `_index.md`.

### Run a research

`spec-run run <process> <subject>` runs one execution of a process on a subject, until its end. Today the one process
with a command is `research`:

```bash
spec-run run research "retry policies for a fetch"
```

A researcher and a second model work on the topic. The run keeps the execution in its own table of the run store.

`research.researcher` and `research.secondModel` are the two research profiles. Each holds `runner`, `account`, and
optional `model` and `effort`, as an actor's profile does. Each runs on `claude-code` or `mastra-agent` and names any
account of `accounts`. Research fixes their tools and rules. By default, the second model runs on `mastra-agent` and
reads its provider key from the environment, such as `ANTHROPIC_API_KEY` for `anthropic/claude-sonnet-5-5`:

```bash
spec-run config set research.secondModel.account work
spec-run config set research.secondModel.model openai/gpt-5   # needs OPENAI_API_KEY
```

A profile on `claude-code` names a Claude model without a provider part, such as `claude-sonnet-5-5`. The research
refuses to start when such a profile names a `provider/model` name.

The researcher on `claude-code` reads the web with `WebFetch` and `WebSearch`. On `mastra-agent`, it browses the whole
public web in a headless Chromium. That browser refuses local and private names and addresses written in the URL. It
judges each hop of a redirect the same way, and it refuses an event stream. The owner accepts seven known gaps, such
as a public name that resolves to a private address. [ADR_0005](docs/ADR/ADR_0005.md), *The researcher's browser*,
lists the rules and the gaps. The research refuses to start when the browser does not start.

### Commands

`spec-run --help` lists the commands in six groups, the same groups as the table below. `spec-run <command> --help`
and `spec-run help <command>` show the arguments, the options with their defaults, and examples of one command. A
command with its own commands, such as `config`, shows each of them the same way: `spec-run config show --help`.
`spec-run --version` prints the version of spec-run and of Node.

Exit codes: 0 done, 1 failed, 2 wrong usage, 3 suspended. A wrong command, option or argument prints a red panel
`Error` with one line and the nearest name for a typo. Its exit code is 2. `NO_COLOR` turns the colour off, and
`FORCE_COLOR` turns it on.

| Group               | Command                                                                                                                             | Does                                                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run a spec          | `spec-run new [<ID>] <title> [--brief <file> \| --work <file>] [--worktree] [--auto] [--no-start]`                                  | Opens a spec with `mode: run`, its ticket folder and its card in Backlog, then runs it as `start` does. `--no-start` only opens it                                            |
| Run a spec          | `spec-run start <ID> [--auto \| --noauto \| --autonomy <name>] [--archive \| --archive-to <place> \| --noarchive] [--server <url>]` | Runs from the next actor until a suspend or the end. `--server` starts it on a running server                                                                                 |
| Run a spec          | `spec-run resume <ID> [--accept-lines] [--auto \| --noauto \| --autonomy <name>]`                                                   | Asks the open questions again, then goes on. `--accept-lines` accepts foreign log lines                                                                                       |
| Run a spec          | `spec-run abandon <ID>`                                                                                                             | Ends a run that is not live and marks its row `ended`                                                                                                                         |
| Run a process       | `spec-run run <process> <subject>`                                                                                                  | Runs one execution of a process on a subject                                                                                                                                  |
| Inspect             | `spec-run status [<ID>] [--history]`                                                                                                | The latest run of each spec, or of one. `--history` adds every log line                                                                                                       |
| Inspect             | `spec-run watch <ID> [--actor <name>] [--until-end] [--title <role>]`                                                               | Follows the progress log. `--until-end` stops when the run stops. With `--actor`, it also stops at the end of that actor's row. `--title` puts a role first in the pane title |
| Inspect             | `spec-run access <actor> [--json]`                                                                                                  | The reads, writes, hosts and loads of one actor or of `desk`, with no process started                                                                                         |
| Inspect             | `spec-run explain <ID>`                                                                                                             | The plan of a spec in three views, with no run started                                                                                                                        |
| Board and notes     | `spec-run board init \| sync \| show`                                                                                               | The board in the vault                                                                                                                                                        |
| Board and notes     | `spec-run vault reindex \| search <words> \| export <folder> \| import <folder> [--force]`                                          | The notes index of the folder backend, and moving notes between places                                                                                                        |
| Board and notes     | `spec-run align <file>...`                                                                                                          | Pads the tables of Markdown files                                                                                                                                             |
| Server and sessions | `spec-run serve`                                                                                                                    | The run server, see [The server and Studio](#the-server-and-studio)                                                                                                           |
| Server and sessions | `spec-run attach <ID> [--url <url>]`                                                                                                | Follows a spec that runs under `serve`, and answers its prompts                                                                                                               |
| Server and sessions | `spec-run mcp`                                                                                                                      | The session server over stdio, for a Claude Code session or Codex                                                                                                             |
| Set up              | `spec-run install [--check]`, `spec-run install --uninstall-nvm`                                                                    | Sets up or checks the machine, and stops the leftover processes of dead runs                                                                                                  |
| Set up              | `spec-run config show [<actor>] [--origin] \| check \| set <path> <value> \| edit`                                                  | Shows, checks and edits the configuration. `--origin` names the layer of each value                                                                                           |
| Set up              | `spec-run account add <name> \| list \| remove <name>`                                                                              | The Claude Code account homes                                                                                                                                                 |
| Set up              | `spec-run completion zsh \| bash \| fish`                                                                                           | Prints a shell completion script                                                                                                                                              |

`spec-run mcp` exits inside an actor process with `inside a run, use the run's tools`.

Install the completion script once, and again after an update that adds a command:

```bash
mkdir -p ~/.zfunc && spec-run completion zsh > ~/.zfunc/_spec-run
spec-run completion bash > ~/.local/share/bash-completion/completions/spec-run
spec-run completion fish > ~/.config/fish/completions/spec-run.fish
```

For zsh, put `fpath=(~/.zfunc $fpath)` into `~/.zshrc` before the line that runs `compinit`.

### The run's terminal

While a run works, the owner types into its terminal. A line that starts with `/` runs a command, and `/` opens a
menu of the commands:

- `/status` shows the actor, the step, each live process and a row per actor and slice.
- `/help` lists the commands.
- `/tell [<actor>] <words>` writes `owner told: <words>` into the actor's note, then a callback hands the words over.
- `/rename <words>` names the run, with 1 to 40 characters. The title of each pane then shows the name, as
  [Terminal panels](#terminal-panels) says. `/rename` alone prints the current name. The run keeps the name in its
  row, so a `resume` shows it again.

The actor of `/tell` can also be the role of a pane title, such as `developer 2` for slice S2 or `critic of architect`.
The run refuses a name with a control character, the character `·` or a secret value. `spec-run attach` also takes
`/rename`.

A line that is just `status` or just `help` runs that command without `/`. Any other line goes to the owner desk:

- The desk is a model. It answers under `◆ desk`, or it passes your whole line to one agent.
- The settings block `desk` names its runner, account, model and turn limit.
- With `desk.on: false`, or when the desk does not open, a plain line goes whole to the one actor at work.
- Esc with only the desk at work stops the desk's answer.

In a terminal, the run shows its work inline, the way Claude Code does. The text of each actor streams in as Markdown,
and each tool call is one row with its result under it. A live region at the bottom holds one block per working actor,
the status line and the open question. If the Markdown of a block spells a secret, the block shows as plain source
text.

| Key         | Does                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Esc         | Interrupts the working actor. With more than one at work, it first lists them and `all`           |
| Shift+Tab   | Switches the permission mode: `ask`, `auto`, `boundary`, then `ask` again, up to the highest mode |
| Ctrl-C      | Stops the whole run, as [The claim](#the-claim) says                                              |
| Enter       | Sends your words or picks the marked option                                                       |
| Shift+Enter | Starts a new line in your words                                                                   |

After an interrupt, the run stops the actor's process and asks for your words. The step does not fail. The run then
starts the same step again in the same session, and the actor reads `owner told: <words>`. If the run hangs up at the
words prompt, it suspends at the named stop `owner-words`.

Without a terminal, for example behind a pipe, the run prints the progress lines only. `spec-run attach` sends Esc,
Shift+Tab and your words to the server through its own routes, with the server token.

### Permission modes

The permission mode decides who settles a tool call that is not on the actor's allow list. The run's PreToolUse hook
judges each call first:

| Call                                                                     | `ask`    | `auto`                   | `boundary` |
| ------------------------------------------------------------------------ | -------- | ------------------------ | ---------- |
| a `deny` rule, a secret or policy path, a `WebFetch` host not listed     | denied   | denied                   | denied     |
| a `rules.ask` or actor `ask` entry, a commit ask, a git host command ask | asks you | asks you                 | asks you   |
| a call on the allow list                                                 | runs     | runs                     | runs       |
| any other call, or a Bash command the run cannot parse                   | asks you | Claude Code's classifier | runs       |
| any other shell command of a skill                                       | asks you | asks you                 | runs       |

The sandbox limits hold in every mode, because the operating system enforces them. Bash commands write only to the
profile's `sandbox.write` folders and reach only the hosts in its `domains`. `git push`, `git fetch`, `git ls-remote`
and `gh` run outside the sandbox, and the PreToolUse hook judges each of them. Under the sandbox kind `host`, no
operating system sandbox runs, as [The sandbox kind](#the-sandbox-kind) says.

The entry `*` in `domains` opens `WebFetch` to every public web host except the git hosts. A public host uses its
default port and is not a local or private name or address. `*` opens `http` and `https` only, and only for an actor
on the runner `claude-code`. The run refuses a `WebFetch` to a git host, even one that `domains` names. The shell
ignores `*` and never reaches a git host ([ADR_0010](docs/ADR/ADR_0010.md)).

Use `boundary` only on a machine that holds nothing else, such as a WSL instance. As root, the run refuses `boundary`:
the configuration check refuses it, Shift+Tab skips it, and the launch fails. A new mode applies from the next launch
of an actor, a critic or a slice in this run. `spec-run access <actor>` shows the mode that a launch uses.

### Languages

The run talks to you in `language.owner` and keeps the vault in `language.record`. With the defaults, the terminal is
in Polish and the notes are in English. The run writes your typed answers exactly as you typed them.

The operations and their rules are in [actor-operations.md](prompts/references/actor-operations.md). The prompts are in
`prompts/`: `base.md`, one brief per actor in `briefs/`, and the references in `references/`.
The analyst's *Discovery* part adapts the brainstorming skill of superpowers 7.0.2. Its MIT license is in
[brainstorming-license.md](prompts/brainstorming-license.md).

### Terminal panels

The run opens panels by itself. It needs no configuration.

| Host  | The run reads                     | It opens                                                                                                   |
| ----- | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Rex   | `REX_BLOCK` or `TERM_PROGRAM=rex` | a panel `spec-run-<ID>` with `spec-run watch <ID>`, and one panel per actor or slice below                 |
| Herdr | `HC_TERMINAL_ID`                  | a pane per actor or slice in the run's own tab, and labels the terminal with `spec=`, `actor=` and `step=` |

Each terminal of the run shows a title, with the parts joined by ` · `:

- The run's own terminal and `spec-run attach` show the spec ID, such as `AG-9`, and the run name after a `/rename`.
- An agent pane shows its role first, such as `developer 2 · AG-9 · fix login` or `critic of architect · AG-9`.
- The roles are the actor names, `developer <n>` for slice `S<n>`, `critic of <actor>`, `close` and `post-mortem`.

In Herdr, a local run with its own view also names its run pane with the run title. At the end of the run and after
Ctrl-C, the run takes the name off the pane again. So you lose a name that you gave that pane by hand. Under `serve`,
the run names no pane.

In Rex, the run names the Rex session with the run title. At its end, it puts back the earlier label, but only while
the session still shows the title that the run set. An earlier label in the form of a run title counts as left over
from a killed run, so the run puts back the empty label. Two runs in one Rex session lose your own label. If the second
run ends first, the first run shows the label of the Rex server until it ends. The block labels `spec-run-<ID>` stay,
and new panels still open below them.

In Herdr, the focus never leaves your pane when a pane opens. Each pane closes when its agent ends. Without a Herdr
window, `hc` or `herdr-app`, each agent runs in a background terminal, and the run warns once.

The panels show the progress log. The full trace of each actor, with its spans and tool calls, is in Studio.

The run also reports its state to the terminal in the OSC 7501 report that Herdr and Rex read. It reports `working`
while it works and `blocked` while a question or a permission prompt waits. It reports `done` when an actor or a slice
ends, and `error` when the run fails. The terminal shows the state and plays its own sound, and the run plays none. The
run sends a report only to a terminal that answers the OSC 7501 query, and never without a TTY or under `serve`.
`PI_PROGRAM_STATUS=1` sends the reports with no query, and `PI_PROGRAM_STATUS=0` sends none. At its end, the run keeps
its last state for 2 s before it exits.

### The server and Studio

`spec-run serve` is a Mastra server on `serve.host` and `serve.port`, by default `127.0.0.1:4112`. It listens on a
local host only, so a client on another machine uses an SSH tunnel.

- Every route except `GET /health` needs `Authorization: Bearer <SPEC_RUN_SERVE_TOKEN>`. Every path outside its allow
  list gets 403.
- `start <ID> --server <url>` starts a spec there. `attach <ID>` follows it and answers its prompts.
- A question with no attached client waits `serve.answerWaitMinutes`, then the run suspends.
- A restart of the server restarts no run.

```bash
spec-run serve                                     # terminal 1
spec-run start AG-9 --server http://127.0.0.1:4112 # terminal 2
spec-run attach AG-9                               # any terminal, also later
ssh -N -L 4112:127.0.0.1:4112 <this Mac>           # on another machine, then attach with --url http://127.0.0.1:4112
```

Studio is Mastra's viewer. Start it with `npm run studio` and open `127.0.0.1:4111`. It reads the same store and
refuses every request without `SPEC_RUN_STUDIO_TOKEN`.

### The named stops

The run suspends with one of 17 named stops. Each has a test named `stop: <name>`, and the list is in
`src/processes/spec-flow/values/named-stops.ts`.

| Who stops | Named stops                                                                                                                            |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| an actor  | `reopened`, `blocks`, `gate-step`, `red-rounds`, `agents-over-5`, `public-push`, `postmortem-actions`, `final-review`, `close-stopped` |
| the run   | `clarify`, `loop-limit`, `permission-prompt`, `stalled`, `usage-limit`, `foreign-line`, `context-limit`, `owner-words`                 |

With `auto`, `public-push` does not stop. The push goes on the final review's list instead.

The run writes a dated line into the actor's note `## Log` for each event, such as `run suspended: <stop>: <detail>`.
`spec-run status <ID> --history` shows every log line of the notes.

### The claim

`start` and `resume` claim a spec before the first actor, in the CLI and in `serve` alike. The claim is the lock folder
`~/.local/state/spec-run/locks/<ID>.lock`.

| Case                                                        | Answer                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------ |
| A run of the spec is `running`                              | `a run for <ID> exists`                                      |
| `start` on a `suspended` or `interrupted` run               | `a run for <ID> exists: <status>. Run spec-run resume <ID>.` |
| `resume` with no `suspended`, `interrupted` or `failed` run | `no suspended run for <ID>. Run spec-run start <ID>.`        |
| `abandon` on a `running` run                                | `<ID>: the run is running in pid <PID>. Stop it first.`      |

On SIGHUP, SIGTERM or SIGINT, the run denies each pending permission and ends its children. It writes its suspend line
and exits within 30 seconds.

### The notes

| Backend    | Reads and writes                             | Search                                                       |
| ---------- | -------------------------------------------- | ------------------------------------------------------------ |
| `obsidian` | the vault, through the plugin `cli-rest-mcp` | the plugin's search                                          |
| `folder`   | Markdown files under `notes.folder`          | the notes index, which `spec-run vault reindex` builds again |

### Paths

| Path                                        | Holds                                        |
| ------------------------------------------- | -------------------------------------------- |
| `~/.config/spec-run/config.yaml`            | the user layer of the configuration          |
| `~/.config/spec-run/configure.env`          | the secrets under `secrets.source: file`     |
| `<repository>/.spec-run.yaml`               | the repository layer of the configuration    |
| `~/.local/state/spec-run/spec-run.db`       | the run store: one table per process         |
| `~/.local/state/spec-run/<ID>.progress.log` | one spec's progress lines                    |
| `~/.local/state/spec-run/launch.log`        | two lines per actor process                  |
| `~/.local/state/spec-run/locks/<ID>.lock`   | the claim of one spec                        |
| `~/.cache/spec-flow/board-<vault>.lock`     | the board lock, shared with the session flow |

`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` and `XDG_DATA_HOME` move these folders when they hold an absolute
path. The run then uses `spec-run` or `spec-flow` under the moved folder. Each launch denies the configuration and
state folders at the moved place and at the default place. A run refuses `XDG_CONFIG_HOME` or `XDG_DATA_HOME` inside a
repository or a worktree, because an actor could then change the user file or the skills. The check follows links, so a
root or a skills folder that links into a repository also refuses, and the refusal names the linked folder. This holds
for a `~/.config/spec-run` that a dotfiles tool links into its repository, when you set `XDG_CONFIG_HOME`.

### When it does not work

| Symptom                                                  | Cause                                                        | Fix                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| `spec-run: no Node 26.12.1 through nvm …`                | the install did not run                                      | `bin/spec-run install`                                               |
| `apm: not on PATH …`                                     | APM is missing                                               | Install APM, then `spec-run install` again                           |
| `claude: missing …` or a refused version                 | Claude Code is missing, or the agent SDK refuses its version | Install or update Claude Code, run `claude`, and log in              |
| `the vault did not answer`                               | Obsidian is not running, or the vault plugin is off          | Open Obsidian, and turn the plugin on in *Community plugins*         |
| a refusal that names an `op://` reference                | `op read` got no Touch ID, or the 1Password item is missing  | Unlock 1Password, and check the item that `vault-key.env` names      |
| `… names no op:// reference for <NAME>`                  | `vault-key.env` has no line for that secret                  | Add `NAME=op://<vault>/<item>/<field>` to `vault-key.env`            |
| `configure.env: group or others may open it …`           | the file's mode is too open                                  | `chmod 600 ~/.config/spec-run/configure.env`                         |
| `<file>:<line> <path>: repository files may only narrow` | `.spec-run.yaml` widens a value                              | Move the key to the user file, or lower it                           |
| `spec-run start` prints `<ask the owner: …>` lines       | the project hook is not filled in                            | Fill in `docs/specs/README.md`                                       |
| `this spec runs in the session flow`                     | the spec's `mode:` is not `run`                              | Drive it with the flow that opened it                                |
| `a run for <ID> exists`                                  | a run of that ID is running or suspended                     | `spec-run status <ID>`, then `spec-run resume <ID>`                  |
| `foreign-line` at a resume                               | another writer wrote into the spec's notes                   | Read the lines it names, then `spec-run resume <ID> --accept-lines`  |
| `run suspended: usage limit, resets <time>`              | the account reached its usage limit                          | Wait for the time, or give the actor another account, then `resume`  |
| `telemetry.otlp.endpoint …: spec-run refuses http://`    | the collector is on another host over `http://`              | Use `https://`                                                       |
| no panels in Rex                                         | the run is not in a Rex panel, or `rex` is not on `PATH`     | Start the run in a Rex panel. `spec-run install --check` names `rex` |
| `commit-guard: <file> is a frozen file.`                 | the commit changes a frozen check file alone                 | Read *Change a check* in [AGENTS.md](AGENTS.md)                      |

The progress log `~/.local/state/spec-run/<ID>.progress.log` and `launch.log` show what the run did.
While the view is open, a warning of a library or of Node.js does not show on the screen. The progress log holds it as
a `log:` line of the stage `view`, and `spec-run watch` skips these lines.

## Configure it

The configuration has four layers, lowest first:

1. The tool's defaults, `config/defaults.yaml`. It holds one full profile per actor.
2. The user file, `~/.config/spec-run/config.yaml`. `spec-run install` writes a first one.
3. A repository file, `.spec-run.yaml` at the repository root. It only narrows.
4. Environment variables, for the three time limits, the two permission modes and the machine places.

The merge rules:

- A map merges key by key. So the user file holds only the keys it changes, such as `actors.qa.browser.hosts`.
- A list or a single value in the user file replaces the default. So `actors.qa.allow` in the user file replaces the
  whole default `allow` list of qa.
- Deny and ask lists join across all layers: `rules.deny`, `rules.ask`, `rules.denyRead`, and each actor's `deny`,
  `ask`, `sandbox.denyRead` and `sandbox.denyWrite`. `machine.managedSettings` joins too.
- The repository file can lower `limits.*`, set `commits.body`, `commits.trailers` and `commits.noVerify` to `false`,
  and set `language.record`. It can lower `permissions.start` and `permissions.highest`, but never to `boundary`. Any
  other key, such as a `machine` key, stops the run with this line:
  `<file>:<line> <path>: repository files may only narrow`.
- Only the user file and the environment can set `boundary`. `permissions.start` must not be above
  `permissions.highest`.
- The run refuses a layer with YAML anchors, aliases, merge keys or custom tags.
- The run refuses an unknown key and the `engine` block.
- `config/schema.json` describes the configuration file.

Edit the user file with `spec-run config set <path> <value>` or `spec-run config edit`. Each checks the result before
it writes, and `set` reads the value as YAML. An editor works too, and `spec-run config check` then checks the file. If
a dotfiles repository keeps the file, copy the change back there.

```bash
spec-run config show qa --origin                   # each value of qa, and the layer it comes from
spec-run config set limits.rounds 7
spec-run config set actors.qa.browser.hosts '[localhost, staging.example.org]'
spec-run config check
```

An example user file:

```yaml
# yaml-language-server: $schema=../../Development/spec-flow/config/schema.json
secrets:
  source: 1password
language:
  owner: pl
  record: en
  knowledge: en
auto:
  waitFor: [scope, security, cost, irreversible, design]
telemetry:
  otlp:
    endpoint: https://otel.example.org:4318
    protocol: http/protobuf
    headerSecret: SPEC_RUN_OTLP_TOKEN
actors:
  developer:
    account: work
  qa:
    browser:
      hosts: [localhost, staging.example.org]
```

| Key                                                                        | Default                                                                                  |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `notes.backend`                                                            | `obsidian`. The other value is `folder`                                                  |
| `notes.vault`                                                              | `Manager`                                                                                |
| `notes.folder`                                                             | unset. `spec-run install` writes it                                                      |
| `machine.*`                                                                | unset. `spec-run install` writes each key                                                |
| `secrets.source`                                                           | `1password`. The other value is `file`                                                   |
| `secrets.checkModelInput`                                                  | `false`. A Mastra coding agent checks its model input always                             |
| `limits.rounds`, `limits.critics`, `limits.reentries`                      | 5, 2, 3                                                                                  |
| `limits.stallMinutes`, `limits.taskMinutes`, `limits.permissionMinutes`    | 15, 60, 10                                                                               |
| `commits.check`                                                            | `commit-check/commit-msg`, relative to this repository                                   |
| `commits.body`, `commits.trailers`, `commits.noVerify`                     | `false`                                                                                  |
| `language.owner`, `language.record`, `language.knowledge`                  | `pl`, `en`, `en`                                                                         |
| `permissions.start`, `permissions.highest`                                 | `ask`, `auto`. The other value is `boundary`                                             |
| `environment`                                                              | the variable names that every actor sees, such as `PATH`, `HOME` and the proxy variables |
| `rules.deny`                                                               | force pushes and `--no-verify` pushes                                                    |
| `rules.ask`                                                                | `Bash(gh pr merge *)`                                                                    |
| `rules.denyRead`                                                           | the credential folders, such as `~/.ssh` and `~/.config/op`, and `{notes}`               |
| `accounts.<name>.home`                                                     | one account, `default`, in `machine.claudeHome`                                          |
| `docker.host`                                                              | unset, then `DOCKER_HOST`                                                                |
| `auto.waitFor`                                                             | `scope`, `security`, `cost`, `irreversible`                                              |
| `telemetry.otlp` (`endpoint`, `protocol`, `headerSecret`)                  | unset, so no collector                                                                   |
| `telemetry.heartbeatSeconds`                                               | 30                                                                                       |
| `context.limitTokens`, `context.windowTokens`, `context.handOffGraceCalls` | 500000, 200000, 3                                                                        |
| `serve.host`, `serve.port`, `serve.answerWaitMinutes`                      | `127.0.0.1`, 4112, 30                                                                    |
| `actors.<name>`                                                            | one profile per actor in `defaults.yaml`                                                 |
| `research.researcher`                                                      | `runner: claude-code`, `account: default`                                                |
| `research.secondModel`                                                     | `runner: mastra-agent`, `account: default`, `model: anthropic/claude-sonnet-5-5`         |

The context limit of an actor is the lower of `context.limitTokens` and 80 % of its context window. At that limit, the
actor writes a hand-off and a fresh session goes on from it.

`telemetry.otlp.protocol` is `http/protobuf`, `http/json` or `grpc`. The run refuses `http://` to a host that is not
local. With `headerSecret`, it sends `Authorization: Bearer <the secret>`. The collector gets liveness and metadata
only: a heartbeat, one last event per run and an allow list of span fields. Studio keeps the full trace.

Each profile holds these keys:

- `runner`: `claude-code` or `mastra-agent`. `account`, and optional `model` and `effort`.
- `prompt.brief` and `prompt.references`: file names under `prompts/briefs/` and `prompts/references/`.
- `tools`, `allow`, `deny`, `ask`: the tool rules.
- `sandbox`: an optional `kind` (`local`, `docker` or `host`), `write`, `read`, `denyRead`, `denyWrite`, `domains`.
  `domains` takes `*` for `WebFetch` only, as [ADR_0010](docs/ADR/ADR_0010.md) says.
- `browser.hosts`, `mcpServers`, `plugins`, `skills`, `environment`. `browser.hosts` cannot hold `*`, the entry that
  only research uses to browse the public web.
- `credentials`: `sshKey` and `ghLogin`, read from the secret source.

Profile paths take the tokens `{tmp}`, `{worktree}`, `{git}`, `{repository}` and `{notes}`.

The two research profiles hold fewer keys, as [Run a research](#run-a-research) says.

### The sandbox kind

The top-level `sandbox.kind` is the machine setting: `local` or `host`. The defaults set `local`. A profile without its
own `sandbox.kind` takes the machine setting, and research's two profiles always take it. Only the user file sets
either key. A repository file that names one fails with `repository files may only narrow`, and no environment
variable sets one.

Use `host` only on a virtual machine that is itself the isolation boundary ([ADR_0006](docs/ADR/ADR_0006.md)). Under
`host`:

- No operating system sandbox runs. A shell command on the allow list can write, read and reach anything the user can,
  the user file included. Keep the shell allow list short.
- With the mode `boundary`, every shell call that no rule refuses or asks about runs unconfined, listed or not.
  There, a short allow list protects nothing.
- A write tool outside `{worktree}`, `{tmp}` and the profile's `sandbox.write` asks you in every mode. The run denies a
  write tool into `sandbox.denyWrite`.
- The run refuses to start an agent as root or under `sudo`.

The run refuses a `claude-code` profile with `kind: docker` before its first turn. Each launch under `host`, or with a
profile kind of its own, writes one note line with the kind and its origin. The desk has no note. It shows its `host`
line once per run and writes it once to the progress log. `spec-run access <actor>` and `spec-run access desk` show the
same.

`spec-run serve` and Studio read the kind when they start, so restart them after a change. Before you go back to an
older `spec-run`, remove the top-level `sandbox` key and every `kind: host`, because the older schema refuses both.

| Environment variable                                                             | Sets                                                                             |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `SPEC_RUN_STALL_MINUTES`, `SPEC_RUN_TASK_MINUTES`, `SPEC_RUN_PERMISSION_MINUTES` | the time limits of `limits.*`                                                    |
| `SPEC_RUN_PERMISSIONS_START`, `SPEC_RUN_PERMISSIONS_HIGHEST`                     | `permissions.start` and `permissions.highest`                                    |
| `SPEC_VAULT`                                                                     | the vault name in place of `notes.vault`                                         |
| `SPEC_VAULT_DIR`                                                                 | `notes.folder` under the backend `obsidian`, the vault's folder on disk          |
| `SPEC_LOCK_DIR`                                                                  | the folder of the board lock and the note locks, by default `~/.cache/spec-flow` |
| `SPEC_RUN_CLAUDE_HOME`                                                           | `machine.claudeHome`                                                             |
| `SPEC_RUN_CLAUDE_PATH`                                                           | `machine.claudeProgram`                                                          |
| `SPEC_RUN_MANAGED_SETTINGS`                                                      | `machine.managedSettings`, as paths joined by `:`                                |
| `SPEC_RUN_REPOSITORY`                                                            | the checkout that holds the tool. The launcher sets it                           |
| `SPEC_RUN_ACTOR`                                                                 | set by the run in each actor process                                             |

## Checks on GitHub

The workflow `.github/workflows/verification.yml` runs on each pull request and on each push to `main`. Each job runs
on Ubuntu in the Nix shell of `shell.nix`, after `npm ci`. A pull request shows each job as its own check:

| Job            | Runs                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests`        | `npm test` without `src/import-guard/` and the isolation tests, then the isolation tests, `bin/launcher.test.sh` and `npm run studio:smoke` |
| `architecture` | the tests of `src/import-guard/`, then `npm run lint` and `npm run typecheck`                                                               |
| `linters`      | `npm run knip`, `markdownlint-cli2` and `vale`                                                                                              |

The isolation tests in `src/adapters/model-agent/local-agent-isolation.test.ts` prove the local sandbox of the Mastra
agent. On macOS they use seatbelt, which is part of the system. On Linux they use bubblewrap, and only bubblewrap comes
from `shell.nix`.

On Ubuntu 23.10 and later, bubblewrap also needs unprivileged user namespaces. The workflow switches them on with the
setting `kernel.apparmor_restrict_unprivileged_userns=0`. Without them, the isolation tests fail on a Linux machine, and
every shell call of the Mastra agent fails there. The other agent tests pass a stand-in sandbox.

Dependabot reads `.github/dependabot.yml`. Each week it proposes new versions of the npm packages and of the actions.
One pull request holds all minor and patch versions of one ecosystem. When GitHub reports a vulnerable package,
Dependabot proposes a security update at once.

The owner switches on the Dependabot alerts and the security updates once, on the GitHub page *Advanced Security* of
the repository.
