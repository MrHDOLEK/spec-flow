import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { ToolsInput } from '@mastra/core/agent';
import { createCodingAgent } from '@mastra/core/coding-agent';
import type { MastraModelConfig } from '@mastra/core/llm';
import type { TracingContext } from '@mastra/core/observability';
import { LocalFilesystem, WORKSPACE_TOOLS, Workspace, type WorkspaceSandbox } from '@mastra/core/workspace';
import type { PermissionGateRun } from '#processes/spec-flow/io';
import { type TakingInbox, toldWordsTaker } from '#engine/operators';
import { errorText } from '#lib/error-text';
import type { Environment } from '#lib/child-environment';
import { type AgentProfile, type PathPlaces, type RunnerEvent, sandboxKindLine, subjectTraceMetadata, type TokenUsage, type TurnStop, turnStopOf } from '#engine/values';
import type { StepRunner, CallHost, RunnerOutcome, RunnerStep } from '#engine/io';
import { type CallFactsReader, type CallJudge, SPEC_TRACE_KEY, TOLD_INTRO } from '#processes/spec-flow/values';
import type { Redactor } from '#lib/secret-redaction';
import { type AgentApproval, agentApproval, type SandboxRules } from './agent-approval.ts';
import type { HandOffGuard } from '#engine/operators';
import { handOffApproval, handOffProcessor } from './mastra-hand-off.ts';
import { ModelInputCheck, OutputRedaction, ToldWordsProcessor } from './agent-processors.ts';
import { containerProbe, dockerAgentSandbox, dockerConnection, dockerProbeRefusal, type WorktreeProbe } from './docker-agent-sandbox.ts';
import { type ListedServer, listedServerTools } from './listed-servers.ts';
import { ACCEPTED_RISK_LINE, type AgentPlaces, hostAgentSandbox, type LocalSandboxChoice, localAgentSandbox, localWriteDenies } from './local-agent-sandbox.ts';
import { configuredRemotes, globalHooksPath, type RunSideGit, recordedGitDir, runSideRefusal, runSideTools } from './run-side-git.ts';
import { xdgFolders } from '#lib/xdg-folders';

const STATE_FOLDER_NAME = 'spec-run';
export const BROWSER_PROFILES_FOLDER = 'browser-profiles';
export const MAIN_CHECKOUT_REFUSAL = 'the Mastra agent runner works in the spec worktree, never in the main checkout';

const MAX_STEPS = 1000;
const { FILESYSTEM, SANDBOX } = WORKSPACE_TOOLS;
const CLOSED_WORKSPACE_TOOLS = [FILESYSTEM.AST_EDIT, FILESYSTEM.APPLY_PATCH, SANDBOX.GET_PROCESS_OUTPUT, SANDBOX.KILL_PROCESS];
const EXECUTION_STOP: TurnStop = { kind: 'abort', by: 'execution-stop' };

export type MastraAgentHost = {
  model?: ((profile: AgentProfile) => MastraModelConfig) | undefined;
  stateFolder?: string | undefined;
  checkModelInput?: boolean | undefined;
  dockerHost?: string | undefined;
  probe?: WorktreeProbe | undefined;
  browserProfile?: string | undefined;
  localSandbox?: ((places: AgentPlaces, env: Environment) => LocalSandboxChoice) | undefined;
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
  callPolicy: CallJudge;
  facts: CallFactsReader;
  systemPrompt: string;
  servers: Readonly<Record<string, ListedServer>>;
  host: MastraAgentHost;
  handOff?: HandOffGuard | undefined;
  tracingContext?: TracingContext | undefined;
  calls?: CallHost | undefined;
};

export type TurnStep = Pick<RunnerStep, 'agentKey' | 'stage' | 'step' | 'prompt' | 'profile'>;

export type TurnWiring = {
  session: string;
  approval(rules: SandboxRules): AgentApproval;
  tools: ToolsInput;
  event(event: RunnerEvent): void;
};

