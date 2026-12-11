import type { Clock } from '#lib/clock';
import { errorText } from '#lib/error-text';
import type { TurnHost, TurnRequest } from '#engine/io';
import { AgentTurn, TURN_DONE } from '#engine/operators';
import { type CallVerdict, type ToolCall, type TurnEnd, type TurnStop, turnStopOf } from '#engine/values';
import {
  DESK_ASK_REFUSAL,
  DESK_CALL_REFUSAL,
  DESK_EXCHANGE_LIMIT,
  DESK_HAND_OFF_REFUSAL,
  DESK_KEY,
  DESK_OPERATION_NAMES,
  DESK_STOP_REFUSAL,
  type DeskExchange,
  deskFailedText,
  deskTurnPrompt,
  FLOW_SERVER_NAME,
  forwardedAnswer,
} from '../values/index.ts';
import type { OpenedDesk } from '../io/index.ts';

type AbortCause = Extract<TurnEnd, { kind: 'aborted' }>['by'];

export type DeskOutcome = 'answered' | 'fallback' | 'stopped' | 'capped';

export interface DeskLines {
  take(line: string): Promise<DeskOutcome>;
  interrupt(): boolean;
  stop(): void;
}

export type DeskPlace = {
  readonly agentAborts: Set<AbortController>;
  readonly clock: Clock;
  hangingUp(): boolean;
  sideTurn(busy: boolean): void;
  deskReply(text: string): void;
  printLine(line: string): void;
};

export interface DeskTurnLine {
  readonly line: string;
  forwardOnce(): boolean;
  forwardRefused(): void;
  forwarded(reply: string): void;
  replied(text: string): void;
}

export interface DeskTurns {
  current(): DeskTurnLine | undefined;
}

const DESK_TOOL_PREFIX = `mcp__${FLOW_SERVER_NAME}__`;

const MINUTE_MS = 60_000;

const INTERRUPT: TurnStop = { kind: 'interrupt' };

const STALL: TurnStop = { kind: 'abort', by: 'stall' };

const STOP: TurnStop = { kind: 'abort', by: 'execution-stop' };

const FALLBACK_CAUSES: readonly AbortCause[] = ['stall'];

const PASS: CallVerdict = { kind: 'pass' };

const REFUSE: CallVerdict = { kind: 'refuse', reason: DESK_CALL_REFUSAL };

class OpenTurn implements DeskTurnLine {
  readonly line: string;
  readonly abort = new AbortController();
  calls = 0;
  #forwarding = false;
  #forwardedTo: string | undefined;
  #replies: string[] = [];

  constructor(line: string) {
    this.line = line;
  }

  forwardOnce(): boolean {
    if (this.#forwarding || this.#forwardedTo !== undefined) return false;
    this.#forwarding = true;
    return true;
  }

  forwardRefused(): void {
    this.#forwarding = false;
  }

  forwarded(reply: string): void {
    this.#forwarding = false;
    this.#forwardedTo = reply;
  }

  replied(text: string): void {
    this.#replies.push(text);
  }

  get answered(): boolean {
    return this.#forwardedTo !== undefined || this.#replies.length > 0;
  }

  get answer(): string {
    return [...this.#replies, ...(this.#forwardedTo === undefined ? [] : [forwardedAnswer(this.#forwardedTo)])].join(' ');
  }
}

function deskCall(call: ToolCall): boolean {
  const served = call.name.slice(DESK_TOOL_PREFIX.length);
  return call.kind === 'agent-tool' && call.name.startsWith(DESK_TOOL_PREFIX) && (DESK_OPERATION_NAMES as readonly string[]).includes(served);
}

function abortedOutcome(signal: AbortSignal): DeskOutcome | undefined {
  if (!signal.aborted) return undefined;
  const stop = turnStopOf(signal);
  return stop.kind === 'abort' && FALLBACK_CAUSES.includes(stop.by) ? undefined : 'stopped';
}

function stopCause(end: TurnEnd): DeskOutcome | undefined {
  if (end.kind === 'interrupted') return 'stopped';
  if (end.kind === 'aborted' && !FALLBACK_CAUSES.includes(end.by)) return 'stopped';
  return undefined;
}

export class OwnerDesk implements DeskLines, DeskTurns {
  readonly #place: DeskPlace;
  readonly #turn: AgentTurn<OpenTurn>;
  readonly #exchanges: DeskExchange[] = [];
  readonly #failures = new Set<string>();
  #opened: OpenedDesk | undefined;
  #open: OpenTurn | undefined;
  #taken = 0;
  #stopped = false;

  constructor(place: DeskPlace) {
    this.#place = place;
    this.#turn = new AgentTurn<OpenTurn>({
      opening: async (turn) => turn,
      runner: () => this.#seated().runner,
      request: (turn) => this.#request(turn),
      host: (turn) => this.#host(turn),
      away: async () => undefined,
      withdrawn: async () => undefined,
      closing: async () => undefined,
      following: async () => TURN_DONE,
    });
  }

