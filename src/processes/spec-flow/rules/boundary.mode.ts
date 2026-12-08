import type { PermissionMode } from '../../../core/process-engine/rules/index.ts';
import { BOUNDARY_AS_ROOT } from '../values/index.ts';

const ROOT_UID = 0;

export const boundaryMode: PermissionMode = {
  name: 'boundary',
  rank: 3,
  launch: 'unchecked',
  userLayerOnly: true,
  narrow: (_call, verdict) => (verdict.kind === 'ask' && verdict.source === 'unlisted' ? { kind: 'defer' } : verdict),
  refusal: (machine) => (machine.uid === ROOT_UID ? BOUNDARY_AS_ROOT : undefined),
  describe: () => ({ title: 'boundary', lines: ['the rules alone hold the calls; a call that no rule decides goes through'], parts: [] }),
};