export type StreamedTurn = { kind: 'ended'; text: string } | { kind: 'stopped'; stop: TurnStop; detail: string; text: string } | { kind: 'failed'; reason: string };

type Sandboxed = { sandbox: WorkspaceSandbox; writeDenies: string[]; allowedPaths: string[]; close(): Promise<void> };

type Prepared = { refused: string } | (Sandboxed & { gitDir: string; places: AgentPlaces });

export function agentStateFolder(host: MastraAgentHost, home: string): string {
  return host.stateFolder ?? join(xdgFolders({}, home).state, STATE_FOLDER_NAME);
}

export function modelInputChecked(host: MastraAgentHost): boolean {
  return host.checkModelInput ?? true;
}

function agentPlaces(launch: MastraAgentLaunch, step: TurnStep): AgentPlaces {
  const stateFolder = agentStateFolder(launch.host, launch.home);
  return {
    worktree: launch.places['{worktree}'],
    gitFolder: launch.places['{git}'],
    stateFolder,
    specId: launch.run.specId,
    owner: step.agentKey,
    tmp: launch.places['{tmp}'],
    writes: step.profile.sandbox.write,
    denyWrites: step.profile.sandbox.denyWrite,
    browserProfile: launch.host.browserProfile ?? join(stateFolder, BROWSER_PROFILES_FOLDER),
  };
}

