export const PERMISSION_MODES = ['ask', 'auto', 'boundary'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

export type PermissionSettings = { start: PermissionMode; highest: PermissionMode };

export const DEFAULT_PERMISSIONS: PermissionSettings = { start: 'ask', highest: 'auto' };

const ROOT_UID = 0;

export const BOUNDARY_AS_ROOT = 'the boundary permission mode does not run as root: start spec-run as a user without root rights, or use ask or auto';

export function boundaryRefusal(mode: PermissionMode, uid: number | undefined = process.getuid?.()): string | undefined {
  return mode === 'boundary' && uid === ROOT_UID ? BOUNDARY_AS_ROOT : undefined;
}

export function isPermissionMode(value: unknown): value is PermissionMode {
  return (PERMISSION_MODES as readonly unknown[]).includes(value);
}

export function modeRank(mode: PermissionMode): number {
  return PERMISSION_MODES.indexOf(mode);
}

export function nextMode(mode: PermissionMode, highest: PermissionMode, uid: number | undefined = process.getuid?.()): PermissionMode {
  const next = PERMISSION_MODES[modeRank(mode) + 1];
  if (next === undefined || modeRank(next) > modeRank(highest)) return 'ask';
  return boundaryRefusal(next, uid) === undefined ? next : 'ask';
}

export function modeSwitchLine(mode: PermissionMode): string {
  return `mode: ${mode}, from the next actor launch`;
}

export function isModeSwitchLine(line: string): boolean {
  return PERMISSION_MODES.some((mode) => line === modeSwitchLine(mode));
}
