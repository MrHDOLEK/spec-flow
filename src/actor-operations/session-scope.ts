import { readFileSync } from 'node:fs';
import type { z } from 'zod';
import { boardInit, boardShow, boardSync } from '../board/board-cards.ts';
import type { FlowContext } from '../flow-record/flow-context.ts';
import { repoPlace } from '../flow-record/repo-place.ts';
import { ACTORS, type Actor, LOG_LINE } from '../flow-record/note-format.ts';
import { LOG_MARKER, noteExists, noteLog, notePath } from '../flow-record/notes.ts';
import { fieldOf } from '../flow-record/spec-file.ts';
import { type Spec, resolveSpec } from '../flow-record/spec-resolution.ts';
import { knowledgeTopics } from '../knowledge/knowledge-names.ts';
import { knowledge } from '../knowledge/knowledge-pages.ts';
import { specNew } from '../worktrees/spec-opening.ts';
import {
  answered,
  noteLogLine,
  noteReadText,
  sectionLineText,
  setSectionText,
  specContextText,
  summarySectionText,
} from './note-operations.ts';
import { type ArgsOf, type SessionOperationName, sessionShapes } from './operation-schemas.ts';
import { SUMMARY_OWNERS, specNewRefusal } from './text-rules.ts';

export type SessionContext = {
  flow: FlowContext;
  runHolds(specId: string): Promise<boolean>;
  runStatus(specId: string): Promise<string>;
};

export type SessionOperation = {
  name: SessionOperationName;
  description: string;
  inputSchema: z.ZodRawShape;
  run(context: SessionContext, args: Record<string, unknown>): Promise<string>;
};

function sessionOperation<N extends SessionOperationName>(
  name: N,
  description: string,
  run: (context: SessionContext, args: ArgsOf<(typeof sessionShapes)[N]>) => Promise<string>,
): SessionOperation {
  return {
    name,
    description,
    inputSchema: sessionShapes[name],
    run: (context, args) => answered(() => run(context, args as ArgsOf<(typeof sessionShapes)[N]>)),
  };
}

export function withCurrentBranch(flow: FlowContext): FlowContext {
  return { ...flow, place: repoPlace(flow.place.repo, flow.place.specRootOverride) };
}

export function sessionLine(operation: string, section: string): string {
  return `session wrote: ${operation} ${section}`;
}

async function markHeldWrite(
  context: SessionContext,
  spec: Spec,
  actor: Actor,
  operation: string,
  section: string,
  answer: string,
): Promise<string> {
  if (answer !== 'ok' || !(await context.runHolds(spec.id))) return answer;
  let note = notePath(spec.ticketFolder, actor);
  if (!(await noteExists(context.flow, note))) note = notePath(spec.ticketFolder, 'analyst');
  await noteLog(context.flow, note, sessionLine(operation, section));
  return answer;
}

async function runHistory(context: SessionContext, spec: Spec): Promise<string> {
  const lines: string[] = [];
  for (const actor of ACTORS) {
    const path = notePath(spec.ticketFolder, actor);
    if (!(await noteExists(context.flow, path))) continue;
    const note = await context.flow.vault.read(path, LOG_MARKER);
    const log = note.slice(note.search(LOG_MARKER));
    for (const line of log.split('\n')) if (LOG_LINE.test(line)) lines.push(`${actor}: ${line}`);
  }
  return lines.join('\n');
}

export const sessionOperations: SessionOperation[] = [
  sessionOperation(
    'spec_new',
    'Open a spec with mode run: the spec file, its ticket folder and its card in Backlog. work goes into the analyst note.',
    async (context, args) => specNewRefusal(args) ?? (await specNew(withCurrentBranch(context.flow), args)).text,
  ),
  sessionOperation('board_init', 'Scaffold the board with its seven columns, never over a board with cards.', async (context) =>
    boardInit(context.flow),
  ),
  sessionOperation('board_sync', "Rebuild this repository's cards on the board from its spec files.", async (context) =>
    boardSync(context.flow),
  ),
  sessionOperation('board_show', 'The board as it stands.', async (context) => boardShow(context.flow)),
  sessionOperation('spec_status', "The run's status of a spec, or with history every log line of its notes.", async (context, args) => {
    const spec = await resolveSpec(context.flow, args.spec);
    if (args.history) return runHistory(context, spec);
    const text = readFileSync(spec.path, 'utf8');
    return [`${spec.id}: ${fieldOf(text, 'step')}/${fieldOf(text, 'status')}`, await context.runStatus(spec.id)].join('\n');
  }),
  sessionOperation('spec_context', 'The spec, its ticket folder, its step and status, the branch, the worktree and the project hook.', async (context, args) => {
    const spec = await resolveSpec(context.flow, args.spec);
    return specContextText(context.flow, spec, []);
  }),
  sessionOperation('note_read', 'Read one actor note of a spec.', async (context, args) =>
    noteReadText(context.flow, await resolveSpec(context.flow, args.spec), args.actor),
  ),
  sessionOperation('set_section', "Replace one section of an actor's note: Work, Clarify, Critique or Feedback.", async (context, args) => {
    const spec = await resolveSpec(context.flow, args.spec);
    const answer = await setSectionText(context.flow, spec, args.actor, args.section, args.body);
    return markHeldWrite(context, spec, args.actor, 'set_section', args.section, answer);
  }),
  sessionOperation('section_line', "Add one dated line at the end of a section of an actor's note.", async (context, args) => {
    const spec = await resolveSpec(context.flow, args.spec);
    const answer = await sectionLineText(context.flow, spec, args.actor, args.section, args.text);
    return markHeldWrite(context, spec, args.actor, 'section_line', args.section, answer);
  }),
  sessionOperation('note_log', "Add one dated line to an actor's note ## Log.", async (context, args) => {
    const logged = await noteLogLine(context.flow, await resolveSpec(context.flow, args.spec), args.actor, args.line);
    return typeof logged === 'string' ? logged : 'ok';
  }),
  sessionOperation('summary_section', "Replace a section of the owner's summary: Why, What, How or Decisions.", async (context, args) => {
    const spec = await resolveSpec(context.flow, args.spec);
    const answer = await summarySectionText(context.flow, spec, undefined, args.section, args.body);
    const owner = SUMMARY_OWNERS[args.section as keyof typeof SUMMARY_OWNERS] ?? 'analyst';
    return markHeldWrite(context, spec, owner, 'summary_section', args.section, answer);
  }),
  sessionOperation('knowledge', 'Search the knowledge pages of closed tickets.', async (context, args) =>
    (await knowledge(context.flow, args.words)).text,
  ),
  sessionOperation('knowledge_topics', 'The names of the knowledge topics.', async (context) => {
    const topics = await knowledgeTopics(context.flow);
    return topics.length ? topics.join('\n') : 'no topics: the vault listed none';
  }),
];
