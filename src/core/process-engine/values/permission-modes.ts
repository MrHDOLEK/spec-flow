export const PERMISSION_MODES = ['ask', 'auto', 'boundary'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

export type PermissionSettings = { start: PermissionMode; highest: PermissionMode };

export function isPermissionMode(value: unknown): value is PermissionMode {
  return (PERMISSION_MODES as readonly unknown[]).includes(value);
}
