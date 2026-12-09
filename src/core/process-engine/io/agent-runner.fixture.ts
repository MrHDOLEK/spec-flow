import type { AskedQuestion, AskHumanResult, CallMoment, CallVerdict, ToolCall, ToolCallKind, TurnEnd } from '../values/index.ts';
import { turnStopOf } from '../values/index.ts';
import type { AgentRunner, RunnerAbilities, RunnerCheck, RunnerVerdict, SpanParent, TurnHost, TurnRequest } from './index.ts';

export type TurnScript =
  | { readonly kind: 'answers'; readonly text: string }
  | { readonly kind: 'calls'; readonly call: ToolCallKind; readonly text: string }
  | { readonly kind: 'works' }
  | { readonly kind: 'breaks' };

const SCRIPTED_SESSION = 'scripted-session';
const PASS: CallVerdict = { kind: 'pass' };
const NO_ABILITIES: RunnerAbilities = { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: false, writesFiles: false, judgesCalls: false, loadsSkills: false };

function stopped(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}

export class ScriptedRunner implements AgentRunner {
  readonly abilities: RunnerAbilities = NO_ABILITIES;
  readonly spanParents: (SpanParent | undefined)[] = [];
  readonly #script: TurnScript;

  constructor(script: TurnScript) {
    this.#script = script;
  }

  async start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
    const session = (request.start === 'fresh' ? undefined : request.session) ?? SCRIPTED_SESSION;
    this.spanParents.push(request.spanParent);
    host.sessionStarted(session);
    const script = this.#script;
    if (script.kind === 'breaks') return { kind: 'failed', session, reason: 'the scripted runner broke' };
    if (script.kind === 'answers') return { kind: 'ended', session, text: script.text };
    if (script.kind === 'calls') {
      const verdict = await host.decideCall({ kind: script.call, name: script.call, moment: 'before-call', input: {} });
      if (verdict.kind === 'ask') await host.askHuman([{ id: script.call, options: [], recommended: '' }]);
      return { kind: 'ended', session, text: script.text };
    }
    await stopped(signal);
    const stop = turnStopOf(signal);
    return stop.kind === 'interrupt' ? { kind: 'interrupted', session } : { kind: 'aborted', session, by: stop.by };
  }
}

export class FixedRunnerCheck implements RunnerCheck {
  readonly #verdict: RunnerVerdict;

  constructor(verdict: RunnerVerdict) {
    this.#verdict = verdict;
  }

  async check(): Promise<RunnerVerdict> {
    return this.#verdict;
  }
}

export type TurnHostChoices = {
  readonly verdict?: CallVerdict;
  readonly verdicts?: Readonly<Partial<Record<CallMoment, CallVerdict>>>;
  readonly onSession?: (session: string) => void;
};

export class RecordingTurnHost implements TurnHost {
  readonly sessions: string[] = [];
  readonly events: string[] = [];
  readonly appended: string[] = [];
  readonly stops: string[] = [];
  readonly handOffs: string[] = [];
  readonly asked: (readonly AskedQuestion[])[] = [];
  readonly #choices: TurnHostChoices;

  constructor(choices: TurnHostChoices = {}) {
    this.#choices = choices;
  }

  sessionStarted(session: string): void {
    this.sessions.push(session);
    this.#choices.onSession?.(session);
  }

  async appendClaimed(document: string, line: string): Promise<void> {
    this.appended.push(`${document}: ${line}`);
  }

  async recordEnd(turn: Promise<TurnEnd>): Promise<TurnEnd> {
    const end = await turn;
    this.events.push(`end: ${end.kind}`);
    return end;
  }

  async askHuman(questions: readonly AskedQuestion[]): Promise<AskHumanResult> {
    this.asked.push(questions);
    return { kind: 'away', ids: questions.map((question) => question.id), reply: 'nobody answers a recording host' };
  }

  async decideCall(call: ToolCall): Promise<CallVerdict> {
    this.events.push(`call: ${call.kind}`);
    return this.#choices.verdicts?.[call.moment] ?? this.#choices.verdict ?? PASS;
  }

  async stopRequested(stop: string, line: string, entry?: string): Promise<string> {
    this.stops.push(entry === undefined ? `${stop}: ${line}` : `${stop}: ${line}\n${entry}`);
    return 'ok';
  }

  async handOff(text: string): Promise<string> {
    this.handOffs.push(text);
    return 'ok';
  }
}
