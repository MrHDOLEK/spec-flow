import type { LiveExecutions } from '../io/index.ts';
import { ExecutionStatus, type StatusParts } from '../runtime/index.ts';

export function liveExecutionsOver<Row>(parts: StatusParts<Row>): LiveExecutions {
  const status = new ExecutionStatus(parts);
  return { keys: () => status.live() };
}
