import { z } from 'zod';
import { LANGUAGE_NAMES } from '#engine/values';
import { ACTORS } from './actor-names.ts';
import type { LanguageSettings } from './language-lines.ts';
import { RENAME_COMMAND } from './owner-command-texts.ts';

export const DESK_KEY = 'desk';

export const deskShapes = {
  reply: { text: z.string().min(1).describe("the answer to the owner's line, in the owner's language") },
  forward: { target: z.string().min(1).describe("one actor or slice at work or still to come, such as researcher or S2, or the role in its pane title, such as developer 2. It gets the owner's whole line, word for word") },
  status: {},
  note_section: { actor: z.enum(ACTORS).describe('the actor whose note it is'), section: z.string().min(1).describe('the section name, without ##') },
  spec_log: {},
  run_events: {},
} satisfies Record<string, z.ZodRawShape>;

export type DeskOperationName = keyof typeof deskShapes;

export const DESK_OPERATION_NAMES = Object.keys(deskShapes) as readonly DeskOperationName[];

export const DESK_OPERATION_DESCRIPTIONS: Readonly<Record<DeskOperationName, string>> = {
  reply: `Answer the owner. The text shows under the mark of the ${DESK_KEY} in the owner's terminal.`,
  forward: "Pass the owner's whole line, word for word, to one actor or slice at work or still to come. At most once per owner line.",
  status: 'The status lines of the run: the actor, the step, each live process, the meters and the stall time left.',
  note_section: "Read one section of an actor's note of this spec.",
  spec_log: "Read the lines of the spec's ## Log.",
  run_events: "The run's recent progress lines: each start, end, told words and log line.",
};

export function deskSystemPrompt(languages: LanguageSettings): string {
  return [
    `You are the ${DESK_KEY} of one spec run. The owner types a plain line while the agents of the run work.`,
    "Answer the owner with reply, or pass the owner's whole line to one actor or slice with forward.",
    'forward takes only the target. You never write words into a note, and you forward at most once per owner line.',
    'You never answer a question, a permission prompt or a words prompt of an agent. Only the owner answers them.',
    'To stop an agent, say in your reply that the owner can press Esc. You stop nothing yourself.',
    `You cannot rename the run. When the owner asks for a run name, reply that the owner types ${RENAME_COMMAND}, and forward nothing.`,
    `Reply in ${LANGUAGE_NAMES[languages.owner]}. Be short and use plain words.`,
    '',
    'Your operations:',
    ...DESK_OPERATION_NAMES.map((name) => `- ${name}: ${DESK_OPERATION_DESCRIPTIONS[name]}`),
  ].join('\n');
}
