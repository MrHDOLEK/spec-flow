import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { SecretRedactor } from '#lib/secret-redaction';
import { LineChannel } from './line-channel.ts';

describe('line channel', () => {
  it('line channel: a pasted answer of three lines typed during a prompt answers the question, drops two lines and prints one not sent line', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (chunk) => {
      shown += String(chunk);
    });
    const terminal = new LineChannel(input, output, new SecretRedactor());
    const idle: string[] = [];
    terminal.listen((line) => idle.push(line));
    const chosen = terminal.choose({ id: 'D1', text: 'Who reads the report?', options: [] }, new AbortController().signal);

    input.write('the accountant\nand the auditor\nmonthly\n');
    const answer = await chosen;
    await new Promise((next) => setImmediate(next));

    expect({ answer, idle, notSent: shown.split('not sent: 2 lines typed during the question\n').length - 1 }).toEqual({
      answer: { id: 'D1', key: 'other', words: 'the accountant' },
      idle: [],
      notSent: 1,
    });
    terminal.close();
  });
});
