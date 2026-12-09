import type { HumanChannel, TurnHost } from '#engine/io';
import type { AskedQuestion, AskHumanResult, CallVerdict, ChosenAnswer, DeepReadonly, StateEvent } from '#engine/values';
import { sessionKept } from '../reducers/index.ts';
import { type CodingState, type CodingStep, NO_HAND_OFF, NO_STOPS, NOBODY_PRESENT } from '../values/index.ts';

export type CodingRecord = {
  readonly state: DeepReadonly<CodingState>;
  apply(event: StateEvent<CodingState>): void;
  save(): Promise<void>;
};

const DEFER: CallVerdict = { kind: 'defer' };

async function humanAnswers(human: HumanChannel, questions: readonly AskedQuestion[], asker: CodingStep, signal: AbortSignal): Promise<AskHumanResult> {
  if (!human.present) return { kind: 'away', ids: questions.map((question) => question.id), reply: NOBODY_PRESENT };
  const answers: ChosenAnswer[] = [];
  for (const question of questions) {
    answers.push(await human.choose({ id: question.id, text: question.humanText ?? question.id, options: question.options, recommended: question.recommended }, signal, asker));
  }
  return { kind: 'answered', answers };
}

export function codingTurnHost(record: CodingRecord, step: CodingStep, human: HumanChannel, signal: AbortSignal): TurnHost {
  return {
    sessionStarted: (session) => record.apply(sessionKept(step, session)),
    appendClaimed: async () => {},
    askHuman: (questions) => humanAnswers(human, questions, step, signal),
    decideCall: async () => DEFER,
    stopRequested: async () => NO_STOPS,
    handOff: async () => NO_HAND_OFF,
  };
}
