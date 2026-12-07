import { PERMISSION_MODES, type PermissionMode } from '../values/index.ts';

export function modeRank(mode: PermissionMode): number {
  return PERMISSION_MODES.indexOf(mode);
}
