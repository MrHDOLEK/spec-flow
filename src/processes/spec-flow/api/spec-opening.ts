import { join } from 'node:path';
import { bump, hookAsks, moveCard, noteLog, onDefaultBranch, openNote, setAuto, setSection } from '../io/index.ts';
import type { NoteRules, SpecFlowPorts } from '../io/index.ts';
import {
  CONTINUE_COLUMN,
  CONTINUE_LINE,
  CONTINUE_STEP,
  FEEDBACK_WRITTEN,
  FIX_COLUMN,
  FIX_LINE,
  FIX_STEP,
  FlowFailure,
  OPENING_ACTOR,
  OPENING_COLUMN,
  OPENING_CRITIC,
  OPENING_NOTE_TITLE,
  OPENING_REFUSALS,
  PROJECT_HOOK_FILE,
  RUN_MODE,
  type Spec,
  type SpecKind,
  TICKET_FOLDERS,
  WHAT_SECTION,
  WHY_SECTION,
  WORK_SECTION,
  WORK_WRITTEN,
  type WorktreeWord,
  fixPlan,
  fixWhat,
  idPrefixOf,
  isSpecId,
  nextSpecId,
  notePath,
  openedAnswerText,
  openedSpecText,
  specNameOf,
  summaryPath,
} from '../values/index.ts';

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

async function ticketFolders(ports: SpecFlowPorts): Promise<string[]> {
  return (await ports.documents.run('folders', {})).split('\n').filter((line) => line.startsWith(TICKET_FOLDERS));
}

async function nextId(ports: SpecFlowPorts): Promise<string> {
  const { specRoot, repoName } = ports.place;
  const prefix = idPrefixOf(ports.files.read(join(specRoot, PROJECT_HOOK_FILE)), repoName);
  const folders = (await ticketFolders(ports)).map((folder) => folder.slice(TICKET_FOLDERS.length));
  return nextSpecId(prefix, [...ports.specFiles.fileNames(specRoot), ...folders]);
}

async function taken(ports: SpecFlowPorts, id: string): Promise<boolean> {
  return (
    ports.specFiles.fileNames(ports.place.specRoot).some((name) => name.startsWith(`${id}-`)) ||
    (await ticketFolders(ports)).some((folder) => folder.startsWith(`${TICKET_FOLDERS}${id}-`))
  );
}

async function writeWork(ports: SpecFlowPorts, spec: Spec, work: string): Promise<string> {
  await openNote(ports, spec, OPENING_ACTOR, OPENING_CRITIC, OPENING_NOTE_TITLE);
  const note = notePath(spec.ticketFolder, OPENING_ACTOR);
  await setSection(ports, note, WORK_SECTION, work);
  await noteLog(ports, note, WORK_WRITTEN);
  return note;
}

async function enterAtResearcher(ports: SpecFlowPorts, spec: Spec, work: string): Promise<void> {
  const note = await writeWork(ports, spec, work);
  await noteLog(ports, note, FEEDBACK_WRITTEN);
  await moveCard(ports, spec, CONTINUE_COLUMN);
  await bump(ports, spec, CONTINUE_STEP, 'todo', CONTINUE_LINE);
}

function refuseFaultyOwnerText(rules: NoteRules, request: SpecNewRequest, kind: SpecKind, title: string): void {
  if (request.brief?.trim()) rules.checkedSection(WHY_SECTION, request.brief);
  if (kind === 'fix') {
    rules.checkedSection(WHY_SECTION, request.brief?.trim() || title);
    rules.checkedSection(WHAT_SECTION, fixWhat(title));
  }
  if (request.work?.trim()) rules.checkedSection(WORK_SECTION, request.work);
}

function refuseFaultyRequest(request: SpecNewRequest, kind: SpecKind): void {
  if (request.brief !== undefined && request.work !== undefined) throw new FlowFailure(OPENING_REFUSALS.briefAndWork);
  if (kind === 'continue' && !request.work?.trim()) throw new FlowFailure(OPENING_REFUSALS.continueWithoutWork);
  if (request.issue !== undefined && !(Number.isInteger(request.issue) && request.issue > 0)) {
    throw new FlowFailure(OPENING_REFUSALS.badIssue(request.issue));
  }
}

