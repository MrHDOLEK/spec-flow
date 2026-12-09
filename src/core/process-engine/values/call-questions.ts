import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import type { AskedQuestion, AskHumanResult } from './human-questions.ts';
import type { ToolCall } from './tool-calls.ts';

const SHOWN_INPUT = 120;
const BLANKS = /\s+/g;
const NAMED_INPUTS = ['command', 'file_path', 'url', 'pattern'] as const;
const ALLOW_OPTION = { key: 'allow', label: 'Allow the call' };
const DENY_OPTION = { key: 'deny', label: 'Deny the call' };

export const CALL_NOT_ALLOWED = 'Nobody allowed this call. Go on without it, or stop and say why.';

export function shownInput(input: Readonly<Record<string, unknown>>, redactor: Pick<Redactor, 'redact'>): string {
  const named = NAMED_INPUTS.map((key) => input[key]).find((value) => typeof value === 'string');
  const text = typeof named === 'string' ? named : JSON.stringify(input);
  return redactor.redact(text).replace(BLANKS, ' ').trim().slice(0, SHOWN_INPUT);
}

export function callQuestion(id: string, call: ToolCall, redactor: Pick<Redactor, 'redact'>): AskedQuestion {
  return { id, options: [ALLOW_OPTION, DENY_OPTION], recommended: DENY_OPTION.key, humanText: `${call.name}: ${shownInput(call.input, redactor)}` };
}

export function humanAllows(result: AskHumanResult): boolean {
  return result.kind === 'answered' && result.answers[0]?.key === ALLOW_OPTION.key;
}
