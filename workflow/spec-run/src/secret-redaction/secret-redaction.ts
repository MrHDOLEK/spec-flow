import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { escapeRegex } from '../regex-literal/regex-literal.ts';

const TAB = 0x09;
const LINE_FEED = 0x0a;
const LAST_C0 = 0x1f;
const DELETE = 0x7f;
const LAST_C1 = 0x9f;
const SHORT_VALUE_LENGTH = 8;
const WORD_CHARACTER = 'A-Za-z0-9_';

const SECRET_PATTERNS: readonly [string, RegExp][] = [
  ['private key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g],
  ['github_pat_', /\bgithub_pat_[A-Za-z0-9_]{20,}/g],
  ['ghp_', /\bghp_[A-Za-z0-9]{20,}/g],
  ['gho_', /\bgho_[A-Za-z0-9]{20,}/g],
  ['ghs_', /\bghs_[A-Za-z0-9]{20,}/g],
  ['sk-ant-', /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ['sk-proj-', /\bsk-proj-[A-Za-z0-9_-]{20,}/g],
  ['sk-', /\bsk-[A-Za-z0-9_-]{20,}/g],
  ['xoxb-', /\bxoxb-[A-Za-z0-9-]{10,}/g],
  ['xoxp-', /\bxoxp-[A-Za-z0-9-]{10,}/g],
  ['glpat-', /\bglpat-[A-Za-z0-9_-]{20,}/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['op://', /\bop:\/\/[^\s'"`<>()[\]]+/g],
  ['bearer', /\bBearer [A-Za-z0-9._~+/=-]{16,}/g],
  ['aws key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
];

function shownCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  if (code === TAB || code === LINE_FEED) return true;
  return code > LAST_C0 && (code < DELETE || code > LAST_C1);
}

type RememberedValue = { name: string; value: string; pattern: RegExp };

function valuePattern(value: string): RegExp {
  const literal = escapeRegex(value);
  if (value.length >= SHORT_VALUE_LENGTH) return new RegExp(literal, 'g');
  return new RegExp(`(?<![${WORD_CHARACTER}])${literal}(?![${WORD_CHARACTER}])`, 'g');
}

export class SecretRedactor implements Redactor {
  readonly #values: RememberedValue[] = [];

  remember(name: string, value: string): void {
    const trimmed = value.trim();
    if (trimmed === '' || this.#values.some((known) => known.value === trimmed)) return;
    this.#values.push({ name, value: trimmed, pattern: valuePattern(trimmed) });
    this.#values.sort((left, right) => right.value.length - left.value.length);
  }

  redact(text: string): string {
    let shown = [...text].filter(shownCharacter).join('');
    for (const { name, pattern } of this.#values) shown = shown.replace(pattern, () => `[secret: ${name}]`);
    for (const [name, pattern] of SECRET_PATTERNS) shown = shown.replace(pattern, () => `[secret: ${name}]`);
    return shown;
  }
}
