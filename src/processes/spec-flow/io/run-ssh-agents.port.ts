export type RunSshAgents = {
  start(owner: string, keyText: string): Promise<string>;
  stop(owner: string): Promise<void>;
  stopAll(): Promise<void>;
  stopStale(): Promise<string[]>;
};
