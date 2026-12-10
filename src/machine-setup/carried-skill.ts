import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { apmFolder } from './apm-install.ts';
import type { MachineContext } from './machine-context.ts';
import { copyFollowingLinks } from './skill-copy.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

const CARRIED_SKILL = ['.claude', 'skills', 'spec-flow'];

function target(context: MachineContext): string {
  return join(apmFolder(context), ...CARRIED_SKILL);
}

function found(context: MachineContext): PartState {
  const copy = target(context);
  return existsSync(join(copy, 'SKILL.md')) ? done(copy) : wanting(`missing: ${copy}`);
}

export const carriedSkillPart: SetupPart = {
  name: 'spec-flow skill',
  check: found,
  install: (context) => {
    const copy = target(context);
    rmSync(copy, { recursive: true, force: true });
    copyFollowingLinks(join(context.repository, 'skill'), copy);
    return done(`copied to ${copy}`);
  },
};
