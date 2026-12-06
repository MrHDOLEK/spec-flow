import type { ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from '../flow-contracts/owner-questions.ts';
import type { TranscriptEvent } from '../flow-contracts/run-view.ts';

export type { ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from '../flow-contracts/owner-questions.ts';

export interface OwnerTerminal {
  readonly present: boolean;
  readonly questionMinutes?: number;
  choose(question: ShownQuestion, signal: AbortSignal, owner?: string): Promise<ChosenAnswer>;
  allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal, owner?: string): Promise<PermissionAnswer>;
  close(): void;
  listen?(idle: (line: string) => void): void;
  print?(line: string): void;
  transcript?(event: TranscriptEvent): void;
  hold?(): void;
  release?(): void;
}

export type PromptOwner = { owner: string; sessionId: string };

export type QueuedPrompt =
  | (PromptOwner & { kind: 'question'; questions: ShownQuestion[] })
  | (PromptOwner & { kind: 'permission'; permission: ShownPermission });

export type AwayReason = 'timeout' | 'hangup' | 'no-terminal' | 'suspended';

export type QuestionsOutcome = { kind: 'answered'; answers: ChosenAnswer[] } | { kind: 'away'; reason: AwayReason };

export type PermissionOutcome = { kind: PermissionAnswer } | { kind: 'away'; reason: AwayReason };

export type QueueSuspension = { stop: 'clarify' | 'permission-prompt'; head: QueuedPrompt; queued: QueuedPrompt[] };

export type PromptQueueOptions = {
  terminal: OwnerTerminal;
  permissionMinutes: number;
  onWait?: (prompt: QueuedPrompt) => void;
  onAnswer?: (prompt: QueuedPrompt) => void;
  onShow?: (prompt: QueuedPrompt) => void;
  onHide?: (prompt: QueuedPrompt) => void;
};

type Entry = {
  prompt: QueuedPrompt;
  settle: (outcome: QuestionsOutcome | PermissionOutcome) => void;
};

const MINUTE = 60_000;

export class PromptQueue {
  readonly #options: PromptQueueOptions;
  readonly #entries: Entry[] = [];
  #running = false;
  #ended: { reason: AwayReason } | undefined;
  #suspension: QueueSuspension | undefined;
  #headAbort: AbortController | undefined;

  constructor(options: PromptQueueOptions) {
    this.#options = options;
  }

  get permissionMinutes(): number {
    return this.#options.permissionMinutes;
  }

  pending(): QueuedPrompt[] {
    return this.#entries.map((entry) => entry.prompt);
  }

  suspension(): QueueSuspension | undefined {
    return this.#suspension;
  }

  askQuestions(owner: PromptOwner, questions: ShownQuestion[]): Promise<QuestionsOutcome> {
    return this.#enqueue({ ...owner, kind: 'question', questions }) as Promise<QuestionsOutcome>;
  }

  askPermission(owner: PromptOwner, permission: ShownPermission): Promise<PermissionOutcome> {
    return this.#enqueue({ ...owner, kind: 'permission', permission }) as Promise<PermissionOutcome>;
  }

  hangup(): QueueSuspension | undefined {
    if (this.#ended) return this.#suspension;
    this.#options.terminal.close();
    this.#endAll('hangup');
    return this.#suspension;
  }

  #enqueue(prompt: QueuedPrompt): Promise<QuestionsOutcome | PermissionOutcome> {
    if (this.#ended) return Promise.resolve({ kind: 'away', reason: this.#ended.reason });
    return new Promise((settle) => {
      this.#entries.push({ prompt, settle });
      this.#options.onWait?.(prompt);
      if (!this.#options.terminal.present) {
        this.#endAll('no-terminal');
        return;
      }
      void this.#drain();
    });
  }

  async #drain(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      while (!this.#ended && this.#entries.length > 0) {
        const head = this.#entries[0];
        if (!head) break;
        const outcome = await this.#show(head.prompt);
        if (this.#ended) break;
        this.#entries.shift();
        this.#options.onAnswer?.(head.prompt);
        head.settle(outcome);
      }
    } finally {
      this.#running = false;
    }
  }

  async #show(prompt: QueuedPrompt): Promise<QuestionsOutcome | PermissionOutcome> {
    const abort = new AbortController();
    this.#headAbort = abort;
    this.#options.terminal.hold?.();
    this.#options.onShow?.(prompt);
    const { terminal, permissionMinutes } = this.#options;
    const wait = prompt.kind === 'question' ? terminal.questionMinutes : permissionMinutes;
    const timer =
      wait === undefined
        ? undefined
        : setTimeout(() => {
            abort.abort();
            this.#endAll('timeout');
          }, wait * MINUTE);
    try {
      if (prompt.kind === 'question') {
        const answers: ChosenAnswer[] = [];
        for (const question of prompt.questions) {
          answers.push(await terminal.choose(question, abort.signal, prompt.owner));
        }
        return { kind: 'answered', answers };
      }
      const answer = await terminal.allowOrDeny(prompt.permission, permissionMinutes, abort.signal, prompt.owner);
      return { kind: answer };
    } catch {
      return { kind: 'away', reason: this.#ended?.reason ?? 'hangup' };
    } finally {
      clearTimeout(timer);
      this.#headAbort = undefined;
      this.#options.onHide?.(prompt);
      this.#options.terminal.release?.();
    }
  }

  #endAll(reason: AwayReason): void {
    if (this.#ended) return;
    this.#ended = { reason };
    this.#headAbort?.abort();
    const [head, ...queued] = this.#entries.map((entry) => entry.prompt);
    if (head) {
      this.#suspension = {
        stop: head.kind === 'question' ? 'clarify' : 'permission-prompt',
        head,
        queued,
      };
    }
    const entries = this.#entries.splice(0);
    for (const entry of entries) entry.settle({ kind: 'away', reason });
  }
}
