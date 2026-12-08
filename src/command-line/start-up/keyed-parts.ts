import type { KeyedParts } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { SPEC_KIT } from '../../processes/spec-flow/api/index.ts';

export async function specFlowKeyedParts(redactor: Redactor): Promise<KeyedParts> {
  const { specKitArchive, specKitSource } = await import('../../adapters/spec-kit-files/index.ts');
  return {
    contextSources: { [SPEC_KIT.source]: specKitSource(SPEC_KIT.source, SPEC_KIT.folder) },
    postActions: { [SPEC_KIT.archive]: specKitArchive({ key: SPEC_KIT.archive, folder: SPEC_KIT.folder, place: SPEC_KIT.archivePlace, redactor }) },
  };
}
