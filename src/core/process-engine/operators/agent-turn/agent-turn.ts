import type { AgentRunner, TurnHost, TurnRequest } from '../../io/index.ts';
import type { AskOwnerResult, TurnEnd, TurnStop } from '../../values/index.ts';

export type TurnFollowing<Turn> = { readonly kind: 'again'; readonly turn: Turn } | { readonly kind: 'done' };

type AwayAnswer = Extract<AskOwnerResult, { kind: 'away' }>;

type WithdrawnAnswer = Extract<AskOwnerResult, { kind: 'withdrawn' }>;

export type TurnParts<Turn> = {
  opening(turn: Turn): Promise<Turn>;
  runner(turn: Turn): AgentRunner;
  request(turn: Turn): TurnRequest;
  host(turn: Turn): TurnHost;
  away(turn: Turn, answer: AwayAnswer): Promise<void>;
  withdrawn(turn: Turn, answer: WithdrawnAnswer): Promise<void>;
  closing(turn: Turn): Promise<void>;
  following(turn: Turn, end: TurnEnd): Promise<TurnFollowing<Turn>>;
};

export const TURN_DONE: TurnFollowing<never> = { kind: 'done' };

const HUMAN_AWAY: TurnStop = { kind: 'abort', by: 'execution-stop' };

export class AgentTurn<Turn> {
  readonly #parts: TurnParts<Turn>;

  constructor(parts: TurnParts<Turn>) {
    this.#parts = parts;
  }

  async take(turn: Turn, signal: AbortSignal): Promise<TurnEnd> {
    let current = turn;
    for (;;) {
      const end = await this.#once(current, signal);
      const following = await this.#parts.following(current, end);
      if (following.kind === 'done') return end;
      current = following.turn;
    }
  }

  async #once(turn: Turn, signal: AbortSignal): Promise<TurnEnd> {
    const opened = await this.#parts.opening(turn);
    const cut = new AbortController();
    const forward = () => cut.abort(signal.reason);
    if (signal.aborted) forward();
    else signal.addEventListener('abort', forward, { once: true });
    try {
      const runner: AgentRunner = this.#parts.runner(opened);
      return await runner.start(this.#parts.request(opened), this.#heldHost(opened, cut), cut.signal);
    } finally {
      signal.removeEventListener('abort', forward);
      await this.#parts.closing(opened);
    }
  }

  #heldHost(turn: Turn, cut: AbortController): TurnHost {
    const host = this.#parts.host(turn);
    return {
      sessionStarted: (session) => host.sessionStarted(session),
      appendClaimed: (document, line) => host.appendClaimed(document, line),
      decideCall: (call) => host.decideCall(call),
      stopRequested: (stop, line, entry) => host.stopRequested(stop, line, entry),
      handOff: (text) => host.handOff(text),
      askHuman: async (questions) => {
        const answer = await host.askHuman(questions);
        if (answer.kind === 'away') {
          await this.#parts.away(turn, answer);
          cut.abort(HUMAN_AWAY);
        }
        if (answer.kind === 'withdrawn') await this.#parts.withdrawn(turn, answer);
        return answer;
      },
    };
  }
}
