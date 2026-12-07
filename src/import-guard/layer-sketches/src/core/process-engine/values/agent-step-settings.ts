export type AgentStepSettings = {
  readonly name: string;
  readonly brief: string;
  readonly runner: string;
  readonly requiredLine: string | undefined;
};