async function sandboxed(launch: MastraAgentLaunch, step: TurnStep, places: AgentPlaces): Promise<Sandboxed | { refused: string }> {
  const kindLine = sandboxKindLine(step.profile.sandbox);
  if (kindLine !== undefined) await launch.run.noteLog(step.stage, kindLine);
  if (step.profile.sandbox.kind === 'host') {
    const host = hostAgentSandbox(places, launch.env);
    return { sandbox: host.sandbox, writeDenies: host.writeDenies, allowedPaths: [places.tmp], close: async () => {} };
  }
  if (step.profile.sandbox.kind === 'local') {
    const local = (launch.host.localSandbox ?? localAgentSandbox)(places, launch.env);
    if (local.readsHostFiles) await launch.run.noteLog(step.stage, ACCEPTED_RISK_LINE);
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

async function prepared(launch: MastraAgentLaunch, step: TurnStep): Promise<Prepared> {
  const places = agentPlaces(launch, step);
  if (places.worktree === launch.places['{repository}']) return { refused: `${MAIN_CHECKOUT_REFUSAL} ${places.worktree}` };
  const gitDir = recordedGitDir(launch.facts, launch.callPolicy.holdsReal, places.worktree, places.gitFolder);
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

function modelNameOf(model: MastraModelConfig, profile: AgentProfile): string {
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
      if (verdict.away) stop.abort(EXECUTION_STOP);
      return { proceed: false as const, output: verdict.message };
    },
    afterToolCall: async () => {
      if (run.suspended()) stop.abort(EXECUTION_STOP);
    },
  };
}

function stopFollowing(signal: AbortSignal): { stop: AbortController; release(): void } {
  const stop = new AbortController();
  const follow = () => stop.abort(turnStopOf(signal));
  if (signal.aborted) follow();
  else signal.addEventListener('abort', follow, { once: true });
  return { stop, release: () => signal.removeEventListener('abort', follow) };
}

async function streamed(launch: MastraAgentLaunch, step: TurnStep, ready: Exclude<Prepared, { refused: string }>, wiring: TurnWiring, signal: AbortSignal): Promise<StreamedTurn> {
  const model = launch.host.model?.(step.profile) ?? step.profile.model;
  if (model === undefined) return { kind: 'failed', reason: 'the profile names no model for the Mastra agent runner' };
  const { stop, release } = stopFollowing(signal);
  const listed = await listedServerTools(launch.servers);
  const redactor = launch.run.redactor;
  const git: RunSideGit = {
    worktree: ready.places.worktree,
    gitDir: ready.gitDir,
    hooksPath: globalHooksPath(launch.facts, launch.home, ready.places.worktree),
    env: launch.env,
    remotes: configuredRemotes(launch.facts, ready.places.worktree),
    redact: (text) => redactor.redact(text),
  };
  const approveCall = wiring.approval({ writeDenies: ready.writeDenies, runSideRefusal: (name, args) => runSideRefusal(git, name, args) });
  const approve: AgentApproval = launch.handOff ? handOffApproval(launch.handOff, approveCall) : approveCall;
  const workspace = new Workspace({
    filesystem: new LocalFilesystem({ basePath: ready.places.worktree, contained: true, allowedPaths: ready.allowedPaths }),
    sandbox: ready.sandbox,
    tools: Object.fromEntries(CLOSED_WORKSPACE_TOOLS.map((name) => [name, { enabled: false }])),
  });
  const agent = createCodingAgent({
    id: `spec-run-${step.agentKey}`,
    name: `${step.agentKey} (${step.step})`,
    instructions: launch.systemPrompt,
    model,
    workspace,
    tools: { ...listed.tools, ...runSideTools(git), ...wiring.tools },
    hooks: hooksOf(approve, stop, launch.run),
    inputProcessors: [
      new ToldWordsProcessor(toldWordsTaker(launch.run.inbox, step.agentKey, TOLD_INTRO)),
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
      tracingOptions: { metadata: subjectTraceMetadata(SPEC_TRACE_KEY, launch.run.specId) },
      ...(launch.tracingContext ? { tracingContext: launch.tracingContext } : {}),
    });
    const broken: unknown[] = [];
    for await (const chunk of stream.fullStream as AsyncIterable<Chunk>) {
      if (chunk.type === 'error') broken.push(chunk.payload?.error);
      for (const each of chunkEvents(chunk, modelName)) wiring.event(each);
    }
    const text = launch.run.redactor.redact(await stream.text);
    wiring.event({ kind: 'result', sessionId: wiring.session, isError: broken.length > 0, windows: {} });
    if (stop.signal.aborted) return { kind: 'stopped', stop: turnStopOf(stop.signal), detail: '', text };
    return broken.length > 0 ? { kind: 'failed', reason: redactor.redact(errorText(broken[0])) } : { kind: 'ended', text };
  } catch (error) {
    return stop.signal.aborted ? { kind: 'stopped', stop: turnStopOf(stop.signal), detail: errorText(error), text: '' } : { kind: 'failed', reason: errorText(error) };
  } finally {
    release();
    await listed.close();
    await ready.sandbox.destroy?.();
  }
}

export async function preparedTurn(launch: MastraAgentLaunch, step: TurnStep, wiring: TurnWiring, signal: AbortSignal): Promise<StreamedTurn> {
  const ready = await prepared(launch, step);
  if ('refused' in ready) {
    await launch.run.noteLog(step.stage, `run refused: launch: ${ready.refused}`);
    return { kind: 'failed', reason: ready.refused };
  }
  try {
    return await streamed(launch, step, ready, wiring, signal);
  } catch (error) {
    return { kind: 'failed', reason: errorText(error) };
  } finally {
    await ready.close();
  }
}

function outcomeOf(turn: StreamedTurn, sessionId: string): RunnerOutcome {
  if (turn.kind === 'stopped') return { kind: 'suspended', sessionId, stop: 'aborted', detail: turn.detail, text: turn.text };
  return turn.kind === 'ended' ? { kind: 'ended', sessionId, text: turn.text } : { kind: 'failed', sessionId, reason: turn.reason };
}

export function mastraAgentRunner(launch: MastraAgentLaunch): StepRunner {
  return {
    runner: 'mastra-agent',
    run: async (step, event, signal) => {
      const sessionId = step.resumeSession ?? randomUUID();
      const approval = (rules: SandboxRules) =>
        agentApproval({ ...rules, run: launch.run, owner: step.agentKey, noteActor: step.stage, sessionId: () => sessionId, policy: launch.callPolicy, tools: step.profile.tools, calls: launch.calls });
      return outcomeOf(await preparedTurn(launch, step, { session: sessionId, approval, tools: {}, event }, signal), sessionId);
    },
  };
}
