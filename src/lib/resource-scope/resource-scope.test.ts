import { describe, expect, it } from 'vitest';
import { ResourceScope } from './index.ts';

function recorder(): { readonly closed: string[]; readonly closer: (name: string) => void } {
  const closed: string[] = [];
  return { closed, closer: (name) => closed.push(name) };
}

describe('resource-scope isolation', () => {
  it('close closes the resources in the reverse order of their open', async () => {
    const scope = new ResourceScope();
    const { closed, closer } = recorder();
    await scope.open(() => 'claim', closer);
    await scope.open(async () => 'session', closer);
    await scope.open(() => 'folder', closer);

    await scope.close();

    expect(closed).toEqual(['folder', 'session', 'claim']);
  });

  it('a closer that throws leaves the other closers running, and close rejects with its error', async () => {
    const scope = new ResourceScope();
    const { closed, closer } = recorder();
    const broken = new Error('release failed');
    await scope.open(() => 'claim', closer);
    await scope.open(
      () => 'session',
      () => {
        throw broken;
      },
    );
    await scope.open(() => 'folder', closer);

    const closing = scope.close();

    await expect(closing).rejects.toMatchObject({ errors: [broken] });
    expect(closed).toEqual(['folder', 'claim']);
  });

  it('a second close waits for the first and closes nothing again', async () => {
    const scope = new ResourceScope();
    const { closed, closer } = recorder();
    let finish = () => {};
    await scope.open(
      () => 'claim',
      (name) =>
        new Promise<void>((resolve) => {
          finish = () => {
            closer(name);
            resolve();
          };
        }),
    );
    const first = scope.close();
    let secondEnded = false;

    const second = scope.close().then(() => {
      secondEnded = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    const endedBeforeFirst = secondEnded;
    finish();
    await Promise.all([first, second]);

    expect(endedBeforeFirst).toBe(false);
    expect(closed).toEqual(['claim']);
  });

  it('a resource made after the scope closed is closed at once, and its open is refused', async () => {
    const scope = new ResourceScope();
    const { closed, closer } = recorder();
    let made = (_name: string) => {};
    const opening = scope.open(() => new Promise<string>((resolve) => (made = resolve)), closer);
    await scope.close();

    made('session');

    await expect(opening).rejects.toThrow('the scope is closed');
    expect(closed).toEqual(['session']);
  });
});
