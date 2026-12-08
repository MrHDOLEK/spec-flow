import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { createCodingAgent } from '@mastra/core/coding-agent';
import type { MastraModelConfig } from '@mastra/core/llm';
import type { TracingContext } from '@mastra/core/observability';
import { LocalFilesystem, WORKSPACE_TOOLS, Workspace, type WorkspaceSandbox } from '@mastra/core/workspace';
import type { CallPolicy } from '../../actor-callbacks/call-decision.ts';
import type { PermissionGateRun } from '../../actor-callbacks/owner-permission.ts';
import { type TakingInbox, toldWordsTaker } from '../../actor-callbacks/told-words.ts';
import { errorText } from '../../lib/error-text/index.ts';
import type { Environment } from '../../lib/child-environment/index.ts';
import type { ActorProfile, PathPlaces, RunnerEvent, TokenUsage } from '../../core/process-engine/values/index.ts';
import type { ActorRunner, RunnerOutcome, RunnerStep } from '../../core/process-engine/io/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { type AgentApproval, agentApproval } from './agent-approval.ts';
import type { HandOffGuard } from '../../core/process-engine/operators/index.ts';
import { handOffApproval, handOffProcessor } from './mastra-hand-off.ts';
import { ModelInputCheck, OutputRedaction, ToldWordsProcessor } from './agent-processors.ts';
import { containerProbe, dockerAgentSandbox, dockerConnection, dockerProbeRefusal, type WorktreeProbe } from './docker-agent-sandbox.ts';
import { listedServerTools } from './listed-servers.ts';
import { ACCEPTED_RISK_LINE, type AgentPlaces, localAgentSandbox, localWriteDenies } from './local-agent-sandbox.ts';
import { configuredRemotes, globalHooksPath, type RunSideGit, recordedGitDir, runSideRefusal, runSideTools } from './run-side-git.ts';
import { agentTracingOptions } from '../../run-telemetry/span-meter.ts';

export const STATE_FOLDER = ['.local', 'state', 'spec-run'];
export const BROWSER_PROFILES_FOLDER = 'browser-profiles';
export const MAIN_CHECKOUT_REFUSAL = 'the Mastra agent runner works in the spec worktree, never in the main checkout';

const MAX_STEPS = 1000;
const { FILESYSTEM, SANDBOX } = WORKSPACE_TOOLS;
const CLOSED_WORKSPACE_TOOLS = [FILESYSTEM.AST_EDIT, FILESYSTEM.APPLY_PATCH, SANDBOX.GET_PROCESS_OUTPUT, SANDBOX.KILL_PROCESS];

export type MastraAgentHost = {
  model?: ((profile: ActorProfile) => MastraModelConfig) | undefined;
  stateFolder?: string | undefined;
  checkModelInput?: boolean | undefined;
  dockerHost?: string | undefined;
  probe?: WorktreeProbe | undefined;
  browserProfile?: string | undefined;
};

export interface AgentRun extends PermissionGateRun {
  readonly specId: string;
  readonly redactor: Redactor;
  readonly inbox?: TakingInbox | undefined;
  suspended(): unknown;
}

export type MastraAgentLaunch = {
  run: AgentRun;
  home: string;
  env: Environment;
  places: PathPlaces;
  callPolicy: CallPolicy;
  systemPrompt: string;
  servers: Readonly<Record<string, McpServerConfig>>;
  host: MastraAgentHost;
  handOff?: HandOffGuard | undefined;
  tracingContext?: TracingContext | undefined;
};

type Sandboxed = { sandbox: WorkspaceSandbox; writeDenies: string[]; allowedPaths: string[]; close(): Promise<void> };

type Prepared = { refused: string } | (Sandboxed & { gitDir: string; places: AgentPlaces });

export function agentStateFolder(host: MastraAgentHost, home: string): string {
  return host.stateFolder ?? join(home, ...STATE_FOLDER);
}

export function modelInputChecked(host: MastraAgentHost): boolean {
  return host.checkModelInput ?? true;
}

