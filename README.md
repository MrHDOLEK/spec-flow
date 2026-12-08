# spec-flow

`spec-run` runs one spec of the spec flow from its current actor to close, with no Claude Code session open.

A Mastra workflow drives the steps. Each actor runs in its own Claude Code process or Mastra coding agent, bounded by
its profile. The reasons for this design are in [ADR_0001](docs/ADR/ADR_0001.md). The diagrams are
[spec-flow-2-containers](docs/architecture/spec-flow-2-containers.drawio.svg) and
[spec-run-3-components](docs/architecture/spec-run-3-components.drawio.svg).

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
| `src/`             | the run, one folder per concept, see [Change it](#change-it)                                        |
| `config/`          | the default configuration, its schema, the note lint, the Herdr template and the vault's files      |
| `prompts/`         | the base prompt, one brief per actor and the references                                             |
| `skill/`           | the skill `spec-flow` for Claude Code sessions and Codex, with its description and its install page |
| `commands/spec.md` | the command `/spec` of a Claude Code session                                                        |
| `commit-check/`    | the commit message check that `commits.check` names                                                 |
| `actor-skills/`    | the skills every actor loads, which `apm.yml` installs                                              |
| `docs/`            | the decision records, the C4 diagrams and the specs of this repository                              |

The page has four parts:

1. [Install it](#install-it) and [set it up once](#set-it-up-once).
2. [Run a spec](#run-a-spec), with the [commands](#commands).
3. [Configure it](#configure-it), the [panels](#terminal-panels), and [the server and Studio](#the-server-and-studio).
4. [When it does not work](#when-it-does-not-work), then the reference from [What the run writes](#what-the-run-writes)
   on.

## What it needs

| Part                                                     | Needed for                                    | Comes from                                                                    |
| -------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| macOS with Homebrew                                      | the install of a missing nvm                  | <https://brew.sh>                                                             |
| Claude Code, logged in                                   | every profile with `runner: claude-code`      | `curl -fsSL https://claude.ai/install.sh \| bash`, then `claude` and `/login` |
| Node 26.12.1 through nvm                                 | the run                                       | `spec-run install`                                                            |
| APM (Agent Package Manager) on `PATH`                    | the skills, rules and MCP servers of actors   | the APM install of the machine                                                |
| Obsidian, the vault `Manager`, the plugin `cli-rest-mcp` | the notes under `notes.backend: obsidian`     | <https://obsidian.md/download>, then `spec-run install`                       |
| The 1Password app and its CLI `op`                       | the secrets under `secrets.source: 1password` | <https://1password.com/downloads>                                             |
| Chromium                                                 | the browser of qa and the researcher          | `npx playwright-core install chromium`                                        |
| A Docker engine                                          | a profile with `sandbox.kind: docker`         | Docker Desktop, or another engine that `docker.host` names                    |
| Rex or Herdr                                             | a panel per actor                             | optional                                                                      |
| A model API key, or a local model                        | a profile with `runner: mastra-agent`         | the model's provider                                                          |

## Install it

Clone this repository, then run the install from its root:

```bash
git clone git@github.com:MrHDOLEK/spec-flow.git ~/Development/spec-flow
cd ~/Development/spec-flow
bin/spec-run install --check     # report each part, change nothing
bin/spec-run install             # set up each part that is missing
```

Open Obsidian once before the install. Under `notes.backend: obsidian`, the part `notes` then sets up the vault:

1. It finds the vault's folder: `SPEC_VAULT_DIR`, else the iCloud folder of Obsidian with the name `notes.vault`.
2. It makes the folders `Boards`, `Tickets` and `Knowledge`, and registers the vault in Obsidian.
3. It downloads the plugins Kanban and `cli-rest-mcp` with `curl`, at the versions in
   `config/obsidian-vault/plugins.json`, and turns them on.
4. It blocks the commands `rename` and `move` of `cli-rest-mcp`, and keeps the commands it already blocks.
5. It copies `Repos.base` and `Knowledge.base` from `config/obsidian-vault/`. It copies `graph.json` only into a vault
   that has none, because Obsidian changes it as you adjust the view.

A plugin at its version is not downloaded again. If Obsidian has not run yet, the part changes nothing and says so.

After each `git pull`, run `spec-run install` again. It installs the packages of a changed lock file and the skills of
a changed `apm.yml`.

The launcher does the Node part first. It finds nvm in `$NVM_DIR` or in Homebrew's folder. If nvm is missing, it runs
`brew install nvm` and writes a marker in `~/.local/state/spec-run/`. Then it installs the Node version of `.nvmrc` and
runs `bin/install-packages`, which runs `npm ci --omit=optional` and adds this platform's native packages.

Then the install prints one line per part, `<part>: <state>`. A part that is not ready says what to do.

| Part               | `install` does                                                                                 | `--check` reports                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `node`             | the launcher installs it                                                                       | the version, against `.nvmrc`                                     |
| `claude`           | nothing                                                                                        | the CLI, and whether the agent SDK accepts its version            |
| `configuration`    | writes `~/.config/spec-run/config.yaml`: the source `1password` with `op` on `PATH`, or `file` | the file, and whether it is valid                                 |
| `secrets`          | nothing                                                                                        | `op` on `PATH`, or `configure.env` with mode 600                  |
| `notes`            | sets up the Obsidian vault, as the list above says                                             | the backend, and what the vault lacks                             |
| `apm`              | `apm install --root ~/.local/share/spec-run/apm --target claude`                               | the install of the actors' skills                                 |
| `launcher`         | links `~/.local/bin/spec-run`                                                                  | the link                                                          |
| `mcp`              | `claude mcp add --scope user spec-run -- ~/.local/bin/spec-run mcp`                            | the registration                                                  |
| `herdr template`   | copies `~/.config/herdr-core/templates/spec-run.md`                                            | the template                                                      |
| `codex skill`      | copies `skill` to `~/.agents/skills/spec-flow`                                                 | the copy                                                          |
| `managed settings` | nothing                                                                                        | an admin tier of Claude Code, which drops the run's managed rules |
| `terminal hosts`   | nothing                                                                                        | `rex` and `hc` on `PATH`                                          |

If the marker shows that the install put nvm there, `spec-run install --uninstall-nvm` removes it. Otherwise nvm
stays. Inside an actor, `install` refuses everything but `--check`.

## Set it up once

Do these steps once per machine, in this order. You need steps 1 and 2. The others depend on what you use.

### 1. Choose where the notes live

The configuration is never in Obsidian. It is the YAML files of [Configure it](#configure-it). Obsidian is only one
place for the notes.

| `notes.backend`      | The notes live                                                                     | Needs                                                     |
| -------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `obsidian` (default) | in the vault `notes.vault`, through the plugin `cli-rest-mcp` on `127.0.0.1:27124` | Obsidian open, the plugin on, the secret `SPEC_VAULT_KEY` |
| `folder`             | as Markdown files under `notes.folder`, with a notes index for search              | nothing more                                              |

For the folder backend, write an absolute path into the user layer:

```yaml
notes:
  backend: folder
  folder: /Users/me/Notes/spec-flow
```

The session flow (`/spec` in Claude Code) writes through the Obsidian CLI only. A spec that a session drives needs
Obsidian, whatever `notes.backend` says.

If the vault syncs (iCloud, Syncthing, Obsidian Sync), set `SPEC_VAULT_DIR` to its folder on disk. A synced vault
sometimes reads as empty, and the run then reads the file on disk.

### 2. Store the secrets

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

### 3. Add Claude Code accounts

Every profile names an account. The account `default` uses `SPEC_RUN_CLAUDE_HOME`, else `~/.claude`. To run an actor on
another subscription, add an account and give it to the actor:

```bash
spec-run account add work                          # makes ~/.claude-account-work and writes accounts.work.home
CLAUDE_CONFIG_DIR=~/.claude-account-work claude    # run /login once
spec-run config set actors.developer.account work
spec-run account list
```

### 4. Turn on what you use

- The browser: install Chromium (see [What it needs](#what-it-needs)). Then list the hosts that qa or the researcher
  can open in `actors.<name>.browser.hosts`. The profile is in `~/.local/state/spec-run/browser-profiles/`.
- A Mastra coding agent: set `runner: mastra-agent` and a `model` in the form of Mastra's model router, such as
  `anthropic/claude-sonnet-5-5`. Export the provider's key (`ANTHROPIC_API_KEY`) in the shell that starts `spec-run`,
  because no secret name passes a model key. Under `sandbox.kind: local` on macOS, the agent can read host files, and
  the run logs `accepted risk: Mastra agent reads host files`.
- Docker: set `sandbox.kind: docker` in a profile. The run reaches the engine at `docker.host`, else `DOCKER_HOST`.
- Telemetry: set `telemetry.otlp`, as [Configure it](#configure-it) shows.
- Codex: Codex is a client of the flow, not an actor. Run `codex login`. Codex reaches the flow through `spec-run mcp`
  and the skill copy in `~/.agents/skills/spec-flow`.

### 5. Prepare each repository

In each repository that uses the flow, run `spec-run board init`. Then fill in the project hook `docs/specs/README.md`
with the owner. [INSTALL.md](skill/INSTALL.md), step 5, says what the hook holds. `spec-run start` refuses while
a line `<ask the owner: …>` stays in the hook.

### 6. Check the setup

With Obsidian open, in a terminal in the repository:

```bash
spec-run install --check
spec-run config check
spec-run access developer                          # what the developer may read, write and open
spec-run board sync && spec-run board show
```

## Run a spec

1. Open a terminal in the repository. In Rex, the run opens [panels](#terminal-panels) beside it.
2. Open a spec with `mode: run`. It gets its ticket folder and a card in Backlog:

   ```bash
   spec-run new "Add a retry to the fetch" --brief brief.md
   ```

   A Claude Code session or Codex can open it too, through the operation `spec_new` of `spec-run mcp`.
3. Start the run. It runs each actor in turn until a suspend or the end:

   ```bash
   spec-run start AG-9                             # add --auto to let the agents settle questions
   ```

4. Answer each question in the terminal. The run writes your words under the question in the actor's `## Clarify`.
5. Follow the run from a second terminal with `spec-run watch AG-9` or `spec-run status AG-9`. In the run's own
   terminal, type `status`, `help` or `tell [<actor>] <words>`.
6. If the run suspends, it exits with code 3 and names the stop. Do what the stop asks, then:

   ```bash
   spec-run resume AG-9
   ```

7. The run ends after close and the post-mortem, with exit code 0.

Ctrl-C stops the run as [The claim](#the-claim) says. Its status reads `interrupted`, and `resume` goes on from the same
place. Esc stops one actor only, as [The run's terminal](#the-runs-terminal) says.

If the run has `--auto` and the kind of a question is in `auto.waitFor`, the question waits for you. Otherwise the run
takes the recommended answer. The kinds are `scope`, `design`,
`security`, `cost`, `irreversible`, `risk`, `plan`, `naming` and `context-hand-off`. These questions always wait:

- a `risk` question,
- a question with no known kind,
- a question that names a Must not line, a secret, a push or a paid row.

`--autonomy <name>` chooses the answer policy by name. An answer policy says at which steps the agents answer the
questions. The names are:

- `auto`, the same as `--auto`: the agents answer at every step.
- `noauto`, the same as `--noauto`: you answer every question.
- `auto-until-architect`: the agents answer until the architect starts. At that step, the run asks you about each
  answer that the agents took. From there on, you answer every question. This policy has no final review and opens no
  pull request, because you already answered every question from the architect on. A spec that closes before the
  architect gets the same round before its close. A push that an agent asks for stops the run for you, because no
  final review lists it.

For a policy other than `auto` and `noauto`, the spec keeps the name in its front matter as `autonomy: <name>`. While
the front matter also holds `auto: true`, `resume` goes on with the same policy. Without `auto: true`, the run answers
as `noauto`, whatever `autonomy:` says, and its next write removes that line. This also holds for `auto`: a resume
without `auto: true` in the front matter goes on as `noauto`. After its leaving round, a run keeps the
`autonomy:` line without `auto: true` until it ends, so a resume from then on reads `noauto`. `--autonomy` excludes
`--auto` and `--noauto`. An unknown name stops the run before it starts, and the message lists the names.

A repository with a `.specify` folder uses Spec Kit. The work turn of each actor gets the Markdown files of that folder
as context. A critic turn never gets them. At the close, the run asks whether to copy the folder into the notes, under
`Knowledge/Spec Kit/<ID>/`. The recommended answer is no. `--archive` answers yes, and `--archive-to <place>` answers
yes with another folder. That folder starts at the top of the notes, and `--archive-to` refuses an absolute place or a
`..` segment. `--noarchive` answers no. The copy passes each file through the redactor and links its page from the
ticket's `_index.md`. A yes whose close commit holds no Spec Kit file writes why the run copied nothing.

## Commands

`spec-run --help` lists the commands in five groups, the same groups as the tables below. `spec-run <command> --help`
and `spec-run help <command>` show the arguments, the options with their defaults, and examples of one command. A
command with its own commands, such as `config`, shows each of them the same way: `spec-run config show --help`.
`spec-run --version` prints the version of spec-run and of Node.

Exit codes: 0 done, 1 failed, 2 wrong usage, 3 suspended.

A wrong command, a wrong option or a missing argument prints a red panel `Error` with one line. For a typo, the panel
names the nearest command or option. A last line names the help to read, such as `Try 'spec-run start --help'`. The
exit code is 2.

The help wraps to the width of the terminal. It uses colour in a terminal only. `NO_COLOR` turns the colour off.
`FORCE_COLOR` turns it on, and `FORCE_COLOR=0` turns it off.

### Group: Run a spec

| Command                                                                                                                             | Does                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `spec-run new [<ID>] <title> [--brief <file> \| --work <file>] [--worktree] [--auto]`                                               | Opens a spec with `mode: run`, its ticket folder and its card in Backlog. `--work` puts the file into the analyst's `## Work` |
| `spec-run start <ID> [--auto \| --noauto \| --autonomy <name>] [--archive \| --archive-to <place> \| --noarchive] [--server <url>]` | Runs from the next actor until a suspend or the end. `--server` starts the spec on a running `serve`                          |
| `spec-run resume <ID> [--accept-lines] [--auto \| --noauto \| --autonomy <name>]`                                                   | Asks the open questions and permissions again, then goes on. `--accept-lines` accepts log lines the run did not write         |
| `spec-run abandon <ID>`                                                                                                             | Ends a run that is not live and marks its row `ended`, so that `spec-run start` can claim the spec again                      |

The run refuses a spec whose `mode:` is not `run` with `this spec runs in the session flow`.

### Group: Inspect

| Command                                              | Does                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `spec-run status [<ID>] [--history]`                 | The latest run of each spec, or of one. `--history` adds every log line of its notes and spec file       |
| `spec-run watch <ID> [--actor <name>] [--until-end]` | Follows the progress log: its last 20 lines, then each new one. `--until-end` needs `--actor`            |
| `spec-run access <actor> [--json]`                   | The reads, writes, hosts and loads of one actor, with no process started. Secret names, never values     |
| `spec-run explain <ID>`                              | The plan of a spec as written, as checked and as host steps, with no run started. It passes the redactor |

### Group: Board and notes

| Command                                                                                    | Does                                                                   |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `spec-run board init \| sync \| show`                                                      | The board in the vault                                                 |
| `spec-run vault reindex \| search <words> \| export <folder> \| import <folder> [--force]` | The notes index of the folder backend, and moving notes between places |
| `spec-run align <file>...`                                                                 | Pads the tables of Markdown files                                      |

### Group: Server and sessions

| Command                              | Does                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| `spec-run serve`                     | The run server, see [The server and Studio](#the-server-and-studio)                    |
| `spec-run attach <ID> [--url <url>]` | Follows a spec that runs under `serve`, and answers its prompts                        |
| `spec-run mcp`                       | The session server over stdio, for a Claude Code session or Codex                      |
| `npm run studio`                     | Mastra Studio on `127.0.0.1:4111` over the same store, open only with the Studio token |

`spec-run mcp` exits inside an actor process with `inside a run, use the run's tools`.

### Group: Set up

| Command                                                                            | Does                                                                                    |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `spec-run install [--check]`, `spec-run install --uninstall-nvm`                   | Sets up or checks the machine. If `install` put nvm there, `--uninstall-nvm` removes it |
| `spec-run config show [<actor>] [--origin] \| check \| set <path> <value> \| edit` | Shows, checks and edits the configuration. `--origin` names the layer of each value     |
| `spec-run account add <name> \| list \| remove <name>`                             | The Claude Code account homes                                                           |
| `spec-run completion zsh \| bash \| fish`                                          | Prints a shell completion script, see [Shell completion](#shell-completion)             |

### Shell completion

`spec-run completion <shell>` prints a completion script for zsh, bash or fish. The script completes the commands,
their own commands, their options and the actor names. It comes from the same metadata as the help. Install it once,
and again after an update that adds a command:

```bash
mkdir -p ~/.zfunc && spec-run completion zsh > ~/.zfunc/_spec-run
spec-run completion bash > ~/.local/share/bash-completion/completions/spec-run
spec-run completion fish > ~/.config/fish/completions/spec-run.fish
```

- zsh: put `fpath=(~/.zfunc $fpath)` into `~/.zshrc` before the line that runs `compinit`. Then open a new shell.
- bash: the package bash-completion loads the file. Without that package, add `source <(spec-run completion bash)` to
  `~/.bashrc`.
- fish: fish loads the file in each new shell.

### The run's terminal

While a run works, the owner types into its terminal:

- `status` shows the actor, the step, each live process and a row per actor and slice.
- `help` lists the words.
- `tell [<actor>] <words>` writes `owner told: <words>` into the actor's note, then a callback hands the words over.

In a terminal, the run shows its work inline, the way Claude Code does. Finished output goes to the terminal's
scrollback.

- The text of each actor streams in as Markdown. A finished block goes to the scrollback under a short header with
  the actor and its step.
- The live text holds back its last word until the word ends. It also holds back any end that can still grow into a
  secret.
- If the Markdown of a block spells a secret, the block shows as plain source text.
- Each tool call is one row, such as `● Read(src/x.ts)`, with `⎿ ok` or `⎿ error: <first line>` under it.
- The tool calls of a sub-agent show under the call that started it, such as `↳ Grep(TODO)`.
- The progress lines go to the scrollback. The `tool:`, `text:`, `result:` and `context:` lines of an actor do not,
  because its transcript and the status line show the same facts.
- One line per answer goes to the scrollback after the run takes the answer, such as `D1 → A: <words>`.
- A small live region stays at the bottom. It holds one block per working actor, cut to its last 8 lines, so the text
  of two actors never mixes.
- Under the blocks is the status line. It shows the spec, the permission mode and the time since the start. For each
  actor, it shows the step, the context against the limit, the cost and the idle time.
- The last part is the open question or permission. Without one, it is the input for your words. Enter sends them, and
  Shift+Enter starts a new line.
- A question lists its options, each with its description under the label. The recommended option comes first, and
  `other` takes your own words.

The keys of the view:

| Key         | Does                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Esc         | Interrupts the working actor. With more than one at work, it first lists them and `all`           |
| Esc         | On that list, closes the list. At the words prompt, lets the actor go on after 400 ms             |
| Shift+Tab   | Switches the permission mode: `ask`, `auto`, `boundary`, then `ask` again, up to the highest mode |
| Ctrl-C      | Stops the whole run, as [The claim](#the-claim) says                                              |
| Enter       | Sends your words or picks the marked option                                                       |
| Shift+Enter | Starts a new line in your words                                                                   |

An interrupt works like this:

1. The run stops the actor's process. The step does not fail, and it counts as no round and no re-entry.
2. The run withdraws the actor's open prompts. A permission prompt gets a deny with the reason `the owner interrupted`.
   A question stays open in the note. When the actor goes on, it sees the question with no answer.
3. The run writes `owner interrupted` into the actor's note. The progress log shows it once, as
   `log: owner interrupted`.
4. The view asks for your words for that actor. The line terminal asks for them on a line. The view ignores Esc for
   400 ms after the prompt opens, so a double Esc does not answer it.
5. The run starts the same step again in the same session. The actor reads that you interrupted it, then your words as
   `owner told: <words>`. It also reads that a tool call can stop part-way, so it checks the files first.
6. If you send no words, or press Esc, the actor reads `The owner interrupted you and let you go on.`

The words prompt waits as long as a question. In `spec-run serve`, that is `serve.answerWaitMinutes`. When the wait
ends, the actor goes on as if you sent no words. If the run hangs up at the words prompt, it suspends at the named
stop `owner-words`. Then `resume` asks for your words again.

Each switch of the mode writes one line, such as `mode: auto, from the next actor launch`, to the scrollback and to the
progress log. `spec-run attach` sends Esc, Shift+Tab and your words to the server through their own routes, with the
server token.

A resize of the terminal redraws the whole view and clears the terminal's scrollback. The progress log still holds
every progress line.

Without a terminal, for example behind a pipe, the run prints the progress lines only. `spec-run watch` shows the
progress lines in the same view. `spec-run attach` shows the finished blocks and the tool rows of a served run, but
not the text while it streams.

### Permission modes

The permission mode decides who settles a tool call that is not on the actor's allow list. Claude Code gets the mode
as these options:

| Mode       | Claude Code gets                                                            |
| ---------- | --------------------------------------------------------------------------- |
| `ask`      | `permissionMode: 'default'`                                                 |
| `auto`     | `permissionMode: 'auto'`                                                    |
| `boundary` | `permissionMode: 'bypassPermissions'` and `allowDangerouslySkipPermissions` |

The run's PreToolUse hook judges each call first. This table shows what happens to each kind of call in each mode:

| Call                                                                     | `ask`          | `auto`                    | `boundary`     |
| ------------------------------------------------------------------------ | -------------- | ------------------------- | -------------- |
| a `deny` rule, a secret or policy path, a `WebFetch` host not listed     | denied         | denied                    | denied         |
| a `rules.ask` or actor `ask` entry, a commit ask, a git host command ask | asks you       | asks you                  | asks you       |
| a call on the allow list                                                 | runs           | runs                      | runs           |
| any other call, or a Bash command the run cannot parse                   | asks you       | Claude Code's classifier  | runs           |
| any other shell command of a skill                                       | asks you       | asks you                  | runs           |

A skill's shell command stays with you in `auto`, because Claude Code runs it unless a hook refuses it. No classifier
sees it.

The sandbox settings hold in every mode, because the operating system enforces them:

- Bash commands write only to the profile's `sandbox.write` folders, and read nothing that the sandbox denies.
- Bash commands reach only the hosts in the profile's `domains`. The run sets `network.strictAllowlist`, so the sandbox
  denies any other host and asks nobody.
- `git push`, `git fetch`, `git ls-remote` and `gh` run outside the sandbox. The PreToolUse hook judges each of them.

In `boundary`, the machine is the boundary. The run polices network reach only through the sandbox settings and the
`WebFetch` host check. An MCP server or another tool reaches what the machine lets it reach.

Use `boundary` only on a machine that holds nothing else. An example is a WSL instance, reached with
`wsl.exe -e spec-run attach <ID>`. As root, the run refuses `boundary` in three places:

- The configuration check refuses `permissions.start: boundary`.
- Shift+Tab and the `mode` route skip `boundary` and go on to `ask`.
- The launch of an actor in `boundary` fails.

The configuration check and the launch print this line: `the boundary permission mode does not run as root: start
spec-run as a user without root rights, or use ask or auto`.

A run starts in `permissions.start` and Shift+Tab goes up to `permissions.highest`. A new mode applies from the next
launch of an actor, a critic or a slice in this run. A session that already runs keeps its mode, because
`@mastra/claude` does not give the run the SDK query's `setPermissionMode`. `spec-run access <actor>` shows the mode
that a launch uses.

### Languages

The run talks to you in `language.owner` and keeps the vault in `language.record`. With the defaults, the terminal is
in Polish and the notes are in English.

- Each question shows its Polish text, option labels and descriptions in the terminal. The note keeps only the English
  text.
- The actor writes its free text in the session in Polish, because you read it in the terminal. What it writes
  through the vault tools stays in English.
- The run writes your typed answers exactly as you typed them.

The operations and their rules are in [actor-operations.md](prompts/references/actor-operations.md). The prompts are in
`prompts/`: `base.md`, one brief per actor in `briefs/`, and the references in `references/`.

## Configure it

The configuration has four layers, lowest first:

1. The tool's defaults, `config/defaults.yaml`. It holds one full profile per actor.
2. The user file, `~/.config/spec-run/config.yaml`. `spec-run install` writes a first one.
3. A repository file, `.spec-run.yaml` at the repository root. It only narrows.
4. Environment variables, for the three time limits and the two permission modes.

The merge rules:

- A map merges key by key. So the user file holds only the keys it changes, such as `actors.qa.browser.hosts`.
- A list or a single value in the user file replaces the default. So `actors.qa.allow` in the user file replaces the
  whole default `allow` list of qa.
- Deny and ask lists join across all layers: `rules.deny`, `rules.ask`, `rules.denyRead`, and each actor's `deny`,
  `ask`, `sandbox.denyRead` and `sandbox.denyWrite`.
- The repository file can lower `limits.*`, set `commits.body`, `commits.trailers` and `commits.noVerify` to `false`,
  and set `language.record`. It can lower `permissions.start` and `permissions.highest`, but never to `boundary`. Any
  other key stops the run with this line:
  `<file>:<line> <path>: repository files may only narrow`.
- Only the user file and the environment can set `boundary`. `permissions.start` must not be above
  `permissions.highest`.
- The run refuses a layer with YAML anchors, aliases, merge keys or custom tags.
- The zod schema is in `src/adapters/settings-files/configuration-schema.ts`. `npm run config-schema` writes
  `config/schema.json` from it. If that file is stale, a test fails.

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
| `notes.folder`                                                             | unset. The `folder` backend needs it                                                     |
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
| `rules.denyRead`                                                           | the secret folders, the state folder and `{notes}`                                       |
| `accounts.<name>.home`                                                     | one account, `default`, in the default Claude Code home                                  |
| `docker.host`                                                              | unset, then `DOCKER_HOST`                                                                |
| `auto.waitFor`                                                             | `scope`, `security`, `cost`, `irreversible`                                              |
| `telemetry.otlp` (`endpoint`, `protocol`, `headerSecret`)                  | unset, so no collector                                                                   |
| `telemetry.heartbeatSeconds`                                               | 30                                                                                       |
| `context.limitTokens`, `context.windowTokens`, `context.handOffGraceCalls` | 500000, 200000, 3                                                                        |
| `serve.host`, `serve.port`, `serve.answerWaitMinutes`                      | `127.0.0.1`, 4112, 30                                                                    |
| `engine.operators.routedSteps`                                             | `engine`. The other value, `legacy`, runs the old step order                             |
| `engine.operators.agentTurn`                                               | `engine`. The other value, `legacy`, runs the old turns                                  |
| `engine.operators.parallelSteps`                                           | `engine`. The other value, `legacy`, runs the old slices at once                         |
| `engine.operators.humanGate`                                               | `engine`. The other value, `legacy`, runs the old forced suspends                        |
| `actors.<name>`                                                            | one profile per actor in `defaults.yaml`                                                 |

The context limit of an actor is the lower of `context.limitTokens` and 80 % of its context window. At that limit, the
actor writes a hand-off and a fresh session goes on from it.

`telemetry.otlp.protocol` is `http/protobuf`, `http/json` or `grpc`. The run refuses `http://` to a host that is not
local. With `headerSecret`, it sends `Authorization: Bearer <the secret>`. The collector gets liveness and metadata
only: a heartbeat, one last event per run and an allow list of span fields. Studio keeps the full trace.

Each profile holds these keys:

- `runner`: `claude-code` or `mastra-agent`. `account`, and optional `model` and `effort`.
- `prompt.brief` and `prompt.references`: file names under `prompts/briefs/` and `prompts/references/`.
- `tools`, `allow`, `deny`, `ask`: the tool rules.
- `sandbox`: `kind` (`local` or `docker`), `write`, `read`, `denyRead`, `denyWrite`, `domains`.
- `browser.hosts`, `mcpServers`, `plugins`, `skills`, `environment`.
- `credentials`: `sshKey` and `ghLogin`, read from the secret source.

Profile paths take the tokens `{tmp}`, `{worktree}`, `{git}`, `{repository}` and `{notes}`.

| Environment variable                                                             | Sets                                                                             |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `SPEC_RUN_STALL_MINUTES`, `SPEC_RUN_TASK_MINUTES`, `SPEC_RUN_PERMISSION_MINUTES` | the time limits of `limits.*`                                                    |
| `SPEC_RUN_PERMISSIONS_START`, `SPEC_RUN_PERMISSIONS_HIGHEST`                     | `permissions.start` and `permissions.highest`                                    |
| `SPEC_VAULT`                                                                     | the vault name in place of `notes.vault`                                         |
| `SPEC_VAULT_DIR`                                                                 | the Obsidian vault's folder on disk, which `{notes}` names                       |
| `SPEC_LOCK_DIR`                                                                  | the folder of the board lock and the note locks, by default `~/.cache/spec-flow` |
| `SPEC_RUN_CLAUDE_HOME`                                                           | the home of the `default` account, by default `~/.claude`                        |
| `SPEC_RUN_CLAUDE_PATH`                                                           | the Claude Code CLI the run starts                                               |
| `SPEC_RUN_REPOSITORY`                                                            | the checkout that holds the tool. The launcher sets it                           |
| `SPEC_RUN_ACTOR`                                                                 | set by the run in each actor process                                             |

## Terminal panels

The run opens panels by itself. It needs no configuration.

In Rex, the run reads `REX_BLOCK` or `TERM_PROGRAM=rex` and calls `rex` on `PATH`:

1. At the start, it closes the old panels of the spec. It finds them by their exact labels only.
2. It splits a panel `spec-run-<ID>` to the right of the run's panel, with `spec-run watch <ID>`.
3. For each actor or slice, it splits a panel `spec-run-<ID>-<actor or slice>` below that one, with
   `spec-run watch <ID> --actor <name> --until-end`. The panel ends with the actor.

In Herdr, the run reads `HC_TERMINAL_ID`. It labels the terminal with `spec=`, `actor=` and `step=`, and starts a
background panel per actor. The template `~/.config/herdr-core/templates/spec-run.md` starts a run from Herdr.

The panels show the progress log. The full trace of each actor, with its spans and tool calls, is in Studio. The code is
in `src/adapters/terminal-panels/terminal-hosts.ts`.

## The server and Studio

`spec-run serve` is a Mastra server on `serve.host` and `serve.port`, by default `127.0.0.1:4112`. It listens on a
local host only, so a client on another machine uses an SSH tunnel.

- Every route except `GET /health` needs `Authorization: Bearer <SPEC_RUN_SERVE_TOKEN>`.
- An allow list holds the routes: the run's own routes under `/spec-run/runs`, and the `specRun` workflow routes under
  `/api/workflows/specRun`. Every other path gets 403.
- Each spec's run holds its own children, SSH agents, prompt queue and hangup steps. One spec's end ends no other spec.
- `start <ID> --server <url>` starts a spec there. `attach <ID>` follows it and answers its prompts.
- The server opens the [panels](#terminal-panels) in its own terminal. `attach` opens none.
- A question with no attached client waits `serve.answerWaitMinutes`, then the run suspends.
- A restart of the server restarts no run.

```bash
spec-run serve                                     # terminal 1
spec-run start AG-9 --server http://127.0.0.1:4112 # terminal 2
spec-run attach AG-9                               # any terminal, also later
ssh -N -L 4112:127.0.0.1:4112 <this Mac>           # on another machine, then attach with --url http://127.0.0.1:4112
```

Studio is Mastra's viewer. Start it with `npm run studio` and open `127.0.0.1:4111`. It reads
the same store and refuses every request without `SPEC_RUN_STUDIO_TOKEN`.

## When it does not work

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
| a note refuses text with a backslash before `n`          | the vault's command line turns it into a line break          | Cite `path:line` instead of pasting such code                        |

The progress log `~/.local/state/spec-run/<ID>.progress.log` and `launch.log` show what the run did.
`spec-run status <ID> --history` shows every log line of the notes.

## What the run writes

Into the actor's note `## Log`, each line dated:

| Line                                                             | Trigger                                                        |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| `permission asked: <tool>: <input> (input <hash>, session <id>)` | a call outside the profile asks the owner                      |
| `owner allowed <hash>`, `owner denied <hash>`                    | the owner answers a permission                                 |
| `run suspended: <stop>: <detail>`                                | the run suspends                                               |
| `run suspended: usage limit, resets <local time>`                | the account reaches its usage limit                            |
| `run interrupted: <signal>`                                      | the run gets SIGHUP, SIGTERM or SIGINT                         |
| `run refused: <tool>: <reason>`                                  | a callback refuses a call, or the run refuses a launch         |
| `callback missed: <tool> <id>`                                   | a tool result arrives that `PreToolUse` never saw              |
| `slice started: <slice>: worktree <path>, session <id>`          | a slice starts, in the developer's note                        |
| `owner accepted lines: <n> in <note>`                            | `resume --accept-lines`                                        |
| `limit extended: <reentries\|rounds\|critics> <n>`               | the owner extends a loop limit                                 |
| `owner told: <words>`, `owner told delivered: <hash>`            | the owner types `tell`, and a callback hands the words over    |
| `hand-off written`, `hand-off missing`                           | an actor at the context limit writes its hand-off, or does not |
| `fresh session: <name>`                                          | a fresh session goes on from a hand-off                        |
| `critic restarted: context-limit`                                | a critic reaches the context limit                             |
| `accepted risk: Mastra agent reads host files`                   | a Mastra coding agent starts under `local` on macOS            |
| `session wrote: <operation> <section>`                           | `spec-run mcp` writes into a spec that a run holds             |

Under each answered question in `## Clarify`: `**Answer:** <key>. "<the owner's words>" (owner, <date>)`.

Into `~/.local/state/spec-run/launch.log`, two lines for each actor process:

```text
<time> launch spec=<ID> actor=<actor or slice> run-pid=<PID> pid=<PID> session=<ID> args=<arguments>
<time> end spec=<ID> session=<ID> cost=<total cost or none>
```

The progress log `~/.local/state/spec-run/<ID>.progress.log` gets one line per event. If Claude Code compacts, it gets
`context compacted: <tokens>`. If an index write fails, it gets `index stale: <reason>`.

## The named stops

The run suspends with one of 17 named stops. Each has a test named `stop: <name>`, and the list is in
`src/run-stops/named-stops.ts`.

| Who stops | Named stops                                                                                                                            |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| an actor  | `reopened`, `blocks`, `gate-step`, `red-rounds`, `agents-over-5`, `public-push`, `postmortem-actions`, `final-review`, `close-stopped` |
| the run   | `clarify`, `loop-limit`, `permission-prompt`, `stalled`, `usage-limit`, `foreign-line`, `context-limit`, `owner-words`                 |

With `auto`, `public-push` does not stop. The push goes on the final review's list instead.

## Paths

| Path                                                        | Holds                                                                            |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `~/.config/spec-run/config.yaml`                            | the user layer                                                                   |
| `~/.config/spec-run/configure.env`                          | the secrets under `file`                                                         |
| `<repository>/.spec-run.yaml`                               | the repository layer                                                             |
| `config/`                                                   | `defaults.yaml`, `schema.json`, `notes.markdownlint.yaml` (the note lint)        |
| `vault-key.env`                                             | the `op://` references                                                           |
| `~/.local/state/spec-run/spec-run.db`                       | the store: each run's place                                                      |
| `~/.local/state/spec-run/observability.duckdb`              | Studio's metrics and logs, kept 30 days                                          |
| `~/.local/state/spec-run/<ID>.progress.log`                 | one spec's progress lines                                                        |
| `~/.local/state/spec-run/launch.log`                        | two lines per actor process                                                      |
| `~/.local/state/spec-run/notes-index.db`                    | the notes index                                                                  |
| `~/.local/state/spec-run/locks/<ID>.lock`                   | the claim of one spec                                                            |
| `~/.local/state/spec-run/ssh-agents/`                       | one socket per actor's SSH agent                                                 |
| `~/.local/state/spec-run/context-windows.json`              | the context window per account and model                                         |
| `~/.local/state/spec-run/browser-profiles/`                 | the browser profile of qa and the researcher                                     |
| `~/.local/state/spec-run/agent-tmp/`                        | a Mastra coding agent's `{tmp}`                                                  |
| `<system temporary folder>/spec-run/<ID>-<owner>-<random>/` | an actor's `{tmp}`, removed at the run's end                                     |
| `~/.cache/spec-flow/board-<vault>.lock`                     | the board lock, shared with the session flow                                     |
| `~/.local/share/spec-run/apm/`                              | the skills of `apm.yml`, which every actor reads                                 |
| `~/.claude-account-<name>/`                                 | the home of an account that `account add` made                                   |
| `http://127.0.0.1:27124/mcp`                                | the vault plugin `cli-rest-mcp`, version in `config/obsidian-vault/plugins.json` |

## The notes

The `obsidian` backend reaches the vault through the plugin `cli-rest-mcp`, so Obsidian must be open. The `folder`
backend reads and writes Markdown files under `notes.folder`.

The folder backend keeps a notes index, a libSQL cache at `~/.local/state/spec-run/notes-index.db`:

- `note` holds each note's path, modification time, size, kind, ticket, actor and body.
- `note_words` is an FTS5 full-text table. Its tokenizer follows `language.knowledge`: `porter unicode61` for `en`,
  `unicode61 remove_diacritics 2` for `pl`.
- `note_text` is an FTS5 trigram table.
- `note_link` holds the links between notes.

Before a search, the index reads again each note whose modification time or size changed. `vault reindex` builds the
whole index again. On the `obsidian` backend, search stays the plugin's.

## The claim

`start` and `resume` claim a spec before the first actor, in the CLI and in `serve` alike. The claim is the lock
folder `~/.local/state/spec-run/locks/<ID>.lock`, which holds the PID and the run ID. `abandon` takes the same lock
while it reads and writes the run's row.

| Case                                                          | Answer                                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------ |
| A run of the spec is `running`                                | `a run for <ID> exists`                                      |
| `start` on a `suspended` or `interrupted` run                 | `a run for <ID> exists: <status>. Run spec-run resume <ID>.` |
| `resume` with no `suspended`, `interrupted` or `failed` run   | `no suspended run for <ID>. Run spec-run start <ID>.`        |
| `abandon` with no run, or with a `success` or `ended` run     | `<ID>: no open run`                                          |
| `abandon` on a `running` run                                  | `<ID>: the run is running in pid <PID>. Stop it first.`      |
| `abandon` while a live process holds the lock                 | `<ID>: pid <PID> holds the run lock. Stop it first.`         |
| `abandon` while a lock with no PID file is less than 10 s old | `<ID>: another process holds the run lock. Stop it first.`   |

A run's status is `running`, `suspended`, `success`, `failed`, `interrupted` or `ended`. A `running` run whose PID is
dead reads `interrupted`. `spec-run abandon` writes `ended`, and an `ended` run no longer holds the spec, so
`spec-run start` can claim it. A refused claim never removes a lock it did not take, and a run releases only its own
lock.

On SIGHUP, SIGTERM or SIGINT, the run does these steps:

1. It denies each pending permission.
2. It tells each pending question that the owner is away.
3. It ends its children.
4. It writes its suspend line.
5. It exits within 30 seconds.

## Change it

The code is in `src/`, one folder per concept. [AGENTS.md](AGENTS.md) lists every rule of the code and the check that
holds it. `src/import-guard/boundary-map.ts` maps every place and layer. dependency-cruiser and the tests in
`src/import-guard/` read that map. Three Biome plugins in `code-patterns/` match code patterns in the files that
`biome.json` gives them. The test `plugin scopes match the map` keeps those files equal to the places of the map.

A new command is one file `src/command-line/commands/<command>.ts` that exports `command`. It also takes one row in
`src/command-line/commands/command-loaders.ts`, and `spec-run` finds it there by name. The command's
`spec` holds its group, headline, description, arguments, options, own commands and examples. The command parses its
arguments with `parsedArguments` of `src/lib/command-help/argument-parser.ts`, so the parser takes exactly the options
of the `spec`. The help, the error panels and the completion scripts come from the same `spec`.
If a command reads an option that its `spec` does not list, or the reverse,
`src/command-line/commands/command-metadata.test.ts` fails. If a command file has no row, the test
`help lists every command` fails.

The checks run in the Nix shell of `shell.nix`. The repository's verification command and the single-test command are
in [docs/specs/README.md](docs/specs/README.md). The scripts of `package.json` are `test`, `typecheck`, `lint`
(Biome and dependency-cruiser), `knip`, `config-schema` and `studio`. Vale checks the plain language of `AGENTS.md`
and `README.md`: `vale AGENTS.md README.md`.
