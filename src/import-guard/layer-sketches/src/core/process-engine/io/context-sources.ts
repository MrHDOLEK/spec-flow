import type { Describable } from '../descriptions/index.ts';
import type { AgentStepSettings, ContextPart, ExecutionPlaceFacts } from '../values/index.ts';

export interface ContextSource<Place> extends Describable {
  readonly name: string;
  read(step: AgentStepSettings, at: ExecutionPlaceFacts, place: Place): Promise<readonly ContextPart[]>;
}
