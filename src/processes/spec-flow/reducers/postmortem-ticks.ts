import type { ChosenAnswer } from '../../../core/process-engine/values/index.ts';
import { type ActionOutcome, NO_TICK } from '../values/index.ts';

export type ActionTick = { action: string; outcome: ActionOutcome };

const WRITTEN_TICK = /^- \[x\] (A\d+) .*?\bwritten: (.+)$/;
const LEFT_TICK = /^- \[ \] (A\d+) .*?\bleft(?: proposed)?: (.+)$/;
const AGREED = 'yes';

function ticksOf(text: string, pattern: RegExp): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = pattern.exec(line.trim());
    if (match?.[1] && match[2]) found.set(match[1], match[2].trim());
  }
  return found;
}

export function actionTicks(answers: readonly ChosenAnswer[], returned: string): ActionTick[] {
  const written = ticksOf(returned, WRITTEN_TICK);
  const left = ticksOf(returned, LEFT_TICK);
  return answers.map((answer) => {
    const action = answer.id;
    if (answer.key !== AGREED) return { action, outcome: { refused: answer.words } };
    const file = written.get(action);
    if (file) return { action, outcome: { written: file } };
    return { action, outcome: { left: left.get(action) ?? NO_TICK } };
  });
}
