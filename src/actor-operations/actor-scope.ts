import type { z } from 'zod';
import type { ActorRole } from '../core/process-engine/values/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import type { HandOffNotes } from '../core/process-engine/io/index.ts';
import type { RecordedWrite } from '../core/process-engine/storage/index.ts';
import type { SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { alignFileTables } from '../processes/spec-flow/values/index.ts';
import { NodeTextFiles } from '../lib/text-files/index.ts';
import { isActor, sectionLines } from '../flow-record/note-format.ts';
import { lockedNote, notePath } from '../flow-record/notes.ts';
import type { Spec } from '../adapters/spec-files/index.ts';
import { FINAL_REVIEW_WAITS, POSTMORTEM_ENTRY_HEADING, writeFinalReview } from '../flow-record/spec-progress.ts';
import { knowledgeTopics, knowledge, knowledgeWrite } from '../adapters/vault-knowledge/index.ts';
import {
  answered,
  noteLogLine,
  noteReadText,
  sectionLineText,
  setSectionText,
  specContextText,
  summarySectionText,
} from './note-operations.ts';
import type { NamedStop } from '../run-stops/named-stops.ts';
import { type ActorOperationName, type ArgsOf, type OwnerQuestion, actorShapes } from './operation-schemas.ts';
import { escapeRefusal, textRefusal, vaultPageRefusal } from './text-rules.ts';
import { escapeRegex } from '../lib/regex-literal/index.ts';

export type ActorContext = {
  flow: SpecFlowPorts;
  spec: Spec;
  actor: string;
  role?: ActorRole;
  step: string;
  reviewsAtEnd: boolean;
  redactor: Redactor;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
  askOwner(questions: OwnerQuestion[]): Promise<string>;
  stop(name: NamedStop, line: string, entry?: string): Promise<string>;
  writeHandOff?(text: string, notes: HandOffNotes): Promise<string>;
};

function handOffNotes(context: ActorContext): HandOffNotes {
  const { flow, spec } = context;
  return {
    locked: (actor, work) => lockedNote(flow, notePath(spec.ticketFolder, actor), work),
    noteText: (actor) => noteReadText(flow, spec, actor),
    setSection: async (actor, section, body) => {
      const reply = await setSectionText(flow, spec, actor, section, body);
      if (reply !== 'ok') throw new Error(reply);
    },
    noteLog: async (actor, line) => {
      const logged = await context.writing(actor, (recorder) => noteLogLine(flow, spec, actor, line, recorder));
      if (typeof logged === 'string') throw new Error(logged);
      context.wrote(actor, line);
    },
  };
}

function writesHandOff(context: ActorContext): boolean {
  return (context.role === 'actor' || context.role === 'slice') && isActor(context.actor);
}

function writesFinalReview(context: ActorContext): boolean {
  return context.actor === 'qa' || (context.actor === 'analyst' && context.step === 'final-review');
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
  description: string,
  run: (context: ActorContext, args: ArgsOf<(typeof actorShapes)[N]>) => Promise<string>,
  allowed: (context: ActorContext) => boolean = () => true,
): ActorOperation {
  return {
    name,
    description,
    inputSchema: actorShapes[name],
    allowed,
    run: (context, args) => answered(() => run(context, args as ArgsOf<(typeof actorShapes)[N]>)),
  };
}

const OPEN_ANSWER = /^\*\*Answer:\*\* —\s*$/;
export const POSTMORTEM_ACTION = /^- \[ \] (A\d+) — (.+)$/;

export function unaskedIds(clarify: string, ids: string[]): string[] {
  const lines = clarify.split('\n');
  return ids.filter((id) => {
    const named = new RegExp(`(^|[^A-Za-z0-9-])${escapeRegex(id)}([^A-Za-z0-9-]|$)`);
    const at = lines.findIndex((line) => named.test(line));
    if (at < 0) return true;
    const answer = lines.slice(at + 1).find((line) => line.startsWith('**Answer:**'));
    return answer === undefined || !OPEN_ANSWER.test(answer);
  });
}

async function askOwner(context: ActorContext, questions: OwnerQuestion[]): Promise<string> {
  const badKey = questions.find((question) => !question.options.some((option) => option.key === question.recommended));
  if (badKey) return `refused: ${badKey.id} recommends ${badKey.recommended}, which is none of its option keys`;
  const ids = questions.map((question) => question.id);
  const { flow, spec, actor } = context;
  if (!isActor(actor)) return `refused: ${actor} has no ## Clarify to ask from`;
  const missing = unaskedIds(sectionLines(await noteReadText(flow, spec, actor), 'Clarify').join('\n'), ids);
  if (missing.length) return `refused: no **Answer:** — under ${missing.join(', ')} in your ## Clarify. Write each question there first`;
  return context.askOwner(questions);
}

export const actorOperations: ActorOperation[] = [
  actorOperation('spec_context', 'The spec, its ticket folder, its step and status, the branch, the worktree and the project hook.', async (context) =>
    specContextText(context.flow, context.spec, [`actor: ${context.actor}`, `run step: ${context.step}`]),
  ),
  actorOperation('note_read', 'Read any actor note of this spec.', async (context, args) =>
    noteReadText(context.flow, context.spec, args.actor),
  ),
  actorOperation('set_section', 'Replace one section of your own note: Work, Clarify, Critique or Feedback.', async (context, args) =>
    setSectionText(context.flow, context.spec, context.actor, args.section, args.body),
  ),
  actorOperation('section_line', 'Add one dated line at the end of a section of your own note.', async (context, args) =>
    sectionLineText(context.flow, context.spec, context.actor, args.section, args.text),
  ),
  actorOperation('note_log', "Add one dated line to your own note's ## Log.", async (context, args) => {
    const logged = await context.writing(context.actor, (recorder) => noteLogLine(context.flow, context.spec, context.actor, args.line, recorder));
    if (typeof logged === 'string') return logged;
    context.wrote(context.actor, args.line);
    return 'ok';
  }),
  actorOperation('summary_section', "Replace a section of the owner's summary that you own.", async (context, args) =>
    summarySectionText(context.flow, context.spec, context.actor, args.section, args.body),
  ),
  actorOperation(
    'ask_owner',
    'Ask the owner the questions already written in your ## Clarify, and wait for the answers.',
    async (context, args) => askOwner(context, args.questions),
    (context) => isActor(context.actor),
  ),
  actorOperation('stop', 'End your step at a named stop, with one line that says why.', async (context, args) => {
    const refusal = textRefusal(args.line, 'line');
    if (refusal) return refusal;
    if (args.name !== 'postmortem-actions') return context.stop(args.name, args.line);
    const entry = args.entry ?? '';
    if (!entry.split('\n').some((line) => POSTMORTEM_ACTION.test(line.trim()))) {
      return 'refused: postmortem-actions carries the whole entry as entry, with its - [ ] A<n> — action lines';
    }
    const escaped = escapeRefusal(entry);
    if (escaped) return escaped;
    if (!entry.split('\n').some((line) => POSTMORTEM_ENTRY_HEADING.test(line))) {
      return 'refused: postmortem-actions carries the whole entry, headed ## <date> — <ID>, as references/postmortem.md shows';
    }
    return context.stop(args.name, args.line, entry);
  }),
  actorOperation('knowledge', 'Search the knowledge pages of closed tickets.', async (context, args) =>
    (await knowledge(context.flow, args.words)).text,
  ),
  actorOperation('knowledge_topics', 'The names of the knowledge topics.', async (context) => {
    const topics = await knowledgeTopics(context.flow);
    return topics.length ? topics.join('\n') : 'no topics: the vault listed none';
  }),
  actorOperation(
    'knowledge_write',
    'Write the knowledge page of this ticket at close, with its topic and repository notes.',
    async (context, args) => {
      if (context.actor !== 'close') return 'refused: only close writes the knowledge page';
      const refusal = escapeRefusal(args.page);
      if (refusal) return refusal;
      const answer = await knowledgeWrite(context.flow, args.page, {
        id: context.spec.id,
        ticketFolder: context.spec.ticketFolder,
      });
      return answer.code === 0 ? ['ok', answer.text].filter(Boolean).join('\n') : answer.text;
    },
    (context) => context.actor === 'close',
  ),
  actorOperation(
    'final_review',
    "Write the summary's Final review when the run's answer policy has one, and wait on the owner.",
    async (context, args) => {
      if (!writesFinalReview(context)) return "refused: only qa, or the analyst of a question spec at the run's final-review step, writes the final review";
      if (!context.reviewsAtEnd) return "refused: the run's answer policy has no final review";
      const refusal = textRefusal(args.body, 'body');
      if (refusal) return refusal;
      await writeFinalReview(context.flow, context.spec, args.body);
      return context.stop('final-review', FINAL_REVIEW_WAITS);
    },
    writesFinalReview,
  ),
  actorOperation(
    'write_hand_off',
    'At the context limit: write your hand-off into ## Work of your note, under ### Hand-off: <your name>. A fresh session goes on from it.',
    async (context, args) => (context.writeHandOff ? context.writeHandOff(args.text, handOffNotes(context)) : 'refused: this session has no hand-off'),
    writesHandOff,
  ),
  actorOperation('vault_page_read', "Read one vault page under Tickets/ or Knowledge/, such as another ticket's note.", async (context, args) => {
    const refusal = vaultPageRefusal(args.path);
    if (refusal) return refusal;
    return context.flow.documents.read(args.path, /\S/);
  }),
  actorOperation('spec_align', "Pad the columns of the spec's tables. Call it after you edit a table in the spec.", async (context) => {
    const count = alignFileTables(new NodeTextFiles(), context.spec.path);
    return `aligned: ${count} ${count === 1 ? 'table' : 'tables'}`;
  }),
];

const READING_ROLES: ReadonlySet<string> = new Set(['critic', 'slice']);
export const READ_OPERATIONS: ReadonlySet<string> = new Set(['spec_context', 'note_read', 'knowledge', 'knowledge_topics', 'vault_page_read']);

export function actorOperationsFor(context: ActorContext): ActorOperation[] {
  const readOnly = context.role !== undefined && READING_ROLES.has(context.role);
  return actorOperations.filter(
    (operation) => operation.allowed(context) && (!readOnly || READ_OPERATIONS.has(operation.name) || (context.role === 'slice' && operation.name === 'write_hand_off')),
  );
}
