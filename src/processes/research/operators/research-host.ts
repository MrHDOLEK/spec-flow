import type { HumanChannel, TurnHost } from '#engine/io';
import type { PermissionMode, ToolCallRule } from '#engine/rules';
import type { AskedQuestion, AskHumanResult, CallFacts, ChosenAnswer } from '#engine/values';
import { researchHostVerdict } from '../rules/index.ts';
import { HUMAN_AWAY, NO_HAND_OFF, STOP_KEPT } from '../values/index.ts';
import type { ResearchRecord } from './research-record.ts';

export type ResearchHostParts = {
  readonly record: ResearchRecord;
  readonly rules: readonly ToolCallRule<CallFacts>[];
  readonly mode: PermissionMode;
  readonly cwd: string;
  readonly human: HumanChannel;
  readonly signal: AbortSignal;
};

async function humanAnswers(parts: ResearchHostParts, questions: readonly AskedQuestion[], asker: string): Promise<AskHumanResult> {
  const ids = questions.map((question) => question.id);
  if (!parts.human.present) return { kind: 'away', ids, reply: HUMAN_AWAY };
  const answers: ChosenAnswer[] = [];
  for (const question of questions) {
    const shown = { id: question.id, text: question.humanText ?? question.id, options: question.options, recommended: question.recommended };
    answers.push(await parts.human.choose(shown, parts.signal, asker));
  }
  return { kind: 'answered', answers };
}

export function researchHost(parts: ResearchHostParts, step: string): TurnHost {
  const { record } = parts;
  return {
    sessionStarted: (session) => record.apply({ kind: 'entry-set', field: 'sessions', key: step, entry: session }),
    appendClaimed: async (_document, line) => {
      record.apply({ kind: 'element-added', field: 'marks', element: line });
      await record.save();
    },
    askHuman: (questions) => humanAnswers(parts, questions, step),
    decideCall: async (call) => researchHostVerdict(parts.rules, parts.mode, call, { cwd: parts.cwd }),
    stopRequested: async (stop) => {
      record.apply({ kind: 'element-added', field: 'stops', element: stop });
      await record.save();
      return STOP_KEPT;
    },
    handOff: async () => NO_HAND_OFF,
  };
}