function agentPlaces(launch: MastraAgentLaunch, step: RunnerStep): AgentPlaces {
  const stateFolder = agentStateFolder(launch.host, launch.home);
  return {
    worktree: launch.places['{worktree}'],
    gitFolder: launch.places['{git}'],
    stateFolder,
    specId: launch.run.specId,
    owner: step.owner,
    tmp: launch.places['{tmp}'],
    writes: step.profile.sandbox.write,
    denyWrites: step.profile.sandbox.denyWrite,
    browserProfile: launch.host.browserProfile ?? join(stateFolder, BROWSER_PROFILES_FOLDER),
  };
}

async function sandboxed(launch: MastraAgentLaunch, step: RunnerStep, places: AgentPlaces): Promise<Sandboxed | { refused: string }> {
  if (step.profile.sandbox.kind === 'local') {
    const local = localAgentSandbox(places, launch.env);
    if (local.readsHostFiles) await launch.run.noteLog(step.noteActor, ACCEPTED_RISK_LINE);
    return { sandbox: local.sandbox, writeDenies: local.writeDenies, allowedPaths: [places.tmp], close: async () => {} };
  }
  const connection = dockerConnection(launch.host.dockerHost ?? launch.env.DOCKER_HOST);
  if ('refused' in connection) return connection;
  if (connection.remote) {
    const refused = await dockerProbeRefusal(places.worktree, launch.host.probe ?? containerProbe(connection));
    if (refused !== undefined) return { refused };
  }
  return { sandbox: dockerAgentSandbox(places, launch.env, connection), writeDenies: localWriteDenies(places), allowedPaths: [], close: async () => {} };
}

async function prepared(launch: MastraAgentLaunch, step: RunnerStep): Promise<Prepared> {
  const places = agentPlaces(launch, step);
  if (places.worktree === launch.places['{repository}']) return { refused: `${MAIN_CHECKOUT_REFUSAL} ${places.worktree}` };
  const gitDir = recordedGitDir(places.worktree, places.gitFolder);
  if (typeof gitDir !== 'string') return gitDir;
  const chosen = await sandboxed(launch, step, places);
  return 'refused' in chosen ? chosen : { ...chosen, gitDir, places };
}

function counted(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function usageOf(value: unknown): TokenUsage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const usage = value as Record<string, unknown>;
  const details = (typeof usage.inputTokenDetails === 'object' && usage.inputTokenDetails !== null ? usage.inputTokenDetails : {}) as Record<string, unknown>;
  const total = counted(usage.inputTokens) ?? 0;
  const cacheReadTokens = counted(details.cacheReadTokens) ?? counted(usage.cachedInputTokens) ?? 0;
  const cacheCreationTokens = counted(details.cacheWriteTokens) ?? 0;
  const uncachedInputTokens = counted(details.noCacheTokens) ?? Math.max(0, total - cacheReadTokens - cacheCreationTokens);
  return { uncachedInputTokens, outputTokens: counted(usage.outputTokens) ?? 0, cacheReadTokens, cacheCreationTokens };
}

function modelNameOf(model: MastraModelConfig, profile: ActorProfile): string {
  if (typeof model === 'string') return model;
  const modelId = (model as { modelId?: unknown }).modelId;
  return profile.model ?? (typeof modelId === 'string' ? modelId : 'unknown');
}

type Chunk = { type: string; payload?: Record<string, unknown> };

function chunkEvents(chunk: Chunk, model: string): RunnerEvent[] {
  const payload = chunk.payload ?? {};
  if (chunk.type === 'tool-call') return [{ kind: 'tool-call', id: String(payload.toolCallId), name: String(payload.toolName), input: payload.args }];
  if (chunk.type !== 'step-finish') return [];
  const output = (payload.output ?? {}) as { text?: unknown; usage?: unknown };
  const usage = usageOf(output.usage);
  const text = typeof output.text === 'string' && output.text !== '' ? [{ kind: 'text' as const, text: output.text }] : [];
  return [...text, ...(usage ? [{ kind: 'usage' as const, usage, model }] : [])];
}

function hooksOf(approve: AgentApproval, stop: AbortController, run: AgentRun) {
  return {
    beforeToolCall: async (context: { toolName: string; input: unknown }) => {
      const verdict = await approve(context.toolName, context.input);
      if (verdict.allowed) return undefined;
      if (verdict.away) stop.abort();
      return { proceed: false as const, output: verdict.message };
    },
    afterToolCall: async () => {
      if (run.suspended()) stop.abort();
    },
  };
}

