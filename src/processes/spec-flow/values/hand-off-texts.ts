import { type TurnRole, type AskedQuestion, type ContextLimitEnd, type DecisionKind, WRITE_HAND_OFF } from '../../../core/process-engine/values/index.ts';
import { FLOW_SERVER_NAME } from './flow-server-name.ts';
import { CRITIC_RESTARTED, HAND_OFF_MISSING, HAND_OFF_WRITTEN, handOffHeading } from './hand-off-lines.ts';

export const HAND_OFF_QUESTION_ID = 'context-hand-off';
const HAND_OFF_KIND: DecisionKind = 'context-hand-off';

export type HandOffQuestion = AskedQuestion & { text: string; kind: DecisionKind };

export const HAND_OFF_TOOLS: ReadonlySet<string> = new Set([WRITE_HAND_OFF, `mcp__${FLOW_SERVER_NAME}__${WRITE_HAND_OFF}`]);

export function handOffName(step: { role: TurnRole; owner: string }): string | undefined {
  return step.role === 'critic' ? undefined : step.owner;
}

export function handOffWrittenLine(name: string): string {
  return `${HAND_OFF_WRITTEN}: ${name}`;
}

export function handOffMissingLine(name: string): string {
  return `${HAND_OFF_MISSING}: ${name}`;
}

export const WORK_SECTION = 'Work';
export const CLARIFY_SECTION = 'Clarify';
export const FEEDBACK_SECTION = 'Feedback';

export const HAND_OFF_FORM = { section: WORK_SECTION, heading: handOffHeading, writtenLine: handOffWrittenLine } as const;

export const HAND_OFF_TOOL_DESCRIPTION = `At the context limit: write your hand-off into ## ${WORK_SECTION} of your note, under ### Hand-off: <your name>. A fresh session goes on from it.`;
export const HAND_OFF_TEXT_DESCRIPTION = 'the hand-off: the key findings, the decisions, the open items and the next step, with #### for its parts';

export const FRESH_SESSION_OPENING =
  'A fresh session after the context limit. Go on with your step from these parts of your note. Read more of it with note_read only where they are not enough.';
export const FRESH_SESSION_WITHOUT_HAND_OFF = `No hand-off was written. Go on from the latest entry of your ## ${WORK_SECTION}.`;

export function latestWorkPart(entry: string): string {
  return `The latest entry of your ## ${WORK_SECTION}:\n\n${entry}`;
}

export function answeredQuestionsPart(answers: string): string {
  return `The answered questions of your ## ${CLARIFY_SECTION}:\n\n${answers}`;
}

export function contextLimitLine(end: ContextLimitEnd): string | undefined {
  if (end.kind === 'restart') return CRITIC_RESTARTED;
  if (end.kind === 'hand-off' && !end.written) return handOffMissingLine(end.name);
  return undefined;
}

export function handOffQuestion(name: string, written: boolean): HandOffQuestion {
  const reached = written
    ? `${name} reached the context limit and wrote its hand-off.`
    : `${name} reached the context limit and wrote no hand-off.`;
  return {
    id: HAND_OFF_QUESTION_ID,
    kind: HAND_OFF_KIND,
    text: `${reached} Start a fresh session, or go on in the same session?`,
    options: [
      { key: 'fresh', label: written ? 'a fresh session from the hand-off' : 'a fresh session from the latest entry of the note' },
      { key: 'go-on', label: 'go on in the same session, up to 95 % of the window' },
    ],
    recommended: 'fresh',
  };
}
