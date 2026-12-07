export type MeterEvent = {
  at: Date;
  owner: string;
  actor: string;
  slice?: string;
  usedTokens: number;
  limitTokens: number;
  windowTokens: number;
  atLimit: boolean;
};

export type RunMeterEvent = MeterEvent & { specId: string };
