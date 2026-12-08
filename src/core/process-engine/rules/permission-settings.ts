import { z } from 'zod';
import { modeNamed, type PermissionMode } from './permission-modes.ts';

export function permissionSettings(modes: readonly PermissionMode[]) {
  const [first = '', ...others] = modes.map((mode) => mode.name);
  const names: [string, ...string[]] = [first, ...others];
  const rankOf = (name: string): number => modeNamed(modes, name)?.rank ?? Number.POSITIVE_INFINITY;
  return z
    .object({
      start: z.enum(names),
      highest: z.enum(names),
    })
    .strict()
    .refine((permissions) => rankOf(permissions.start) <= rankOf(permissions.highest), {
      message: 'the start mode is above the highest mode',
      path: ['start'],
    });
}
