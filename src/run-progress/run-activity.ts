import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { costText, oneLine, shortText, streamCost, streamProgress, streamToolCalls } from './progress-line.ts';

export type ActivitySession = { owner: string; role: string; noteActor: string; sessionId: string };

export type ActivityPlace = {
  head: string;
  sessions: ActivitySession[];
  stallLeft: ReadonlyMap<string, number>;
  pids: number[];
};

type OwnerActivity = { started: number; lastAt: number; lastTool?: string };

const SECOND = 1000;

export function ageText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export class RunActivity {
  readonly #now: () => Date;
  readonly #redactor: Redactor;
  readonly #owners = new Map<string, OwnerActivity>();
  readonly #childSince = new Map<number, number>();
  #cost = 0;
  #costKnown = false;

  constructor(now: () => Date, redactor: Redactor) {
    this.#now = now;
    this.#redactor = redactor;
  }

  #time(): number {
    return this.#now().getTime();
  }

  started(owner: string, pids: number[]): void {
    const now = this.#time();
    this.#owners.set(owner, { started: now, lastAt: now });
    this.#notePids(pids, now);
  }

  streamed(owner: string, event: Record<string, unknown>): string[] {
    const now = this.#time();
    const activity = this.#owners.get(owner) ?? { started: now, lastAt: now };
    this.#owners.set(owner, activity);
    activity.lastAt = now;
    const calls = streamToolCalls(event);
    const last = calls.at(-1);
    if (last !== undefined) activity.lastTool = shortText(oneLine(this.#redactor.redact(last)));
    const cost = streamCost(event);
    if (cost !== undefined) {
      this.#cost += cost;
      this.#costKnown = true;
    }
    return streamProgress(event);
  }

  lastAt(owner: string): Date | undefined {
    const activity = this.#owners.get(owner);
    return activity === undefined ? undefined : new Date(activity.lastAt);
  }

  #notePids(pids: number[], now: number): void {
    for (const pid of pids) if (!this.#childSince.has(pid)) this.#childSince.set(pid, now);
    for (const pid of [...this.#childSince.keys()]) if (!pids.includes(pid)) this.#childSince.delete(pid);
  }

  #sessionLine(session: ActivitySession, activity: OwnerActivity, place: ActivityPlace, now: number): string {
    const parts = [
      `${session.owner} (${session.role}, note ${session.noteActor}): session ${session.sessionId || 'none'}`,
      `up ${ageText(now - activity.started)}`,
      activity.lastTool ? `last tool ${activity.lastTool} ${ageText(now - activity.lastAt)} ago` : 'no tool call yet',
    ];
    const left = place.stallLeft.get(session.owner);
    if (left !== undefined) parts.push(`stall left ${ageText(left)}`);
    return parts.join(', ');
  }

  lines(place: ActivityPlace): string[] {
    const now = this.#time();
    this.#notePids(place.pids, now);
    const lines = [place.head];
    for (const session of place.sessions) {
      const activity = this.#owners.get(session.owner);
      if (activity) lines.push(this.#sessionLine(session, activity, place, now));
    }
    const children = [...this.#childSince.entries()].map(([pid, since]) => `process ${pid}, up ${ageText(now - since)}`);
    lines.push(...(children.length > 0 ? children : ['processes: none']));
    lines.push(`API-price estimate so far: ${this.#costKnown ? costText(this.#cost) : costText(undefined)}`);
    return lines;
  }
}
