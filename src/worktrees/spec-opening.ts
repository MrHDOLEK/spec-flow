import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveCard } from '../board/board-cards.ts';
import { placeholderNotice } from '../board/project-hook.ts';
import type { SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { FlowFailure, isSpecId } from '../processes/spec-flow/values/index.ts';
import { markdownTable } from '../lib/markdown-sections/index.ts';
import { checkedSection } from '../flow-record/note-lint.ts';
import { noteLog, notePath, openNote, setSection } from '../flow-record/notes.ts';
import { branchTagOf, git, onDefaultBranch, inLinkedWorktree, worktreeOpen } from '../adapters/version-history/index.ts';
import { linesOf, markDedicated, type Spec, SPEC_CARD, specCheck, vaultOpen, worktreeWanted } from '../adapters/spec-files/index.ts';
import { RUN_MODE, bump, setAuto, summaryPath } from '../flow-record/spec-progress.ts';
import { knowledgeOpenRefusal } from '../adapters/vault-knowledge/index.ts';
export const SPEC_KINDS = ['change', 'fix', 'question', 'continue'] as const;
export type SpecKind = (typeof SPEC_KINDS)[number];

export type SpecNewRequest = {
  title: string;
  id?: string | undefined;
  brief?: string | undefined;
  work?: string | undefined;
  worktree?: boolean | undefined;
  auto?: boolean | undefined;
  kind?: SpecKind | undefined;
  issue?: number | undefined;
};

export type SpecNewAnswer = { spec: Spec; ports: SpecFlowPorts; text: string };

export function slugOf(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .replace(/-$/, '');
}

function hookPrefix(specRoot: string, repoName: string): string {
  const readme = join(specRoot, 'README.md');
  const line = existsSync(readme)
    ? linesOf(readFileSync(readme, 'utf8')).find((candidate) => candidate.startsWith('- **ID prefix:**'))
    : undefined;
  const named = line?.replace(/^- \*\*ID prefix:\*\* */, '') ?? '';
  return named || repoName.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
}

function specFileNames(specRoot: string): string[] {
  try {
    return readdirSync(specRoot);
  } catch {
    return [];
  }
}

async function ticketFolders(ports: SpecFlowPorts): Promise<string[]> {
  return (await ports.documents.run('folders', {})).split('\n').filter((line) => line.startsWith('Tickets/'));
}

async function nextId(ports: SpecFlowPorts, prefix: string): Promise<string> {
  const numbered = new RegExp(`^${prefix}-([0-9]+)`);
  const numbers = [
    ...specFileNames(ports.place.specRoot),
    ...(await ticketFolders(ports)).map((folder) => folder.slice('Tickets/'.length)),
  ].map((name) => Number(numbered.exec(name)?.[1] ?? 0));
  return `${prefix}-${Math.max(0, ...numbers) + 1}`;
}

async function taken(ports: SpecFlowPorts, id: string): Promise<boolean> {
  return (
    specFileNames(ports.place.specRoot).some((name) => name.startsWith(`${id}-`)) ||
    (await ticketFolders(ports)).some((folder) => folder.startsWith(`Tickets/${id}-`))
  );
}

function specText(ports: SpecFlowPorts, id: string, title: string, summary: string, plan: string): string {
  const { branch, branchTag, repoName } = ports.place;
  const today = ports.clock.today();
  return [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    'step: analyst',
    'status: todo',
    `mode: ${RUN_MODE}`,
    `branch: ${branch}`,
    `repo: ${repoName}`,
    `vault: Tickets/${id}-${slugOf(title)}`,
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
    summary,
    '',
    '## Plan',
    '',
    ...(plan ? [plan, ''] : []),
    '## Log',
    '',
    `- ${ports.clock.now()} — spec opened on \`${branch}\``,
    '',
  ].join('\n');
}

function fixPlan(symptom: string): string {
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

function switchBranch(ports: SpecFlowPorts, branch: string): SpecFlowPorts {
  const switched = git(ports.place.repo, ['switch', '-q', '-c', branch]);
  if (switched.code !== 0) throw new FlowFailure(`no spec opened: git switch -c ${branch} failed: ${switched.stderr}`);
  return { ...ports, place: { ...ports.place, branch, branchTag: branchTagOf(branch) } };
}

async function enterAtResearcher(ports: SpecFlowPorts, spec: Spec, work: string): Promise<void> {
  await openNote(ports, spec, 'analyst', 'hard', 'Analyst — why');
  const analyst = notePath(spec.ticketFolder, 'analyst');
  await setSection(ports, analyst, 'Work', work);
  await noteLog(ports, analyst, 'work written');
  await noteLog(ports, analyst, 'feedback written');
  await moveCard(ports, spec, 'Researcher');
  await bump(ports, spec, 'researcher', 'todo', 'continue: entered at the researcher');
}

function refuseFaultyOwnerText(request: SpecNewRequest, kind: SpecKind, title: string): void {
  if (request.brief?.trim()) checkedSection('Why', request.brief);
  if (kind === 'fix') {
    checkedSection('Why', request.brief?.trim() || title);
    checkedSection('What', `fix: ${title}`);
  }
  if (request.work?.trim()) checkedSection('Work', request.work);
}

export async function specNew(base: SpecFlowPorts, request: SpecNewRequest): Promise<SpecNewAnswer> {
  const kind = request.kind ?? 'change';
  if (request.brief !== undefined && request.work !== undefined) {
    throw new FlowFailure('no spec opened: pass brief or work, not both');
  }
  if (kind === 'continue' && !request.work?.trim()) {
    throw new FlowFailure("no spec opened: a continue needs the old record's Why and What as work");
  }
  if (request.issue !== undefined && !(Number.isInteger(request.issue) && request.issue > 0)) {
    throw new FlowFailure(`no spec opened: the issue '${request.issue}' is no positive integer`);
  }
  await specCheck(base);
  if (!existsSync(join(base.place.specRoot, 'README.md'))) {
    throw new FlowFailure(`no spec opened: ${base.place.specRoot}/README.md holds no project hook. Run spec-run board init first`);
  }
  const title = request.title.trim();
  if (!title || title.includes('\n')) throw new FlowFailure('no spec opened: the title is one line of words');
  refuseFaultyOwnerText(request, kind, title);
  if (request.id !== undefined && !isSpecId(request.id)) {
    throw new FlowFailure(`no spec opened: the id '${request.id}' is no spec ID like AB-12`);
  }
  const id = request.id ?? (await nextId(base, hookPrefix(base.place.specRoot, base.place.repoName)));
  const refusal = await knowledgeOpenRefusal(base, id);
  if (refusal) throw new FlowFailure(`no spec opened: ${refusal}`);
  if (await taken(base, id)) throw new FlowFailure(`${id} exists`);

  let ports: SpecFlowPorts = { ...base, place: { ...base.place } };
  const word = request.worktree === true ? 'worktree' : request.worktree === false ? 'noworktree' : '';
  const opened = worktreeWanted(ports.place.specRoot, word) && !inLinkedWorktree(ports.place.repo);
  const branch = onDefaultBranch(ports.place) ? (request.issue?.toString() ?? id) : undefined;
  if (opened) ports = { ...ports, place: worktreeOpen(ports.place, branch ?? id) };
  else if (branch) ports = switchBranch(ports, branch);

  const name = `${id}-${slugOf(title)}`;
  const summary = request.brief?.trim() || title;
  mkdirSync(ports.place.specRoot, { recursive: true });
  const path = join(ports.place.specRoot, `${name}.md`);
  writeFileSync(path, specText(ports, id, title, summary, kind === 'fix' ? fixPlan(summary) : ''));
  const ticketFolder = `Tickets/${name}`;
  const spec: Spec = {
    id,
    title,
    name,
    path,
    ticketFolder,
    index: `${ticketFolder}/_index.md`,
    mode: RUN_MODE,
    auto: false,
    extra: '',
  };
  await vaultOpen(ports, spec);
  if (request.brief?.trim()) await setSection(ports, summaryPath(spec), 'Why', request.brief);
  await moveCard(ports, spec, 'Backlog');
  if (request.auto) await setAuto(ports, spec, true);
  if (opened) markDedicated(path);
  if (kind === 'fix') {
    await setSection(ports, summaryPath(spec), 'Why', summary);
    await setSection(ports, summaryPath(spec), 'What', `fix: ${title}`);
    await moveCard(ports, spec, 'Developer');
    await bump(ports, spec, 'developer', 'doing', 'fix: entered at the developer');
  }
  if (kind === 'continue' && request.work !== undefined) await enterAtResearcher(ports, spec, request.work);
  else if (request.work !== undefined) {
    await openNote(ports, spec, 'analyst', 'hard', 'Analyst — why');
    const analyst = notePath(spec.ticketFolder, 'analyst');
    await setSection(ports, analyst, 'Work', request.work);
    await noteLog(ports, analyst, 'work written');
  }
  const notice = placeholderNotice(ports.place.specRoot);
  const text = [
    `spec: ${path}`,
    `ticket folder: ${ticketFolder}`,
    `kind: ${kind}`,
    `branch: ${ports.place.branch}`,
    ...(opened ? [`worktree: ${ports.place.repo}`] : []),
    `next: spec-run start ${id}${request.auto ? ' --auto' : ''}`,
    ...(notice ? [notice] : []),
  ].join('\n');
  return { spec, ports, text };
}
