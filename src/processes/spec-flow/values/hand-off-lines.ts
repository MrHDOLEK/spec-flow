export const HAND_OFF_WRITTEN = 'hand-off written';
export const HAND_OFF_MISSING = 'hand-off missing';
export const CRITIC_RESTARTED = 'critic restarted: context-limit';

export function handOffHeading(name: string): string {
  return `### Hand-off: ${name}`;
}
