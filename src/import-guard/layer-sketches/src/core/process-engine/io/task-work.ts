import type { Describable } from '../descriptions/index.ts';
import type { Clock } from '../../../lib/clock/index.ts';
import type { ExecutionEvent, ExecutionPlaceFacts, TaskEnd } from '../values/index.ts';
import type { Documents } from './documents.ts';
import type { VersionHistory } from './version-history.ts';

export type TaskScope<Place> = {
  readonly apply: (event: ExecutionEvent) => Promise<void>;
  readonly place: Place;
  readonly at: ExecutionPlaceFacts;
  readonly documents: Documents;
  readonly versionHistory: VersionHistory;
  readonly clock: Clock;
};

export interface TaskWork<Place> extends Describable {
  readonly name: string;
  run(scope: TaskScope<Place>, signal: AbortSignal): Promise<TaskEnd>;
}
