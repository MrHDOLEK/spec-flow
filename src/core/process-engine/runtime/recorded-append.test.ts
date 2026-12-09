import { describe, expect, it } from 'vitest';
import { RecordedAppend } from './recorded-append.ts';

type Claimed = { readonly document: string; readonly line: string };

const DISK_TICKS = 10;

async function diskWrite(): Promise<void> {
  for (let tick = 0; tick < DISK_TICKS; tick += 1) await Promise.resolve();
}

function killedAppend(): Promise<readonly Claimed[]> {
  const live: Claimed[] = [];
  const saves: Claimed[][] = [];
  const append = new RecordedAppend<Claimed>({
    lines: {
      claim: (document, line) => {
        const claimed = { document, line };
        live.push(claimed);
        return claimed;
      },
      withdraw: (claimed) => {
        live.splice(live.indexOf(claimed), 1);
      },
    },
    save: async () => {
      await diskWrite();
      saves.push([...live]);
    },
  });
  return new Promise((resolve) => {
    void append.append('log', async (record) => {
      await record('step begun');
      resolve(saves.at(-1) ?? []);
      return new Promise<never>(() => {});
    });
  });
}

describe('recorded append', () => {
  it('kill between record and append: the last save before the write holds the claimed line', async () => {
    const killedAt = killedAppend();

    const savedAtKill = await killedAt;

    expect(savedAtKill).toEqual([{ document: 'log', line: 'step begun' }]);
  });
});
