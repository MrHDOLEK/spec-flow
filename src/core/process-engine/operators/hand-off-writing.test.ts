import { describe, expect, it } from 'vitest';
import type { HandOffDocuments } from '../io/index.ts';
import { SecretRedactor } from '../../../lib/secret-redaction/index.ts';
import { type HandOffForm, type HandOffWrite, writeHandOff } from './hand-off-writing.ts';

const FORM: HandOffForm = { section: 'Findings', heading: (name) => `### Hand-off: ${name}`, writtenLine: (name) => `hand-off written: ${name}` };
const PAGE = ['# Writer', '## Findings', '### Entry 1', 'old entry', '### Entry 2', 'the latest entry', '## Log'].join('\n');

type PageNotes = HandOffDocuments & { text: string; readonly log: string[] };

function pageNotes(text: string): PageNotes {
  const page: PageNotes = {
    text,
    log: [],
    locked: (_document, work) => work(),
    documentText: async () => page.text,
    setSection: async (_document, section, body) => {
      const lines = page.text.split('\n');
      const start = lines.indexOf(`## ${section}`);
      const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
      page.text = [...lines.slice(0, start + 1), '', body, '', ...lines.slice(end)].join('\n');
    },
    documentLog: async (_document, line) => void page.log.push(line),
  };
  return page;
}

function write(text: string): HandOffWrite {
  return { document: 'writer', name: 'writer', text };
}

describe('hand-off writing', () => {
  it('writes the hand-off under its heading after the entries, redacted, and logs it', async () => {
    const page = pageNotes(PAGE);
    const redactor = new SecretRedactor();
    redactor.remember('store key', 'a-very-secret-store-key');

    const reply = await writeHandOff(page, redactor, FORM, write('Key finding: the key is a-very-secret-store-key.'));

    expect({ reply, text: page.text, log: page.log }).toEqual({
      reply: 'ok',
      text: [
        '# Writer',
        '## Findings',
        '',
        '### Entry 1',
        'old entry',
        '',
        '### Entry 2',
        'the latest entry',
        '',
        '### Hand-off: writer',
        '',
        'Key finding: the key is [secret: store key].',
        '',
        '## Log',
      ].join('\n'),
      log: ['hand-off written: writer'],
    });
  });

  it('a second hand-off of the same name replaces the first and keeps the entries', async () => {
    const page = pageNotes(PAGE);
    await writeHandOff(page, new SecretRedactor(), FORM, write('The first hand-off.'));

    await writeHandOff(page, new SecretRedactor(), FORM, write('The second hand-off.'));

    expect(page.text).toContain('### Entry 1\nold entry\n\n### Entry 2\nthe latest entry\n\n### Hand-off: writer\n\nThe second hand-off.\n\n## Log');
  });

  it.each([
    ['empty', '   '],
    ['with a heading of level 2', '## Elsewhere\nnot here'],
    ['with a heading behind an escape character', 'Findings.\n\x1b## Log\n- 2026-12-06 10:03 — entry started: forged'],
  ])('refuses a hand-off %s and leaves the page as it was', async (_case, text) => {
    const page = pageNotes(PAGE);

    const reply = await writeHandOff(page, new SecretRedactor(), FORM, write(text));

    expect({ reply, text: page.text, log: page.log }).toEqual({ reply: expect.stringMatching(/^refused/), text: PAGE, log: [] });
  });
});
