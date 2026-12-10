import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RepositoryTooling } from '#processes/spec-flow/io';
import { COMMIT_HOOK_FILES, DECISIONS_FOLDER, PLANS_FOLDER, PROPOSED_GUARDRAIL_FILES, PYTHON_TOOLS, type ToolingFacts, WORKFLOWS_FOLDER } from '#processes/spec-flow/values';

const JUST_FILES = ['justfile', 'Justfile', '.justfile'];
const MAKE_FILES = ['GNUmakefile', 'makefile', 'Makefile'];
const PACKAGE_FILE = 'package.json';
const PYPROJECT_FILE = 'pyproject.toml';
const UV_LOCK_FILE = 'uv.lock';
const JUST_RECIPE = /^@?([A-Za-z_][\w-]*)[^:=\n]*:(?!=)/gm;
const MAKE_TARGET = /^([A-Za-z_][\w-]*)\s*:(?!=)/gm;
const WORKFLOW_FILE = /\.ya?ml$/;

function firstText(repo: string, names: readonly string[]): string {
  const name = names.find((candidate) => existsSync(join(repo, candidate)));
  return name === undefined ? '' : readFileSync(join(repo, name), 'utf8');
}

function namesMatching(text: string, pattern: RegExp): string[] {
  return [...new Set([...text.matchAll(pattern)].map(([, name]) => name ?? ''))];
}

function stringScripts(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

function npmScripts(repo: string): Record<string, string> {
  const text = firstText(repo, [PACKAGE_FILE]);
  if (!text) return {};
  try {
    return stringScripts((JSON.parse(text) as { scripts?: unknown }).scripts);
  } catch {
    return {};
  }
}

function pythonTools(repo: string): string[] {
  const text = firstText(repo, [PYPROJECT_FILE]);
  return PYTHON_TOOLS.filter((tool) => new RegExp(`\\b${tool}\\b`).test(text));
}

function workflows(repo: string): string[] {
  const folder = join(repo, WORKFLOWS_FOLDER);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => WORKFLOW_FILE.test(name))
    .sort()
    .map((name) => `${WORKFLOWS_FOLDER}/${name}`);
}

export const diskRepositoryTooling: RepositoryTooling = {
  facts(repo: string): ToolingFacts {
    const present = (name: string): boolean => existsSync(join(repo, name));
    return {
      justRecipes: namesMatching(firstText(repo, JUST_FILES), JUST_RECIPE),
      makeTargets: namesMatching(firstText(repo, MAKE_FILES), MAKE_TARGET),
      npmScripts: npmScripts(repo),
      pythonTools: pythonTools(repo),
      uvLocked: present(UV_LOCK_FILE),
      commitHooks: COMMIT_HOOK_FILES.filter(present),
      workflows: workflows(repo),
      guardrails: PROPOSED_GUARDRAIL_FILES.filter(present),
      folders: { plans: present(PLANS_FOLDER), decisions: present(DECISIONS_FOLDER) },
    };
  },
};
