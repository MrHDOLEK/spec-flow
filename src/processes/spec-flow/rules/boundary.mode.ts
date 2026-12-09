import type { PermissionMode } from '#engine/rules';
import { BOUNDARY_AS_ROOT } from '../values/index.ts';
import { ROOT_UID } from './sandbox-kind-refusal.ts';

export const boundaryMode: PermissionMode = {
  name: 'boundary',
  rank: 3,
  launch: 'unchecked',
  userLayerOnly: true,
  narrow: (_call, verdict) => (verdict.kind === 'ask' && verdict.source === 'unlisted' ? { kind: 'defer' } : verdict),
  refusal: (machine) => (machine.uid === ROOT_UID ? BOUNDARY_AS_ROOT : undefined),
  describe: () => ({ title: 'boundary', lines: ['the rules alone hold the calls; a call that no rule decides goes through'], parts: [] }),
};
