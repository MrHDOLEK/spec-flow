import type { PlanNode } from '../planning/index.ts';
import type { Evolve } from '../reducers/index.ts';
import type { AnswerPolicy, Guard, HumanFloor, PermissionMode, ToolCallRule } from '../rules/index.ts';
import type { StateCodec } from '../storage/index.ts';
import type { ActionAttachment, CallFacts } from '../values/index.ts';

export type StateStorage<State> = {
  readonly table: string;
  readonly initial: State;
  readonly evolve: Evolve<State>;
  readonly codec: StateCodec<State>;
};

export type ProcessDefinition<Subject, Place, Traits> = {
  readonly name: string;
  readonly state: StateStorage<unknown>;
  readonly steps: readonly PlanNode[];
  readonly guards: readonly Guard<Subject, Place>[];
  readonly rules: readonly ToolCallRule<CallFacts>[];
  readonly permissions: readonly PermissionMode[];
  readonly answers: readonly AnswerPolicy<Place, Traits>[];
  readonly floor: HumanFloor<Place> | undefined;
  readonly actions: readonly ActionAttachment[];
};

export interface ProcessComposer<Subject, Place, Traits> {
  state<State>(storage: StateStorage<State>): ProcessComposer<Subject, Place, Traits>;
  step(node: PlanNode): ProcessComposer<Subject, Place, Traits>;
  guard(...guards: readonly Guard<Subject, Place>[]): ProcessComposer<Subject, Place, Traits>;
  rules(...rules: readonly ToolCallRule<CallFacts>[]): ProcessComposer<Subject, Place, Traits>;
  permissions(...modes: readonly PermissionMode[]): ProcessComposer<Subject, Place, Traits>;
  answers(...policies: readonly AnswerPolicy<Place, Traits>[]): ProcessComposer<Subject, Place, Traits>;
  floor(floor: HumanFloor<Place>): ProcessComposer<Subject, Place, Traits>;
  after(...actions: readonly ActionAttachment[]): ProcessComposer<Subject, Place, Traits>;
  compose(): ProcessDefinition<Subject, Place, Traits>;
}
