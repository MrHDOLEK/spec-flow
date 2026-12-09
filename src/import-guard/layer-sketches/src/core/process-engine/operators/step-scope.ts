import type { Clock } from '../../../lib/clock/index.ts';
import type { Documents } from '../io/index.ts';
import type { AnswerPolicy, PermissionMode } from '../rules/index.ts';
import type { AgentStepSettings, ExecutionEvent, ExecutionPlaceFacts, HumanRequest, HumanRequestDraft, TurnEnd } from '../values/index.ts';

export interface HumanRequests {
  open(draft: HumanRequestDraft): Promise<HumanRequest>;
  answer(requestId: string): Promise<string>;
}

export interface TurnLauncher {
  launch<Place>(step: AgentStepSettings, scope: StepScope<Place>, signal: AbortSignal): Promise<TurnEnd>;
}

export type StepScope<Place> = {
  readonly apply: (event: ExecutionEvent) => Promise<void>;
  readonly place: Place;
  readonly at: ExecutionPlaceFacts;
  readonly documents: Documents;
  readonly requests: HumanRequests;
  readonly turns: TurnLauncher;
  readonly policy: AnswerPolicy<Place, unknown>;
  readonly mode: PermissionMode;
  readonly clock: Clock;
};
