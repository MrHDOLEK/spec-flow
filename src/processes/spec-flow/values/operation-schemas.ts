import { z } from 'zod';
import { type AskedQuestion, DECISION_KINDS } from '#engine/values';
import { ACTORS } from './actor-names.ts';
import { HAND_OFF_TEXT_DESCRIPTION, HAND_OFF_TOOL_DESCRIPTION } from './hand-off-texts.ts';
import { NAMED_STOPS } from './named-stops.ts';
import { specIdSchema } from './spec-id-form.ts';
import { withEngineKeys } from './stored-key-names.ts';
import { SPEC_KINDS } from './spec-opening-texts.ts';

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
    .optional()
    .describe(
      "the options, each with its key, its label, an optional description and their words in the owner's language. Leave them out, and recommended too, for a discovery question: the owner answers it in words. Only the analyst asks one, before it logs work written",
    ),
  recommended: z.string().optional().describe('the key of the recommended option. Required when the question has options'),
  kind: z
    .string()
    .optional()
    .describe(`the decision kind: one of ${DECISION_KINDS.join(', ')}. With auto, the owner waits only for some kinds; a question without a kind waits`),
});
export type OwnerQuestion = z.infer<typeof ownerQuestion>;

export function askedQuestions(questions: readonly OwnerQuestion[]): AskedQuestion[] {
  return questions.map((question) => withEngineKeys({ ...question, options: question.options ?? [] }) as AskedQuestion);
}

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
  write_hand_off: { text: z.string().describe(HAND_OFF_TEXT_DESCRIPTION) },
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
} satisfies Record<string, z.ZodRawShape>;

export type ActorOperationName = keyof typeof actorShapes;
export type SessionOperationName = keyof typeof sessionShapes;
export type ArgsOf<Shape extends z.ZodRawShape> = z.infer<z.ZodObject<Shape>>;

export const ACTOR_OPERATION_DESCRIPTIONS: Readonly<Record<ActorOperationName, string>> = {
  spec_context: 'The spec, its ticket folder, its step and status, the branch, the worktree and the project hook.',
  note_read: 'Read any actor note of this spec.',
  set_section: 'Replace one section of your own note: Work, Clarify, Critique or Feedback.',
  section_line: 'Add one dated line at the end of a section of your own note.',
  note_log: "Add one dated line to your own note's ## Log.",
  summary_section: "Replace a section of the owner's summary that you own.",
  ask_owner:
    'Ask the owner the questions already written in your ## Clarify, and wait for the answers. A question with options names its recommended option. A discovery question has neither, and the owner answers it in words: only the analyst asks one, before it logs work written, at most 10 per spec.',
  stop: 'End your step at a named stop, with one line that says why.',
  knowledge: 'Search the knowledge pages of closed tickets.',
  knowledge_topics: 'The names of the knowledge topics.',
  knowledge_write: 'Write the knowledge page of this ticket at close, with its topic and repository notes.',
  final_review: "Write the summary's Final review when the run's answer policy has one, and wait on the owner.",
  write_hand_off: HAND_OFF_TOOL_DESCRIPTION,
  vault_page_read: "Read one vault page under Tickets/ or Knowledge/, such as another ticket's note.",
  spec_align: "Pad the columns of the spec's tables. Call it after you edit a table in the spec.",
};

export const SESSION_OPERATION_DESCRIPTIONS: Readonly<Record<SessionOperationName, string>> = {
  spec_new: 'Open a spec with mode run: the spec file, its ticket folder and its card in Backlog. work goes into the analyst note.',
  board_init: 'Scaffold the board with its seven columns, never over a board with cards.',
  board_sync: "Rebuild this repository's cards on the board from its spec files.",
  board_show: 'The board as it stands.',
  spec_status: "The run's status of a spec, or with history every log line of its notes.",
  spec_context: 'The spec, its ticket folder, its step and status, the branch, the worktree and the project hook.',
  note_read: 'Read one actor note of a spec.',
  set_section: "Replace one section of an actor's note: Work, Clarify, Critique or Feedback.",
  section_line: "Add one dated line at the end of a section of an actor's note.",
  note_log: "Add one dated line to an actor's note ## Log.",
  summary_section: "Replace a section of the owner's summary: Why, What, How or Decisions.",
};
