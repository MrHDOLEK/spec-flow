# Specs

One change is one spec in this folder: `<ID>-<slug>.md`, with the plan and the log while open, and the final record
after close. The decision records are in `docs/ADR/`. The workshop of a spec (the notes of the actors, the summary)
lives in the Obsidian vault `Manager`, not here. The process is the skill `workflow/spec-flow/SKILL.md`, and the run
`workflow/spec-run/` drives it. This file points at the facts of this repository and restates nothing.

## Project hook

- **ID prefix:** SF
- **Plans:** none. The spec file is the plan.
- **Decision record:** `docs/ADR/`, one file per decision, the template is in
  `workflow/spec-run/prompts/references/formats.md`.
- **Guardrails:** `README.md`, `workflow/spec-run/README.md`.
- **Verification:** one command from the repository root, in the Nix shell of `shell.nix`:

  ```bash
  nix-shell --run 'npm test --prefix workflow/spec-run && bash workflow/spec-run/bin/launcher.test.sh && npm run lint --prefix workflow/spec-run && npm run knip --prefix workflow/spec-run && markdownlint-cli2'
  ```

- **Single test:** `nix-shell --run "npm test --prefix workflow/spec-run -- -t '<name>'"`.
- **Gate places:** this Mac, with Obsidian open on the vault `Manager` and the vault plugin `cli-rest-mcp` on
  `127.0.0.1:27124`. The owner starts every row that needs Touch ID, a subscription run or a machine change.
- **Commit:** the global git hooks of the machine. The message rule is the skill `writing-commits-and-prs`.
- **CI:** none. A push to `main` deploys nothing by itself.
- **Contract regeneration:** `npm run config-schema --prefix workflow/spec-run` after a change of
  `src/run-configuration/configuration-schema.ts`.
- **Diagrams:** `docs/architecture/`, as `.drawio.svg`.