  seat(opened: OpenedDesk): void {
    this.#opened = opened;
  }

  current(): DeskTurnLine | undefined {
    return this.#open;
  }

  async take(line: string): Promise<DeskOutcome> {
    const opened = this.#seated();
    if (this.#stopped || this.#place.hangingUp()) return 'stopped';
    if (this.#taken >= opened.turnsPerRun) return 'capped';
    this.#taken += 1;
    const turn = new OpenTurn(line);
    this.#open = turn;
    this.#place.agentAborts.add(turn.abort);
    this.#place.sideTurn(true);
    const watch = new AbortController();
    void this.#watchStall(turn, opened.stallMinutes * MINUTE_MS, watch.signal);
    try {
      return this.#outcome(turn, await this.#turn.take(turn, turn.abort.signal));
    } catch (error) {
      return turn.answered ? 'answered' : (abortedOutcome(turn.abort.signal) ?? this.#failed(errorText(error)));
    } finally {
      watch.abort();
      this.#place.agentAborts.delete(turn.abort);
      this.#open = undefined;
      this.#remember(turn);
      this.#place.sideTurn(false);
    }
  }

  interrupt(): boolean {
    const open = this.#open;
    if (open === undefined) return false;
    open.abort.abort(INTERRUPT);
    return true;
  }

  stop(): void {
    this.#stopped = true;
    this.#open?.abort.abort(STOP);
  }

  #seated(): OpenedDesk {
    if (this.#opened === undefined) throw new Error(`the ${DESK_KEY} has no seat`);
    return this.#opened;
  }

  #outcome(turn: OpenTurn, end: TurnEnd): DeskOutcome {
    if (turn.answered) return 'answered';
    const stopped = stopCause(end);
    if (stopped !== undefined) return stopped;
    if (end.kind === 'failed') return this.#failed(end.reason);
    const text = end.kind === 'ended' ? end.text.trim() : '';
    if (text === '') return 'fallback';
    this.#place.deskReply(text);
    turn.replied(text);
    return 'answered';
  }

  #failed(reason: string): DeskOutcome {
    if (!this.#failures.has(reason)) this.#place.printLine(deskFailedText(reason));
    this.#failures.add(reason);
    return 'fallback';
  }

  #remember(turn: OpenTurn): void {
    this.#exchanges.push({ line: turn.line, answer: turn.answer });
    this.#exchanges.splice(0, Math.max(0, this.#exchanges.length - DESK_EXCHANGE_LIMIT));
  }

  #request(turn: OpenTurn): TurnRequest {
    const opened = this.#seated();
    return {
      step: DESK_KEY,
      cwd: opened.cwd,
      prompt: deskTurnPrompt(turn.line, this.#exchanges),
      profile: opened.profile,
      launch: opened.launch,
      skills: [],
      start: 'fresh',
    };
  }

  #host(turn: OpenTurn): TurnHost {
    return {
      sessionStarted: () => undefined,
      appendClaimed: async () => undefined,
      askHuman: async () => ({ kind: 'refused', reply: DESK_ASK_REFUSAL }),
      decideCall: async (call) => {
        turn.calls += 1;
        return deskCall(call) ? PASS : REFUSE;
      },
      stopRequested: async () => DESK_STOP_REFUSAL,
      handOff: async () => DESK_HAND_OFF_REFUSAL,
    };
  }

  async #watchStall(turn: OpenTurn, quietMs: number, watch: AbortSignal): Promise<void> {
    for (let seen = turn.calls; ; seen = turn.calls) {
      try {
        await this.#place.clock.after(quietMs, watch);
      } catch {
        return;
      }
      if (turn.calls === seen) {
        turn.abort.abort(STALL);
        return;
      }
    }
  }
}
