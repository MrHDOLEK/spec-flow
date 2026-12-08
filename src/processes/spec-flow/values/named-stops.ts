export const NAMED_STOPS = [
  'clarify',
  'reopened',
  'blocks',
  'gate-step',
  'loop-limit',
  'red-rounds',
  'agents-over-5',
  'public-push',
  'postmortem-actions',
  'permission-prompt',
  'stalled',
  'final-review',
  'close-stopped',
  'usage-limit',
  'foreign-line',
  'context-limit',
  'owner-words',
] as const;

export type NamedStop = (typeof NAMED_STOPS)[number];
