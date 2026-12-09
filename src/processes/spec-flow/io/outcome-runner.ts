import type { AgentRunner, RunnerAbilities, TurnHost, TurnRequest } from '../../../core/process-engine/io/index.ts';
import { type ActorOutcome, reportedEnd, type TurnLaunch } from '../values/index.ts';

export type OutcomeTurn = (request: TurnRequest, host: TurnHost, signal: AbortSignal) => Promise<ActorOutcome>;

const OUTCOME_ABILITIES: RunnerAbilities = {
  holdsEndUntilRecorded: false,
  rewritesToolInput: false,
  resumesSessions: true,
  writesFiles: true,
  judgesCalls: true,
  loadsSkills: true,
};

export function outcomeRunner(launch: Pick<TurnLaunch<unknown>, 'ended'>, turn: OutcomeTurn): AgentRunner {
  return {
    abilities: OUTCOME_ABILITIES,
    start: async (request, host, signal) => reportedEnd(launch, await turn(request, host, signal)),
  };
}
