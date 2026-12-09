import { describe, expect, it } from 'vitest';
import { ExecutionRegistry, type ProcessEntryParts } from '#engine/api';
import type { AgentRunner, HumanChannel, RunnerAbilities, TurnHost, TurnRequest } from '#engine/io';
import { ScriptedRunner } from '#engine/io/agent-runner.fixture.ts';
import { MemoryExecutionStores } from '#engine/storage/execution-store.fixture.ts';
import type { AgentProfile, TurnEnd } from '#engine/values';
import { ManualClock } from '#lib/clock';
import type { LockPolicy, Locks } from '#lib/folder-lock';
import type { TestCommand } from '../io/index.ts';
import { CODING_ROUND_LIMIT, roundsUsed, type TestVerdict } from '../values/index.ts';
import { type CodingParts, codingEntry, codingStoreOf } from './index.ts';

class OpenLocks implements Locks {
  tryTake(): boolean {
    return true;
  }

  release(): void {}

  hold<T>(_name: string, _policy: LockPolicy, _token: string, held: () => Promise<T>): Promise<T> {
    return held();
  }
}

class ScriptedTests implements TestCommand {
  readonly #verdicts: TestVerdict[];
  asked = 0;

  constructor(verdicts: readonly TestVerdict[]) {
    this.#verdicts = [...verdicts];
  }

  async verdict(): Promise<TestVerdict> {
    this.asked += 1;
    return (this.#verdicts.length > 1 ? this.#verdicts.shift() : this.#verdicts[0]) ?? { kind: 'passed' };
  }
}

const NO_ABILITIES: RunnerAbilities = { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: false, writesFiles: false, judgesCalls: false, loadsSkills: false };

class AnswerList implements AgentRunner {
  readonly abilities = NO_ABILITIES;
  readonly prompts: string[] = [];
  readonly #answers: string[];

  constructor(answers: readonly string[]) {
    this.#answers = [...answers];
  }

  async start(request: TurnRequest, host: TurnHost): Promise<TurnEnd> {
    const session = `answer-${this.prompts.length}`;
    this.prompts.push(request.prompt);
    host.sessionStarted(session);
    return { kind: 'ended', session, text: this.#answers.shift() ?? '' };
  }
}

const ABSENT_HUMAN: HumanChannel = {
  present: false,
  choose: async () => {
    throw new Error('nobody answers in this test');
  },
  allowOrDeny: async () => 'deny',
  close: () => {},
};

const STAND_IN_PROFILE = {} as AgentProfile;
const RED_ROUND: TestVerdict = { kind: 'failed', lastLines: ['FAIL sums.test.ts', '1 failed'] };

function codingParts(coder: AgentRunner, reviewer: AgentRunner, tests: TestCommand): CodingParts {
  return {
    runners: { coder, reviewer },
    profiles: { coder: STAND_IN_PROFILE, reviewer: STAND_IN_PROFILE },
    tests,
    folder: '/repository',
    launch: 'judged',
    alive: () => false,
  };
}

function entryParts(stores: MemoryExecutionStores): ProcessEntryParts {
  return {
    stores,
    registry: new ExecutionRegistry(),
    locks: new OpenLocks(),
    clock: new ManualClock(),
    ownPid: 4242,
    stateFolder: '/state',
    human: ABSENT_HUMAN,
    print: () => {},
    signal: new AbortController().signal,
  };
}

async function savedRows(stores: MemoryExecutionStores) {
  return (await codingStoreOf(stores).every()).map(({ key, status, rounds, tests, review }) => ({ key, status, rounds, tests, review }));
}

describe('coding definition on DirectHost', () => {
  it('claims the task, sends a red test round back to the coder, takes the review and saves the row in its own table', async () => {
    const coder = new ScriptedRunner({ kind: 'answers', text: 'the change is ready' });
    const reviewer = new ScriptedRunner({ kind: 'answers', text: 'approved' });
    const tests = new ScriptedTests([RED_ROUND, { kind: 'passed' }]);
    const stores = new MemoryExecutionStores();

    const result = await codingEntry(codingParts(coder, reviewer, tests))('T-1', entryParts(stores));

    expect({ result, coderTurns: coder.spanParents.length, testRounds: tests.asked, reviewerTurns: reviewer.spanParents.length, rows: await savedRows(stores) }).toEqual({
      result: { status: 'success' },
      coderTurns: 2,
      testRounds: 2,
      reviewerTurns: 1,
      rows: [{ key: 'coding-T-1', status: 'success', rounds: 2, tests: 'passed', review: 'approved' }],
    });
  });

  it('sends the findings of the reviewer back to the coder, and ends when the next review approves', async () => {
    const coder = new AnswerList(['the change is ready', 'the findings are fixed']);
    const reviewer = new AnswerList(['the sum skips the last item', 'approved']);
    const tests = new ScriptedTests([{ kind: 'passed' }]);
    const stores = new MemoryExecutionStores();

    const result = await codingEntry(codingParts(coder, reviewer, tests))('T-2', entryParts(stores));

    expect({ result, coderSawFindings: coder.prompts.map((prompt) => prompt.includes('the sum skips the last item')), testRounds: tests.asked, reviewerTurns: reviewer.prompts.length, rows: await savedRows(stores) }).toEqual({
      result: { status: 'success' },
      coderSawFindings: [false, true],
      testRounds: 2,
      reviewerTurns: 2,
      rows: [{ key: 'coding-T-2', status: 'success', rounds: 2, tests: 'passed', review: 'approved' }],
    });
  });

  it('ends failed with the rounds text when the tests stay red until the round limit', async () => {
    const coder = new ScriptedRunner({ kind: 'answers', text: 'the change is ready' });
    const reviewer = new ScriptedRunner({ kind: 'answers', text: 'approved' });
    const tests = new ScriptedTests([RED_ROUND]);
    const stores = new MemoryExecutionStores();

    const result = await codingEntry(codingParts(coder, reviewer, tests))('T-3', entryParts(stores));

    expect({ result, coderTurns: coder.spanParents.length, testRounds: tests.asked, reviewerTurns: reviewer.spanParents.length, rows: await savedRows(stores) }).toEqual({
      result: roundsUsed(CODING_ROUND_LIMIT),
      coderTurns: CODING_ROUND_LIMIT,
      testRounds: CODING_ROUND_LIMIT,
      reviewerTurns: 0,
      rows: [{ key: 'coding-T-3', status: 'failed', rounds: CODING_ROUND_LIMIT, tests: 'failed', review: 'unknown' }],
    });
  });
});
