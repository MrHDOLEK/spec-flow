import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installPath } from '../../../lib/install-root/index.ts';
import { type LogLine, logLineCodec } from './index.ts';

const SOURCE_FOLDER = installPath('src');
const LINE_CORPUS = /(?:^|\/)corpora\/[^/]+\.txt$/;

type CorpusLine = { readonly place: string; readonly text: string };

function fileLines(path: string): string[] {
  const content = readFileSync(join(SOURCE_FOLDER, path), 'utf8');
  return (content.endsWith('\n') ? content.slice(0, -1) : content).split('\n');
}

function corpusLines(): CorpusLine[] {
  return readdirSync(SOURCE_FOLDER, { recursive: true, encoding: 'utf8' })
    .filter((path) => LINE_CORPUS.test(path))
    .sort()
    .flatMap((path) => fileLines(path).map((text, index) => ({ place: `${path}:${index + 1}`, text })));
}

function writtenBack(text: string): string | undefined {
  const line = logLineCodec.read(text);
  return line === undefined ? undefined : logLineCodec.write(line);
}

describe('log line codec', () => {
  it('log line corpus round trip', () => {
    const lines = corpusLines();

    const firstChanged = lines.map((line) => ({ ...line, written: writtenBack(line.text) })).find((line) => line.written !== line.text);

    expect(lines).not.toEqual([]);
    expect(firstChanged).toBeUndefined();
  });

  it('reads the parts of each line form', () => {
    const texts = ['- 2026-12-03 10:00 — opened', '2026-12-03 10:00:00 lead/B1 -: log: started', '2026-12-03T10:00:00.000Z launch key=K-1 args=--flag value'];

    const lines = texts.map((text) => logLineCodec.read(text));

    const expected: LogLine[] = [
      { form: 'dated', stamp: '2026-12-03 10:00', text: 'opened' },
      { form: 'progress', stamp: '2026-12-03 10:00:00', step: 'lead', branch: 'B1', text: 'log: started' },
      {
        form: 'fields',
        stamp: '2026-12-03T10:00:00.000Z',
        event: 'launch',
        fields: [
          { name: 'key', value: 'K-1' },
          { name: 'args', value: '--flag value' },
        ],
      },
    ];
    expect(lines).toEqual(expected);
  });

  it('reads a line outside every form as nothing', () => {
    const texts = [
      'plain words',
      '- 2026-12-03 10:00 opened',
      '2026-12-03 10:00:00 lead started',
      '2026-12-03T10:00:00.000Z launch --flag',
      '- 2026-12-3 10:00 — opened',
      '2026-12-03T10:00:00Z launch key=K-1',
      '2026-12-03T10:00:00.000 launch key=K-1',
      'some day lead -: log: started',
      '- 2026-12-03 10:00 - opened',
      '2026-12-03T10:00:00.000Z launch Key=K-1',
    ];

    const readTexts = texts.filter((text) => logLineCodec.read(text) !== undefined);

    expect(readTexts).toEqual([]);
  });
});