async function streamed(launch: MastraAgentLaunch, step: RunnerStep, ready: Exclude<Prepared, { refused: string }>, event: (event: RunnerEvent) => void, signal: AbortSignal): Promise<RunnerOutcome> {
  const sessionId = step.resumeSession ?? randomUUID();
  const model = launch.host.model?.(step.profile) ?? step.profile.model;
  if (model === undefined) return { kind: 'failed', sessionId, reason: 'the profile names no model for the Mastra agent runner' };
  const stop = new AbortController();
  const ended = () => stop.abort();
  signal.addEventListener('abort', ended, { once: true });
  const listed = await listedServerTools(launch.servers);
  const redactor = launch.run.redactor;
  const git: RunSideGit = {
    worktree: ready.places.worktree,
    gitDir: ready.gitDir,
    hooksPath: globalHooksPath(launch.home, ready.places.worktree),
    env: launch.env,
    remotes: configuredRemotes(ready.places.worktree),
    redact: (text) => redactor.redact(text),
  };
  const approveCall = agentApproval({
    run: launch.run,
    owner: step.owner,
    noteActor: step.noteActor,
    sessionId: () => sessionId,
    policy: launch.callPolicy,
    writeDenies: ready.writeDenies,
    tools: step.profile.tools,
    runSideRefusal: (name, args) => runSideRefusal(git, name, args),
  });
  const approve: AgentApproval = launch.handOff ? handOffApproval(launch.handOff, approveCall) : approveCall;
  const workspace = new Workspace({
    filesystem: new LocalFilesystem({ basePath: ready.places.worktree, contained: true, allowedPaths: ready.allowedPaths }),
    sandbox: ready.sandbox,
    tools: Object.fromEntries(CLOSED_WORKSPACE_TOOLS.map((name) => [name, { enabled: false }])),
  });
  const agent = createCodingAgent({
    id: `spec-run-${step.owner}`,
    name: `${step.owner} (${step.step})`,
    instructions: launch.systemPrompt,
    model,
    workspace,
    tools: { ...listed.tools, ...runSideTools(git) },
    hooks: hooksOf(approve, stop, launch.run),
    inputProcessors: [
      new ToldWordsProcessor(toldWordsTaker(launch.run.inbox, step.owner)),
      ...(launch.handOff ? [handOffProcessor(launch.handOff)] : []),
      ...(modelInputChecked(launch.host) ? [new ModelInputCheck(redactor)] : []),
    ],
    outputProcessors: [new OutputRedaction(redactor)],
  });
  const modelName = modelNameOf(model, step.profile);
  try {
    const stream = await agent.stream(step.prompt, {
      maxSteps: MAX_STEPS,
      abortSignal: stop.signal,
      tracingOptions: agentTracingOptions(launch.run.specId),
      ...(launch.tracingContext ? { tracingContext: launch.tracingContext } : {}),
    });
    for await (const chunk of stream.fullStream as AsyncIterable<Chunk>) for (const each of chunkEvents(chunk, modelName)) event(each);
    const text = launch.run.redactor.redact(await stream.text);
    event({ kind: 'result', sessionId, isError: false, windows: {} });
    return stop.signal.aborted ? { kind: 'suspended', sessionId, stop: 'aborted', detail: '', text } : { kind: 'ended', sessionId, text };
  } catch (error) {
    return stop.signal.aborted ? { kind: 'suspended', sessionId, stop: 'aborted', detail: errorText(error), text: '' } : { kind: 'failed', sessionId, reason: errorText(error) };
  } finally {
    signal.removeEventListener('abort', ended);
    await listed.close();
    await ready.sandbox.destroy?.();
  }
}

export function mastraAgentRunner(launch: MastraAgentLaunch): ActorRunner {
  return {
    runner: 'mastra-agent',
    run: async (step, event, signal) => {
      const ready = await prepared(launch, step);
      if ('refused' in ready) {
        await launch.run.noteLog(step.noteActor, `run refused: launch: ${ready.refused}`);
        return { kind: 'failed', sessionId: step.resumeSession ?? '', reason: ready.refused };
      }
      try {
        return await streamed(launch, step, ready, event, signal);
      } catch (error) {
        return { kind: 'failed', sessionId: step.resumeSession ?? '', reason: errorText(error) };
      } finally {
        await ready.close();
      }
    },
  };
}
