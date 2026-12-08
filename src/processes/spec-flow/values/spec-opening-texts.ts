import { markdownTable } from '../../../lib/markdown-sections/index.ts';
import { linesOf, SPEC_CARD } from './spec-file-text.ts';
import { RUN_MODE } from './progress-texts.ts';

export const SPEC_KINDS = ['change', 'fix', 'question', 'continue'] as const;
export type SpecKind = (typeof SPEC_KINDS)[number];

export const PROJECT_HOOK_FILE = 'README.md';
export const TICKET_FOLDERS = 'Tickets/';
export const OPENING_ACTOR = 'analyst';
export const OPENING_CRITIC = 'hard';
export const OPENING_NOTE_TITLE = 'Analyst — why';
export const WHY_SECTION = 'Why';
export const WHAT_SECTION = 'What';
export const WORK_WRITTEN = 'work written';
export const FEEDBACK_WRITTEN = 'feedback written';
export const FIX_COLUMN = 'Developer';
export const FIX_STEP = 'developer';
export const FIX_LINE = 'fix: entered at the developer';
export const CONTINUE_COLUMN = 'Researcher';
export const CONTINUE_STEP = 'researcher';
export const CONTINUE_LINE = 'continue: entered at the researcher';
export const OPENING_COLUMN = 'Backlog';

const ID_PREFIX_LINE = '- **ID prefix:**';
const ID_PREFIX_LEAD = /^- \*\*ID prefix:\*\* */;

export type OpenedSpecFacts = {
  id: string;
  title: string;
  summary: string;
  plan: string;
  branch: string;
  branchTag: string;
  repoName: string;
  today: string;
  now: string;
};

export type OpenedAnswerFacts = {
  path: string;
  ticketFolder: string;
  kind: SpecKind;
  branch: string;
  worktree: string | undefined;
  id: string;
  auto: boolean;
  notice: string | undefined;
};

export function slugOf(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .replace(/-$/, '');
}

export function specNameOf(id: string, title: string): string {
  return `${id}-${slugOf(title)}`;
}

export function idPrefixOf(hookText: string | undefined, repoName: string): string {
  const line = hookText === undefined ? undefined : linesOf(hookText).find((candidate) => candidate.startsWith(ID_PREFIX_LINE));
  const named = line?.replace(ID_PREFIX_LEAD, '') ?? '';
  return named || repoName.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
}

export function nextSpecId(prefix: string, names: readonly string[]): string {
  const numbered = new RegExp(`^${prefix}-([0-9]+)`);
  const numbers = names.map((name) => Number(numbered.exec(name)?.[1] ?? 0));
  return `${prefix}-${Math.max(0, ...numbers) + 1}`;
}

export function fixWhat(title: string): string {
  return `fix: ${title}`;
}

export function openedSpecText(facts: OpenedSpecFacts): string {
  const { id, title, branch, branchTag, repoName, today } = facts;
  return [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    'step: analyst',
    'status: todo',
    `mode: ${RUN_MODE}`,
    `branch: ${branch}`,
    `repo: ${repoName}`,
    `vault: ${TICKET_FOLDERS}${specNameOf(id, title)}`,
    `created: ${today}`,
    `updated: ${today}`,
    `tags: [spec/${id}, step/analyst, branch/${branchTag}, status/todo]`,
    '---',
    SPEC_CARD,
    '<!-- markdownlint-disable-file MD013 MD025 -->',
    '',
    `# ${id} — ${title}`,
    '',
    '## Summary',
    '',
    facts.summary,
    '',
    '## Plan',
    '',
    ...(facts.plan ? [facts.plan, ''] : []),
    '## Log',
    '',
    `- ${facts.now} — spec opened on \`${branch}\``,
    '',
  ].join('\n');
}

export function fixPlan(symptom: string): string {
  return [
    '**Delivers:** none · **Built by:** one implementer · **Extra file:** none · **ADR:** none',
    '',
    `- [ ] 1. fix: ${symptom} — proved by \`<the test that fails today, or the one to write>\``,
    '',
    markdownTable(
      ['Behaviour', 'Where', 'Command', 'Result'],
      [[`${symptom}: gone`, '`<a place from the hook>`', '`<command>`', '—']],
    ),
  ].join('\n');
}

export function openedAnswerText(facts: OpenedAnswerFacts): string {
  return [
    `spec: ${facts.path}`,
    `ticket folder: ${facts.ticketFolder}`,
    `kind: ${facts.kind}`,
    `branch: ${facts.branch}`,
    ...(facts.worktree === undefined ? [] : [`worktree: ${facts.worktree}`]),
    `next: spec-run start ${facts.id}${facts.auto ? ' --auto' : ''}`,
    ...(facts.notice ? [facts.notice] : []),
  ].join('\n');
}

export const OPENING_REFUSALS = {
  briefAndWork: 'no spec opened: pass brief or work, not both',
  continueWithoutWork: "no spec opened: a continue needs the old record's Why and What as work",
  badIssue: (issue: number) => `no spec opened: the issue '${issue}' is no positive integer`,
  noHook: (specRoot: string) => `no spec opened: ${specRoot}/${PROJECT_HOOK_FILE} holds no project hook. Run spec-run board init first`,
  badTitle: 'no spec opened: the title is one line of words',
  badId: (id: string) => `no spec opened: the id '${id}' is no spec ID like AB-12`,
  knowledge: (refusal: string) => `no spec opened: ${refusal}`,
  taken: (id: string) => `${id} exists`,
};
