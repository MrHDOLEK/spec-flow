import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_VAULT_NAME, type FlowContext } from '../flow-record/flow-context.ts';

const GUARDRAIL_FILES = ['CLAUDE.md', 'AGENT.md', 'AGENTS.md', 'CONTRIBUTING.md'];

const PLACEHOLDER = '<ask the owner: ';

function askOwner(what: string): string {
  return `${PLACEHOLDER}${what}>`;
}

function hookPath(specRoot: string): string {
  return join(specRoot, 'README.md');
}

export function hookPlaceholders(specRoot: string): string[] {
  const path = hookPath(specRoot);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.includes(PLACEHOLDER));
}

export function placeholderNotice(specRoot: string): string | undefined {
  const lines = hookPlaceholders(specRoot);
  if (lines.length === 0) return undefined;
  return [
    `the project hook ${hookPath(specRoot)} still asks the owner in ${lines.length} lines. spec-run start refuses until the owner fills them:`,
    ...lines,
  ].join('\n');
}

function folderOrAsk(repo: string, folder: string, what: string): string {
  return existsSync(join(repo, folder)) ? `\`${folder}/\`` : askOwner(what);
}

export function idPrefixOf(repoName: string): string {
  return repoName.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase().padEnd(2, 'X');
}

export function projectHookText(ctx: FlowContext): string {
  const { repo, repoName } = ctx.place;
  const guardrails = GUARDRAIL_FILES.filter((name) => existsSync(join(repo, name)));
  return [
    '# Specs',
    '',
    "The specs of this repository, one file each, as the skill `spec-flow` writes them. The vault holds each spec's notes.",
    '',
    '## Project hook',
    '',
    `- **ID prefix:** ${idPrefixOf(repoName)}`,
    `- **Plans:** ${folderOrAsk(repo, 'docs/plans', 'where the work is planned, or none')}`,
    `- **Decision record:** ${folderOrAsk(repo, 'docs/ADR', 'where a decision is written and its template, or none')}`,
    `- **Guardrails:** ${guardrails.length > 0 ? guardrails.map((name) => `\`${name}\``).join(', ') : askOwner('the files a critic reads')}`,
    `- **Verification:** ${askOwner('the command that says a change is good, the command for one test by name, and the gates for part of the tree')}`,
    `- **Gate places:** ${askOwner('where the product runs, and which places the owner starts because they cost money or are shared')}`,
    `- **Commit:** ${askOwner('where the hooks and the message rule are')}`,
    `- **Contract regeneration:** ${askOwner('the command that regenerates anything generated, or none')}`,
    ...(ctx.vaultName === DEFAULT_VAULT_NAME ? [] : [`- **Vault:** ${ctx.vaultName}`]),
    '',
  ].join('\n');
}

export function writeProjectHook(ctx: FlowContext): string | undefined {
  const path = hookPath(ctx.place.specRoot);
  if (existsSync(path)) return undefined;
  mkdirSync(ctx.place.specRoot, { recursive: true });
  writeFileSync(path, projectHookText(ctx));
  return `project hook written: ${path}, with the ID prefix ${idPrefixOf(ctx.place.repoName)} from the repository's name.`;
}
