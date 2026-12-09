export type MeterReading = {
  at: Date;
  usedTokens: number;
  limitTokens: number;
  windowTokens: number;
  atLimit: boolean;
};

export type MeterEvent = {
  at: Date;
  agentKey: string;
  stage: string;
  lane?: string;
  usedTokens: number;
  limitTokens: number;
  windowTokens: number;
  atLimit: boolean;
};

export type SubjectMeterEvent = MeterEvent & { subject: string };
