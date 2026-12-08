import { createClient, type Client } from '@libsql/client';
import type { AskedQuestion } from '../../owner-prompts/ask-owner.ts';
import type { NotesBackendKind } from '../../core/process-engine/io/index.ts';
import type { NamedStop } from '../../run-stops/named-stops.ts';
import { pidAlive } from '../../lib/folder-lock/index.ts';
import type { RunStatus } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';

export type { RunStatus } from '../../core/process-engine/values/index.ts';

export type PendingPrompt =
  | { kind: 'question'; owner: string; noteActor: string; sessionId: string; questions: AskedQuestion[] }
  | {
      kind: 'permission';
      owner: string;
      noteActor: string;
      sessionId: string;
      tool: string;
      inputHash: string;
      title: string;
      detail: string;
    }
  | { kind: 'words'; owner: string; noteActor: string; sessionId: string };

export type SessionRecord = { sessionId: string; worktree?: string; role: string; noteActor: string; done?: boolean };

export type WrittenLine = { note: string; line: string };

export type RunSnapshot = {
  runId: string;
  specId: string;
  status: RunStatus;
  pid: number;
  actor: string;
  step: string;
  stop?: NamedStop;
  stopDetail?: string;
  openQuestions: string[];
  queue: PendingPrompt[];
  sessions: Record<string, SessionRecord>;
  writtenLines: WrittenLine[];
  checkedAt: string;
  checkedCounts: Record<string, number>;
  auto: boolean;
  autonomy?: string;
  findings: Record<string, string>;
  postmortem: 'none' | 'entry' | 'ended' | 'done';
  postmortemEntry?: string;
  slicesJoined?: boolean;
  mastraRunId?: string;
  notesBackend?: NotesBackendKind;
  notesFolder?: string;
  vaultName?: string;
};

export function newRunId(specId: string): string {
  return `${specId}-${Date.now().toString(36)}-${process.pid}`;
}

export function newSnapshot(specId: string, auto: boolean, runId: string = newRunId(specId)): RunSnapshot {
  return {
    runId,
    specId,
    status: 'running',
    pid: process.pid,
    actor: '',
    step: '',
    openQuestions: [],
    queue: [],
    sessions: {},
    writtenLines: [],
    checkedAt: new Date().toISOString(),
    checkedCounts: {},
    auto,
    findings: {},
    postmortem: 'none',
  };
}

export interface RunStore {
  latest(specId: string): Promise<RunSnapshot | undefined>;
  put(snapshot: RunSnapshot): Promise<void>;
  bySpec(): Promise<RunSnapshot[]>;
}

class LiveRuns {
  readonly #byLock = new Map<string, string>();

  holds(lock: string): boolean {
    return this.#byLock.has(lock);
  }

  has(runId: string): boolean {
    return [...this.#byLock.values()].includes(runId);
  }

  add(lock: string, runId: string): void {
    this.#byLock.set(lock, runId);
  }

  remove(lock: string, runId: string): void {
    if (this.#byLock.get(lock) === runId) this.#byLock.delete(lock);
  }
}

export const LIVE_RUNS = new LiveRuns();

export function readStatus(snapshot: RunSnapshot): RunStatus {
  if (snapshot.status !== 'running') return snapshot.status;
  if (snapshot.pid === process.pid) return LIVE_RUNS.has(snapshot.runId) ? 'running' : 'interrupted';
  return pidAlive(snapshot.pid) ? 'running' : 'interrupted';
}

export function statusLine(snapshot: RunSnapshot): string {
  const status = snapshot.pid === process.pid ? snapshot.status : readStatus(snapshot);
  const place = [snapshot.actor && `actor ${snapshot.actor}`, snapshot.step && `step ${snapshot.step}`].filter(Boolean).join(', ');
  const stop = snapshot.stop ? `, stop ${snapshot.stop}: ${snapshot.stopDetail ?? ''}` : '';
  const questions = snapshot.openQuestions.length > 0 ? `, open questions ${snapshot.openQuestions.join(' ')}` : '';
  return `${snapshot.specId} ${status}${place ? `, ${place}` : ''}${stop}${questions} (run ${snapshot.runId}, pid ${snapshot.pid})`;
}

export function holdsSpec(snapshot: RunSnapshot | undefined): boolean {
  if (!snapshot) return false;
  const status = readStatus(snapshot);
  return status !== 'success' && status !== 'ended';
}

export class MemoryRunStore implements RunStore {
  readonly #snapshots = new Map<string, RunSnapshot>();

  async latest(specId: string): Promise<RunSnapshot | undefined> {
    const found = [...this.#snapshots.values()].filter((snapshot) => snapshot.specId === specId);
    const last = found.at(-1);
    return last ? structuredClone(last) : undefined;
  }

  async put(snapshot: RunSnapshot): Promise<void> {
    this.#snapshots.delete(snapshot.runId);
    this.#snapshots.set(snapshot.runId, structuredClone(snapshot));
  }

  async bySpec(): Promise<RunSnapshot[]> {
    return [...this.#snapshots.values()].map((snapshot) => structuredClone(snapshot));
  }
}

const CREATE = `CREATE TABLE IF NOT EXISTS spec_run_snapshots (
  run_id TEXT PRIMARY KEY,
  spec_id TEXT NOT NULL,
  status TEXT NOT NULL,
  pid INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`;

function withRedactedPermissions(snapshot: RunSnapshot, redactor: Redactor | undefined): RunSnapshot {
  if (redactor === undefined) return snapshot;
  const queue = snapshot.queue.map((prompt) =>
    prompt.kind === 'permission' ? { ...prompt, title: redactor.redact(prompt.title), detail: redactor.redact(prompt.detail) } : prompt,
  );
  const redacted: RunSnapshot = { ...snapshot, queue };
  if (snapshot.stopDetail !== undefined) redacted.stopDetail = redactor.redact(snapshot.stopDetail);
  return redacted;
}

export class LibsqlRunStore implements RunStore {
  readonly #client: Client;
  readonly #redactor: Redactor | undefined;
  #ready: Promise<void> | undefined;

  constructor(url: string, redactor?: Redactor) {
    this.#client = createClient({ url });
    this.#redactor = redactor;
  }

  async #init(): Promise<void> {
    this.#ready ??= (async () => {
      await this.#client.execute('PRAGMA busy_timeout = 5000');
      await this.#client.execute(CREATE);
    })();
    await this.#ready;
  }

  async latest(specId: string): Promise<RunSnapshot | undefined> {
    await this.#init();
    const result = await this.#client.execute({
      sql: 'SELECT data FROM spec_run_snapshots WHERE spec_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1',
      args: [specId],
    });
    const data = result.rows[0]?.data;
    return typeof data === 'string' ? (JSON.parse(data) as RunSnapshot) : undefined;
  }

  async put(snapshot: RunSnapshot): Promise<void> {
    await this.#init();
    await this.#client.execute({
      sql: `INSERT INTO spec_run_snapshots (run_id, spec_id, status, pid, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, pid = excluded.pid, data = excluded.data, updated_at = excluded.updated_at`,
      args: [snapshot.runId, snapshot.specId, snapshot.status, snapshot.pid, JSON.stringify(withRedactedPermissions(snapshot, this.#redactor)), Date.now()],
    });
  }

  async bySpec(): Promise<RunSnapshot[]> {
    await this.#init();
    const result = await this.#client.execute('SELECT data FROM spec_run_snapshots ORDER BY updated_at');
    return result.rows.map((row) => JSON.parse(String(row.data)) as RunSnapshot);
  }

  close(): void {
    this.#client.close();
  }
}
