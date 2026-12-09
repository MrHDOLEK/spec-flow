import { describe, expect, it } from 'vitest';
import type { AgentRunner, RunnerAbilities, TurnHost, TurnRequest } from '../../io/index.ts';
import { type AgentProfile, type AskHumanResult, type TurnEnd, turnStopOf } from '../../values/index.ts';
import { AgentTurn, TURN_DONE, type TurnFollowing, type TurnParts } from './agent-turn.ts';

const ABILITIES: RunnerAbilities = { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: true, writesFiles: false, judgesCalls: false, loadsSkills: false };

type Asked = { readonly answer?: AskHumanResult };

class TrailRunner implements AgentRunner {
  readonly abilities = ABILITIES;
  readonly #trail: string[];
  readonly #asked: Asked;

  constructor(trail: string[], asked: Asked = {}) {
    this.#trail = trail;
    this.#asked = asked;
  }

  async start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
    this.#trail.push(`start ${request.prompt}`);
    host.sessionStarted(`session of ${request.prompt}`);
    if (this.#asked.answer !== undefined) await host.askHuman([{ id: 'Q1', options: [], recommended: '' }]);
    const stop = turnStopOf(signal);
    if (signal.aborted && stop.kind === 'abort') return { kind: 'aborted', session: `session of ${request.prompt}`, by: stop.by };
    return { kind: 'ended', session: `session of ${request.prompt}`, text: `${request.prompt} done` };
  }
}

function hostOf(trail: string[], answer: AskHumanResult): TurnHost {
  return {
    sessionStarted: (session) => trail.push(`session ${session}`),
    appendClaimed: async () => {},
    askHuman: async () => answer,
    decideCall: async () => ({ kind: 'pass' }),
    stopRequested: async () => '',
    handOff: async () => '',
  };
}

function partsOf(trail: string[], runner: AgentRunner, following: (turn: string) => TurnFollowing<string>, answer: AskHumanResult = { kind: 'answered', answers: [] }): TurnParts<string> {
  return {
    opening: async (turn) => {
      trail.push(`opened ${turn}`);
      return `${turn}+`;
    },
    runner: () => runner,
    request: (turn) => ({ step: turn, cwd: '/w', prompt: turn, profile: {} as AgentProfile, launch: 'judged', skills: [], start: 'first' }),
    host: () => hostOf(trail, answer),
    away: async (turn, away) => {
      trail.push(`away ${turn} ${away.reply}`);
    },
    withdrawn: async (turn, withdrawn) => {
      trail.push(`withdrawn ${turn} ${withdrawn.reply}`);
    },
    closing: async (turn) => {
      trail.push(`shut ${turn}`);
    },
    following: async (turn, end) => {
      trail.push(`follow ${turn} ${end.kind}`);
      return following(turn);
    },
  };
}

describe('agent turn', () => {
  it('opens the turn, starts its runner with the opened turn, shuts it, then asks the follow-up with the turn it was given', async () => {
    const trail: string[] = [];

    const end = await new AgentTurn(partsOf(trail, new TrailRunner(trail), () => TURN_DONE)).take('first', new AbortController().signal);

    expect({ end, trail }).toEqual({
      end: { kind: 'ended', session: 'session of first+', text: 'first+ done' },
      trail: ['opened first', 'start first+', 'session session of first+', 'shut first+', 'follow first ended'],
    });
  });

  it('runs the turn that a follow-up names, until a follow-up is done', async () => {
    const trail: string[] = [];
    const again = (turn: string): TurnFollowing<string> => (turn === 'first' ? { kind: 'again', turn: 'second' } : TURN_DONE);

    const end = await new AgentTurn(partsOf(trail, new TrailRunner(trail), again)).take('first', new AbortController().signal);

    expect({ end, starts: trail.filter((line) => line.startsWith('start')) }).toEqual({ end: { kind: 'ended', session: 'session of second+', text: 'second+ done' }, starts: ['start first+', 'start second+'] });
  });

  it('an away answer runs the away part and aborts the turn', async () => {
    const trail: string[] = [];
    const away: AskHumanResult = { kind: 'away', ids: ['Q1'], reply: 'nobody answered' };

    const end = await new AgentTurn(partsOf(trail, new TrailRunner(trail, { answer: away }), () => TURN_DONE, away)).take('first', new AbortController().signal);

    expect({ end, away: trail.filter((line) => line.startsWith('away')) }).toEqual({ end: { kind: 'aborted', session: 'session of first+', by: 'execution-stop' }, away: ['away first+ nobody answered'] });
  });

  it('a withdrawn answer runs the withdrawn part and the turn goes on', async () => {
    const trail: string[] = [];
    const withdrawn: AskHumanResult = { kind: 'withdrawn', ids: ['Q1'], reply: 'the human interrupted' };

    const end = await new AgentTurn(partsOf(trail, new TrailRunner(trail, { answer: withdrawn }), () => TURN_DONE, withdrawn)).take('first', new AbortController().signal);

    expect({ end, withdrawn: trail.filter((line) => line.startsWith('withdrawn')) }).toEqual({
      end: { kind: 'ended', session: 'session of first+', text: 'first+ done' },
      withdrawn: ['withdrawn first+ the human interrupted'],
    });
  });

  it('an aborted caller aborts the runner of the turn', async () => {
    const trail: string[] = [];
    const caller = new AbortController();
    caller.abort({ kind: 'abort', by: 'hang-up' });

    const end = await new AgentTurn(partsOf(trail, new TrailRunner(trail), () => TURN_DONE)).take('first', caller.signal);

    expect(end).toEqual({ kind: 'aborted', session: 'session of first+', by: 'hang-up' });
  });
});
