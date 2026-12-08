import { describe, expect, it } from 'vitest';
import { ImmediatePipeline, Pipeline, refuseWhen, type Stage, type StageObserver, StageRefused, type Transformer } from './index.ts';

function recordingObserver(): StageObserver & { readonly seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    started: (stage) => seen.push(`started ${stage}`),
    ended: (stage) => seen.push(`ended ${stage}`),
    failed: (stage) => seen.push(`failed ${stage}`),
  };
}

const words: Stage<string, string[]> = { name: 'words', apply: (text) => text.split(' ') };
const counted: Stage<string[], number> = { name: 'counted', apply: async (list) => list.length };

describe('pipeline isolation', () => {
  it('runs its stages in order, each on the output of the one before', async () => {
    const pipeline = Pipeline.of(words).pipe(counted);

    const out = await pipeline.run('three short words');

    expect(out).toBe(3);
  });

  it('a refuseWhen stage stops the run with its reason, and no later stage runs', async () => {
    const loaded: number[] = [];
    const emptyWord: Transformer<string[], string | undefined> = (list) => (list.includes('') ? 'an empty word' : undefined);
    const pipeline = Pipeline.of(words)
      .pipe(refuseWhen('no empty words', emptyWord))
      .pipe(counted)
      .pipe({ name: 'load', apply: (count: number) => loaded.push(count) });

    const run = pipeline.run('two  spaces');

    await expect(run).rejects.toThrow(StageRefused);
    await expect(run).rejects.toMatchObject({ stage: 'no empty words', reason: 'an empty word' });
    expect(loaded).toEqual([]);
  });

  it('the observer sees each stage start and end, and the stage that failed', async () => {
    const observer = recordingObserver();
    const pipeline = Pipeline.of(words)
      .pipe({
        name: 'broken',
        apply: (): number => {
          throw new Error('cannot read');
        },
      })
      .pipe({ name: 'never', apply: (count: number) => count });

    await pipeline.run('a b', observer).catch(() => undefined);

    expect(observer.seen).toEqual(['started words', 'ended words', 'started broken', 'failed broken']);
  });

  it('an immediate pipeline gives the output of its stages in order at once', () => {
    const pipeline = ImmediatePipeline.of({ name: 'words', apply: (text: string) => text.split(' ') }).pipe({ name: 'counted', apply: (list: string[]) => list.length });

    const out = pipeline.run('three short words');

    expect(out).toBe(3);
  });

  it('the observer of an immediate pipeline sees each stage start and end, and the stage that failed', () => {
    const observer = recordingObserver();
    const pipeline = ImmediatePipeline.of({ name: 'words', apply: (text: string) => text.split(' ') })
      .pipe({
        name: 'broken',
        apply: (): number => {
          throw new Error('cannot read');
        },
      })
      .pipe({ name: 'never', apply: (count: number) => count });

    const run = () => pipeline.run('a b', observer);

    expect(run).toThrow('cannot read');
    expect(observer.seen).toEqual(['started words', 'ended words', 'started broken', 'failed broken']);
  });
});
