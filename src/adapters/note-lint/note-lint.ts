import { applyFixes, type Configuration, type LintError } from 'markdownlint';
import { lint } from 'markdownlint/sync';
import type { NoteRules } from '../../processes/spec-flow/io/index.ts';
import { FlowFailure, SUMMARY_PART_LINES } from '../../processes/spec-flow/values/index.ts';
import { alignTables } from '../../lib/markdown-sections/index.ts';
import { installPath } from '../../lib/install-root/index.ts';

export const NOTES_LINT_FILE = installPath('config', 'notes.markdownlint.yaml');

const TEXT = 'text';
const STAND_IN_TITLE = '# t';
const FIX_PASSES = 3;
const LEADING_BLANK_LINES = /^(?:[ \t]*\n)+/;
const TRAILING_SPACE = /\s+$/;
const STAND_IN_DATE = '2000-01-01 00:00';

function standInHead(section: string): string[] {
  return [STAND_IN_TITLE, '', `## ${section}`, ''];
}

function standInNote(section: string, lines: readonly string[]): string {
  return `${[...standInHead(section), ...lines].join('\n')}\n`;
}

function faultLine(fault: LintError, firstLine: number): string {
  const rule = fault.ruleNames.slice(0, 2).join('/');
  const detail = fault.errorDetail ? ` [${fault.errorDetail}]` : '';
  return `${rule} line ${fault.lineNumber - firstLine + 1}: ${fault.ruleDescription}${detail}`;
}

export class MarkdownNoteRules implements NoteRules {
  readonly #rules: Configuration;

  constructor(rules: Configuration) {
    this.#rules = rules;
  }

  #faultsOf(text: string): LintError[] {
    return lint({ strings: { [TEXT]: text }, config: this.#rules })[TEXT] ?? [];
  }

  fixedSection(section: string, body: string): string[] {
    const headLength = standInHead(section).length;
    const trimmed = body.replace(LEADING_BLANK_LINES, '').replace(TRAILING_SPACE, '');
    let text = standInNote(section, alignTables(trimmed).split('\n'));
    for (let pass = 0; pass < FIX_PASSES; pass += 1) {
      const fixable = this.#faultsOf(text).filter((fault) => fault.fixInfo && fault.lineNumber > headLength);
      if (fixable.length === 0) break;
      text = applyFixes(text, fixable);
    }
    const fixed = text.split('\n').slice(headLength).join('\n').replace(TRAILING_SPACE, '');
    return alignTables(fixed).split('\n');
  }

  keptLines(section: string, oldBody: string): ReadonlySet<string> {
    if (!/\S/.test(oldBody)) return new Set();
    return new Set([...oldBody.split('\n'), ...this.fixedSection(section, oldBody)].filter((line) => /\S/.test(line)));
  }

  refuseFaultySection(section: string, lines: readonly string[], kept: ReadonlySet<string> = new Set()): void {
    const firstLine = standInHead(section).length + 1;
    const written = (fault: LintError): boolean => {
      const line = lines[fault.lineNumber - firstLine];
      if (line === undefined) return fault.lineNumber >= firstLine;
      return !kept.has(line) && !SUMMARY_PART_LINES.has(line);
    };
    const faults = this.#faultsOf(standInNote(section, lines)).filter(written);
    if (faults.length === 0) return;
    const listed = faults.map((fault) => faultLine(fault, firstLine)).join('; ');
    throw new FlowFailure(`lint: the ${section} section breaks the notes rules, nothing written: ${listed}`);
  }

  refuseFaultyLine(section: string, text: string): void {
    this.refuseFaultySection(section, [`- ${STAND_IN_DATE} — ${text.trimEnd()}`]);
  }

  checkedSection(section: string, body: string, kept: ReadonlySet<string> = new Set()): string[] {
    const lines = this.fixedSection(section, body);
    this.refuseFaultySection(section, lines, kept);
    return lines;
  }
}
