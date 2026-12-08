import { describe, expect, it } from 'vitest';
import type { ManualClock } from '../clock/index.ts';
import { HALF_MADE_GRACE_MS, type LockPolicy, type Locks, type StrayOwnPid } from './index.ts';

const FIRST_PID = 101;
const SECOND_PID = 202;
const LIVE_HOLDER_MS = 1_000;
const WAIT_MS = 100;

export type LocksUnderTest = {
  readonly clock: ManualClock;
  readonly living: Set<number>;
  readonly name: string;
  readonly policy: LockPolicy;
  readonly halfMade: (name: string) => void;
  readonly madeAt: (name: string) => number;
  readonly locksOf: (pid: number) => Locks;
};

function policyOf(site: LocksUnderTest, tries = 1, strayOwnPid: StrayOwnPid = 'dead'): LockPolicy {
  return { ...site.policy, liveHolderMs: LIVE_HOLDER_MS, strayOwnPid, tries, waitMs: WAIT_MS, busy: (name) => new Error(`busy ${name}`) };
}

async function clockAtMadeTime(site: LocksUnderTest): Promise<void> {
  await site.clock.advance(Math.max(0, site.madeAt(site.name) - site.clock.now()));
}

function twoHolders(site: LocksUnderTest): { readonly first: Locks; readonly second: Locks } {
  site.living.add(FIRST_PID);
  site.living.add(SECOND_PID);
  return { first: site.locksOf(FIRST_PID), second: site.locksOf(SECOND_PID) };
}

export function locksContract(label: string, setUp: () => LocksUnderTest): void {
  describe(`locks contract: ${label}`, () => {
    it('two tryTake calls in one tick, one wins', () => {
      const site = setUp();
      const { first } = twoHolders(site);

      const taken = [first.tryTake(site.name, policyOf(site), 'a'), first.tryTake(site.name, policyOf(site), 'b')];

      expect(taken).toEqual([true, false]);
    });

    it("a live holder's lock is taken over only once it is older than the policy's age", async () => {
      const site = setUp();
      const { first, second } = twoHolders(site);
      first.tryTake(site.name, policyOf(site), 'a');
      await clockAtMadeTime(site);

      const young = second.tryTake(site.name, policyOf(site), 'b');
      await site.clock.advance(LIVE_HOLDER_MS + WAIT_MS);
      const old = second.tryTake(site.name, policyOf(site), 'b');

      expect([young, old]).toEqual([false, true]);
    });

    it('a lock that its maker left with no holder is taken over only once it is older than the half-made grace', async () => {
      const site = setUp();
      const { first } = twoHolders(site);
      site.halfMade(site.name);
      await clockAtMadeTime(site);

      const young = first.tryTake(site.name, policyOf(site), 'a');
      await site.clock.advance(HALF_MADE_GRACE_MS + WAIT_MS);
      const old = first.tryTake(site.name, policyOf(site), 'a');

      expect([young, old]).toEqual([false, true]);
    });

    it("a dead holder's lock is taken over at once", () => {
      const site = setUp();
      const { first, second } = twoHolders(site);
      first.tryTake(site.name, policyOf(site), 'a');
      site.living.delete(FIRST_PID);

      const taken = second.tryTake(site.name, policyOf(site), 'b');

      expect(taken).toBe(true);
    });

    it.each<[StrayOwnPid, boolean]>([
      ['dead', true],
      ['live', false],
    ])('a lock of the same pid that another holder left counts as %s', (strayOwnPid, taken) => {
      const site = setUp();
      const { first } = twoHolders(site);
      first.tryTake(site.name, policyOf(site, 1, strayOwnPid), 'a');

      const took = site.locksOf(FIRST_PID).tryTake(site.name, policyOf(site, 1, strayOwnPid), 'b');

      expect(took).toBe(taken);
    });

    it('only the holder, with its own token, releases a lock', () => {
      const site = setUp();
      const { first, second } = twoHolders(site);
      first.tryTake(site.name, policyOf(site), 'a');

      second.release(site.name, 'a');
      first.release(site.name, 'b');
      const afterOthers = second.tryTake(site.name, policyOf(site), 'b');
      first.release(site.name, 'a');
      const afterHolder = second.tryTake(site.name, policyOf(site), 'b');

      expect([afterOthers, afterHolder]).toEqual([false, true]);
    });

    it('hold waits for a release, runs its work and then releases', async () => {
      const site = setUp();
      const { first, second } = twoHolders(site);
      first.tryTake(site.name, policyOf(site), 'a');

      const held = second.hold(site.name, policyOf(site, 3), 'b', async () => 'worked');
      await site.clock.advance(WAIT_MS);
      first.release(site.name, 'a');
      await site.clock.advance(WAIT_MS);

      await expect(held).resolves.toBe('worked');
      expect(first.tryTake(site.name, policyOf(site), 'a')).toBe(true);
    });

    it("hold gives up after its tries with the policy's error", async () => {
      const site = setUp();
      const { first, second } = twoHolders(site);
      first.tryTake(site.name, policyOf(site), 'a');

      const held = second.hold(site.name, policyOf(site, 3), 'b', async () => 'worked').catch((error: unknown) => error);
      await site.clock.advance(3 * WAIT_MS);

      expect(await held).toEqual(new Error(`busy ${site.name}`));
    });
  });
}
