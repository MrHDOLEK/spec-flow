import { describe, expect, it } from 'vitest';
import type { ExecutionStoreFactory, StateCodec } from './index.ts';

type Sample = { readonly id: string; readonly key: string; readonly count: number; readonly mode?: string; readonly ended?: boolean };

const FIRST_TABLE = 'first_samples';
const SECOND_TABLE = 'second_samples';
const SAMPLE_PID = 4242;

const sampleCodec: StateCodec<Sample> = {
  encode: (sample) => ({
    id: sample.id,
    key: sample.key,
    status: sample.ended === true ? 'ended' : 'running',
    pid: SAMPLE_PID,
    data: JSON.stringify({ id: sample.id, key: sample.key, count: sample.count }),
  }),
  decode: (data) => JSON.parse(data) as Sample,
};

function idsOf(samples: readonly Sample[]): string[] {
  return samples.map((sample) => sample.id);
}

export function executionStoreContract(name: string, setUp: () => ExecutionStoreFactory): void {
  describe(`execution store contract: ${name}`, () => {
    it('reads a saved state back through the codec, without the fields the codec leaves out', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);

      await store.save({ id: 'a-1', key: 'a', count: 3, mode: 'plan' });

      expect(await store.latest('a')).toEqual({ id: 'a-1', key: 'a', count: 3 });
    });

    it('reads no execution of another key', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'a-1', key: 'a', count: 1 });

      const latest = await store.latest('b');

      expect(latest).toBeUndefined();
    });

    it('reads the newest execution of a key as its latest', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'a-1', key: 'a', count: 1 });

      await store.save({ id: 'a-2', key: 'a', count: 1 });

      expect((await store.latest('a'))?.id).toBe('a-2');
    });

    it('a re-saved older execution becomes the latest', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'a-1', key: 'a', count: 1 });
      await store.save({ id: 'a-2', key: 'a', count: 1 });

      await store.save({ id: 'a-1', key: 'a', count: 2 });

      expect(await store.latest('a')).toEqual({ id: 'a-1', key: 'a', count: 2 });
    });

    it('keeps one row per execution, the last save in place of the earlier ones', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'a-1', key: 'a', count: 1 });

      await store.save({ id: 'a-1', key: 'a', count: 2 });

      expect(await store.every()).toEqual([{ id: 'a-1', key: 'a', count: 2 }]);
    });

    it('lists every execution of every key in its table', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'a-1', key: 'a', count: 1 });
      await store.save({ id: 'a-2', key: 'a', count: 1 });
      await store.save({ id: 'b-1', key: 'b', count: 1 });

      const every = await store.every();

      expect(idsOf(every).sort()).toEqual(['a-1', 'a-2', 'b-1']);
    });

    it('every lists executions in save order', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'b-1', key: 'b', count: 1 });
      await store.save({ id: 'a-1', key: 'a', count: 1 });
      await store.save({ id: 'c-1', key: 'c', count: 1 });
      await store.save({ id: 'b-1', key: 'b', count: 2 });

      const every = await store.every();

      expect(idsOf(every)).toEqual(['a-1', 'c-1', 'b-1']);
    });

    it('every lists an ended execution too', async () => {
      const store = setUp().open(FIRST_TABLE, sampleCodec);
      await store.save({ id: 'a-1', key: 'a', count: 1, ended: true });

      const every = await store.every();

      expect(idsOf(every)).toEqual(['a-1']);
    });

    it('keeps the executions of one table out of another table', async () => {
      const stores = setUp();
      const first = stores.open(FIRST_TABLE, sampleCodec);
      const second = stores.open(SECOND_TABLE, sampleCodec);

      await first.save({ id: 'a-1', key: 'a', count: 1 });

      expect(await second.latest('a')).toBeUndefined();
      expect(await second.every()).toEqual([]);
    });

    it('reads in a second opening of a table what the first opening saved', async () => {
      const stores = setUp();
      const first = stores.open(FIRST_TABLE, sampleCodec);
      await first.save({ id: 'a-1', key: 'a', count: 1 });

      const second = stores.open(FIRST_TABLE, sampleCodec);

      expect(await second.latest('a')).toEqual({ id: 'a-1', key: 'a', count: 1 });
    });
  });
}
