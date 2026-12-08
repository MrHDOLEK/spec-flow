import type { ModeName } from '../../../core/process-engine/values/index.ts';

export const BOUNDARY_AS_ROOT = 'the boundary permission mode does not run as root: start spec-run as a user without root rights, or use ask or auto';

const SWITCH_TAIL = ', from the next actor launch';

const SWITCH_HEAD = 'mode: ';

const ONE_WORD = /^\S+$/;

export function modeSwitchLine(mode: ModeName): string {
  return `${SWITCH_HEAD}${mode}${SWITCH_TAIL}`;
}

export function isModeSwitchLine(line: string): boolean {
  return line.startsWith(SWITCH_HEAD) && line.endsWith(SWITCH_TAIL) && ONE_WORD.test(line.slice(SWITCH_HEAD.length, -SWITCH_TAIL.length));
}
