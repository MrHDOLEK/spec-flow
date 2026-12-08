import type { Redactor } from './secret-redactor.ts';
import { escapeRegex } from '../regex-literal/index.ts';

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

const TOKEN_LEADS: readonly [string, string][] = [
  ['-----BEGIN ', '[A-Z0-9 -]'],
  ['github_pat_', '[A-Za-z0-9_]'],
  ['ghp_', '[A-Za-z0-9]'],
  ['gho_', '[A-Za-z0-9]'],
  ['ghs_', '[A-Za-z0-9]'],
  ['sk-', '[A-Za-z0-9_-]'],
  ['xoxb-', '[A-Za-z0-9-]'],
  ['xoxp-', '[A-Za-z0-9-]'],
  ['glpat-', '[A-Za-z0-9_-]'],
  ['eyJ', '[A-Za-z0-9_.-]'],
  ['op://', '[^\\s\'"`<>()[\\]]'],
  ['Bearer ', '[A-Za-z0-9._~+/=-]'],
  ['AKIA', '[A-Z0-9]'],
  ['ASIA', '[A-Z0-9]'],
];

const OPEN_TOKENS: readonly RegExp[] = TOKEN_LEADS.map(([lead, rest]) => new RegExp(`${escapeRegex(lead)}${rest}*$`));

function shownCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  if (code === TAB || code === LINE_FEED) return true;
  return code > LAST_C0 && (code < DELETE || code > LAST_C1);
}

function prefixTailStart(text: string, whole: string): number {
  for (let start = Math.max(0, text.length - whole.length); start < text.length; start += 1) {
    if (whole.startsWith(text.slice(start))) return start;
  }
  return text.length;
}

function openTokenStart(text: string, token: RegExp): number {
  const start = text.search(token);
  return start < 0 ? text.length : start;
}

type RememberedValue = { name: string; value: string; pattern: RegExp };

function valuePattern(form: string, wholeWordOnly: boolean): RegExp {
  const literal = escapeRegex(form);
  if (!wholeWordOnly) return new RegExp(literal, 'g');
  return new RegExp(`(?<![${WORD_CHARACTER}])${literal}(?![${WORD_CHARACTER}])`, 'g');
}

function jsonEscaped(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

export class SecretRedactor implements Redactor {
  readonly #values: RememberedValue[] = [];

  remember(name: string, value: string): void {
    const trimmed = value.trim();
    if (trimmed === '') return;
    const escapedOnce = jsonEscaped(trimmed);
    const wholeWordOnly = trimmed.length < SHORT_VALUE_LENGTH;
    for (const form of new Set([trimmed, escapedOnce, jsonEscaped(escapedOnce)])) this.#rememberForm(name, form, wholeWordOnly);
    this.#values.sort((left, right) => right.value.length - left.value.length);
  }

  #rememberForm(name: string, form: string, wholeWordOnly: boolean): void {
    if (this.#values.some((known) => known.value === form)) return;
    this.#values.push({ name, value: form, pattern: valuePattern(form, wholeWordOnly) });
  }

  redact(text: string): string {
    let shown = [...text].filter(shownCharacter).join('');
    for (const { name, pattern } of this.#values) shown = shown.replace(pattern, () => `[secret: ${name}]`);
    for (const [name, pattern] of SECRET_PATTERNS) shown = shown.replace(pattern, () => `[secret: ${name}]`);
    return shown;
  }

  openSecretStart(text: string): number {
    const starts = [
      ...this.#values.map(({ value }) => prefixTailStart(text, value)),
      ...TOKEN_LEADS.map(([lead]) => prefixTailStart(text, lead)),
      ...OPEN_TOKENS.map((token) => openTokenStart(text, token)),
    ];
    return Math.min(text.length, ...starts);
  }
}
