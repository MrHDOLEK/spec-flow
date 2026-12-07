import type { Describable } from '../descriptions/index.ts';
import type { ActionReport, ExecutionEndFacts, ExecutionPlaceFacts } from '../values/index.ts';
import type { Documents } from './documents.ts';

export interface PostRunAction extends Describable {
  readonly name: string;
  readonly when: 'ended' | 'any-end';
  after(end: ExecutionEndFacts, at: ExecutionPlaceFacts, documents: Documents): Promise<ActionReport>;
  undo(report: ActionReport, at: ExecutionPlaceFacts): Promise<void>;
}
