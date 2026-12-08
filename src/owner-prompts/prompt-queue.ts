import type { HumanChannel, HumanControls } from '../core/process-engine/io/index.ts';
import { HumanRequests, type RequestsSuspension } from '../core/process-engine/operators/index.ts';
import type { PermissionOutcome, QuestionsOutcome, ShownPermission, ShownQuestion, WordsOutcome } from '../core/process-engine/values/index.ts';
import { SystemClock } from '../lib/clock/index.ts';

export type { ChosenAnswer, PermissionAnswer, PermissionOutcome, QuestionsOutcome, ShownPermission, ShownQuestion, WordsOutcome } from '../core/process-engine/values/index.ts';

export type OwnerTerminal = HumanChannel;

export type OwnerControls = HumanControls;

export type PromptOwner = { owner: string; sessionId: string };

export type QueuedPrompt =
  | (PromptOwner & { kind: 'question'; questions: ShownQuestion[] })
  | (PromptOwner & { kind: 'permission'; permission: ShownPermission })
  | (PromptOwner & { kind: 'words' });

export type QueueStop = 'clarify' | 'permission-prompt' | 'owner-words';

export type QueueSuspension = RequestsSuspension<QueuedPrompt, QueueStop>;

export type PromptQueueOptions = {
  terminal: OwnerTerminal;
  permissionMinutes: number;
  onWait?: (prompt: QueuedPrompt) => void;
  onAnswer?: (prompt: QueuedPrompt) => void;
  onShow?: (prompt: QueuedPrompt) => void;
  onHide?: (prompt: QueuedPrompt) => void;
};

const QUEUE_STOPS: Record<QueuedPrompt['kind'], QueueStop> = { question: 'clarify', permission: 'permission-prompt', words: 'owner-words' };

export class PromptQueue {
  readonly #requests: HumanRequests<QueuedPrompt, QueueStop>;

  constructor(options: PromptQueueOptions) {
    const { terminal, permissionMinutes, onWait, onAnswer, onShow, onHide } = options;
    this.#requests = new HumanRequests({
      channel: terminal,
      clock: new SystemClock(),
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
