import type { OpeningRefusal } from '../../../core/process-engine/values/index.ts';

export function runExists(specId: string): string {
  return `a run for ${specId} exists`;
}

export function refusalText(specId: string, refusal: OpeningRefusal): string {
  switch (refusal.kind) {
    case 'held':
      return runExists(specId);
    case 'resumable':
      return `${runExists(specId)}: ${refusal.status}. Run spec-run resume ${specId}.`;
    case 'nothing-to-resume':
      return `no suspended run for ${specId}. Run spec-run start ${specId}.`;
    case 'another-started':
      return `${runExists(specId)}: another run started. Run spec-run status ${specId}.`;
    case 'guard':
      return `${specId}: ${refusal.reason}`;
  }
}
