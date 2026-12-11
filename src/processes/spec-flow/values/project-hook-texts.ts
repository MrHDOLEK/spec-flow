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

const LINE_BREAK = '\n';
const CARRIAGE_RETURN = '\r';
const PLACEHOLDER_END = '>';
const HOOK_LINE_START = '- **';
const HOOK_LABEL_END = ':** ';

type AskedLine = { label: string; question: string; before: string; after: string };

function withoutReturn(line: string): string {
  return line.endsWith(CARRIAGE_RETURN) ? line.slice(0, -CARRIAGE_RETURN.length) : line;
}

function hookLabel(line: string, placeholderAt: number): string | undefined {
  if (!line.startsWith(HOOK_LINE_START)) return undefined;
  const labelEnd = line.indexOf(HOOK_LABEL_END);
  return labelEnd < 0 || labelEnd > placeholderAt ? undefined : line.slice(HOOK_LINE_START.length, labelEnd);
}

function askedLine(rawLine: string): AskedLine | undefined {
  const line = withoutReturn(rawLine);
  const start = line.indexOf(PLACEHOLDER);
  if (start < 0) return undefined;
  const end = line.indexOf(PLACEHOLDER_END, start);
  const questionEnd = end < 0 ? line.length : end;
  const question = line.slice(start + PLACEHOLDER.length, questionEnd);
  return { label: hookLabel(line, start) ?? question, question, before: line.slice(0, start), after: line.slice(questionEnd + PLACEHOLDER_END.length) };
}

export function hookPlaceholders(hookText: string | undefined): string[] {
  return (hookText ?? '').split(LINE_BREAK).map(withoutReturn).filter((line) => askedLine(line) !== undefined);
}

