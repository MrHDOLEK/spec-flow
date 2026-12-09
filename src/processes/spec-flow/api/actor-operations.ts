import type { z } from 'zod';
import { type AgentOperation, knowledgeOperations } from '#engine/api';
import type { HandOffDocuments } from '#engine/io';
import type { RecordedWrite } from '#engine/storage';
import type { TurnRole } from '#engine/values';
import type { Redactor } from '#lib/secret-redaction';
import { NodeTextFiles } from '#lib/text-files';
import type { SpecFlowPorts } from '../io/index.ts';
import { alignFileTables, lockedNote, writeFinalReview } from '../io/index.ts';
import {
  ACTOR_OPERATION_DESCRIPTIONS,
  ACTOR_REFUSALS,
  ANSWERED,
  type ActorOperationName,
  type ArgsOf,
  CLARIFY_SECTION,
  DISCOVERY_ASKER,
  DISCOVERY_LIMIT,
  DISCOVERY_REFUSALS,
  discoveryMarks,
  FINAL_REVIEW_STOP,
  FINAL_REVIEW_WAITS,
  KNOWLEDGE_WRITER,
  type NamedStop,
  type OwnerQuestion,
  POSTMORTEM_ACTION,
  POSTMORTEM_ACTIONS_STOP,
  POSTMORTEM_ENTRY_HEADING,
  SPEC_FLOW_KNOWLEDGE_TEXTS,
  type Spec,
  actorScopeLines,
  actorShapes,
  alignedText,
  escapeRefusal,
  isActor,
  isSliceRole,
  notePath,
  readsOnly,
  sectionLines,
  textRefusal,
  unaskedIds,
  vaultPageRefusal,
  writesFinalReviewAt,
  writesHandOffAs,
  WORK_WRITTEN,
} from '../values/index.ts';
import { hasLine, sinceLastEntry } from '../reducers/index.ts';
import { answered, noteLogLine, noteReadText, sectionLineText, setSectionText, specContextText, summarySectionText } from './note-operations.ts';

export type ActorContext = {
  flow: SpecFlowPorts;
  spec: Spec;
  actor: string;
  role?: TurnRole;
  step: string;
  reviewsAtEnd: boolean;
  redactor: Redactor;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
  askOwner(questions: OwnerQuestion[]): Promise<string>;
  stop(name: NamedStop, line: string, entry?: string): Promise<string>;
  writeHandOff?(text: string, notes: HandOffDocuments): Promise<string>;
};

function handOffNotes(context: ActorContext): HandOffDocuments {
  const { flow, spec } = context;
  return {
    locked: (actor, work) => lockedNote(flow, notePath(spec.ticketFolder, actor), work),
    documentText: (actor) => noteReadText(flow, spec, actor),
    setSection: async (actor, section, body) => {
      const reply = await setSectionText(flow, spec, actor, section, body);
      if (reply !== ANSWERED) throw new Error(reply);
    },
    documentLog: async (actor, line) => {
      const logged = await context.writing(actor, (recorder) => noteLogLine(flow, spec, actor, line, recorder));
      if (typeof logged === 'string') throw new Error(logged);
      context.wrote(actor, line);
    },
  };
}

function writesHandOff(context: ActorContext): boolean {
  return writesHandOffAs(context.role) && isActor(context.actor);
}

function writesFinalReview(context: ActorContext): boolean {
  return writesFinalReviewAt(context.actor, context.step);
}

export type ActorOperation = {
  name: ActorOperationName;
  description: string;
  inputSchema: z.ZodRawShape;
  allowed(context: ActorContext): boolean;
  run(context: ActorContext, args: Record<string, unknown>): Promise<string>;
};

function actorOperation<N extends ActorOperationName>(
  name: N,
  run: (context: ActorContext, args: ArgsOf<(typeof actorShapes)[N]>) => Promise<string>,
  allowed: (context: ActorContext) => boolean = () => true,
): ActorOperation {
  return {
    name,
    description: ACTOR_OPERATION_DESCRIPTIONS[name],
    inputSchema: actorShapes[name],
    allowed,
    run: (context, args) => answered(() => run(context, args as ArgsOf<(typeof actorShapes)[N]>)),
  };
}

function mixRefusal(question: OwnerQuestion): string | undefined {
  const options = question.options ?? [];
  if (options.length === 0) return question.recommended === undefined ? undefined : DISCOVERY_REFUSALS.recommendedWithoutOptions(question.id);
  if (question.recommended === undefined) return DISCOVERY_REFUSALS.optionsWithoutRecommended(question.id);
  if (!options.some((option) => option.key === question.recommended)) return ACTOR_REFUSALS.badRecommendation(question.id, question.recommended);
  return undefined;
}

function discoveryRefusal(actor: string, noteText: string, ids: readonly string[]): string | undefined {
  if (ids.length === 0) return undefined;
  if (actor !== DISCOVERY_ASKER || hasLine(sinceLastEntry(noteText), WORK_WRITTEN)) return DISCOVERY_REFUSALS.outsideWork(ids);
  const answered = discoveryMarks(noteText);
  if (answered + ids.length > DISCOVERY_LIMIT) return DISCOVERY_REFUSALS.overLimit(answered, ids.length);
  return undefined;
}

async function askOwner(context: ActorContext, questions: OwnerQuestion[]): Promise<string> {
  for (const question of questions) {
    const refusal = mixRefusal(question);
    if (refusal) return refusal;
  }
  const ids = questions.map((question) => question.id);
  const { flow, spec, actor } = context;
  if (!isActor(actor)) return ACTOR_REFUSALS.noClarify(actor);
  const noteText = await noteReadText(flow, spec, actor);
  const missing = unaskedIds(sectionLines(noteText, CLARIFY_SECTION).join('\n'), ids);
  if (missing.length) return ACTOR_REFUSALS.unasked(missing);
  const discoveryIds = questions.filter((question) => (question.options ?? []).length === 0).map((question) => question.id);
  const refusal = discoveryRefusal(actor, noteText, discoveryIds);
  if (refusal) return refusal;
  return context.askOwner(questions);
}

