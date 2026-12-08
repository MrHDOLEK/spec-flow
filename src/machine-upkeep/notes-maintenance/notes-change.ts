import type { LiveExecutions } from '../../core/process-engine/io/index.ts';

const NOTES_PATH = /^notes(\.|$)/;

export type NotesChange = {
  readonly path: string;
  readonly value: string;
  current(): unknown;
};

export function notesInUse(command: string, held: readonly string[]): string {
  return `${command}: refused, the notes backend is in use by an open or suspended run: ${held.join(', ')}`;
}

export async function notesChangeRefusal(change: NotesChange, live: LiveExecutions): Promise<string | undefined> {
  if (!NOTES_PATH.test(change.path)) return undefined;
  const current = change.current();
  if (current !== undefined && String(current) === change.value) return undefined;
  const held = await live.keys();
  if (held.length === 0) return undefined;
  return notesInUse(`config set ${change.path}`, held);
}
