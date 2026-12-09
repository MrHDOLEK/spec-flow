import { describe, expect, it } from 'vitest';
import { SecretRedactor } from '../../../lib/secret-redaction/index.ts';
import { callQuestion, type ToolCall } from './index.ts';

const SECRET = `ghp_${'b'.repeat(36)}`;
const SHOWN_LENGTH = 120;

describe('call questions', () => {
  it('a call question shows the named input redacted, on one line, cut to the shown length', () => {
    const call: ToolCall = { kind: 'shell', name: 'Bash', moment: 'before-call', input: { command: `echo ${SECRET}\n${'x'.repeat(200)}` } };

    const question = callQuestion('t1', call, new SecretRedactor());

    expect(question.humanText).toBe(`Bash: echo [secret: ghp_] ${'x'.repeat(SHOWN_LENGTH - 'echo [secret: ghp_] '.length)}`);
  });
});