export function placeholderNoticeText(path: string, lines: readonly string[]): string | undefined {
  if (lines.length === 0) return undefined;
  return [`the project hook ${path} still asks the owner in ${lines.length} lines. spec-run new, start and resume ask them on a terminal, and refuse without one:`, ...lines].join(
    LINE_BREAK,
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

export const COMMIT_HOOK_FILES = ['.pre-commit-config.yaml', '.husky', 'lefthook.yml', 'lefthook.yaml', '.lefthook.yml', '.lefthook.yaml', '.githooks'];
export const WORKFLOWS_FOLDER = '.github/workflows';
export const PYTHON_TOOLS = ['ruff', 'mypy', 'pytest'];

export type PythonManager = 'uv' | 'poetry';

const CHECK_NAMES = ['verify', 'check', 'ci', 'test'];
const NPM_CHECK_BESIDE_TESTS = 'check';
const NPM_TEST = 'test';
const GENERATE_NAMES = ['generate', 'codegen', 'regenerate', 'gen'];
const PYTHON_COMMANDS: Readonly<Record<string, string>> = { ruff: 'ruff check .', mypy: 'mypy .', pytest: 'pytest' };
const PYTHON_RUNNERS: Readonly<Record<PythonManager, string>> = { uv: 'uv run ', poetry: 'poetry run ' };
const PYTHON_MODULE_RUNNER = 'python -m ';
const ONE_TEST_RUNNERS = /\b(vitest|jest)\b/;
const NPM_INIT_TEST = /\bno test specified\b/;
const STATIC_SITE_GENERATE = /\bnux[ti]\s+generate\b/;
const NONE = 'none';
const NONE_ALLOWED = /\bor none$/;

export type ToolingFacts = {
  readonly justRecipes: readonly string[];
  readonly makeTargets: readonly string[];
  readonly npmScripts: Readonly<Record<string, string>>;
  readonly pythonTools: readonly string[];
  readonly pythonManager: PythonManager | undefined;
  readonly commitHooks: readonly string[];
  readonly workflows: readonly string[];
  readonly guardrails: readonly string[];
  readonly folders: HookFolders;
};

export type HookQuestion = {
  readonly label: string;
  readonly question: string;
  readonly proposal?: string | undefined;
  readonly hint?: string | undefined;
  readonly before: string;
  readonly after: string;
};

export type HookAnswers = Readonly<Record<string, string>>;

function quoted(names: readonly string[]): string {
  return names.map((name) => `\`${name}\``).join(', ');
}

function firstOf(names: readonly string[], wanted: readonly string[]): string | undefined {
  return wanted.find((name) => names.includes(name));
}

function npmCommand(script: string): string {
  return script === NPM_TEST ? 'npm test' : `npm run ${script}`;
}

function npmScriptNames(facts: ToolingFacts, refused: RegExp): string[] {
  return Object.entries(facts.npmScripts)
    .filter(([, command]) => !refused.test(command))
    .map(([name]) => name);
}

function npmRunnerCommand(scripts: readonly string[], wanted: readonly string[]): string | undefined {
  const script = firstOf(scripts, wanted);
  if (script === undefined) return undefined;
  if (script === NPM_CHECK_BESIDE_TESTS && scripts.includes(NPM_TEST)) return `${npmCommand(script)} && ${npmCommand(NPM_TEST)}`;
  return npmCommand(script);
}

function runnerCommand(facts: ToolingFacts, wanted: readonly string[], refusedScripts: RegExp): string | undefined {
  const recipe = firstOf(facts.justRecipes, wanted);
  if (recipe) return `just ${recipe}`;
  const target = firstOf(facts.makeTargets, wanted);
  if (target) return `make ${target}`;
  return npmRunnerCommand(npmScriptNames(facts, refusedScripts), wanted);
}

function pythonPrefix(facts: ToolingFacts): string {
  return facts.pythonManager === undefined ? PYTHON_MODULE_RUNNER : PYTHON_RUNNERS[facts.pythonManager];
}

function checkCommand(facts: ToolingFacts): string | undefined {
  const runner = runnerCommand(facts, CHECK_NAMES, NPM_INIT_TEST);
  if (runner) return runner;
  const python = PYTHON_TOOLS.filter((tool) => facts.pythonTools.includes(tool)).map((tool) => `${pythonPrefix(facts)}${PYTHON_COMMANDS[tool]}`);
  return python.length > 0 ? python.join(' && ') : undefined;
}

function oneTestCommand(facts: ToolingFacts): string | undefined {
  if (facts.pythonTools.includes('pytest')) return `${pythonPrefix(facts)}pytest -k '<name>'`;
  const test = facts.npmScripts[NPM_TEST];
  return test !== undefined && ONE_TEST_RUNNERS.test(test) ? "npm test -- -t '<name>'" : undefined;
}

function verificationProposal(facts: ToolingFacts): string | undefined {
  const check = checkCommand(facts);
  if (check === undefined) return undefined;
  const oneTest = oneTestCommand(facts);
  return oneTest === undefined ? `\`${check}\`` : `\`${check}\`. One test: \`${oneTest}\``;
}

function gatePlacesHint(facts: ToolingFacts): string {
  const found = facts.workflows.length > 0 ? `this computer. CI: ${quoted(facts.workflows)}` : 'this computer';
  return `spec-run found: ${found}. Name the paid or shared places, or say none`;
}

const HINTS: Readonly<Record<string, (facts: ToolingFacts) => string>> = {
  'Gate places': gatePlacesHint,
};

const PROPOSERS: Readonly<Record<string, (facts: ToolingFacts) => string | undefined>> = {
  Plans: (facts) => (facts.folders.plans ? `\`${PLANS_FOLDER}/\`` : undefined),
  'Decision record': (facts) => (facts.folders.decisions ? `\`${DECISIONS_FOLDER}/\`` : undefined),
  Guardrails: (facts) => (facts.guardrails.length > 0 ? quoted(facts.guardrails) : undefined),
  Verification: verificationProposal,
  Commit: (facts) => (facts.commitHooks.length > 0 ? `the hooks of ${quoted(facts.commitHooks)}` : undefined),
  'Contract regeneration': (facts) => {
    const command = runnerCommand(facts, GENERATE_NAMES, STATIC_SITE_GENERATE);
    return command === undefined ? undefined : `\`${command}\``;
  },
};

function proposalOf(asked: AskedLine, facts: ToolingFacts): string | undefined {
  if (HINTS[asked.label] !== undefined) return undefined;
  return PROPOSERS[asked.label]?.(facts) ?? (NONE_ALLOWED.test(asked.question) ? NONE : undefined);
}

export function hookQuestions(hookText: string | undefined, facts: ToolingFacts): HookQuestion[] {
  return (hookText ?? '').split(LINE_BREAK).flatMap((line) => {
    const asked = askedLine(line);
    if (!asked) return [];
    return [{ ...asked, proposal: proposalOf(asked, facts), hint: HINTS[asked.label]?.(facts) }];
  });
}

function filledLine(line: string, answers: HookAnswers): string {
  const asked = askedLine(line);
  const answer = asked ? answers[asked.label] : undefined;
  if (!asked || answer === undefined || answer.trim() === '') return line;
  return `${asked.before}${answer}${asked.after}${line.endsWith(CARRIAGE_RETURN) ? CARRIAGE_RETURN : ''}`;
}

export function filledHookText(hookText: string, answers: HookAnswers): string {
  return hookText
    .split(LINE_BREAK)
    .map((line) => filledLine(line, answers))
    .join(LINE_BREAK);
}

export const HOOK_ROUND_ID = 'project-hook';

export const HOOK_ROUND_OPTIONS = {
  accept: { key: 'accept', label: 'Write these lines into the hook. A line with no proposal asks you first' },
  change: { key: 'change', label: 'Change one line' },
  own: { key: 'own', label: 'Type every line yourself' },
  stop: { key: 'stop', label: 'Stop and write nothing' },
};

function roundLine(question: HookQuestion, answer: string | undefined): string {
  if (answer !== undefined) return `${question.before}${answer}${question.after}`;
  const asked = `you type it: ${question.question}`;
  return `${question.before}${question.hint === undefined ? asked : `${asked}. ${question.hint}`}${question.after}`;
}

export function hookRoundText(path: string, questions: readonly HookQuestion[], answers: HookAnswers): string {
  return [
    `The project hook ${path} still asks you in ${questions.length} lines. spec-run proposes these lines:`,
    ...questions.map((question) => roundLine(question, answers[question.label])),
  ].join(LINE_BREAK);
}

export function hookLineChoice(question: HookQuestion, answer: string | undefined): string {
  return `${question.label}: ${answer ?? 'no proposal'}`;
}

export function hookLineText(question: HookQuestion): string {
  return `${question.label}: ${question.question}.${question.hint === undefined ? '' : ` ${question.hint}.`} Type the line for the hook.`;
}

export function hookWordsUnusedText(words: string): string {
  return `spec-run used none of your words "${words}". To type a line, choose change and then the line`;
}

function hookStillAsks(path: string, count: number): string {
  return `the project hook ${path} still asks the owner in ${count} lines`;
}

export function hookAsksText(path: string, count: number): string {
  return `${hookStillAsks(path, count)}. Run spec-run board init on a terminal to fill them`;
}

export function hookLeftText(path: string, count: number): string {
  return `${hookStillAsks(path, count)}. Run the same command again on a terminal to answer them`;
}

export function hookStoppedText(path: string): string {
  return `the owner stopped the hook round, and the project hook ${path} still asks the owner`;
}

export function hookFilledLine(path: string, filled: number, left: number): string {
  return `project hook filled: ${path}, ${filled} lines${left > 0 ? `, and ${left} lines still ask the owner` : ''}`;
}

export function hookRunRefusal(specId: string, kind: 'start' | 'resume', reason: string): string {
  return `${specId}: not ${kind === 'start' ? 'started' : 'resumed'}: ${reason}`;
}
