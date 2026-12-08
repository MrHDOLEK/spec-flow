import { type Options, query, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentRunner, RunnerAbilities, RunnerCheck, RunnerVerdict, TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import { type ContextLimitEnd, type SessionStart, type TurnEnd, type TurnStop, turnStopOf } from '../../core/process-engine/values/index.ts';
import type { Environment } from '../../lib/child-environment/index.ts';
import { errorText } from '../../lib/error-text/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { ActorProcesses } from './actor-processes.ts';
import type { StreamEvent } from './actor-stream.ts';
import { type AuthorMarks, authorMarkSettings, OWNER_AUTHOR_MARKS } from './author-marks.ts';
import { CallbackWatch, missedLine } from './callback-watch.ts';
import { checkInstalledCli, installedCliPath, sdkExpectedCliVersion } from './cli-version.ts';
import { launchModeOf } from './launch-modes.ts';
import { StallTimer, usageLimitSuspension } from './step-watch.ts';
import { type HandOffWatch, turnHooks, turnPermissions } from './turn-calls.ts';

export type ContextWatch = HandOffWatch & {
  stream(event: StreamEvent): void;
  ending(): ContextLimitEnd;
};

export type ContextWatches = (start: SessionStart, endTurn: () => void) => ContextWatch;

export type CodingAgentPlace = {
  readonly claude: string;
  readonly processes: ActorProcesses;
  readonly environment: Environment;
  readonly redactor: Redactor;
  readonly stallMinutes: number;
  readonly authorMarks?: AuthorMarks | undefined;
  readonly contextWatches?: ContextWatches | undefined;
};

const CODING_AGENT_ABILITIES: RunnerAbilities = {
  holdsEndUntilRecorded: false,
  rewritesToolInput: false,
  resumesSessions: true,
  writesFiles: true,
  judgesCalls: true,
  loadsSkills: true,
};

const STALL: TurnStop = { kind: 'abort', by: 'stall' };
const USAGE_LIMIT: TurnStop = { kind: 'abort', by: 'usage-limit' };
const TURN_CUT: TurnStop = { kind: 'abort', by: 'execution-stop' };
const NO_LIMIT: ContextLimitEnd = { kind: 'none' };
const NO_RESULT = 'the coding agent ended with no result';
const UNASKED_MODE = 'bypassPermissions';

function resumedSession(request: TurnRequest): string | undefined {
  return request.start === 'fresh' ? undefined : request.session;
}

function stoppedEnd(session: string, stop: TurnStop): TurnEnd {
  return stop.kind === 'interrupt' ? { kind: 'interrupted', session } : { kind: 'aborted', session, by: stop.by };
}

function handOffOf(limit: Exclude<ContextLimitEnd, { kind: 'none' }>): 'written' | 'missing' | 'restart' {
  if (limit.kind === 'restart') return 'restart';
  return limit.written ? 'written' : 'missing';
}

function isInit(event: StreamEvent): boolean {
  return event.type === 'system' && event.subtype === 'init';
}

function unlistedServers(event: StreamEvent, listed: readonly string[]): string[] {
  if (!isInit(event) || !Array.isArray(event.mcp_servers)) return [];
  const names = (event.mcp_servers as Array<{ name?: unknown }>).map((server) => String(server.name));
  return names.filter((name) => !listed.includes(name));
}

function resultText(message: SDKResultMessage): { text: string } | { error: string } {
  if (message.subtype !== 'success') return { error: message.errors.join('; ') || message.subtype };
  return message.is_error ? { error: message.result } : { text: message.result };
}

class CodingAgentTurn {
  readonly #place: CodingAgentPlace;
  readonly #request: TurnRequest;
  readonly #host: TurnHost;
  readonly #signal: AbortSignal;
  readonly #cut = new AbortController();
  readonly #callbacks = new CallbackWatch();
  readonly #stall: StallTimer;
  readonly #context: ContextWatch | undefined;
  #session: string;
  #failure: string | undefined;
  #ownStop: TurnStop | undefined;

  constructor(place: CodingAgentPlace, request: TurnRequest, host: TurnHost, signal: AbortSignal) {
    this.#place = place;
    this.#request = request;
    this.#host = host;
    this.#signal = signal;
    this.#session = resumedSession(request) ?? '';
    this.#stall = new StallTimer(place.stallMinutes, () => this.#stop(STALL), place.redactor);
    this.#context = place.contextWatches?.(request.start, () => this.#stop(TURN_CUT));
  }

  async run(): Promise<TurnEnd> {
    const forward = () => this.#cut.abort(turnStopOf(this.#signal));
    if (this.#signal.aborted) forward();
    else this.#signal.addEventListener('abort', forward, { once: true });
    let outcome: { text: string } | { error: string } = { error: NO_RESULT };
    this.#stall.start();
    try {
      for await (const message of query({ prompt: this.#request.prompt, options: this.#options() })) {
        if (message.type === 'result') outcome = resultText(message);
      }
    } catch (error) {
      outcome = { error: errorText(error) };
    } finally {
      this.#stall.stop();
      this.#signal.removeEventListener('abort', forward);
    }
    return this.#end(outcome);
  }

  #stop(reason: TurnStop): void {
    this.#ownStop ??= reason;
    this.#cut.abort(reason);
  }

  #fail(line: string): void {
    this.#failure ??= line;
    this.#cut.abort(TURN_CUT);
  }

  #read(event: StreamEvent): void {
    if (isInit(event) && typeof event.session_id === 'string') {
      this.#session = event.session_id;
      this.#host.sessionStarted(this.#session);
    }
    const miss = this.#callbacks.streamEvent(event);
    if (miss) this.#fail(missedLine(miss));
    const unlisted = unlistedServers(event, this.#request.profile.mcpServers);
    if (unlisted.length > 0) this.#fail(`server not in the profile: ${unlisted.join(', ')}`);
    this.#stall.seen(event);
    this.#context?.stream(event);
    if (usageLimitSuspension(event)) this.#stop(USAGE_LIMIT);
  }

  #options(): Options {
    const { profile } = this.#request;
    const resume = resumedSession(this.#request);
    const calls = { host: this.#host, redactor: this.#place.redactor, saw: (id: string | undefined) => this.#callbacks.saw(id), handOff: this.#context };
    const mode = launchModeOf(this.#request.launch);
    return {
      cwd: this.#request.cwd,
      pathToClaudeCodeExecutable: this.#place.claude,
      env: this.#place.environment,
      settings: { disableAllHooks: true, ...authorMarkSettings(this.#place.authorMarks ?? OWNER_AUTHOR_MARKS) },
      ...mode,
      strictMcpConfig: true,
      skills: [...this.#request.skills],
      ...(profile.model ? { model: profile.model } : {}),
      ...(profile.effort ? { effort: profile.effort } : {}),
      ...(resume ? { resume } : {}),
      abortController: this.#cut,
      spawnClaudeCodeProcess: (options) => this.#place.processes.spawn(options, (event) => this.#read(event)),
      hooks: turnHooks(calls),
      ...(mode.permissionMode === UNASKED_MODE ? {} : { canUseTool: turnPermissions(calls) }),
    };
  }

  #end(outcome: { text: string } | { error: string }): TurnEnd {
    const session = this.#session;
    if (this.#failure !== undefined) return { kind: 'failed', session, reason: this.#failure };
    if (this.#signal.aborted) return stoppedEnd(session, turnStopOf(this.#signal));
    const limit = this.#context?.ending() ?? NO_LIMIT;
    if (limit.kind !== 'none') return { kind: 'context-limit', session, handOff: handOffOf(limit) };
    if (this.#ownStop !== undefined) return stoppedEnd(session, this.#ownStop);
    if ('error' in outcome) return { kind: 'failed', session, reason: outcome.error };
    return { kind: 'ended', session, text: outcome.text };
  }
}

export class CodingAgentRunner implements AgentRunner {
  readonly abilities: RunnerAbilities = CODING_AGENT_ABILITIES;
  readonly #place: CodingAgentPlace;

  constructor(place: CodingAgentPlace) {
    this.#place = place;
  }

  start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
    return new CodingAgentTurn(this.#place, request, host, signal).run();
  }
}

export class CodingAgentCheck implements RunnerCheck {
  readonly #claude: string;
  readonly #expected: string;

  constructor(claude: string = installedCliPath(), expected: string = sdkExpectedCliVersion()) {
    this.#claude = claude;
    this.#expected = expected;
  }

  check(): Promise<RunnerVerdict> {
    return checkInstalledCli(this.#claude, this.#expected);
  }
}
