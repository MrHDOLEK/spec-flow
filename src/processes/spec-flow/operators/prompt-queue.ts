import type { HumanChannel } from '../../../core/process-engine/io/index.ts';
import { HumanRequests, type RequestsSuspension } from '../../../core/process-engine/operators/index.ts';
import type { PermissionOutcome, QuestionsOutcome, ShownPermission, ShownQuestion, WordsOutcome } from '../../../core/process-engine/values/index.ts';
import type { Clock } from '../../../lib/clock/index.ts';
import { type PromptOwner, QUEUE_STOPS, type QueuedPrompt, type QueueStop } from '../values/index.ts';

export type QueueSuspension = RequestsSuspension<QueuedPrompt, QueueStop>;

type PromptQueueOptions = {
  terminal: HumanChannel;
  clock: Clock;
  permissionMinutes: number;
  onWait?: (prompt: QueuedPrompt) => void;
  onAnswer?: (prompt: QueuedPrompt) => void;
  onShow?: (prompt: QueuedPrompt) => void;
  onHide?: (prompt: QueuedPrompt) => void;
};

export class PromptQueue {
  readonly #requests: HumanRequests<QueuedPrompt, QueueStop>;

  constructor(options: PromptQueueOptions) {
    const { terminal, clock, permissionMinutes, onWait, onAnswer, onShow, onHide } = options;
    this.#requests = new HumanRequests({
      channel: terminal,
      clock,
      permissionMinutes,
      stops: QUEUE_STOPS,
      askerOf: (prompt) => prompt.owner,
      ...(onWait ? { onWait } : {}),
      ...(onAnswer ? { onAnswer } : {}),
      ...(onShow ? { onShow } : {}),
      ...(onHide ? { onHide } : {}),
    });
  }

  get permissionMinutes(): number {
    return this.#requests.permissionMinutes;
  }

  pending(): QueuedPrompt[] {
    return this.#requests.pending();
  }

  suspension(): QueueSuspension | undefined {
    return this.#requests.suspension();
  }

  askQuestions(owner: PromptOwner, questions: ShownQuestion[]): Promise<QuestionsOutcome> {
    return this.#requests.ask({ ...owner, kind: 'question', questions }) as Promise<QuestionsOutcome>;
  }

  askPermission(owner: PromptOwner, permission: ShownPermission): Promise<PermissionOutcome> {
    return this.#requests.ask({ ...owner, kind: 'permission', permission }) as Promise<PermissionOutcome>;
  }

  askWords(owner: PromptOwner): Promise<WordsOutcome> {
    return this.#requests.ask({ ...owner, kind: 'words' }) as Promise<WordsOutcome>;
  }

  withdraw(owner: string): number {
    return this.#requests.withdraw(owner);
  }

  hangup(): QueueSuspension | undefined {
    return this.#requests.hangup();
  }
}
