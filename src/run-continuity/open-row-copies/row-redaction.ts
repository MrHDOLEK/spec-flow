export const REDACTED_TEXT = '<redacted text>';
export const NOTES_FOLDER_MARK = '<notes folder>';
export const WORKTREE_MARK = '<worktree>';
export const VAULT_NAME_MARK = '<vault name>';
export const STAND_IN_SESSION_PREFIX = '00000000-0000-4000-8000-';

export type StoredRow = { run_id: string; spec_id: string; status: string; pid: number; data: string; updated_at: number };

export type RowCopy = Omit<StoredRow, 'data'> & { data: Record<string, unknown> };

export const STORED_NAME_KEYS: ReadonlySet<string> = new Set([
  'runId',
  'specId',
  'status',
  'actor',
  'step',
  'stop',
  'kind',
  'owner',
  'noteActor',
  'note',
  'role',
  'tool',
  'inputHash',
  'checkedAt',
  'postmortem',
  'notesBackend',
  'mastraRunId',
  'openQuestions',
  'id',
  'recommended',
]);

export const PLACE_MARKS: Readonly<Record<string, string>> = {
  notesFolder: NOTES_FOLDER_MARK,
  worktree: WORKTREE_MARK,
  vaultName: VAULT_NAME_MARK,
};

export const SESSION_KEY = 'sessionId';

class StandInSessions {
  readonly #byOriginal = new Map<string, string>();

  of(original: string): string {
    if (original === '') return original;
    const known = this.#byOriginal.get(original);
    if (known !== undefined) return known;
    const made = `${STAND_IN_SESSION_PREFIX}${String(this.#byOriginal.size + 1).padStart(12, '0')}`;
    this.#byOriginal.set(original, made);
    return made;
  }
}

function redactedText(key: string, text: string, sessions: StandInSessions): string {
  if (key === SESSION_KEY) return sessions.of(text);
  const place = PLACE_MARKS[key];
  if (place !== undefined) return place;
  return STORED_NAME_KEYS.has(key) ? text : REDACTED_TEXT;
}

function redactedValue(key: string, value: unknown, sessions: StandInSessions): unknown {
  if (typeof value === 'string') return redactedText(key, value, sessions);
  if (Array.isArray(value)) return value.map((item) => redactedValue(key, item, sessions));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([inner, item]) => [inner, redactedValue(inner, item, sessions)]));
  }
  return value;
}

export function redactedRow(row: StoredRow): RowCopy {
  const data = redactedValue('', JSON.parse(row.data), new StandInSessions()) as Record<string, unknown>;
  return { run_id: row.run_id, spec_id: row.spec_id, status: row.status, pid: row.pid, updated_at: row.updated_at, data };
}

export function namesIn(text: string, names: readonly string[]): string[] {
  const lowered = text.toLowerCase();
  return names.filter((name) => name !== '' && lowered.includes(name.toLowerCase()));
}
