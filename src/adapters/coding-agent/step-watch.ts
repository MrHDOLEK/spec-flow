import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { type StreamEvent, toolCalls } from './actor-stream.ts';
import type { Suspension } from '../../run-stops/named-stops.ts';
import { localTime } from '../../lib/clock/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { compactedTokens } from '../../context-meter/context-meter.ts';

const MINUTE = 60_000;
const TOOL_CALL_CHARACTERS = 120;

export const TASK_MINUTES = 60;

const BACKGROUND_TASKS = 'background_tasks_changed';
const WITH_TASK_OPEN = ', with a background task open';

type BackgroundTask = { task_id?: unknown; ambient?: unknown };

function liveTasks(event: StreamEvent): string[] | undefined {
  if (event.type !== 'system' || event.subtype !== BACKGROUND_TASKS || !Array.isArray(event.tasks)) return undefined;
  return (event.tasks as BackgroundTask[]).filter((task) => task.ambient !== true).map((task) => String(task.task_id));
}

export class StallTimer {
  readonly #limitMs: number;
  readonly #taskLimitMs: number;
  readonly #onStall: (detail: string) => void;
  #openTasks = new Set<string>();
  readonly #clock: () => number;
  readonly #redactor: Redactor;
  #timer: NodeJS.Timeout | undefined;
  #deadline: number | undefined;
  #paused = 0;
  #lastToolCall = 'none';
  #stopped = false;

  constructor(
    minutes: number,
    onStall: (detail: string) => void,
    redactor: Redactor,
    taskMinutes: number = TASK_MINUTES,
    clock: () => number = Date.now,
  ) {
    this.#limitMs = minutes * MINUTE;
    this.#taskLimitMs = taskMinutes * MINUTE;
    this.#onStall = onStall;
    this.#clock = clock;
    this.#redactor = redactor;
  }

  left(): number | undefined {
    if (this.#deadline === undefined) return undefined;
    return Math.max(0, this.#deadline - this.#clock());
  }

  start(): void {
    this.#arm();
  }

  seen(event: StreamEvent): void {
    const tasks = liveTasks(event);
    if (tasks) this.#openTasks = new Set(tasks);
    this.touch(toolCallOf(event, this.#redactor));
  }

  touch(toolCall?: string): void {
    if (toolCall) this.#lastToolCall = toolCall;
    if (this.#paused === 0) this.#arm();
  }

  pause(): void {
    this.#paused += 1;
    this.#clear();
  }

  resume(): void {
    this.#paused = Math.max(0, this.#paused - 1);
    if (this.#paused === 0) this.#arm();
  }

  stop(): void {
    this.#stopped = true;
    this.#clear();
  }

  #clear(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#deadline = undefined;
  }

  #arm(): void {
    this.#clear();
    if (this.#stopped) return;
    const taskOpen = this.#openTasks.size > 0;
    const limit = taskOpen ? this.#taskLimitMs : this.#limitMs;
    this.#deadline = this.#clock() + limit;
    this.#timer = setTimeout(
      () => {
        this.#stopped = true;
        this.#deadline = undefined;
        this.#onStall(taskOpen ? `${this.#lastToolCall}${WITH_TASK_OPEN}` : this.#lastToolCall);
      },
      limit,
    );
  }
}

export function stalledSuspension(lastToolCall: string): Suspension {
  return { stop: 'stalled', detail: lastToolCall };
}

export function usageLimitSuspension(event: StreamEvent): Suspension | undefined {
  if (event.type !== 'rate_limit_event') return undefined;
  const info = event.rate_limit_info as { status?: string; resetsAt?: number } | undefined;
  if (info?.status !== 'rejected') return undefined;
  const resets = typeof info.resetsAt === 'number' ? localTime(new Date(info.resetsAt * 1000)) : 'unknown';
  return { stop: 'usage-limit', detail: resets };
}

export function compactedLine(event: StreamEvent): string | undefined {
  const preTokens = compactedTokens(event);
  return preTokens === undefined ? undefined : `context compacted: ${preTokens}`;
}

export function toolCallOf(event: StreamEvent, redactor: Redactor): string | undefined {
  const call = toolCalls(event)[0];
  if (!call) return undefined;
  return redactor.redact(`${call.name}: ${JSON.stringify(call.input)}`).slice(0, TOOL_CALL_CHARACTERS);
}

export type LaunchFacts = { specId: string; owner: string; runPid: number; pid: number; args: string[] };

export class LaunchLog {
  readonly #path: string;
  readonly #redactor: Redactor;
  readonly #now: () => Date;

  constructor(path: string, redactor: Redactor, now: () => Date = () => new Date()) {
    this.#path = path;
    this.#redactor = redactor;
    this.#now = now;
  }

  get path(): string {
    return this.#path;
  }

  #write(line: string): void {
    mkdirSync(dirname(this.#path), { recursive: true });
    appendFileSync(this.#path, `${this.#now().toISOString()} ${this.#redactor.redact(line)}\n`);
  }

  launched(facts: LaunchFacts, sessionId: string): void {
    this.#write(
      `launch spec=${facts.specId} actor=${facts.owner} run-pid=${facts.runPid} pid=${facts.pid} session=${sessionId} args=${facts.args.join(' ')}`,
    );
  }

  contextRead(specId: string, owner: string, origins: readonly string[]): void {
    this.#write(`context spec=${specId} actor=${owner} files=${origins.join(' ')}`);
  }

  ended(specId: string, sessionId: string, cost: number | undefined): void {
    this.#write(`end spec=${specId} session=${sessionId} cost=${cost ?? 'none'}`);
  }
}
