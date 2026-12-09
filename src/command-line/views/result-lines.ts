import type { EngineResult } from '#engine/api';
import { INTERRUPTED } from '#processes/spec-flow/api';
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

export function executionLines(processName: string, subject: string, result: EngineResult): { lines: string[]; code: number } {
  const named = `${processName} ${subject}`;
  switch (result.status) {
    case 'success':
      return { lines: [`${named}: the execution ended`], code: EXIT.done };
    case 'continue':
      return { lines: [`${named}: the execution stopped between steps`], code: EXIT.failed };
    case 'suspended':
      return { lines: [`${named}: suspended at ${result.stop}: ${result.detail}`, ...(result.message ? [result.message] : [])], code: EXIT.suspended };
    case 'failed':
      return { lines: [`${named}: the execution failed: ${result.reason}`], code: EXIT.failed };
    case 'refused':
      return { lines: [`${named}: ${result.message}`], code: EXIT.failed };
  }
}
