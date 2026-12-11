import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RepositoryTooling } from '#processes/spec-flow/io';
import { COMMIT_HOOK_FILES, DECISIONS_FOLDER, GUARDRAIL_FILES, PLANS_FOLDER, PYTHON_TOOLS, type PythonManager, type ToolingFacts, WORKFLOWS_FOLDER } from '#processes/spec-flow/values';

const JUST_FILES = ['justfile', 'Justfile', '.justfile'];
const MAKE_FILES = ['GNUmakefile', 'makefile', 'Makefile'];
const PACKAGE_FILE = 'package.json';
const PYPROJECT_FILE = 'pyproject.toml';
const UV_LOCK_FILE = 'uv.lock';
const POETRY_LOCK_FILE = 'poetry.lock';
const POETRY_TABLE = /^\[tool\.poetry\]/m;
const JUST_RECIPE = /^@?([A-Za-z_][\w-]*)(?:[ \t]+[$+*]?[A-Za-z_][\w-]*(?:=(?:'[^'\n]*'|"[^"\n]*"|[^\s:'"]+))?)*[ \t]*:(?!=)/gm;
const MAKE_TARGETS = /^([A-Za-z_][\w-]*(?:[ \t]+[A-Za-z_][\w-]*)*)[ \t]*:(?!=)/gm;
const NAME_GAP = /[ \t]+/;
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

function makeTargets(text: string): string[] {
  return [...new Set(namesMatching(text, MAKE_TARGETS).flatMap((names) => names.split(NAME_GAP)))];
}

function pythonManager(repo: string): PythonManager | undefined {
  if (existsSync(join(repo, UV_LOCK_FILE))) return 'uv';
  if (existsSync(join(repo, POETRY_LOCK_FILE)) || POETRY_TABLE.test(firstText(repo, [PYPROJECT_FILE]))) return 'poetry';
  return undefined;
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
      makeTargets: makeTargets(firstText(repo, MAKE_FILES)),
      npmScripts: npmScripts(repo),
      pythonTools: pythonTools(repo),
      pythonManager: pythonManager(repo),
      commitHooks: COMMIT_HOOK_FILES.filter(present),
      workflows: workflows(repo),
      guardrails: GUARDRAIL_FILES.filter(present),
      folders: { plans: present(PLANS_FOLDER), decisions: present(DECISIONS_FOLDER) },
    };
  },
};
