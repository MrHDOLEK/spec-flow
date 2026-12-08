import { readFileSync } from 'node:fs';
import { applyFixes, type Configuration, type LintError } from 'markdownlint';
import { lint } from 'markdownlint/sync';
import { parse } from 'yaml';
import { FlowFailure } from '../processes/spec-flow/values/index.ts';
import { alignTables } from '../lib/markdown-sections/index.ts';
import { SUMMARY_PART_LINES } from './summary-parts.ts';
import { installPath } from '../lib/install-root/index.ts';

export const NOTES_LINT_FILE = installPath('config', 'notes.markdownlint.yaml');

const TEXT = 'text';
const STAND_IN_TITLE = '# t';
const FIX_PASSES = 3;
const LEADING_BLANK_LINES = /^(?:[ \t]*\n)+/;
const TRAILING_SPACE = /\s+$/;
const STAND_IN_DATE = '2000-01-01 00:00';

let notesRules: Configuration | undefined;

function rules(): Configuration {
  notesRules ??= parse(readFileSync(NOTES_LINT_FILE, 'utf8')) as Configuration;
  return notesRules;
}

function standInHead(section: string): string[] {
  return [STAND_IN_TITLE, '', `## ${section}`, ''];
}

function standInNote(section: string, lines: readonly string[]): string {
  return `${[...standInHead(section), ...lines].join('\n')}\n`;
}

function faultsOf(text: string): LintError[] {
  return lint({ strings: { [TEXT]: text }, config: rules() })[TEXT] ?? [];
}

function faultLine(fault: LintError, firstLine: number): string {
  const rule = fault.ruleNames.slice(0, 2).join('/');
  const detail = fault.errorDetail ? ` [${fault.errorDetail}]` : '';
  return `${rule} line ${fault.lineNumber - firstLine + 1}: ${fault.ruleDescription}${detail}`;
}

export function fixedSection(section: string, body: string): string[] {
  const headLength = standInHead(section).length;
  const trimmed = body.replace(LEADING_BLANK_LINES, '').replace(TRAILING_SPACE, '');
  let text = standInNote(section, alignTables(trimmed).split('\n'));
  for (let pass = 0; pass < FIX_PASSES; pass += 1) {
    const fixable = faultsOf(text).filter((fault) => fault.fixInfo && fault.lineNumber > headLength);
    if (fixable.length === 0) break;
    text = applyFixes(text, fixable);
  }
  const fixed = text.split('\n').slice(headLength).join('\n').replace(TRAILING_SPACE, '');
  return alignTables(fixed).split('\n');
}

export function keptLines(section: string, oldBody: string): ReadonlySet<string> {
  if (!/\S/.test(oldBody)) return new Set();
  return new Set([...oldBody.split('\n'), ...fixedSection(section, oldBody)].filter((line) => /\S/.test(line)));
}

export function refuseFaultySection(section: string, lines: readonly string[], kept: ReadonlySet<string> = new Set()): void {
  const firstLine = standInHead(section).length + 1;
  const written = (fault: LintError): boolean => {
    const line = lines[fault.lineNumber - firstLine];
    if (line === undefined) return fault.lineNumber >= firstLine;
    return !kept.has(line) && !SUMMARY_PART_LINES.has(line);
  };
  const faults = faultsOf(standInNote(section, lines)).filter(written);
  if (faults.length === 0) return;
  const listed = faults.map((fault) => faultLine(fault, firstLine)).join('; ');
  throw new FlowFailure(`lint: the ${section} section breaks the notes rules, nothing written: ${listed}`);
}

export function refuseFaultyLine(section: string, text: string): void {
  refuseFaultySection(section, [`- ${STAND_IN_DATE} — ${text.trimEnd()}`]);
}

export function checkedSection(section: string, body: string, kept: ReadonlySet<string> = new Set()): string[] {
  const lines = fixedSection(section, body);
  refuseFaultySection(section, lines, kept);
  return lines;
}
