import { modeRank } from '../../../core/process-engine/rules/index.ts';
import { BOUNDARY_AS_ROOT } from '../values/index.ts';
import { PERMISSION_MODES, type PermissionMode, type PermissionSettings } from '../../../core/process-engine/values/index.ts';

export const DEFAULT_PERMISSIONS: PermissionSettings = { start: 'ask', highest: 'auto' };

const ROOT_UID = 0;

export function boundaryRefusal(mode: PermissionMode, uid: number | undefined): string | undefined {
  return mode === 'boundary' && uid === ROOT_UID ? BOUNDARY_AS_ROOT : undefined;
}

export function nextMode(mode: PermissionMode, highest: PermissionMode, uid: number | undefined): PermissionMode {
  const next = PERMISSION_MODES[modeRank(mode) + 1];
  if (next === undefined || modeRank(next) > modeRank(highest)) return 'ask';
  return boundaryRefusal(next, uid) === undefined ? next : 'ask';
}
