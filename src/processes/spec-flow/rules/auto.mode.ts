import type { PermissionMode } from '../../../core/process-engine/rules/index.ts';

export const autoMode: PermissionMode = {
  name: 'auto',
  rank: 2,
  launch: 'judged',
  userLayerOnly: false,
  narrow: (call, verdict) => (verdict.kind === 'ask' && verdict.source === 'unlisted' && call.moment === 'before-call' ? { kind: 'defer' } : verdict),
  refusal: () => undefined,
  describe: () => ({ title: 'auto', lines: ['the runner judges a call that no rule decides, before the call'], parts: [] }),
};
