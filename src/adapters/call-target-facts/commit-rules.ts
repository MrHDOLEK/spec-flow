import { existsSync, readFileSync } from 'node:fs';
import type { CommitRules, CommitSettings } from '../../processes/spec-flow/values/index.ts';

export function startCommitRules(settings: CommitSettings): CommitRules {
  return { ...settings, script: existsSync(settings.check) ? readFileSync(settings.check, 'utf8') : undefined };
}
