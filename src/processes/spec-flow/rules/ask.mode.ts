import type { PermissionMode } from '#engine/rules';

export const askMode: PermissionMode = {
  name: 'ask',
  rank: 1,
  launch: 'ask-each',
  userLayerOnly: false,
  narrow: (_call, verdict) => verdict,
  refusal: () => undefined,
  describe: () => ({ title: 'ask', lines: ['a human answers every call that no rule decides'], parts: [] }),
};
