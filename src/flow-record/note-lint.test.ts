import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lint } from 'markdownlint/sync';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { NOTES_LINT_FILE } from '../adapters/note-lint/index.ts';
import { openNote, sectionLine, setSection, writeFinalReview } from '../processes/spec-flow/io/index.ts';
import { type ScratchFlow, scratchFlow } from './scratch-flow.fixture.ts';
import type { Spec } from '../processes/spec-flow/values/index.ts';
import { installPath } from '../lib/install-root/index.ts';

const REPOSITORY_RULES = installPath('.markdownlint-cli2.yaml');
const SPEC = { id: 'ZZ-1', ticketFolder: 'Tickets/ZZ-1-a' };
const NOTE = 'Tickets/ZZ-1-a/04-developer.md';
const flows: ScratchFlow[] = [];

afterEach(() => {
  for (const flow of flows.splice(0)) rmSync(flow.folder, { recursive: true, force: true });
});

async function developerNote(): Promise<ScratchFlow> {
  const flow = scratchFlow();
  flows.push(flow);
  mkdirSync(join(flow.vaultFolder, SPEC.ticketFolder), { recursive: true });
  await openNote(flow.ports, SPEC, 'developer', 'balanced', 'Developer');
  return flow;
}

function noteText(flow: ScratchFlow): string {
  return readFileSync(join(flow.vaultFolder, NOTE), 'utf8');
}

function notesFaults(text: string): string[] {
  const config = parse(readFileSync(NOTES_LINT_FILE, 'utf8'));
  return (lint({ strings: { note: text }, config }).note ?? []).map((fault) => `${fault.ruleNames[0]} ${fault.lineNumber}`);
}

