import { describe, expect, it } from 'vitest';
import { ExecutionRegistry } from './execution-registry.ts';
import { type HostedScopes, ServedExecutions } from './served-executions.ts';

type Scope = { subject: string; hostKey: string | undefined };

const NONE_OPEN = 'nothing open';

const SCOPES: HostedScopes<Scope> = {
  subjectOf: (scope) => scope.subject,
  hostKeyOf: (scope) => scope.hostKey,
  hangupOf: () => async () => {},
  endFailed: async () => {},
};

function served(): ServedExecutions<Scope, undefined, string> {
  return new ServedExecutions({
    registry: new ExecutionRegistry<undefined, Scope>(),
    scopes: SCOPES,
    noneOpen: NONE_OPEN,
    parts: () => undefined,
    humanChannels: () => {
      throw new Error('no channel in this test');
    },
  });
}

describe('served executions', () => {
  it('a start that throws gives up its host key', async () => {
    const executions = served();

    const failed = await executions.starting('wf-1', () => Promise.reject(new Error('the host failed'))).catch((error: unknown) => String(error));

    expect([failed, executions.reserved('wf-1')]).toEqual(['Error: the host failed', false]);
  });

  it('a second start of one host key is busy until the first ends', async () => {
    const executions = served();
    let endFirst: () => void = () => {};
    const first = executions.starting(
      'wf-1',
      () =>
        new Promise<void>((resolve) => {
          endFirst = resolve;
        }),
    );

    const second = await executions.starting('wf-1', async () => {});

    endFirst();
    expect([second, await first]).toEqual([{ kind: 'busy' }, { kind: 'ended', ownEnd: undefined }]);
  });

  it('a start keeps the end that its opened scope reports', async () => {
    const executions = served();

    const started = await executions.starting('wf-1', async () => {
      executions.opened({ subject: 'S-1', hostKey: 'wf-1' }).ended('done');
    });

    expect(started).toEqual({ kind: 'ended', ownEnd: 'done' });
  });

  it('a line for a subject with no open scope gets the reply of none open', () => {
    const executions = served();

    const reply = executions.tell('S-1', 'go on');

    expect(reply).toBe(NONE_OPEN);
  });
});
