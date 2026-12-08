import type { Describable } from '../descriptions/index.ts';
import type { ContextPart, ContextTraits, PartOptions, PlaceFacts } from '../values/index.ts';

export interface StepContextSource extends Describable {
  readonly key: string;
  readonly traits: ContextTraits;
  read(options: PartOptions, place: PlaceFacts): Promise<readonly ContextPart[]>;
}
