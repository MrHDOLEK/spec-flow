import type { ActorServerFactory } from './actor-server.ts';
import type { FlowRecord } from './flow-record.ts';

export type NewSpecOptions = {
  title: string;
  id?: string | undefined;
  brief?: string | undefined;
  work?: string | undefined;
  worktree: boolean;
  auto: boolean;
};

export type BoardAction = 'init' | 'sync' | 'show';

export type FlowParts = {
  record(specId: string): Promise<FlowRecord>;
  actorServer: ActorServerFactory;
  newSpec(options: NewSpecOptions): Promise<string>;
  board(action: BoardAction): Promise<string>;
};
