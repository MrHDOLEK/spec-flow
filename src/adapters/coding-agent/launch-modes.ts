import type { Options } from '@anthropic-ai/claude-agent-sdk';
import type { LaunchLevel } from '../../core/process-engine/values/index.ts';

export type LaunchMode = Pick<Options, 'permissionMode' | 'allowDangerouslySkipPermissions'>;

const MODE_BY_LEVEL: Readonly<Record<LaunchLevel, LaunchMode>> = {
  'ask-each': { permissionMode: 'default' },
  judged: { permissionMode: 'auto' },
  unchecked: { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true },
};

export function launchModeOf(level: LaunchLevel): LaunchMode {
  return MODE_BY_LEVEL[level];
}
