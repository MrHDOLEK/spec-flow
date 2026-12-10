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

export const PROPOSED_GUARDRAIL_FILES = [...GUARDRAIL_FILES, 'README.md'];
export const COMMIT_HOOK_FILES = ['.pre-commit-config.yaml', '.husky', 'lefthook.yml'];
export const WORKFLOWS_FOLDER = '.github/workflows';
export const PYTHON_TOOLS = ['ruff', 'mypy', 'pytest'];

const CHECK_NAMES = ['verify', 'check', 'ci', 'test'];
const GENERATE_NAMES = ['generate', 'codegen', 'regenerate', 'gen'];
const PYTHON_COMMANDS: Readonly<Record<string, string>> = { ruff: 'ruff check .', mypy: 'mypy .', pytest: 'pytest' };
const ONE_TEST_RUNNERS = /\b(vitest|jest)\b/;
const NONE = 'none';
const NONE_ALLOWED = /\bor none$/;
const HOOK_LINE_START = '- **';
const HOOK_LABEL_END = ':** ';

export type ToolingFacts = {
  readonly justRecipes: readonly string[];
  readonly makeTargets: readonly string[];
  readonly npmScripts: Readonly<Record<string, string>>;
  readonly pythonTools: readonly string[];
  readonly uvLocked: boolean;
  readonly commitHooks: readonly string[];
  readonly workflows: readonly string[];
  readonly guardrails: readonly string[];
  readonly folders: HookFolders;
};

export type HookQuestion = { readonly label: string; readonly question: string; readonly proposal?: string | undefined };

export type HookAnswers = Readonly<Record<string, string>>;

type AskedLine = { label: string; question: string };

function askedLine(line: string): AskedLine | undefined {
  if (!line.startsWith(HOOK_LINE_START)) return undefined;
  const labelEnd = line.indexOf(HOOK_LABEL_END);
  const value = line.slice(labelEnd + HOOK_LABEL_END.length);
  if (labelEnd < 0 || !value.startsWith(PLACEHOLDER) || !value.endsWith('>')) return undefined;
  return { label: line.slice(HOOK_LINE_START.length, labelEnd), question: value.slice(PLACEHOLDER.length, -1) };
}

function quoted(names: readonly string[]): string {
  return names.map((name) => `\`${name}\``).join(', ');
}

function firstOf(names: readonly string[], wanted: readonly string[]): string | undefined {
  return wanted.find((name) => names.includes(name));
}

function runnerCommand(facts: ToolingFacts, wanted: readonly string[]): string | undefined {
  const recipe = firstOf(facts.justRecipes, wanted);
  if (recipe) return `just ${recipe}`;
  const target = firstOf(facts.makeTargets, wanted);
  if (target) return `make ${target}`;
  const script = firstOf(Object.keys(facts.npmScripts), wanted);
  if (script) return script === 'test' ? 'npm test' : `npm run ${script}`;
  return undefined;
}

function pythonPrefix(facts: ToolingFacts): string {
  return facts.uvLocked ? 'uv run ' : '';
}

function checkCommand(facts: ToolingFacts): string | undefined {
  const runner = runnerCommand(facts, CHECK_NAMES);
  if (runner) return runner;
  const python = PYTHON_TOOLS.filter((tool) => facts.pythonTools.includes(tool)).map((tool) => `${pythonPrefix(facts)}${PYTHON_COMMANDS[tool]}`);
  return python.length > 0 ? python.join(' && ') : undefined;
}

function oneTestCommand(facts: ToolingFacts): string | undefined {
  if (facts.pythonTools.includes('pytest')) return `${pythonPrefix(facts)}pytest -k '<name>'`;
  const test = facts.npmScripts.test;
  return test !== undefined && ONE_TEST_RUNNERS.test(test) ? "npm test -- -t '<name>'" : undefined;
}

function verificationProposal(facts: ToolingFacts): string | undefined {
  const check = checkCommand(facts);
  if (check === undefined) return undefined;
  const oneTest = oneTestCommand(facts);
  return oneTest === undefined ? `\`${check}\`` : `\`${check}\`. One test: \`${oneTest}\``;
}

function gatePlacesProposal(facts: ToolingFacts): string {
  return facts.workflows.length > 0 ? `this computer. CI: ${quoted(facts.workflows)}` : 'this computer';
}

const PROPOSERS: Readonly<Record<string, (facts: ToolingFacts) => string | undefined>> = {
  Plans: (facts) => (facts.folders.plans ? `\`${PLANS_FOLDER}/\`` : undefined),
  'Decision record': (facts) => (facts.folders.decisions ? `\`${DECISIONS_FOLDER}/\`` : undefined),
  Guardrails: (facts) => (facts.guardrails.length > 0 ? quoted(facts.guardrails) : undefined),
  Verification: verificationProposal,
  'Gate places': gatePlacesProposal,
  Commit: (facts) => (facts.commitHooks.length > 0 ? `the hooks of ${quoted(facts.commitHooks)}` : undefined),
  'Contract regeneration': (facts) => {
    const command = runnerCommand(facts, GENERATE_NAMES);
    return command === undefined ? undefined : `\`${command}\``;
  },
};

export function hookQuestions(hookText: string | undefined, facts: ToolingFacts): HookQuestion[] {
  return (hookText ?? '').split('\n').flatMap((line) => {
    const asked = askedLine(line);
    if (!asked) return [];
    const proposal = PROPOSERS[asked.label]?.(facts) ?? (NONE_ALLOWED.test(asked.question) ? NONE : undefined);
    return [{ ...asked, proposal }];
  });
}

export function filledHookText(hookText: string, answers: HookAnswers): string {
  return hookText
    .split('\n')
    .map((line) => {
      const asked = askedLine(line);
      const answer = asked ? answers[asked.label] : undefined;
      return asked && answer !== undefined ? `${HOOK_LINE_START}${asked.label}${HOOK_LABEL_END}${answer}` : line;
    })
    .join('\n');
}

export const HOOK_ROUND_ID = 'project-hook';

export const HOOK_ROUND_OPTIONS = {
  accept: { key: 'accept', label: 'Write these lines into the hook. A line with no proposal asks you first' },
  change: { key: 'change', label: 'Change one line' },
  own: { key: 'own', label: 'Type every line yourself' },
  stop: { key: 'stop', label: 'Stop and write nothing' },
};

export function hookRoundText(path: string, questions: readonly HookQuestion[], answers: HookAnswers): string {
  return [
    `The project hook ${path} still asks you in ${questions.length} lines. spec-run proposes these lines:`,
    ...questions.map((question) => `${HOOK_LINE_START}${question.label}${HOOK_LABEL_END}${answers[question.label] ?? `no proposal: ${question.question}`}`),
  ].join('\n');
}

export function hookLineChoice(question: HookQuestion, answer: string | undefined): string {
  return `${question.label}: ${answer ?? 'no proposal'}`;
}

export function hookLineText(question: HookQuestion): string {
  return `${question.label}: ${question.question}. Type the line for the hook.`;
}

export function hookAsksText(path: string, count: number): string {
  return `the project hook ${path} still asks the owner in ${count} lines. Run spec-run board init on a terminal to fill them`;
}

export function hookStoppedText(path: string): string {
  return `the owner stopped the hook round, and the project hook ${path} still asks the owner`;
}

export function hookFilledLine(path: string, count: number): string {
  return `project hook filled: ${path}, ${count} lines`;
}

export function hookRunRefusal(specId: string, kind: 'start' | 'resume', reason: string): string {
  return `${specId}: not ${kind === 'start' ? 'started' : 'resumed'}: ${reason}`;
}
