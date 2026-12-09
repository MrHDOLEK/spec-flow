import { z } from 'zod';
import type { AgentOperation } from '#engine/api';
import type { TurnHost } from '#engine/io';
import type { ResearchRecord } from '../operators/index.ts';
import { APPEND_MARK_DESCRIPTION, MARK_KEPT, REPORT_DOCUMENT, REPORT_KEPT, RESEARCH_TOOLS, WRITE_REPORT_DESCRIPTION } from '../values/index.ts';

const REPORT_SHAPE = { text: z.string() };

const MARK_SHAPE = { line: z.string() };

export function researchOperations(record: ResearchRecord, host: Pick<TurnHost, 'appendClaimed'>): readonly AgentOperation[] {
  return [
    {
      name: RESEARCH_TOOLS.writeReport,
      description: WRITE_REPORT_DESCRIPTION,
      inputSchema: REPORT_SHAPE,
      call: async (args) => {
        const { text } = z.object(REPORT_SHAPE).parse(args);
        record.apply({ kind: 'fields-set', fields: { report: text } });
        await record.save();
        return REPORT_KEPT;
      },
    },
    {
      name: RESEARCH_TOOLS.appendMark,
      description: APPEND_MARK_DESCRIPTION,
      inputSchema: MARK_SHAPE,
      call: async (args) => {
        const { line } = z.object(MARK_SHAPE).parse(args);
        await host.appendClaimed(REPORT_DOCUMENT, line);
        return MARK_KEPT;
      },
    },
  ];
}
