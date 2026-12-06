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

export type MeterSink = (event: MeterEvent) => void;

export type RunMeterEvent = MeterEvent & { specId: string };

export type RunMeterSink = (event: RunMeterEvent) => void;
