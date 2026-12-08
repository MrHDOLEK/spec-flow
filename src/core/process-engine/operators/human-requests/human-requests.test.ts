import { describe, expect, it } from 'vitest';
import { ManualClock } from '../../../../lib/clock/index.ts';
import type { HumanChannel } from '../../io/index.ts';
import type { AskedRequest, ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from '../../values/index.ts';
import { HumanRequests } from './human-requests.ts';

type Asked = AskedRequest & { readonly asker: string };

type Open<T> = { readonly resolve: (value: T) => void };

const MINUTE_MS = 60_000;

const STOPS = { question: 'question-stop', permission: 'permission-stop', words: 'words-stop' } as const;

class ScriptedChannel implements HumanChannel {
  readonly present: boolean;
  readonly questionMinutes: number | undefined;
  readonly shown: string[] = [];
  readonly answers: Open<ChosenAnswer>[] = [];
  readonly verdicts: Open<PermissionAnswer>[] = [];
  closed = false;

  constructor(present: boolean, questionMinutes?: number) {
    this.present = present;
    this.questionMinutes = questionMinutes;
  }

  choose(question: ShownQuestion, signal: AbortSignal, asker = ''): Promise<ChosenAnswer> {
    this.shown.push(`question ${question.id} for ${asker}`);
    return this.#held(signal, this.answers);
  }

  allowOrDeny(permission: ShownPermission, _minutes: number, signal: AbortSignal, asker = ''): Promise<PermissionAnswer> {
    this.shown.push(`permission ${permission.tool} for ${asker}`);
    return this.#held(signal, this.verdicts);
  }

  words(asker: string, signal: AbortSignal): Promise<string> {
    this.shown.push(`words for ${asker}`);
    return this.#held(signal, []);
  }

  close(): void {
    this.closed = true;
  }

  #held<T>(signal: AbortSignal, open: Open<T>[]): Promise<T> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      open.push({ resolve });
    });
  }
}

const QUESTION: ShownQuestion = { id: 'Q1', text: 'Which format?', options: [{ key: 'A', label: 'ISO' }], recommended: 'A' };
const PERMISSION: ShownPermission = { tool: 'Bash', inputText: 'git tag v1', inputHash: 'abc', title: 'tag' };

function question(asker: string): Asked {
  return { asker, kind: 'question', questions: [QUESTION] };
}

function permission(asker: string): Asked {
  return { asker, kind: 'permission', permission: PERMISSION };
}

function words(asker: string): Asked {
  return { asker, kind: 'words' };
}

function requestsOver(channel: ScriptedChannel, clock: ManualClock) {
  return new HumanRequests<Asked, (typeof STOPS)[keyof typeof STOPS]>({
    channel,
    clock,
    permissionMinutes: 10,
    stops: STOPS,
    askerOf: (request) => request.asker,
  });
}

describe('human requests', () => {
  it('show one request at a time and start its deadline only when it shows', async () => {
    const clock = new ManualClock();
    const channel = new ScriptedChannel(true, 30);
    const requests = requestsOver(channel, clock);
    const first = requests.ask(permission('first'));
    const second = requests.ask(permission('second'));

    await clock.advance(9 * MINUTE_MS);
    channel.verdicts[0]?.resolve('allow');
    await clock.advance(9 * MINUTE_MS);
    const openAfterNineMinutesShown = requests.pending();
    await clock.advance(MINUTE_MS);

    expect([await first, openAfterNineMinutesShown, await second, channel.shown]).toEqual([
      { kind: 'allow' },
      [permission('second')],
      { kind: 'away', reason: 'timeout' },
      ['permission Bash for first', 'permission Bash for second'],
    ]);
  });

  it('end every request away past the deadline of a question, and suspend at the shown one with its stop', async () => {
    const clock = new ManualClock();
    const channel = new ScriptedChannel(true, 30);
    const requests = requestsOver(channel, clock);
    const shown = requests.ask(question('first'));
    const queued = requests.ask(permission('second'));

    await clock.advance(30 * MINUTE_MS);

    expect([await shown, await queued, requests.suspension()]).toEqual([
      { kind: 'away', reason: 'timeout' },
      { kind: 'away', reason: 'timeout' },
      { stop: 'question-stop', head: question('first'), queued: [permission('second')] },
    ]);
  });

  it('show a words request for the question minutes, then go on with no words and show the next request', async () => {
    const clock = new ManualClock();
    const channel = new ScriptedChannel(true, 30);
    const requests = requestsOver(channel, clock);
    const told = requests.ask(words('first'));
    void requests.ask(question('second'));

    await clock.advance(29 * MINUTE_MS);
    const shownBeforeDeadline = [...channel.shown];
    await clock.advance(MINUTE_MS);

    expect([shownBeforeDeadline, await told, channel.shown, requests.suspension()]).toEqual([
      ['words for first'],
      { kind: 'words', words: '' },
      ['words for first', 'question Q1 for second'],
      undefined,
    ]);
  });

  it('withdraw the shown and the queued requests of one asker and leave the others waiting', async () => {
    const clock = new ManualClock();
    const channel = new ScriptedChannel(true);
    const requests = requestsOver(channel, clock);
    const shown = requests.ask(permission('first'));
    const queued = requests.ask(question('first'));
    void requests.ask(question('second'));
    await clock.advance(0);

    const withdrawn = requests.withdraw('first');

    expect([withdrawn, await shown, await queued, requests.pending()]).toEqual([2, { kind: 'withdrawn' }, { kind: 'withdrawn' }, [question('second')]]);
  });

  it('shut the channel on a hangup and suspend at the shown request with the queued ones', async () => {
    const clock = new ManualClock();
    const channel = new ScriptedChannel(true);
    const requests = requestsOver(channel, clock);
    const shown = requests.ask(words('first'));
    void requests.ask(permission('second'));

    const suspension = requests.hangup();

    expect([suspension, await shown, channel.closed, await requests.ask(question('third'))]).toEqual([
      { stop: 'words-stop', head: words('first'), queued: [permission('second')] },
      { kind: 'away', reason: 'hangup' },
      true,
      { kind: 'away', reason: 'hangup' },
    ]);
  });

  it('end a request away at once when no channel is present', async () => {
    const requests = requestsOver(new ScriptedChannel(false), new ManualClock());

    const outcome = await requests.ask(question('first'));

    expect([outcome, requests.suspension()?.stop]).toEqual([{ kind: 'away', reason: 'no-terminal' }, 'question-stop']);
  });
});
