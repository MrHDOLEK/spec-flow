import { join } from 'node:path';
import { DEFAULT_VAULT_NAME } from './vault-name.ts';

export const GUARDRAIL_FILES = ['CLAUDE.md', 'AGENT.md', 'AGENTS.md', 'CONTRIBUTING.md'];

const PLACEHOLDER = '<ask the owner: ';

export const PLANS_FOLDER = 'docs/plans';
export const DECISIONS_FOLDER = 'docs/ADR';

export type HookFolders = { plans: boolean; decisions: boolean };

function askOwner(what: string): string {
  return `${PLACEHOLDER}${what}>`;
}

export function hookPath(specRoot: string): string {
  return join(specRoot, 'README.md');
}

export function hookPlaceholders(hookText: string | undefined): string[] {
  return (hookText ?? '').split('\n').filter((line) => line.includes(PLACEHOLDER));
}

export function placeholderNoticeText(path: string, lines: readonly string[]): string | undefined {
  if (lines.length === 0) return undefined;
  return [`the project hook ${path} still asks the owner in ${lines.length} lines. spec-run start refuses until the owner fills them:`, ...lines].join(
    '\n',
  );
}

function folderOrAsk(present: boolean, folder: string, what: string): string {
  return present ? `\`${folder}/\`` : askOwner(what);
}

export function idPrefixOf(repoName: string): string {
  return repoName.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase().padEnd(2, 'X');
}

export function projectHookText(repoName: string, vaultName: string, folders: HookFolders, guardrails: readonly string[]): string {
  return [
    '# Specs',
    '',
    "The specs of this repository, one file each, as the skill `spec-flow` writes them. The vault holds each spec's notes.",
    '',
    '## Project hook',
    '',
    `- **ID prefix:** ${idPrefixOf(repoName)}`,
    `- **Plans:** ${folderOrAsk(folders.plans, PLANS_FOLDER, 'where the work is planned, or none')}`,
    `- **Decision record:** ${folderOrAsk(folders.decisions, DECISIONS_FOLDER, 'where a decision is written and its template, or none')}`,
    `- **Guardrails:** ${guardrails.length > 0 ? guardrails.map((name) => `\`${name}\``).join(', ') : askOwner('the files a critic reads')}`,
    `- **Verification:** ${askOwner('the command that says a change is good, the command for one test by name, and the gates for part of the tree')}`,
    `- **Gate places:** ${askOwner('where the product runs, and which places the owner starts because they cost money or are shared')}`,
    `- **Commit:** ${askOwner('where the hooks and the message rule are')}`,
    `- **Contract regeneration:** ${askOwner('the command that regenerates anything generated, or none')}`,
    ...(vaultName === DEFAULT_VAULT_NAME ? [] : [`- **Vault:** ${vaultName}`]),
    '',
  ].join('\n');
}

export function hookWrittenLine(path: string, repoName: string): string {
  return `project hook written: ${path}, with the ID prefix ${idPrefixOf(repoName)} from the repository's name.`;
}
