import { PERMISSION_MODES, type PermissionMode } from '../../../core/process-engine/values/index.ts';

export const BOUNDARY_AS_ROOT = 'the boundary permission mode does not run as root: start spec-run as a user without root rights, or use ask or auto';

export function modeSwitchLine(mode: PermissionMode): string {
  return `mode: ${mode}, from the next actor launch`;
}

export function isModeSwitchLine(line: string): boolean {
  return PERMISSION_MODES.some((mode) => line === modeSwitchLine(mode));
}
