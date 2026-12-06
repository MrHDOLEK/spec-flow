---
name: writing-commits-and-prs
description: Use when creating a git branch, creating any git commit, or writing a pull request title or description — before naming the branch or composing the message
---

# Branches, Commits & PR Messages

## Overview

A commit message is ONE line — the title. All prose lives in the PR description, and even that stays short. Detail beyond that goes to the user in chat, never into git.

## Branch name

- Issue or task ID exists → the branch is the ID itself: `42` (GitHub issue #42), `PROJ-123` (task ID).
- No ID → `<type>-ak-<short-description>` in kebab-case: `fix-ak-caddy-hold-after-upgrade`, `feat-ak-spawnpool-queue-panel`.
- `<type>` is the same Conventional Commits type as the commits (`feat`, `fix`, `chore`, `docs`, `refactor`, `ci`, `test`, `perf`, `build`).

## Commit = title only (Conventional Commits)

```
<type>: <short description of the change>
<type>(<scope>): <short description of the change>
```

- Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `ci`, `test`, `perf`, `build`, `revert`. Scope is optional.
- Exactly one line: `git commit -m "<title>"`. No body. No second `-m`. No heredoc.
- No trailers (no Co-Authored-By, no Signed-off-by), no "Generated with Claude Code".

## PR = title + short body

- Read the repository's PR title check first (for example `pull-request.yml`). The common one, `^(#\d+ )?- .+`, accepts only the forms below.
- Title with a GitHub issue: `#42 - <short description>`.
- Title with a task ID: `- PROJ-123 <short description>`. `PROJ-123 - …` fails the common check.
- Title without an ID: `- <short description>` (leading dash and space).
- Squash merge makes the PR title the commit on the default branch, so the title format matters.
- Body: 1–3 plain sentences describing what the change does (a genuine limitation or follow-up issue number may be one of those sentences), then the final line `Closes #<issue>` when there is a GitHub issue.
- Plain prose only: no headings, no bullet catalog of files, no "Test plan" / "Verification" / "What changed" sections, no "Generated with Claude Code" footer.

## Where detail goes instead

Caveats, known limitations, findings, verification results: report them to the user in chat and file follow-up issues. The permanent record of scope is the diff and the linked issue — not message prose.

| Excuse | Reality |
|--------|---------|
| "Audit / history needs the full record" | The record is the diff + linked issue + PR. History is read as `git log --oneline`; bodies are noise there. |
| "A reviewer unfamiliar with this needs context" | The reviewer reads the diff and the PR sentences. Context that doesn't fit there goes in the issue. |
| "It touches many files/layers, so it deserves detail" | Scope lives in the diff. The title says what changed; git shows where. |
| "Being honest means documenting limitations in the commit" | Honesty means telling the user in chat and filing follow-ups. Message shape stays fixed. |
| "This one is security-critical / special" | Critical work gets the same one-line title. Criticality is in the issue, not the message. |

## Red flags — stop and rewrite

- A commit title without a `<type>:` prefix
- A PR title that starts with `feat:`/`fix:` instead of `<id> - ` or `- `
- A branch named `feat/…` or without `ak` when there is no ID
- A second line appearing in a commit message
- A heredoc or multiple `-m` flags in `git commit`
- A `#`/`##` heading or bullet list of files in a PR body
- A "Known limitations" / "What changed" / "Test plan" section in a commit or PR

Any of these means: fix the name/title to the schema above; collapse the commit to its title; collapse the PR body to 1–3 sentences + `Closes #<issue>`; move the rest to chat.
