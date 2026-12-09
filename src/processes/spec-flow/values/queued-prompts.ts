import type { ShownPermission, ShownQuestion } from '#engine/values';

export type PromptOwner = { owner: string; sessionId: string };

export type QueuedPrompt =
  | (PromptOwner & { kind: 'question'; questions: ShownQuestion[] })
  | (PromptOwner & { kind: 'permission'; permission: ShownPermission })
  | (PromptOwner & { kind: 'words' });

export type QueueStop = 'clarify' | 'permission-prompt' | 'owner-words';

export const QUEUE_STOPS: Readonly<Record<QueuedPrompt['kind'], QueueStop>> = { question: 'clarify', permission: 'permission-prompt', words: 'owner-words' };
