import type { ExecutionStorage } from '#engine/storage';
import { RESEARCH_TABLE, type ResearchExecution } from '../values/index.ts';

export const RESEARCH_STORAGE: ExecutionStorage<ResearchExecution> = {
  table: RESEARCH_TABLE,
  codec: {
    encode: (execution) => ({ id: execution.id, key: execution.key, status: execution.status, pid: execution.pid, data: JSON.stringify(execution) }),
    decode: (data) => JSON.parse(data) as ResearchExecution,
  },
};
