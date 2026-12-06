export const HAND_OFF_WRITTEN = 'hand-off written';
export const HAND_OFF_MISSING = 'hand-off missing';
export const CRITIC_RESTARTED = 'critic restarted: context-limit';

export type HandOffNotes = {
  locked<T>(actor: string, work: () => Promise<T>): Promise<T>;
  noteText(actor: string): Promise<string | undefined>;
  setSection(actor: string, section: 'Work', body: string): Promise<void>;
  noteLog(actor: string, line: string): Promise<void>;
};

export function handOffHeading(name: string): string {
  return `### Hand-off: ${name}`;
}
