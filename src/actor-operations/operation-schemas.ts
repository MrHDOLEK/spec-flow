import { z } from 'zod';
import { DECISION_KINDS } from '../core/process-engine/values/index.ts';
import { ACTORS } from '../flow-record/note-format.ts';
import { NAMED_STOPS } from '../run-stops/named-stops.ts';
import { specIdSchema } from '../processes/spec-flow/values/index.ts';
import { SPEC_KINDS } from '../worktrees/spec-opening.ts';

const specId = specIdSchema.describe('the spec ID, such as AG-8');
const actor = z.enum(ACTORS).describe('the actor whose note it is');
const section = z.string().describe('the section name, without ##');
const body = z.string().describe('the new body of the section');
const line = z.string().describe('one line of text');

export const ownerQuestion = z.object({
  id: z.string().describe('the question ID, as it stands in ## Clarify'),
  ownerText: z
    .string()
    .optional()
    .describe("the question in the owner's language, shown only in the terminal. Required when the owner's language differs from the record's"),
  options: z
    .array(
      z.object({
        key: z.string(),
        label: z.string(),
        description: z.string().optional().describe('one short line under the label: what the option means or costs'),
        ownerLabel: z
          .string()
          .optional()
          .describe("the label in the owner's language, shown only in the terminal. Required when the owner's language differs from the record's"),
        ownerDescription: z
          .string()
          .optional()
          .describe("the description in the owner's language, shown only in the terminal. Required when the option has a description and the languages differ"),
      }),
    )
    .min(1)
    .describe("the options, each with its key, its label, an optional description and their words in the owner's language"),
  recommended: z.string().describe('the key of the recommended option'),
  kind: z
    .string()
    .optional()
    .describe(`the decision kind: one of ${DECISION_KINDS.join(', ')}. With auto, the owner waits only for some kinds; a question without a kind waits`),
});
export type OwnerQuestion = z.infer<typeof ownerQuestion>;

export const actorShapes = {
  spec_context: {},
  note_read: { actor },
  set_section: { section, body },
  section_line: { section, text: line },
  note_log: { line },
  summary_section: { section, body },
  ask_owner: { questions: z.array(ownerQuestion).min(1) },
  stop: {
    name: z.enum(NAMED_STOPS),
    line,
    entry: z.string().optional().describe('with postmortem-actions only: the whole post-mortem entry, its action lines included'),
  },
  knowledge: { words: z.string().describe('the words to search the knowledge pages for') },
  knowledge_topics: {},
  knowledge_write: { page: z.string().describe('the whole knowledge page, frontmatter included') },
  final_review: { body },
  write_hand_off: { text: z.string().describe('the hand-off: the key findings, the decisions, the open items and the next step, with #### for its parts') },
  vault_page_read: { path: z.string().describe('a vault path under Tickets/ or Knowledge/, such as Knowledge/Tickets/AG-3.md') },
  spec_align: {},
} satisfies Record<string, z.ZodRawShape>;

export const sessionShapes = {
  spec_new: {
    title: z.string(),
    id: z.string().optional(),
    brief: z.string().optional(),
    work: z.string().optional(),
    worktree: z.boolean().optional(),
    auto: z.boolean().optional(),
    kind: z.enum(SPEC_KINDS).optional(),
    issue: z.number().int().positive().optional(),
  },
  board_init: {},
  board_sync: {},
  board_show: {},
  spec_status: { spec: specId, history: z.boolean().optional() },
  spec_context: { spec: specId },
  note_read: { spec: specId, actor },
  set_section: { spec: specId, actor, section, body },
  section_line: { spec: specId, actor, section, text: line },
  note_log: { spec: specId, actor, line },
  summary_section: { spec: specId, section, body },
  knowledge: { words: z.string() },
  knowledge_topics: {},
} satisfies Record<string, z.ZodRawShape>;

export type ActorOperationName = keyof typeof actorShapes;
export type SessionOperationName = keyof typeof sessionShapes;
export type ArgsOf<Shape extends z.ZodRawShape> = z.infer<z.ZodObject<Shape>>;
