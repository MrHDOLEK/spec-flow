import type { ExecutionStorage, StateCodec } from '#engine/storage';
import { CODING_TABLE, type CodingState } from '../values/index.ts';

const codingCodec: StateCodec<CodingState> = {
  encode: (state) => ({ id: state.id, key: state.key, status: state.status, pid: state.pid, data: JSON.stringify(state) }),
  decode: (data) => JSON.parse(data) as CodingState,
};

export const CODING_STORAGE: ExecutionStorage<CodingState> = { table: CODING_TABLE, codec: codingCodec };