function worktreeWord(request: SpecNewRequest): WorktreeWord {
  if (request.worktree === true) return 'worktree';
  return request.worktree === false ? 'noworktree' : '';
}

export async function specNew(base: SpecFlowPorts, request: SpecNewRequest): Promise<SpecNewAnswer> {
  const kind = request.kind ?? 'change';
  refuseFaultyRequest(request, kind);
  await base.specFiles.boardCheck(base);
  if (!base.files.has(join(base.place.specRoot, PROJECT_HOOK_FILE))) throw new FlowFailure(OPENING_REFUSALS.noHook(base.place.specRoot));
  const asks = hookAsks(base);
  if (asks !== undefined) throw new FlowFailure(OPENING_REFUSALS.hookAsks(asks));
  const title = request.title.trim();
  if (!title || title.includes('\n')) throw new FlowFailure(OPENING_REFUSALS.badTitle);
  refuseFaultyOwnerText(base.noteRules, request, kind, title);
  if (request.id !== undefined && !isSpecId(request.id)) throw new FlowFailure(OPENING_REFUSALS.badId(request.id));
  const id = request.id ?? (await nextId(base));
  const refusal = await base.knowledgeRecord.openRefusal(base, id);
  if (refusal) throw new FlowFailure(OPENING_REFUSALS.knowledge(refusal));
  if (await taken(base, id)) throw new FlowFailure(OPENING_REFUSALS.taken(id));

  let ports: SpecFlowPorts = { ...base, place: { ...base.place } };
  const opened = ports.specFiles.worktreeWanted(ports.place.specRoot, worktreeWord(request)) && !(await ports.branches.inLinkedWorktree(ports.place.repo));
  const branch = (await onDefaultBranch(ports)) ? (request.issue?.toString() ?? id) : undefined;
  if (opened) ports = { ...ports, place: await ports.branches.worktreeOpened(ports.place, branch ?? id) };
  else if (branch) ports = { ...ports, place: await ports.branches.switched(ports.place, branch) };

  const name = specNameOf(id, title);
  const summary = request.brief?.trim() || title;
  ports.files.makeFolder(ports.place.specRoot);
  const path = join(ports.place.specRoot, `${name}.md`);
  const { branch: current, branchTag, repoName } = ports.place;
  const plan = kind === 'fix' ? fixPlan(summary) : '';
  ports.files.write(path, openedSpecText({ id, title, summary, plan, branch: current, branchTag, repoName, today: ports.clock.today(), now: ports.clock.now() }));
  const ticketFolder = `${TICKET_FOLDERS}${name}`;
  const spec: Spec = { id, title, name, path, ticketFolder, index: `${ticketFolder}/_index.md`, mode: RUN_MODE, auto: false, extra: '' };
  await ports.specFiles.openTicket(ports, spec);
  if (request.brief?.trim()) await setSection(ports, summaryPath(spec), WHY_SECTION, request.brief);
  await moveCard(ports, spec, OPENING_COLUMN);
  if (request.auto) await setAuto(ports, spec, true);
  if (opened) ports.specFiles.markDedicated(path);
  if (kind === 'fix') {
    await setSection(ports, summaryPath(spec), WHY_SECTION, summary);
    await setSection(ports, summaryPath(spec), WHAT_SECTION, fixWhat(title));
    await moveCard(ports, spec, FIX_COLUMN);
    await bump(ports, spec, FIX_STEP, 'doing', FIX_LINE);
  }
  if (kind === 'continue' && request.work !== undefined) await enterAtResearcher(ports, spec, request.work);
  else if (request.work !== undefined) await writeWork(ports, spec, request.work);
  const text = openedAnswerText({
    path,
    ticketFolder,
    kind,
    branch: ports.place.branch,
    worktree: opened ? ports.place.repo : undefined,
    id,
    auto: request.auto === true,
  });
  return { spec, ports, text };
}
