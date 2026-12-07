import type { Clock } from '../../../lib/clock/index.ts';
import type { Locks } from '../../../lib/folder-lock/index.ts';
import type {
  AgentRunnerFactory,
  ContextSource,
  Documents,
  GuardFactsProvider,
  HumanChannelFactory,
  PartFactory,
  PostRunAction,
  ProgressSinkFactory,
  TaskWork,
  Telemetry,
  VersionHistory,
} from '../io/index.ts';
import type { OperatorFactory } from '../operators/index.ts';
import type { PlanRule } from '../planning/index.ts';
import type { ExecutionStoreFactory } from '../storage/index.ts';
import type { StepKind } from '../values/index.ts';

export type EngineConfig = {
  readonly runners: ReadonlyMap<string, AgentRunnerFactory>;
  readonly contextSources: ReadonlyMap<string, PartFactory<ContextSource<unknown>>>;
  readonly postRunActions: ReadonlyMap<string, PartFactory<PostRunAction>>;
  readonly taskWorks: ReadonlyMap<string, PartFactory<TaskWork<unknown>>>;
  readonly guardFacts: ReadonlyMap<string, GuardFactsProvider>;
  readonly stores: ExecutionStoreFactory;
  readonly documents: Documents;
  readonly versionHistory: VersionHistory;
  readonly humanChannels: HumanChannelFactory;
  readonly telemetry: Telemetry;
  readonly clock: Clock;
  readonly locks: Locks;
  readonly planRules: readonly PlanRule[];
  readonly operators: ReadonlyMap<StepKind, OperatorFactory<unknown>>;
  readonly progress: ProgressSinkFactory;
};
