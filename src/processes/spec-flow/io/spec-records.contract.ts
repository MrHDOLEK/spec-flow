import { describe, expect, it } from 'vitest';
import { sectionOf } from '../../../lib/markdown-sections/index.ts';
import { ACTORS } from '../values/index.ts';
import { LINE_SECTION, SPEC_RECORDS_CONTRACT } from '../values/record-samples.fixture.ts';
import type { FlowRecord } from './spec-records.port.ts';

const [ACTOR = '', OTHER_ACTOR = ''] = ACTORS;
const FIRST_BODY = '### Q1 — Which?\n\n**Answer:** —';
const SECOND_BODY = '### Q1 — Which?\n\n**Answer:** the first';
const DATED_LINE = /^- .+ — /;

async function openedRecord(setUp: () => FlowRecord): Promise<FlowRecord> {
  const record = setUp();
  await record.openNote(ACTOR, 'hard', 'Title');
  return record;
}

async function sectionText(record: FlowRecord, section: string): Promise<string[]> {
  return sectionOf((await record.noteText(ACTOR)) ?? '', section);
}

export function specRecordsContract(name: string, setUp: () => FlowRecord): void {
  describe(`${SPEC_RECORDS_CONTRACT}: ${name}`, () => {
    it('the body that setClarify wrote reads back', async () => {
      const record = await openedRecord(setUp);

      await record.setClarify(ACTOR, FIRST_BODY);

      await expect(record.clarify(ACTOR)).resolves.toBe(FIRST_BODY);
    });

    it('setClarify replaces the old body and keeps the sections after it', async () => {
      const record = await openedRecord(setUp);
      await record.setClarify(ACTOR, FIRST_BODY);
      const logBefore = await sectionText(record, 'Log');

      await record.setClarify(ACTOR, SECOND_BODY);

      expect({ clarify: await record.clarify(ACTOR), log: await sectionText(record, 'Log') }).toEqual({ clarify: SECOND_BODY, log: logBefore });
    });

    it('setClarify refuses a blank body and leaves the text as it was', async () => {
      const record = await openedRecord(setUp);
      const before = await record.noteText(ACTOR);

      const written = record.setClarify(ACTOR, ' \n ');

      await expect(written).rejects.toThrow('missing or blank');
      await expect(record.noteText(ACTOR)).resolves.toBe(before);
    });

    it('noteLog adds a dated line as the last line of the log', async () => {
      const record = await openedRecord(setUp);

      await record.noteLog(ACTOR, 'step started');

      const last = (await sectionText(record, 'Log')).filter((line) => line !== '').at(-1) ?? '';
      expect([DATED_LINE.test(last), last.replace(DATED_LINE, '')]).toEqual([true, 'step started']);
    });

    it('sectionLine adds a dated line to its section', async () => {
      const record = await openedRecord(setUp);

      await record.sectionLine(ACTOR, LINE_SECTION, 'looks right');

      const lines = (await sectionText(record, LINE_SECTION)).filter((line) => line !== '');
      expect(lines.map((line) => [DATED_LINE.test(line), line.replace(DATED_LINE, '')])).toEqual([[true, 'looks right']]);
    });

    it('openNote of an opened page keeps it as it is', async () => {
      const record = await openedRecord(setUp);
      await record.setClarify(ACTOR, FIRST_BODY);
      const before = await record.noteText(ACTOR);

      await record.openNote(ACTOR, 'hard', 'Another title');

      await expect(record.noteText(ACTOR)).resolves.toBe(before);
    });

    it('noteText of a page that nobody opened is undefined', async () => {
      const record = await openedRecord(setUp);

      const text = await record.noteText(OTHER_ACTOR);

      expect(text).toBeUndefined();
    });
  });
}
