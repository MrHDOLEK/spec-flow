import type { PermissionMode } from '#engine/rules';
import { askMode } from '../rules/ask.mode.ts';
import { autoMode } from '../rules/auto.mode.ts';
import { boundaryMode } from '../rules/boundary.mode.ts';

export const PERMISSION_MODES: readonly PermissionMode[] = [askMode, autoMode, boundaryMode];
