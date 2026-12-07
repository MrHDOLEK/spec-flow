import type { HumanRequest } from '../values/index.ts';

export interface HumanChannel {
  show(request: HumanRequest): Promise<void>;
  withdraw(requestId: string): void;
}

export type HumanChannelFactory = (subjectKey: string) => HumanChannel;
