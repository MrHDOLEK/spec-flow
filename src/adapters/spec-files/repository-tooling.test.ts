import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { diskRepositoryTooling } from './repository-tooling.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function repositoryWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), 'spec-run-tooling-'));
  folders.push(repo);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(repo, name, '..'), { recursive: true });
    writeFileSync(join(repo, name), text);
  }
  return repo;
}

describe('repository tooling', () => {
  it('repository tooling: reads the build and check files of a repository', () => {
    const repo = repositoryWith({
      Justfile: 'IMAGE := "app:latest"\n\n# Run the tests\ntest *ARGS:\n    uv run pytest {{ ARGS }}\n\n@lint:\n    uv run ruff check .\n',
      Makefile: '.PHONY: check\nCC ?= cc\ncheck: build\n\tmake test\n',
      'package.json': JSON.stringify({ scripts: { test: 'vitest run', generate: 'node gen.js', count: 3 } }),
      'pyproject.toml': '[project]\ndependencies = ["pytest>=9", "ruff>=0.16"]\n[tool.ruff]\nline-length = 100\n',
      'uv.lock': '',
      '.pre-commit-config.yaml': 'repos: []\n',
      '.github/workflows/ci.yml': 'on: push\n',
      '.github/workflows/notes.txt': '',
      'CLAUDE.md': '# rules\n',
      'README.md': '# app\n',
      'docs/ADR/0001.md': '# one\n',
    });

    expect(diskRepositoryTooling.facts(repo)).toEqual({
      justRecipes: ['test', 'lint'],
      makeTargets: ['check'],
      npmScripts: { test: 'vitest run', generate: 'node gen.js' },
      pythonTools: ['ruff', 'pytest'],
      pythonManager: 'uv',
      commitHooks: ['.pre-commit-config.yaml'],
      workflows: ['.github/workflows/ci.yml'],
      guardrails: ['CLAUDE.md'],
      folders: { plans: false, decisions: true },
    });
  });

  it.each<[string, Record<string, string>, Partial<ReturnType<typeof diskRepositoryTooling.facts>>]>([
    ['lefthook and a hooks folder are commit hooks', { 'lefthook.yml': 'pre-commit: {}\n', '.githooks/pre-commit': '#!/bin/sh\n' }, { commitHooks: ['lefthook.yml', '.githooks'] }],
    ['a Just recipe with a default parameter is a recipe', { Justfile: "set shell := ['bash', '-c']\nalias t := test\ntest filter='' *ARGS:\n    uv run pytest -k {{ filter }}\n" }, { justRecipes: ['test'] }],
    ['every target of a Makefile line is a target', { Makefile: '.PHONY: test check\ntest check: build\n\tpytest\nCC := cc\n' }, { makeTargets: ['test', 'check'] }],
    ['a Poetry lock file names Poetry', { 'pyproject.toml': '[tool.poetry]\nname = "app"\n[tool.pytest.ini_options]\n', 'poetry.lock': '' }, { pythonTools: ['pytest'], pythonManager: 'poetry' }],
    ['a Python repository with no lock file names no manager', { 'pyproject.toml': '[project]\ndependencies = ["pytest"]\n' }, { pythonTools: ['pytest'], pythonManager: undefined }],
    ['the README is no guardrail', { 'README.md': '# app\n', 'AGENTS.md': '# rules\n' }, { guardrails: ['AGENTS.md'] }],
  ])('repository tooling: %s', (_rule, files, facts) => {
    expect(diskRepositoryTooling.facts(repositoryWith(files))).toMatchObject(facts);
  });
});
