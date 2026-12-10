# Specs

One change is one spec in this folder: `<ID>-<slug>.md`, with the plan and the log while open, and the final record
after close. The decision records are in `docs/ADR/`. The workshop of a spec (the notes of the actors, the summary)
lives in the Obsidian vault `Manager`, not here. The process is the skill `skill/SKILL.md`, and the run
`spec-run` drives it. This file points at the facts of this repository and restates nothing.

## Project hook

- **ID prefix:** SF
- **Plans:** none. The spec file is the plan.
- **Decision record:** `docs/ADR/`, one file per decision, the template is in
  `prompts/references/formats.md`.
- **Guardrails:** `AGENTS.md`, `README.md`, `skill/SKILL.md`.
- **Verification:** one command from the repository root, in the Nix shell of `shell.nix`:

  ```bash
  nix-shell --run 'npm test && npm run typecheck && bash bin/launcher.test.sh && npm run lint && npm run knip && npm run studio:smoke && markdownlint-cli2 && vale AGENTS.md README.md'
  ```

- **Single test:** `nix-shell --run "npm test -- -t '<name>'"`.
- **Gate places:** this Mac, with Obsidian open on the vault `Manager` and the vault plugin `cli-rest-mcp` on
  `127.0.0.1:27124`. The owner's WSL machine, with the Linux Obsidian, holds the rows that need Linux. The owner starts
  every row that needs Touch ID, a subscription run, a machine change or the WSL machine.
- **Commit:** the global git hooks of the machine. The message rule is the skill `writing-commits-and-prs`.
- **CI:** `.github/workflows/verification.yml` runs the tests, the architecture checks and the linters on each pull
  request and on each push to `main`. Dependabot scans the npm and GitHub Actions dependencies. A push to `main`
  deploys nothing by itself. A push of a spec branch starts no run. CI of a spec runs on its pull request. The CI
  tier of the build cycle and a CI gate row wait for it.
- **Contract regeneration:** `npm run config-schema` after a change of
  `src/adapters/settings-files/configuration-schema.ts`, of a settings part in `E/values` or `P/values`, or of
  `E/rules/permission-settings.ts`.
- **Diagrams:** `docs/architecture/`, as `.drawio.svg`.
