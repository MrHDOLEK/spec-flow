import type { Locks } from '../../../lib/folder-lock/index.ts';
import type { HumanChannel } from '../io/index.ts';

export type HumanChannelFactory<Channel extends HumanChannel = HumanChannel> = (key: string) => Channel;

export type EngineConfig<Channel extends HumanChannel = HumanChannel> = {
  readonly locks: Locks;
  readonly humanChannels: HumanChannelFactory<Channel>;
};
