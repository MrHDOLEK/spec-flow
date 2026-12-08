import { setSection as textWithSection } from '../../../lib/markdown-sections/index.ts';
import { Pipeline } from '../../../lib/pipeline/index.ts';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import { FlowFailure, blankBodyRefusal, headingMarker } from '../values/index.ts';

export type SectionWrite = { readonly path: string; readonly section: string; readonly body: string | undefined };

type FixedSection = { readonly path: string; readonly section: string; readonly lines: string[]; readonly marker: RegExp };

type SectionEdit = FixedSection & { readonly text: string; readonly replaced: readonly string[] };

function checkedBody(write: SectionWrite): SectionWrite & { readonly body: string } {
  const { body } = write;
  if (body === undefined || !/\S/.test(body)) throw new FlowFailure(blankBodyRefusal(write.path, write.section));
  return { ...write, body };
}

function lockedEdit(ports: SpecFlowPorts): Pipeline<FixedSection, void> {
  return Pipeline.of({
    name: 'text read',
    apply: async (fixed: FixedSection): Promise<FixedSection & { readonly current: string }> => ({
      ...fixed,
      current: await ports.documents.read(fixed.path, fixed.marker),
    }),
  })
    .pipe({
      name: 'section set',
      apply: (read): SectionEdit => ({ ...read, ...textWithSection(read.current, read.section, read.lines) }),
    })
    .pipe({
      name: 'lines checked',
      apply: (edit: SectionEdit): SectionEdit => {
        ports.noteRules.refuseFaultySection(edit.section, edit.lines, ports.noteRules.keptLines(edit.section, edit.replaced.join('\n')));
        return edit;
      },
    })
    .pipe({ name: 'text written', apply: (edit: SectionEdit) => ports.documents.write(edit.path, edit.text, edit.marker) });
}

export function sectionWritePipeline(ports: SpecFlowPorts): Pipeline<SectionWrite, void> {
  return Pipeline.of({ name: 'body checked', apply: checkedBody })
    .pipe({
      name: 'lines fixed',
      apply: (write): FixedSection => ({
        path: write.path,
        section: write.section,
        lines: ports.noteRules.fixedSection(write.section, write.body),
        marker: headingMarker(write.section),
      }),
    })
    .pipe({ name: 'under lock', apply: (fixed: FixedSection) => ports.locks.note(fixed.path, () => lockedEdit(ports).run(fixed)) });
}
