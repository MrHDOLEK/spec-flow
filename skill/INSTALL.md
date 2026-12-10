# Installing the spec flow on a machine

Everything the flow needs, in order. Do it once per machine. The blocks on this page are bash and zsh. In fish, start
`zsh` first, because fish refuses a bare `D=…`.

| Part                              | Comes from                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| the skill `spec-flow`             | `skill/`, linked to `~/.claude/skills/spec-flow`                                                  |
| `/spec`                           | `commands/spec.md`, linked to `~/.claude/commands/spec.md`                                        |
| the run `spec-run` and the briefs | `bin/spec-run` and `src/`, linked to `~/.local/bin/spec-run`                                      |
| the vault plugin `cli-rest-mcp`   | `spec-run install`, its version in `config/obsidian-vault/plugins.json`                           |
| the secrets                       | `secrets.source` in `~/.config/spec-run/config.yaml`: 1Password, or `configure.env` with mode 600 |

## 1. Claude Code

```bash
curl -fsSL https://claude.ai/install.sh | bash     # or: brew install --cask claude-code
claude --version
claude                                             # log in once
```

## 2. Obsidian, the `Manager` vault and the vault plugin

1. Install Obsidian **1.14 or later** from <https://obsidian.md/download> and open it.
2. Create a vault named **`Manager`** (*Open another vault → Create new vault*). Another name works with
   `SPEC_VAULT=<name>` in the environment, but `Manager` is the default.
3. Run `spec-run install` from the repository root. Its part `notes` installs the Kanban plugin and the vault plugin
   `cli-rest-mcp`, enables both, and blocks the commands `rename` and `move` in the vault plugin's `data.json`:

   ```bash
   bin/spec-run install
   ```

4. Restart Obsidian, and check *Community plugins*: *REST and MCP server* is on. Its server listens on
   `127.0.0.1:27124`.
5. Check that `spec-run install --check` prints `machine places: <system>, every place set`. The install writes the
   vault's folder into `notes.folder`, from Obsidian's list of vaults. A synced vault sometimes reads as nothing. The
   run's reads then fall back to the file under `notes.folder`.

## 3. The run, its secrets and its accounts

[README.md](../README.md) holds these steps: *Install it* and *Set it up once*. They cover
Node, the packages, the secrets, the accounts and the browser.

## 4. The skill and `/spec` for sessions

A Claude Code session reads the flow from the skill and the command:

```bash
ln -s "$PWD/skill" ~/.claude/skills/spec-flow
ln -s "$PWD/commands/spec.md" ~/.claude/commands/spec.md
```

Sessions and Codex reach the flow through `spec-run mcp`, a stdio MCP server. `spec-run install` registers it for
Claude Code. By hand:

```bash
claude mcp add --scope user spec-run -- "$HOME/.local/bin/spec-run" mcp
```

## 5. The repository's side, once per repository

A repository with its own git hooks installs them first: the flow commits with the hooks on. Then, in a terminal in the
repository:

```bash
spec-run board init
```

`init` scaffolds `Boards/Pipeline.md` in the vault with the seven columns. In a repository with no
`docs/specs/README.md`, it also writes the **project hook**. It fills in what the repository shows: the ID prefix, the
plans, the decision records and the guardrails. Every other line reads `<ask the owner: …>`. Fill those lines in with
the owner. They name the verification and single-test commands, the gate places, and which of them the owner starts.
They also name the commit hooks, CI, the deploying branch and contract regeneration. The hook points at files, and
restates nothing. `spec-run start`, and `spec-run new` without `--no-start`, refuse to run while a
`<ask the owner: …>` line is left, and print those lines.

## 6. Check

With Obsidian open, in a terminal in the repository:

```bash
spec-run board sync && spec-run board show
spec-run new <ID> "A first change" --brief brief.md
```

Expected: a count of cards per column. Then the spec file under `docs/specs/`, the ticket folder with `summary.md` in
the vault, and the card in Backlog. Then `new` runs the analyst and asks its questions in the terminal. The whole process
is in `SKILL.md`. The formats, the operations, the critic, the build cycle and the post-mortem are under
`references/`. When something fails, see *When it does not work* in [README.md](../README.md).
