import type { z } from 'zod';
import { type AgentOperation, knowledgeOperations } from '../../../core/process-engine/api/index.ts';
import type { SpecFlowPorts } from '../io/index.ts';
import { boardInit, boardShow, boardSync, noteExists, noteLog } from '../io/index.ts';
import {
  ACTORS,
  ANSWERED,
  type Actor,
  type ArgsOf,
  LOG_LINE,
  LOG_MARKER,
  OPENING_ACTOR,
  SESSION_OPERATION_DESCRIPTIONS,
  SPEC_FLOW_KNOWLEDGE_TEXTS,
  SUMMARY_OWNERS,
  type SessionOperationName,
  type Spec,
  historyLine,
  notePath,
  sessionShapes,
  specNewRefusal,
  specStatusLine,
} from '../values/index.ts';
import { answered, noteLogLine, noteReadText, sectionLineText, setSectionText, specContextText, specFileText, summarySectionText } from './note-operations.ts';
import { specNew } from './spec-opening.ts';

export type SessionContext = {
  flow: SpecFlowPorts;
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
  run: (context: SessionContext, args: ArgsOf<(typeof sessionShapes)[N]>) => Promise<string>,
): SessionOperation {
  return {
    name,
    description: SESSION_OPERATION_DESCRIPTIONS[name],
    inputSchema: sessionShapes[name],
    run: (context, args) => answered(() => run(context, args as ArgsOf<(typeof sessionShapes)[N]>)),
  };
}

export async function withCurrentBranch(flow: SpecFlowPorts): Promise<SpecFlowPorts> {
  return { ...flow, place: await flow.branches.current(flow.place.repo, flow.place.specRootOverride) };
}

export function sessionLine(operation: string, section: string): string {
  return `session wrote: ${operation} ${section}`;
}

function resolved(context: SessionContext, id: string): Promise<Spec> {
  return context.flow.specFiles.resolve(context.flow, id);
}

async function markHeldWrite(context: SessionContext, spec: Spec, actor: Actor, operation: string, section: string, answer: string): Promise<string> {
  if (answer !== ANSWERED || !(await context.runHolds(spec.id))) return answer;
  let note = notePath(spec.ticketFolder, actor);
  if (!(await noteExists(context.flow, note))) note = notePath(spec.ticketFolder, OPENING_ACTOR);
  await noteLog(context.flow, note, sessionLine(operation, section));
  return answer;
}

async function runHistory(context: SessionContext, spec: Spec): Promise<string> {
  const lines: string[] = [];
  for (const actor of ACTORS) {
    const path = notePath(spec.ticketFolder, actor);
    if (!(await noteExists(context.flow, path))) continue;
    const note = await context.flow.documents.read(path, LOG_MARKER);
    const log = note.slice(note.search(LOG_MARKER));
    for (const line of log.split('\n')) if (LOG_LINE.test(line)) lines.push(historyLine(actor, line));
  }
  return lines.join('\n');
}

export const sessionOperations: SessionOperation[] = [
  sessionOperation('spec_new', async (context, args) => specNewRefusal(args) ?? (await specNew(await withCurrentBranch(context.flow), args)).text),
  sessionOperation('board_init', async (context) => boardInit(context.flow)),
  sessionOperation('board_sync', async (context) => boardSync(context.flow)),
  sessionOperation('board_show', async (context) => boardShow(context.flow)),
  sessionOperation('spec_status', async (context, args) => {
    const spec = await resolved(context, args.spec);
    if (args.history) return runHistory(context, spec);
    return [specStatusLine(spec, specFileText(context.flow, spec)), await context.runStatus(spec.id)].join('\n');
  }),
  sessionOperation('spec_context', async (context, args) => specContextText(context.flow, await resolved(context, args.spec), [])),
  sessionOperation('note_read', async (context, args) => noteReadText(context.flow, await resolved(context, args.spec), args.actor)),
  sessionOperation('set_section', async (context, args) => {
    const spec = await resolved(context, args.spec);
    const answer = await setSectionText(context.flow, spec, args.actor, args.section, args.body);
    return markHeldWrite(context, spec, args.actor, 'set_section', args.section, answer);
  }),
  sessionOperation('section_line', async (context, args) => {
    const spec = await resolved(context, args.spec);
    const answer = await sectionLineText(context.flow, spec, args.actor, args.section, args.text);
    return markHeldWrite(context, spec, args.actor, 'section_line', args.section, answer);
  }),
  sessionOperation('note_log', async (context, args) => {
    const logged = await noteLogLine(context.flow, await resolved(context, args.spec), args.actor, args.line);
    return typeof logged === 'string' ? logged : ANSWERED;
  }),
  sessionOperation('summary_section', async (context, args) => {
    const spec = await resolved(context, args.spec);
    const answer = await summarySectionText(context.flow, spec, undefined, args.section, args.body);
    const owner = SUMMARY_OWNERS[args.section as keyof typeof SUMMARY_OWNERS] ?? OPENING_ACTOR;
    return markHeldWrite(context, spec, owner, 'summary_section', args.section, answer);
  }),
];

export function sessionTools(context: SessionContext): readonly AgentOperation[] {
  const own: AgentOperation[] = sessionOperations.map((operation) => ({
    name: operation.name,
    description: operation.description,
    inputSchema: operation.inputSchema,
    call: (args) => operation.run(context, { ...args }),
  }));
  return [...own, ...knowledgeOperations(context.flow.knowledge, SPEC_FLOW_KNOWLEDGE_TEXTS)];
}