async function engineKnowledge(context: ActorContext, name: string, args: Readonly<Record<string, unknown>>): Promise<string> {
  const operation = knowledgeOperations(context.flow.knowledge, SPEC_FLOW_KNOWLEDGE_TEXTS).find((candidate) => candidate.name === name);
  if (!operation) throw new Error(name);
  return operation.call(args);
}

async function stopped(context: ActorContext, args: ArgsOf<(typeof actorShapes)['stop']>): Promise<string> {
  const refusal = textRefusal(args.line, 'line');
  if (refusal) return refusal;
  if (args.name !== POSTMORTEM_ACTIONS_STOP) return context.stop(args.name, args.line);
  const entry = args.entry ?? '';
  if (!entry.split('\n').some((line) => POSTMORTEM_ACTION.test(line.trim()))) return ACTOR_REFUSALS.noActionLines;
  const escaped = escapeRefusal(entry);
  if (escaped) return escaped;
  if (!entry.split('\n').some((line) => POSTMORTEM_ENTRY_HEADING.test(line))) return ACTOR_REFUSALS.noEntryHeading;
  return context.stop(args.name, args.line, entry);
}

export const actorOperations: ActorOperation[] = [
  actorOperation('spec_context', async (context) => specContextText(context.flow, context.spec, actorScopeLines(context.actor, context.step))),
  actorOperation('note_read', async (context, args) => noteReadText(context.flow, context.spec, args.actor)),
  actorOperation('set_section', async (context, args) => setSectionText(context.flow, context.spec, context.actor, args.section, args.body)),
  actorOperation('section_line', async (context, args) => sectionLineText(context.flow, context.spec, context.actor, args.section, args.text)),
  actorOperation('note_log', async (context, args) => {
    const logged = await context.writing(context.actor, (recorder) => noteLogLine(context.flow, context.spec, context.actor, args.line, recorder));
    if (typeof logged === 'string') return logged;
    context.wrote(context.actor, args.line);
    return ANSWERED;
  }),
  actorOperation('summary_section', async (context, args) => summarySectionText(context.flow, context.spec, context.actor, args.section, args.body)),
  actorOperation('ask_owner', async (context, args) => askOwner(context, args.questions), (context) => isActor(context.actor)),
  actorOperation('stop', stopped),
  actorOperation('knowledge', async (context, args) => engineKnowledge(context, 'knowledge', args)),
  actorOperation('knowledge_topics', async (context) => engineKnowledge(context, 'knowledge_topics', {})),
  actorOperation(
    'knowledge_write',
    async (context, args) => {
      if (context.actor !== KNOWLEDGE_WRITER) return ACTOR_REFUSALS.notKnowledgeWriter;
      const refusal = escapeRefusal(args.page);
      if (refusal) return refusal;
      const answer = await context.flow.knowledgeRecord.write(context.flow, args.page, { id: context.spec.id, ticketFolder: context.spec.ticketFolder });
      return answer.code === 0 ? [ANSWERED, answer.text].filter(Boolean).join('\n') : answer.text;
    },
    (context) => context.actor === KNOWLEDGE_WRITER,
  ),
  actorOperation(
    'final_review',
    async (context, args) => {
      if (!writesFinalReview(context)) return ACTOR_REFUSALS.notFinalReviewer;
      if (!context.reviewsAtEnd) return ACTOR_REFUSALS.noFinalReview;
      const refusal = textRefusal(args.body, 'body');
      if (refusal) return refusal;
      await writeFinalReview(context.flow, context.spec, args.body);
      return context.stop(FINAL_REVIEW_STOP, FINAL_REVIEW_WAITS);
    },
    writesFinalReview,
  ),
  actorOperation(
    'write_hand_off',
    async (context, args) => (context.writeHandOff ? context.writeHandOff(args.text, handOffNotes(context)) : ACTOR_REFUSALS.noHandOff),
    writesHandOff,
  ),
  actorOperation('vault_page_read', async (context, args) => {
    const refusal = vaultPageRefusal(args.path);
    if (refusal) return refusal;
    return context.flow.documents.read(args.path, /\S/);
  }),
  actorOperation('spec_align', async (context) => alignedText(alignFileTables(new NodeTextFiles(), context.spec.path))),
];

export const READ_OPERATIONS: ReadonlySet<string> = new Set(['spec_context', 'note_read', 'knowledge', 'knowledge_topics', 'vault_page_read']);

export function actorOperationsFor(context: ActorContext): ActorOperation[] {
  const readOnly = readsOnly(context.role);
  return actorOperations.filter(
    (operation) => operation.allowed(context) && (!readOnly || READ_OPERATIONS.has(operation.name) || (isSliceRole(context.role) && operation.name === 'write_hand_off')),
  );
}

function redactedArgument(value: unknown, redactor: Redactor): unknown {
  if (typeof value === 'string') return redactor.redact(value);
  if (Array.isArray(value)) return value.map((item) => redactedArgument(item, redactor));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactedArgument(item, redactor)]));
  }
  return value;
}

export function actorTools(context: ActorContext): readonly AgentOperation[] {
  return actorOperationsFor(context).map((operation) => ({
    name: operation.name,
    description: operation.description,
    inputSchema: operation.inputSchema,
    call: (args) => operation.run(context, redactedArgument(args, context.redactor) as Record<string, unknown>),
  }));
}
