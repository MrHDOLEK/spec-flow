import type { EngineResult } from '../../core/process-engine/api/index.ts';
import { INTERRUPTED } from '../../processes/spec-flow/api/index.ts';
import { EXIT } from './exit-codes.ts';

export function resultLines(specId: string, result: EngineResult): { lines: string[]; code: number } {
  switch (result.status) {
    case 'success':
      return { lines: [`${specId}: the run ended, the spec is closed`], code: EXIT.done };
    case 'continue':
      return { lines: [`${specId}: the run stopped between steps`], code: EXIT.failed };
    case 'suspended':
      return {
        lines: [
          `${specId}: suspended at ${result.stop}: ${result.detail}`,
          ...(result.message ? [result.message] : [`Run spec-run resume ${specId} when the owner's part is done.`]),
        ],
        code: EXIT.suspended,
      };
    case 'failed':
      return { lines: [result.reason === INTERRUPTED ? `${specId}: ${INTERRUPTED}` : `${specId}: the run failed: ${result.reason}`], code: EXIT.failed };
    case 'refused':
      return { lines: [result.message], code: EXIT.failed };
  }
}
