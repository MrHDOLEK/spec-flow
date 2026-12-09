import { countedVerdict, type LimitVerdict } from '../../../core/process-engine/rules/index.ts';
import { type LimitKind, limitPatterns } from '../values/index.ts';

export function limitVerdict(noteText: string, kind: LimitKind, name?: string): LimitVerdict {
  return countedVerdict(limitPatterns(kind, name), noteText);
}
