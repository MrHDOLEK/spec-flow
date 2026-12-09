export type AskSource = 'rule' | 'unlisted';

export type CallDecision = { kind: 'refuse'; reason: string } | { kind: 'pass' } | { kind: 'ask'; source: AskSource };

export type CallJudge = {
  readonly cwd: string;
  readonly home: string;
  decide(tool: string, input: Record<string, unknown>, shellCwd?: string): CallDecision;
  holds(place: string, path: string): boolean;
  holdsReal(place: string, path: string): boolean;
};