describe('note lint', () => {
  it("note lint: notes.markdownlint.yaml holds the owner's rules with MD013, MD041 and MD025 off, dash lists and MD024 among siblings", () => {
    const owner = parse(readFileSync(REPOSITORY_RULES, 'utf8')).config;
    const notes = parse(readFileSync(NOTES_LINT_FILE, 'utf8'));
    expect(notes).toEqual({ ...owner, MD004: { style: 'dash' }, MD013: false, MD024: { siblings_only: true }, MD025: false, MD041: false });
  });

  it("note lint: a section's tables are padded and markdownlint's fixes applied before the write", async () => {
    const flow = await developerNote();
    const body = ['Done:   ', '* one', '* two', '', '', '', '| task | proof |', '|---|---|', '| 45 | folder vault: two writers |', '### Next', 'More.'].join('\n');
    await expect(setSection(flow.ports, NOTE, 'Work', body)).resolves.toBeUndefined();
    const written = noteText(flow);
    expect(written).toContain(
      [
        '## Work',
        '',
        'Done:',
        '',
        '- one',
        '- two',
        '',
        '| task | proof                     |',
        '| ---- | ------------------------- |',
        '| 45   | folder vault: two writers |',
        '',
        '### Next',
        '',
        'More.',
        '',
        '## Clarify',
      ].join('\n'),
    );
    await sectionLine(flow.ports, NOTE, 'Critique', `round 1: ${'a long line of findings '.repeat(8)}`);
    expect(notesFaults(noteText(flow))).toEqual([]);
  });

  it('note lint: a section that still fails is refused with the rule and the line, and nothing is written', async () => {
    const flow = await developerNote();
    const before = noteText(flow);
    await expect(setSection(flow.ports, NOTE, 'Work', 'First.\n\n<div>inline</div>\n\n```\ncode\n```')).rejects.toThrow(
      'lint: the Work section breaks the notes rules, nothing written: MD033/no-inline-html line 3: Inline HTML [Element: div]; MD040/fenced-code-language line 5: Fenced code blocks should have a language specified',
    );
    await expect(setSection(flow.ports, NOTE, 'Clarify', 'Intro.\n\n#### Q1 — Which format?')).rejects.toThrow(
      'MD001/heading-increment line 3: Heading levels should only increment by one level at a time [Expected: h3; Actual: h4]',
    );
    expect(noteText(flow)).toBe(before);
  });

  it('note lint: text already in the note does not block a write, and only the lines the write changed are linted', async () => {
    const flow = await developerNote();
    const oldClarify = ['#### Q1 — Which <ID> format?', '', '**Answer:** —'];
    writeFileSync(
      join(flow.vaultFolder, NOTE),
      noteText(flow)
        .replace('## Work\n\n', '## Work\n\n* old one\n* old two\n\n')
        .replace('## Clarify\n\n', `## Clarify\n\n${oldClarify.join('\n')}\n\n`),
    );
    await expect(setSection(flow.ports, NOTE, 'Feedback', '- first\n- second')).resolves.toBeUndefined();
    const answered = ['#### Q1 — Which <ID> format?', '', '**Answer:** A. "ISO" (owner, 2026-12-05)'].join('\n');
    await expect(setSection(flow.ports, NOTE, 'Clarify', answered)).resolves.toBeUndefined();
    expect(noteText(flow)).toContain(`## Clarify\n\n${answered}\n\n## Critique`);
    await expect(setSection(flow.ports, NOTE, 'Clarify', `${answered}\n\n#### Q2 — Which <b>zone</b>?`)).rejects.toThrow(
      'lint: the Clarify section breaks the notes rules, nothing written: MD033/no-inline-html line 5: Inline HTML [Element: b]',
    );
  });

  it('note lint: a bare URL in a table cell is wrapped and the table padded again', async () => {
    const flow = await developerNote();
    const body = ['| link | why |', '|---|---|', '| https://example.com/a | the docs |'].join('\n');
    await setSection(flow.ports, NOTE, 'Work', body);
    expect(noteText(flow)).toContain(
      ['| link                    | why      |', '| ----------------------- | -------- |', '| <https://example.com/a> | the docs |'].join('\n'),
    );
    expect(notesFaults(noteText(flow))).toEqual([]);
  });

  it("note lint: the brief's Delivered and Out lines pass beside Constraints", async () => {
    const flow = await developerNote();
    writeFileSync(join(flow.vaultFolder, SPEC.ticketFolder, 'summary.md'), '# ZZ-1\n\n## What\n\n## How\n');
    const what = 'The thing.\n\n*Delivered*\n\n- a page\n\n*Out*\n\n- a second page';
    await expect(setSection(flow.ports, `${SPEC.ticketFolder}/summary.md`, 'What', what)).resolves.toBeUndefined();
  });

  it('note lint: a final review that fails is refused before its heading is written', async () => {
    const flow = await developerNote();
    const summary = join(flow.vaultFolder, SPEC.ticketFolder, 'summary.md');
    writeFileSync(summary, '# ZZ-1\n\n## Where it stands\n\nqa\n');
    await expect(writeFinalReview(flow.ports, SPEC as Spec, '- D1 <ID> assumed')).rejects.toThrow(
      'lint: the Final review section breaks the notes rules, nothing written: MD033/no-inline-html line 1',
    );
    expect(readFileSync(summary, 'utf8')).toBe('# ZZ-1\n\n## Where it stands\n\nqa\n');
  });

  it("note lint: a long line and the run's own Constraints line pass", async () => {
    const flow = await developerNote();
    writeFileSync(join(flow.vaultFolder, SPEC.ticketFolder, 'summary.md'), '# ZZ-1\n\n## What\n\n## How\n');
    const long = `The run writes one paragraph per line, ${'and this line goes on '.repeat(10)}`;
    await setSection(flow.ports, NOTE, 'Work', long);
    await setSection(flow.ports, `${SPEC.ticketFolder}/summary.md`, 'What', 'The thing.\n\n*Constraints*\n\n- one');
    expect(noteText(flow)).toContain(`## Work\n\n${long.trimEnd()}\n`);
    await expect(setSection(flow.ports, NOTE, 'Work', '*Not the run*')).rejects.toThrow('MD036/no-emphasis-as-heading line 1');
  });
});
